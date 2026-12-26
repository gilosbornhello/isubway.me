// 外城轨道高低要用的两样：每条线站台多长，哪座桥底下真有路。写进 data/<城市>/track-rise.json，用在 src/world/city-heights.ts。
// 用法：node --import tsx tools/city-rise.ts [城市 …]。写完再跑 city-build，清单里的哈希才对。data:check 会重算比对。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cityFleetOf, type CityNetwork } from '../src/line/city-pack.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import type { Flat, RealRoad } from '../src/line/street-tiles.ts'
import type { RoadUnder, TrackRise } from '../src/line/track-rise.ts'
import { berthOf } from '../src/world/exterior-path.ts'
import { cityUrl } from './city-network.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'

export const RISE_CITIES = ['beijing', 'guangzhou', 'shanghai', 'shenzhen', 'tokyo'] as const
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

export function riseOf(network: Pick<CityNetwork, 'hash' | 'lines' | 'routes' | 'tracks'>, fleets: unknown, roads: readonly RealRoad[], ponds: readonly (readonly Flat[])[]): TrackRise {
  const grid = new Map<string, Side[]>(), cellsOf = (a: Flat, b: Flat): string[] => {
    const out: string[] = [], at = (v: number) => Math.floor(v / CELL_M)
    for (let i = at(Math.min(a.x, b.x)); i <= at(Math.max(a.x, b.x)); i++) for (let j = at(Math.min(a.z, b.z)); j <= at(Math.max(a.z, b.z)); j++) out.push(`${i},${j}`)
    return out
  }
  // 路自己在隧道里、桥上的不从轨道桥底下过
  for (const road of roads) if (!road.tunnel && !road.bridge) road.points.forEach((b, i) => { const a = road.points[i - 1]; if (a) for (const key of cellsOf(a, b)) { const list = grid.get(key), side: Side = [a, b, road]; if (list) list.push(side); else grid.set(key, [side]) } })
  const under = network.tracks.flatMap(({ structure, layerTag, points }, track): [number, number, RoadUnder][] => {
    // 没写桥、只写了在上面一层的，也当成从路上过
    if (structure !== 'elevated' && !(structure === 'unknown' && Number(layerTag ?? 0) > 0)) return []
    const found: [number, RoadUnder][] = []
    let m = 0
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z)
      for (const [c, d, road] of new Set(cellsOf(a, b).flatMap((key) => grid.get(key) ?? []))) { const t = crossing(a, b, c, d); if (t !== null) found.push([m + t * longM, WALKED.has(road.class) ? 'walk' : 'car']) }
      m += longM
    })
    const kept: [number, RoadUnder][] = []
    for (const [atM, road] of found.sort((p, q) => p[0] - q[0])) { const last = kept.at(-1); if (last && last[1] === road && atM - last[0] < MERGE_M) continue; kept.push([atM, road]) }
    return kept.map(([atM, road]) => [track, Math.round(atM), road])
  })
  const platforms = Object.fromEntries([...new Set(network.routes.map(({ line }) => line))].map((id) => {
    // 磁浮没有配车资料，站台照八节车的地铁放平
    const longest = id === 'maglev' ? MAGLEV_FLAT_M : Math.max(...network.routes.filter(({ line }) => line === id).map((route) => Number(cityFleetOf(fleets, route.id).lengthM?.value)))
    const { behindM, aheadM } = berthOf({ lengthM: longest, widthM: 3, isTyred: false })
    return [id, [behindM, aheadM] as const]
  }))
  return { schema: 'itrain.city-track-rise/1', network: network.hash, platforms, roads: under, waters: watersOf(network.tracks, ponds) }
}

interface Held { readonly sources: Readonly<Record<string, unknown>>; readonly held: readonly { readonly ways: readonly number[]; readonly heightM: number }[] }
/** 两份公开资料说法相反、先不抬的几段，手写在 source/supplements/track-held.json。目前只有上海有 */
function heldOf(city: string, { tracks }: CityNetwork): { readonly sources: Held['sources']; readonly held: [number, number][] } {
  const file = cityUrl(city, 'source/supplements/track-held.json')
  if (!existsSync(file)) return { sources: {}, held: [] }
  const { sources, held } = JSON.parse(readFileSync(file, 'utf8')) as Held // 每个路径编号都要在线网里找得到，下一行核对
  return { sources, held: held.flatMap(({ ways, heightM }) => ways.map((way): [number, number] => { const track = tracks.findIndex((own) => own.way === way); if (track < 0) throw new Error(`${city} 线网里没有路径 ${way}`); return [track, heightM] })) }
}

export function riseText(city: string): string {
  const json = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8')), problems: string[] = []
  const tiles = decodeAll(readStreetFiles(fileURLToPath(cityUrl(city, 'streets'))), problems)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  const network = json('network') as CityNetwork, { sources, held } = heldOf(city, network), { schema, ...rise } = riseOf(network, json('metro-fleets'), [...new Map(tiles.flatMap(({ roads }) => roads.map((road) => [road.id, road] as const))).values()], tiles.flatMap(({ areas }) => areas.flatMap(({ kind, ring }) => (kind === 'water' ? [ring] : []))))
  const head = {
    schema, version: '1.0.0',
    note: `轨道画多高用的两样，全部是推定，不是实测。platforms 是每条线的站台从停车点往后、往前多少米，这一段轨道放平。roads 是轨道桥底下真有路的地方：[线网包 tracks 的下标, 离这段轨道起点多少米, car 走汽车或 walk 只走人和自行车]，那里抬到够净高。waters 是露天轨道跨过的水面：[tracks 的下标, 从多少米, 到多少米]，贴着地的一段画成小桥。${held.length > 0 ? 'held 是地图写高架、另一份公开资料写地面线的短桥：[tracks 的下标, 轨面高 m]，先不抬，依据见 source/supplements/track-held.json。' : ''}`,
    sources: { design: { title: '本项目推定', publisher: '本项目', url: 'tools/city-rise.ts', date: '2026-12-25', accessed: '2026-12-25', scope: '由 metro-fleets.json 的车长、network.json 的轨道和 streets/ 的道路算出', licence: 'ODbL 1.0，© OpenStreetMap contributors', level: 'inferred' }, ...sources },
  }
  return `{\n${Object.entries({ ...head, ...rise, ...(held.length > 0 && { held }) }).map(([key, value]) => `${JSON.stringify(key)}:${key === 'roads' || key === 'waters' ? `[\n${(value as readonly unknown[]).map((own) => JSON.stringify(own)).join(',\n')}\n]` : JSON.stringify(value)}`).join(',\n')}\n}\n`
}
/** 还没做的城没有这一份，照原来的画法 */
export const readRise = (city: string): TrackRise | undefined => (hasRise(city) ? JSON.parse(readFileSync(cityUrl(city, 'track-rise.json'), 'utf8')) as TrackRise : undefined) // 格式由 track-rise.test.ts 查
export const hasRise = (city: string): boolean => existsSync(cityUrl(city, 'track-rise.json'))

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const city of process.argv.length > 2 ? process.argv.slice(2) : RISE_CITIES) {
  const text = riseText(city)
  writeFileSync(cityUrl(city, 'track-rise.json'), text)
  console.log(`${city} ${Buffer.byteLength(text)} 字节`)
}
