// 过江大桥：把 data/<城市>/source/supplements/river-bridges.json 一份资料算成两样。
// 公路桥面和桥的样子写进 data/<城市>/span-bridges.json；股道的轨面高由 city-rise.ts 写进 track-rise.json 的 spans。
// 用法：node --import tsx tools/span-bridges.ts [城市 …]。写完再跑 city-rise 和 city-build。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CityNetwork } from '../src/line/city-pack.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { heldOf, onSpan, railOn, SPAN_HALF_M, type SpanBridge, type SpanPack } from '../src/line/span-bridges.ts'
import type { TrackRise } from '../src/line/track-rise.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { cityUrl } from './city-network.ts'

interface SpanRoad { /** 每行：s、off、半宽、车道数。照车开的方向写 */ readonly line: readonly (readonly [number, number, number, number])[]; /** 比轨面高多少 */ readonly upM: number; /** 两头从地面照这个坡度爬上来，0 是接着别的桥面。两头不一样陡的写两个，照 line 的先后 */ readonly climbPermille: number | readonly [number, number] }
export interface SpanSource { readonly schema: string; readonly version: string; readonly note: string; readonly sources: Readonly<Record<string, unknown>>; readonly bridges: readonly (SpanBridge & { readonly facts: unknown; readonly look: string; readonly roads: readonly SpanRoad[]; readonly drop: readonly number[] })[] }
const EVERY_M = 25
/** 江心抹圆、节点取整之后，画出来的高低和资料最多差这么多 */
export const SPAN_GAP_M = 0.6

export function spanSourceOf(city: string): SpanSource | null {
  const file = cityUrl(city, 'source/supplements/river-bridges.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as SpanSource : null // 格式由 span-bridges.test.ts 查
}
/** 依据和说明留在原来那份资料里，不带进网页 */
const bare = <T>(value: T): T => JSON.parse(JSON.stringify(value, (key, own: unknown) => (['note', 'level', 'source'].includes(key) ? undefined : own))) as T
const tenth = (v: number): number => Math.round(v * 10)

/** 一条路面：隔 25 m 一点，两头落到地面 */
function deckOf({ at: [cx, cz], axisDeg, centreM, rail }: SpanBridge, { line, upM, climbPermille }: SpanRoad): number[] {
  const turn = axisDeg * Math.PI / 180, c = Math.cos(turn), n = Math.sin(turn), first = line[0]?.[0] ?? 0, last = line.at(-1)?.[0] ?? 0, rows: number[][] = []
  // 只有一头接着地面的，另一头不往下落
  const rampOn = (s: number): number => (climbPermille === 0 ? Infinity : typeof climbPermille !== 'number' ? Math.min(...[first, last].map((end, i) => Math.abs(s - end) * (climbPermille[i] ?? 0) / 1000)) : Math.min(...[first, last].map((end) => (Math.abs(end) > 800 ? Math.abs(s - end) * climbPermille / 1000 : Infinity))))
  line.forEach((b, i) => {
    const a = line[i - 1] ?? b, count = i === 0 ? 1 : Math.max(1, Math.round(Math.abs(b[0] - a[0]) / EVERY_M))
    for (let k = 1; k <= count; k++) {
      const [s = 0, off = 0, halfM = 0] = [0, 1, 2].map((j) => (a[j] ?? 0) + ((b[j] ?? 0) - (a[j] ?? 0)) * k / count), side = off + centreM
      rows.push([tenth(cx + s * c - side * n), tenth(cz + s * n + side * c), tenth(Math.max(0, Math.min(railOn(rail, s) + upM, rampOn(s)))), tenth(halfM), b[3]])
    }
  })
  return rows.flatMap((row, i) => row.map((v, j) => v - (rows[i - 1]?.[j] ?? 0)))
}

export function spanText(city: string): string | null {
  const source = spanSourceOf(city)
  if (!source) return null
  const pack: SpanPack = {
    schema: 'itrain.city-span-bridges/1',
    bridges: bare(source.bridges.map(({ id, name, at, axisDeg, centreM, noTrack, rail: { from, to, gradePermille, crestHalfM, line, isIntoTunnel }, towers, shape, gaps, arch, hill, holes }) => ({ id, name, at, axisDeg, centreM, ...(noTrack && { noTrack }), rail: { from, to, gradePermille, crestHalfM, ...(line && { line }), ...(isIntoTunnel && { isIntoTunnel }) }, ...(towers && { towers: { at: towers.at } }), ...(shape && { shape }), ...(arch && { arch }), ...(hill && { hill }), ...(holes && { holes: { at: holes.at } }), ...(gaps && { gaps }) }))),
    drop: source.bridges.flatMap(({ drop }) => drop),
    lines: source.bridges.flatMap((bridge) => bridge.roads.map((road) => deckOf(bridge, road))),
  }
  const { schema, ...rest } = pack
  return `{\n${Object.entries({ schema, version: source.version, note: '过江大桥的公路桥面和样子，由 tools/span-bridges.ts 从 source/supplements/river-bridges.json 算出，不要手改。逐项依据在那一份里。lines 是桥面，格式同 road-decks。', sources: source.sources, ...rest }).map(([key, value]) => `${JSON.stringify(key)}:${key === 'lines' || key === 'bridges' ? `[\n${(value as readonly unknown[]).map((own) => JSON.stringify(own)).join(',\n')}\n]` : JSON.stringify(value)}`).join(',\n')}\n}\n`
}

/** 桥上的股道每隔一段多高。只按位置认，下标每次重新找 */
export function spansOf(all: readonly SpanBridge[], tracks: CityNetwork['tracks']): [track: number, line: [atM: number, heightM: number][]][] {
  const bridges = all.filter(({ noTrack }) => !noTrack)
  return tracks.flatMap(({ structure, points }, track) => {
    const out: [number, number][] = []
    let fromM = 0
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z), count = Math.max(1, Math.ceil(longM / 10))
      for (let k = i === 1 ? 0 : 1; k <= count; k++) for (const bridge of bridges) {
        if (structure === 'underground' && !bridge.rail.isIntoTunnel) continue
        const { s, off } = onSpan(bridge, { x: a.x + (b.x - a.x) * k / count, z: a.z + (b.z - a.z) * k / count }), { from: [from], to: [to] } = bridge.rail
        if (Math.abs(off) < SPAN_HALF_M && s >= from - 5 && s <= to + 5) out.push([Math.round((fromM + longM * k / count) * 10) / 10, Math.round(railOn(bridge.rail, Math.max(from, Math.min(to, s))) * 100) / 100])
      }
      fromM += longM
    })
    const last = out.at(-1)
    // 横穿过去的不算，直的、平的一长段只留得出形状的点
    if (!last || last[0] - (out[0]?.[0] ?? 0) < 100) return []
    const kept = out.filter((own, i) => { const p = out[i - 1], q = out[i + 1]; return !p || !q || i % 3 === 0 || Math.abs((own[1] - p[1]) / (own[0] - p[0]) - (q[1] - own[1]) / (q[0] - own[0])) > 0.004 })
    return [[track, kept] as [number, [number, number][]]]
  })
}

