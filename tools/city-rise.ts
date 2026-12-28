// 外城轨道高低要用的两样：每条线站台多长，哪座桥底下真有路。写进 data/<城市>/track-rise.json，用在 src/world/city-heights.ts。
// 用法：node --import tsx tools/city-rise.ts [城市 …]。写完再跑 city-build，清单里的哈希才对。data:check 会重算比对。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cityFleetOf, type CityNetwork } from '../src/line/city-pack.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import type { Flat, RealRoad } from '../src/line/street-tiles.ts'
import type { RoadUnder, TrackRise } from '../src/line/track-rise.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { berthOf } from '../src/world/exterior-path.ts'
import type { StreetStyle } from '../src/line/street-style.ts'
import { createStreetScenes } from '../src/line/street-scenes.ts'
import { dressCity } from '../src/world/city-style.ts'
import { milesOf, spotOn, waysOfTiles, type Way } from '../src/world/street-net.ts'
import { GRADE } from '../src/world/track-settle.ts'
import { cityUrl } from './city-network.ts'
import { yardsOf } from './city-yards.ts'
import { overSource, overLines } from './road-overs.ts'
import { SPAN_GAP_M, spanGapM, spanSourceOf, spansOf } from './span-bridges.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'
import { levelsOf, levelSourceOf, type Levels } from './track-levels.ts'

export const RISE_CITIES = ['beijing', 'guangzhou', 'hangzhou', 'moscow', 'nanjing', 'newyork', 'shanghai', 'shenzhen', 'tokyo'] as const
const CELL_M = 100, MAGLEV_FLAT_M = 180
/** 同一段轨道上离得这么近的几条路并成一处 */
const MERGE_M = 12
const WALKED = new Set<RealRoad['class']>(['pedestrian', 'footway', 'cycleway'])
type Side = readonly [a: Flat, b: Flat, road: RealRoad]

/** 两条线段在 a—b 的几成处相交 */
function crossing(a: Flat, b: Flat, c: Flat, d: Flat): number | null {
  const ux = b.x - a.x, uz = b.z - a.z, vx = d.x - c.x, vz = d.z - c.z, turn = ux * vz - uz * vx
  if (Math.abs(turn) < 1e-9) return null
  const t = ((c.x - a.x) * vz - (c.z - a.z) * vx) / turn, s = ((c.x - a.x) * uz - (c.z - a.z) * ux) / turn
  return t >= 0 && t < 1 && s >= 0 && s < 1 ? t : null
}

/** 一段轨道的哪几截在水面上。隔 1 m 看一眼；挨着的两块水面并成一段 */
function watersOf(tracks: CityNetwork['tracks'], ponds: readonly (readonly Flat[])[]): [number, number, number][] {
  const boxes = ponds.map((ring) => { const xs = ring.map(({ x }) => x), zs = ring.map(({ z }) => z); return { ring, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) } })
  return tracks.flatMap(({ structure, points }, track) => {
    if (structure === 'underground') return []
    const out: [number, number, number][] = []
    let fromM = 0
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z), near = boxes.filter(({ x0, x1, z0, z1 }) => x1 >= Math.min(a.x, b.x) && x0 <= Math.max(a.x, b.x) && z1 >= Math.min(a.z, b.z) && z0 <= Math.max(a.z, b.z))
      for (let s = 0.5; near.length > 0 && s < longM; s++) {
        const p = { x: a.x + (b.x - a.x) * s / longM, z: a.z + (b.z - a.z) * s / longM }, m = Math.round(fromM + s), last = out.at(-1)
        if (!near.some(({ ring }) => isInside(p, ring))) continue
        if (last && m - last[2] <= 3) last[2] = m
        else out.push([track, m, m])
      }
      fromM += longM
    })
    return out.filter(([, from, to]) => to - from >= 2)
  })
}
function isInside(p: Flat, ring: readonly Flat[]): boolean {
  let isIn = false
  ring.forEach((a, i) => { const b = ring.at(i - 1); if (b && (a.z > p.z) !== (b.z > p.z) && p.x < (b.x - a.x) * (p.z - a.z) / (b.z - a.z) + a.x) isIn = !isIn })
  return isIn
}