/** 两座锚碇之间，股道实际画出来的高低和资料最多差多少 m。接坡超过上限的，铺坡时会被压低，这里量得出来 */
export function spanGapM(all: readonly SpanBridge[], network: CityNetwork, rise: TrackRise): number {
  const bridges = all.filter(({ noTrack }) => !noTrack), heights = createTrackHeights(network, rise)
  let worst = 0
  for (const [track] of spansOf(bridges, network.tracks)) {
    const route = network.routes.find(({ tracks }) => tracks.includes(track)), own = network.tracks[track]
    if (!route || !own) continue
    const at = heights.along(route.id)
    let m = heights.startOf(route.id, track)
    pathPoints(own.points).forEach((b, i, all) => {
      const a = all[i - 1] ?? b, longM = Math.hypot(b.x - a.x, b.z - a.z)
      for (let k = 0; k < longM; k += 10) for (const bridge of bridges) {
        const { s, off } = onSpan(bridge, { x: a.x + (b.x - a.x) * k / longM, z: a.z + (b.z - a.z) * k / longM }), [first, last] = heldOf(bridge)
        if (Math.abs(off) < SPAN_HALF_M && s > first && s < Math.min(last, bridge.rail.to[0])) worst = Math.max(worst, Math.abs(at(m + k) - railOn(bridge.rail, s)))
      }
      m += longM
    })
  }
  return worst
}

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const city of process.argv.length > 2 ? process.argv.slice(2) : ['moscow', 'newyork']) {
  const text = spanText(city)
  if (!text) continue
  writeFileSync(cityUrl(city, 'span-bridges.json'), text)
  console.log(`${city} ${Buffer.byteLength(text)} 字节`)
}