export function riseOf(network: Pick<CityNetwork, 'hash' | 'lines' | 'routes' | 'tracks'>, fleets: unknown, roads: readonly RealRoad[], ponds: readonly (readonly Flat[])[], grades: Readonly<Record<string, number>> = {}): TrackRise {
  const grid = new Map<string, Side[]>(), cellsOf = (a: Flat, b: Flat): string[] => {
    const out: string[] = [], at = (v: number) => Math.floor(v / CELL_M)
    for (let i = at(Math.min(a.x, b.x)); i <= at(Math.max(a.x, b.x)); i++) for (let j = at(Math.min(a.z, b.z)); j <= at(Math.max(a.z, b.z)); j++) out.push(`${i},${j}`)
    return out
  }
  // 路自己在隧道里、桥上的不从轨道桥底下过；路堑上面的多半正是桥
  for (const road of roads) if (!road.tunnel) road.points.forEach((b, i) => { const a = road.points[i - 1]; if (a) for (const key of cellsOf(a, b)) { const list = grid.get(key), side: Side = [a, b, road]; if (list) list.push(side); else grid.set(key, [side]) } })
  const crossingsOf = ({ points }: Pick<CityNetwork['tracks'][number], 'points'>, track: number, isBridged: boolean): [number, number, RoadUnder][] => {
    const found: [number, RoadUnder][] = []
    let m = 0
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z)
      for (const [c, d, road] of new Set(cellsOf(a, b).flatMap((key) => grid.get(key) ?? []))) { const t = crossing(a, b, c, d); if (t !== null && (isBridged || !road.bridge)) found.push([m + t * longM, WALKED.has(road.class) ? 'walk' : 'car']) }
      m += longM
    })
    const kept: [number, RoadUnder][] = []
    for (const [atM, road] of found.sort((p, q) => p[0] - q[0])) { const last = kept.at(-1); if (last && last[1] === road && atM - last[0] < MERGE_M) continue; kept.push([atM, road]) }
    return kept.map(([atM, road]) => [track, Math.round(atM), road])
  }
  // 没写桥、只写了在上面一层的，也当成从路上过
  const under = network.tracks.flatMap((own, track) => (own.structure === 'elevated' || (own.structure === 'unknown' && Number(own.layerTag ?? 0) > 0) ? crossingsOf(own, track, false) : []))
  const cuts = network.tracks.flatMap((own, track) => (own.isCutting ? crossingsOf(own, track, true).map(([, atM]): [number, number] => [track, atM]) : []))
  const platforms = Object.fromEntries([...new Set(network.routes.map(({ line }) => line))].map((id) => {
    // 磁浮没有配车资料，站台照八节车的地铁放平
    const longest = id === 'maglev' ? MAGLEV_FLAT_M : Math.max(...network.routes.filter(({ line }) => line === id).map((route) => Number(cityFleetOf(fleets, route.id).lengthM?.value)))
    const { behindM, aheadM } = berthOf({ lengthM: longest, widthM: 3, isTyred: false })
    return [id, [behindM, aheadM] as const]
  }))
  return { schema: 'itrain.city-track-rise/1', network: network.hash, platforms, roads: under, waters: watersOf(network.tracks, ponds), ...(cuts.length > 0 && { cuts }), ...(Object.keys(grades).length > 0 && { grades }) }
}

/** 平桥两边各放宽 looseM；离轨道 reachM 以内的一截都要盖到，斜着过的路就盖得长一些；两座隔得不到 joinM 并成一座。轨面不低于路面 lowM 的盖了会碰车，不盖；低过 deepM 的本来就在洞里。一条路盖住超过 mostM 就是顺着轨道走，不是横过去，不盖。接在路口上的另一条只盖离路口 jointM 以内的一截，不然沿着站台走的小路会带出一大片。推定 */
const LID = { looseM: 1, reachM: 10, joinM: 5, nearM: 120, lowM: 4.4, deepM: 5.6, mostM: 160, jointM: 15 } as const
/** 正对着线上哪一处，离多远。两头照直延长 */
function footOn(line: readonly Flat[], p: Flat): { readonly m: number; readonly awayM: number } {
  let m = 0, best = { m: 0, awayM: Infinity }
  line.forEach((b, i) => {
    const a = line[i - 1]
    if (!a) return
    const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, free = ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / longM, alongM = Math.max(i === 1 ? -Infinity : 0, Math.min(i === line.length - 1 ? Infinity : longM, free)), awayM = Math.hypot(a.x + (b.x - a.x) * alongM / longM - p.x, a.z + (b.z - a.z) * alongM / longM - p.z)
    if (awayM < best.awayM) best = { m: m + alongM, awayM }
    m += longM
  })
  return best
}
/** 每段轨道在 m 处的轨面高，没有交路走的没有 */
type LowAt = (track: number, m: number) => number | undefined
export const lowOf = (network: Pick<CityNetwork, 'tracks' | 'routes'>, rise: TrackRise): LowAt => {
  const heights = createTrackHeights(network, rise), own = new Map(network.routes.flatMap(({ id, tracks }) => { const at = heights.along(id); return tracks.map((track) => [track, (m: number) => at(heights.startOf(id, track) + m)] as const) }))
  return (track, m) => own.get(track)?.(m)
}
/** 横路压在隧道顶上、坡又爬得早的地方，先只给这几座城算。别的城照旧 */
const TOPPED: readonly string[] = ['shanghai']
/** 轨面在路面下这么深才算在洞里，见 track-settle.ts 的 PORTAL_M */
const TOPPED_M = -5.39
/** 从路边再往外多远也要在洞里：人行道、轨道的地盘，加上 street-clear.ts 每 30 m 才量一次高低。不够远的话路仍会被断开 */
const BESIDE_M = 40
/** 地面上走汽车的路从隧道顶上过，轨面却已经爬得很浅：真实的坡在洞外。桥上、隧道里的路和只走人的不算 */
export function toppedOf({ tracks, routes }: Pick<CityNetwork, 'tracks' | 'routes'>, roads: readonly RealRoad[], lowAt: LowAt): [number, number][] {
  const sides = roads.flatMap((road): Side[] => (road.tunnel || road.bridge || WALKED.has(road.class) ? [] : road.points.flatMap((b, i): Side[] => { const a = road.points[i - 1]; return a ? [[a, b, road]] : [] })))
  const longOf = tracks.map(({ points }) => { const path = pathPoints(points); return path.reduce((m, b, i) => { const a = path[i - 1]; return a ? m + Math.hypot(b.x - a.x, b.z - a.z) : m }, 0) })
  /** 出了这一段的头尾，就落到前后接着的那几段上 */
  const placed = (track: number, m: number): [number, number][] => {
    const by = m < 0 ? -1 : m > (longOf[track] ?? 0) ? 1 : 0
    if (by === 0) return [[track, Math.round(m)]]
    const next = new Set(routes.flatMap(({ tracks: own }) => own.flatMap((each, i) => (each === track ? own.slice(Math.max(0, i + by), i + by + 1) : []))))
    return [[track, by < 0 ? 0 : Math.round(longOf[track] ?? 0)], ...[...next].map((own): [number, number] => { const longM = longOf[own] ?? 0; return [own, Math.round(Math.max(0, Math.min(longM, by < 0 ? longM + m : m - (longOf[track] ?? 0))))] })]
  }
  const found = tracks.flatMap(({ structure, points }, track) => {
    const out: [number, number][] = []
    if (structure !== 'underground') return out
    let fromM = 0
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z)
      for (const [c, d, road] of sides) {
        if (Math.max(c.x, d.x) < Math.min(a.x, b.x) || Math.min(c.x, d.x) > Math.max(a.x, b.x) || Math.max(c.z, d.z) < Math.min(a.z, b.z) || Math.min(c.z, d.z) > Math.max(a.z, b.z)) continue
        const t = crossing(a, b, c, d), m = t === null ? 0 : fromM + longM * t
        if (t === null) continue
        const own = [-1, 0, 1].flatMap((k) => placed(track, m + k * (road.widthM / 2 + BESIDE_M)))
        if (own.some(([on, at]) => (lowAt(on, at) ?? -Infinity) > TOPPED_M)) out.push(...own)
      }
      fromM += longM
    })
    return out
  })
  return [...new Map(found.map((own) => [own.join(), own] as const)).values()].sort((p, q) => p[0] - q[0] || p[1] - q[1])
}
/** 伸到洞外的那几点要是把哪座站压低了，那几条交路就不往洞外伸：站台高低先定，路断着也不动站 */
export function keepStops(network: Pick<CityNetwork, 'tracks' | 'routes'>, rise: TrackRise, topped: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const was = createTrackHeights(network, rise), now = createTrackHeights(network, { ...rise, topped })
  const moved = new Set(network.routes.filter(({ id, stops }) => stops.some(({ m }) => Math.abs(now.along(id)(m) - was.along(id)(m)) > 0.005)).flatMap(({ tracks }) => tracks))
  return topped.filter(([track]) => network.tracks[track]?.structure === 'underground' || !moved.has(track))
}
/** 路堑中间写着隧道的短短一段，轨面和路堑一样浅，不盖顶就画成了敞口的槽，上面的街也断了。整段盖上 */
export function shortTunnels({ tracks, routes }: Pick<CityNetwork, 'tracks' | 'routes'>, lowAt: LowAt): [number, number, number][] {
  const between = new Set(routes.flatMap(({ tracks: own }) => own.filter((track, i) => tracks[track]?.structure === 'underground' && [own[i - 1], own[i + 1]].every((next) => next !== undefined && tracks[next]?.isCutting))))
  return [...between].flatMap((track): [number, number, number][] => {
    const longM = Math.ceil(milesOf(pathPoints(tracks[track]?.points ?? [])).at(-1) ?? 0), low = Array.from({ length: longM + 1 }, (_, m) => m).filter((m) => { const y = lowAt(track, m); return y !== undefined && y <= -LID.lowM && y >= -LID.deepM }), [first] = low, last = low.at(-1)
    // 当中埋深了的已经是洞，只有整段都浅的才盖
    return first !== undefined && last !== undefined && low.length > longM * 0.9 ? [[track, first, last]] : []
  })
}
/** 路堑上面的横路连同人行道，从上往下看盖住轨道的哪一截。一条路底下并排的几股都盖 */
export function lidsOf({ tracks }: Pick<CityNetwork, 'tracks'>, cuts: readonly (readonly [track: number, atM: number])[], ways: readonly Way[], lowAt: LowAt, covers: readonly (readonly [track: number, fromM: number, toM: number])[] = []): [number, number, number][] {
  const isLow = (track: number, m: number): boolean => { const y = lowAt(track, m); return y !== undefined && y <= -LID.lowM && y >= -LID.deepM }
  const lines = tracks.flatMap(({ points }, track) => { const line = pathPoints(points); return lowAt(track, 0) === undefined ? [] : [{ track, line, longM: milesOf(line).at(-1) ?? 0 }] })
  const found = cuts.flatMap(([track, atM]): [number, number, number][] => {
    if (!isLow(track, atM)) return []
    const line = pathPoints(tracks[track]?.points ?? []), at = spotOn({ points: line, at: milesOf(line) }, atM), c = Math.cos(at.turnRad), s = Math.sin(at.turnRad)
    const local = ({ x, z }: Flat) => ({ alongM: (x - at.x) * c + (z - at.z) * s, asideM: (z - at.z) * c - (x - at.x) * s })
    const over = ways.filter((way) => way.points.some((b, i) => { const a = way.points[i - 1]; if (!a) return false; const p = local(a), q = local(b); return p.asideM > 0 !== q.asideM > 0 && Math.abs(p.alongM + (q.alongM - p.alongM) * p.asideM / (p.asideM - q.asideM)) < MERGE_M })), joints = new Set(over.flatMap(({ ends }) => ends.filter((end) => end >= 0)))
    // 路口正好落在桥上的，接着的那一条也要盖到
    const next = ways.filter((way) => !over.includes(way) && way.ends.some((end, i) => { const tip = way.points.at(-i); return end >= 0 && joints.has(end) && tip !== undefined && footOn(line, tip).awayM < LID.reachM }))
    const near = lines.filter((own) => own.track === track || own.line.some((b, i) => { const a = own.line[i - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a.x + dx * t - at.x, a.z + dz * t - at.z) < LID.nearM }))
    return [...over, ...next].flatMap((way, i) => {
      const tips = i < over.length ? [] : way.ends.flatMap((end, k) => { const tip = way.points.at(-k); return end >= 0 && joints.has(end) && tip ? [tip] : [] })
      const road = { points: way.points, at: milesOf(way.points) }, edges: Flat[] = []
      for (let m = 0; m <= (road.at.at(-1) ?? 0); m += 0.5) for (const off of [-way.halfM - Math.max(way.walkL, way.gapL) - LID.looseM, way.halfM + way.walkR + LID.looseM]) { const p = spotOn(road, m, off); if (Math.hypot(p.x - at.x, p.z - at.z) <= LID.nearM && (tips.length === 0 || tips.some((tip) => Math.hypot(p.x - tip.x, p.z - tip.z) <= LID.jointM + way.halfM))) edges.push(p) }
      return near.flatMap((own): [number, number, number][] => {
        // 路边可能落在这一段轨道的头外面，先按延长线量全，再截到这一段里够低的地方
        const alongs = edges.flatMap((p) => { const foot = footOn(own.line, p); return foot.awayM <= LID.reachM ? [foot.m] : [] }), fromM = Math.max(0, Math.floor(Math.min(...alongs))), toM = Math.min(Math.ceil(own.longM), Math.ceil(Math.max(...alongs)))
        const low = Array.from({ length: Math.max(0, toM - fromM + 1) }, (_, i) => fromM + i).filter((m) => isLow(own.track, m)), first = low[0], last = low.at(-1)
        return first !== undefined && last !== undefined && last > first && last - first <= LID.mostM ? [[own.track, first, last]] : []
      })
    })
  })
  return [...found, ...covers].sort((a, b) => a[0] - b[0] || a[1] - b[1]).reduce<[number, number, number][]>((out, own) => { const last = out.at(-1); if (last && last[0] === own[0] && own[1] - last[2] < LID.joinM) last[2] = Math.max(last[2], own[2]); else out.push([...own]); return out }, [])
}

interface Held { readonly sources: Readonly<Record<string, unknown>>; readonly held: readonly { readonly ways: readonly number[]; readonly heightM: number }[] }
/** 两份公开资料说法相反、先不抬的几段，手写在 source/supplements/track-held.json。目前只有上海有 */
function heldOf(city: string, { tracks }: CityNetwork): { readonly sources: Held['sources']; readonly held: [number, number][] } {
  const file = cityUrl(city, 'source/supplements/track-held.json')
  if (!existsSync(file)) return { sources: {}, held: [] }
  const { sources, held } = JSON.parse(readFileSync(file, 'utf8')) as Held // 每个路径编号都要在线网里找得到，下一行核对
  return { sources, held: held.flatMap(({ ways, heightM }) => ways.map((way): [number, number] => { const track = tracks.findIndex((own) => own.way === way); if (track < 0) throw new Error(`${city} 线网里没有路径 ${way}`); return [track, heightM] })) }
}

interface Dip { readonly name: string; readonly ways: readonly number[]; readonly at: readonly [x: number, z: number]; readonly lowM: number; readonly usualM: number; readonly speedKmh: number; readonly sagMs2: number; readonly crestMs2: number }
/** 压低的一截：离最低处 awayM 的地方轨面多高。先凹后凸两段抛物线接起来，中间没有折角；toM 以外就是平常的高度 */
export function dipOf({ lowM, usualM, speedKmh, sagMs2, crestMs2 }: Pick<Dip, 'lowM' | 'usualM' | 'speedKmh' | 'sagMs2' | 'crestMs2'>): { readonly toM: number; readonly most: number; readonly at: (awayM: number) => number } {
  const speedMs = speedKmh / 3.6, sag = sagMs2 / speedMs ** 2, crest = crestMs2 / speedMs ** 2, sagM = Math.sqrt(2 * (usualM - lowM) / (sag + sag * sag / crest)), toM = sagM * (1 + sag / crest)
  return { toM, most: sag * sagM, at: (awayM) => { const m = Math.abs(awayM); return m >= toM ? usualM : m <= sagM ? lowM + sag * m * m / 2 : usualM - crest * (toM - m) ** 2 / 2 } }
}
/** 从公路桥底下过、要压低轨面的地方，手写在 source/supplements/track-dips.json。目前只有上海有 */
export function dipsOf(city: string, { tracks }: Pick<CityNetwork, 'tracks'>): { readonly sources: Held['sources']; readonly spans: [track: number, line: [atM: number, heightM: number][]][] } {
  const file = cityUrl(city, 'source/supplements/track-dips.json'), EVERY_M = 12.5
  if (!existsSync(file)) return { sources: {}, spans: [] }
  const { sources, dips } = JSON.parse(readFileSync(file, 'utf8')) as { readonly sources: Held['sources']; readonly dips: readonly Dip[] } // 数和来源由 track-dips.test.ts 查
  return { sources, spans: dips.flatMap((dip) => dip.ways.map((way): [number, [number, number][]] => {
    const track = tracks.findIndex((own) => own.way === way), { m, awayM } = footOn(pathPoints(tracks[track]?.points ?? []), { x: dip.at[0], z: dip.at[1] }), own = dipOf(dip), count = Math.ceil(own.toM / EVERY_M)
    if (track < 0 || awayM > 20) throw new Error(`${city} ${dip.name}：线网里没有路径 ${way}，或者离得太远`)
    return [track, Array.from({ length: count * 2 + 1 }, (_, i): [number, number] => { const by = own.toM * (i / count - 1); return [Math.round((m + by) * 10) / 10, Math.round(own.at(by) * 1000) / 1000] })]
  })) }
}

/** 有轨电车和路平交的地方。轨面离路面不到 LEVEL_M、横着过、路不是桥才算。现场什么样子没有查到，全部推定 */
const LEVEL_M = 1.5
/** 上海那一份配车写法不同，没有这一项 */
const isTram = (raw: unknown, route: string): boolean => { const { fleets, routes } = raw as { readonly fleets?: Readonly<Record<string, { readonly type?: { readonly value?: unknown } }>>; readonly routes?: Readonly<Record<string, string>> }; return fleets?.[routes?.[route] ?? '']?.type?.value === 'LRV' }
export function gatesOf({ tracks, routes }: Pick<CityNetwork, 'tracks' | 'routes'>, fleets: unknown, ways: readonly Way[], bridged: ReadonlySet<number>, lowAt: LowAt): [number, number, number, number, number][] {
  const trams = new Set(routes.filter(({ id }) => isTram(fleets, id)).flatMap(({ tracks: own }) => own)), out: [number, number, number, number, number][] = []
  for (const track of trams) {
    let m = 0
    pathPoints(tracks[track]?.points ?? []).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z)
      for (const way of ways) if (!bridged.has(way.id)) way.points.forEach((d, k) => {
        const c = way.points[k - 1], t = c ? crossing(a, b, c, d) : null
        if (!c || t === null || Math.abs((b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x)) < 0.7 * longM * Math.hypot(d.x - c.x, d.z - c.z) || Math.abs(lowAt(track, m + t * longM) ?? Infinity) > LEVEL_M) return
        const vx = d.x - c.x, vz = d.z - c.z, skew = (vx * (b.x - a.x) + vz * (b.z - a.z)) / (vz * (b.x - a.x) - vx * (b.z - a.z))
        out.push([track, Math.round((m + t * longM) * 10) / 10, Math.round(way.halfM * 10) / 10, Math.round(Math.max(way.walkL, way.walkR) * 10) / 10, Math.round(skew * 100) / 100 || 0])
      })
      m += longM
    })
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1])
}
interface Graded { readonly sources: Readonly<Record<string, unknown>>; readonly lines: Readonly<Record<string, { readonly value: number; readonly source: string }>> }
/** 查到了最大坡度的线，手写在 source/supplements/track-grades.json */
export function gradesOf(city: string): Graded {
  const file = cityUrl(city, 'source/supplements/track-grades.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Graded : { sources: {}, lines: {} } // 数和来源由 track-rise.test.ts 查
}

export function riseText(city: string): string {
  const json = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8')), problems: string[] = []
  const tiles = decodeAll(readStreetFiles(fileURLToPath(cityUrl(city, 'streets'))), problems)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  const network = json('network') as CityNetwork, spanned = spanSourceOf(city), dipped = dipsOf(city, network), spans = [...(spanned ? spansOf(spanned.bridges, network.tracks) : []), ...dipped.spans], { sources, held } = heldOf(city, network), graded = gradesOf(city), allRoads = [...new Map(tiles.flatMap(({ roads }) => roads.map((road) => [road.id, road] as const))).values()], { schema, ...plain } = riseOf(network, json('metro-fleets'), allRoads, tiles.flatMap(({ areas }) => areas.flatMap(({ kind, ring }) => (kind === 'water' ? [ring] : []))), Object.fromEntries(Object.entries(graded.lines).map(([line, { value }]) => [line, value])))
  const levelled = levelSourceOf(city), levels: Levels = levelled ? levelsOf(levelled, network, createTrackHeights(network, { schema, ...plain, held, spans }), (line) => (graded.lines[line]?.value ?? GRADE * 1000) / 1000) : []
  const before = { schema, ...plain, held, spans, levels }, topped = TOPPED.includes(city) ? keepStops(network, before, toppedOf(network, allRoads, lowOf(network, before))) : [], rise = { ...plain, ...(topped.length > 0 && { topped }) }
  // 场线照画出来的高低，所以等正线的高低全定了再算
  const yards = levels.length > 0 ? yardsOf(network, createTrackHeights(network, { ...before, ...rise }), tiles) : []
  const fleets = json('metro-fleets'), hasTram = network.routes.some(({ id }) => isTram(fleets, id)), wanted = overSource(city), isDressed = rise.cuts !== undefined || hasTram || wanted !== null, style = cityUrl(city, 'street-style.json')
  // 路画多宽跟着这座城的街道样子走
  if (isDressed) dressCity(existsSync(style) ? JSON.parse(readFileSync(style, 'utf8')) as StreetStyle : null) // 格式由 street-style.test.ts 查
  const [kind] = isDressed ? createStreetScenes(JSON.parse(readFileSync(cityUrl('shanghai', 'network.json'), 'utf8')) as CityNetwork).kinds : [] // 只借一种街景占位，宽窄不看它
  const ways = kind ? waysOfTiles(tiles, () => kind) : [], lowAt = kind ? lowOf(network, { schema, ...rise, held, spans, levels }) : () => undefined
  const bridged = new Set(tiles.flatMap(({ roads }) => roads.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id)))
  const lids = rise.cuts ? lidsOf(network, rise.cuts, ways, lowAt, shortTunnels(network, lowAt)) : [], gates = hasTram ? gatesOf(network, fleets, ways, bridged, lowAt) : []
  const overs = wanted ? overLines(network, { schema, ...rise, held, spans, levels }, json('metro-power'), ways, bridged, wanted.roads) : []
  // 桥上定死的高低，两头照坡度上限接不过来就停下，不悄悄压低
  const gapM = spanned ? spanGapM(spanned.bridges, network, { schema, ...rise, held, spans, levels }) : 0
  if (gapM >= SPAN_GAP_M) throw new Error(`${city} 过江大桥上的股道比资料差 ${gapM.toFixed(1)} m：两头照坡度上限接不过来，先查洞口和线网`)
  if (isDressed) dressCity(null)
  const head = {
    schema, version: '1.0.0',
    note: `轨道画多高用的两样，全部是推定，不是实测。platforms 是每条线的站台从停车点往后、往前多少米，这一段轨道放平。roads 是轨道桥底下真有路的地方：[线网包 tracks 的下标, 离这段轨道起点多少米, car 走汽车或 walk 只走人和自行车]，那里抬到够净高。waters 是露天轨道跨过的水面：[tracks 的下标, 从多少米, 到多少米]，贴着地的一段画成小桥。${rise.cuts ? 'cuts 是路堑上面有横路的地方：[tracks 的下标, 离这段轨道起点多少米]。lids 是那里的平桥盖住的一截：[tracks 的下标, 从多少米, 到多少米]，宽窄照画出来的路和人行道；路堑中间的短隧道整段盖上。' : ''}${topped.length > 0 ? 'topped 是横路压在隧道顶上、离洞口又近的地方：[tracks 的下标, 离这段轨道起点多少米]。横路在地面、轨道在隧道里照地图；那里轨面低 5.4 m、坡脚挪到洞外多远都是推定。' : ''}${gates.length > 0 ? 'gates 是有轨电车的平交道口：[tracks 的下标, 离这段轨道起点多少米, 车行道半宽, 人行道宽, 路往右走 1 m 沿轨道往前几米]。' : ''}${overs.length > 0 ? 'overs 是贴地的轨道上面抬起来过去的路：[由哪几条路连成, 桥面中线]，中线每五个数一点，都是和上一点的差：x、z、桥面高、半宽（0.1 m）、车道数（总是 0，路面另画）。哪条路在上面过照资料，高度和坡是推定。' : ''}${rise.grades ? 'grades 是查到的各线最大坡度，‰，画面最陡 40‰；没列的线照推定的 30‰。逐条依据见 source/supplements/track-grades.json。' : ''}${held.length > 0 ? 'held 是地图写高架、另一份公开资料写地面线的短桥：[tracks 的下标, 轨面高 m]，先不抬，依据见 source/supplements/track-held.json。' : ''}${dipped.spans.length > 0 ? 'spans 是从公路桥底下过、轨面压低的一截：[tracks 的下标, [[离起点多少米, 轨面高 m], …]]，由 source/supplements/track-dips.json 按位置算出。' : spans.length > 0 ? 'spans 是过江大桥上的股道：[tracks 的下标, [[离起点多少米, 轨面高 m], …]]，由 source/supplements/river-bridges.json 按位置算出。' : ''}${levels.length > 0 ? 'levels 是正线和正线上下错开的几处，格式同 spans：谁在上面照地图层号，高多少、坡多陡是推定，由 source/supplements/track-levels.json 算出。' : ''}${yards.length > 0 ? 'yards 是挨着正线走的场线，近处的栏板、围栏、支柱照着让开：一股股折线，每三个数一点，x、z、轨面高，分米；线是 streets/ 里的股道，高低是推定。' : ''}`,
    // 两份资料都有 design 这一条，留本工具自己的
    sources: { ...spanned?.sources, design: { title: '本项目推定', publisher: '本项目', url: 'tools/city-rise.ts', date: '2026-12-25', accessed: '2026-12-25', scope: '由 metro-fleets.json 的车长、network.json 的轨道和 streets/ 的道路算出', licence: 'ODbL 1.0，© OpenStreetMap contributors', level: 'inferred' }, ...sources, ...dipped.sources, ...graded.sources, ...levelled?.sources, ...wanted?.sources },
  }
  return `{\n${Object.entries({ ...head, ...rise, ...(lids.length > 0 && { lids }), ...(gates.length > 0 && { gates }), ...(overs.length > 0 && { overs }), ...(held.length > 0 && { held }), ...(spans.length > 0 && { spans }), ...(levels.length > 0 && { levels }), ...(yards.length > 0 && { yards }) }).map(([key, value]) => `${JSON.stringify(key)}:${key === 'roads' || key === 'waters' || key === 'cuts' || key === 'topped' || key === 'lids' || key === 'gates' || key === 'overs' || key === 'spans' || key === 'levels' || key === 'yards' ? `[\n${(value as readonly unknown[]).map((own) => JSON.stringify(own)).join(',\n')}\n]` : JSON.stringify(value)}`).join(',\n')}\n}\n`
}
/** 还没做的城没有这一份，照原来的画法 */
export const readRise = (city: string): TrackRise | undefined => (hasRise(city) ? JSON.parse(readFileSync(cityUrl(city, 'track-rise.json'), 'utf8')) as TrackRise : undefined) // 格式由 track-rise.test.ts 查
export const hasRise = (city: string): boolean => existsSync(cityUrl(city, 'track-rise.json'))

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const city of process.argv.length > 2 ? process.argv.slice(2) : RISE_CITIES) {
  const text = riseText(city)
  writeFileSync(cityUrl(city, 'track-rise.json'), text)
  console.log(`${city} ${Buffer.byteLength(text)} 字节`)
}
