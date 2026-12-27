// 用法：node --import tsx tools/city-map-caps.ts <城市> <地图包.osm.pbf> <写到哪里.json>
// 线网不是从 OpenStreetMap 来的城市，地图轨道的编号对不上。这里把地图上的轨道按位置投到我们的中线上，写成 caps 里带 atM 的区段。
// 只写一份待收进 pack.json 的 JSON，不改仓库。不联网。
import { writeFileSync } from 'node:fs'
import type { CityCap, CityNetwork, CityPack } from '../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { readCity } from './city-packs.ts'
import { readPbf, type OsmPack, type OsmWay } from './street-pbf.ts'

/** 横向最多差这么多米，方向最多差这么多度，才算同一股道 */
const NEAR_M = 4, SAME_COS = Math.cos(20 * Math.PI / 180), STEP_M = 5
/** 中间断开不到这么长、两边写的一样，就连起来；比 LEAST_M 还短的多半是道岔上量错的，不要 */
const BRIDGE_M = 40, LEAST_M = 15, CELL_M = 50
/** 到这么快就不比车速上限低了，写了也没有用 */
const USELESS_MPH = 55

/** 车次在地图上的写法。同一个 ref 有几条支线的不用分：不在我们中线 4 米以内的自然套不上 */
const REFS: Readonly<Record<string, RegExp>> = { af: /^A$/, fx: /^<F>$/, '6x': /^<6>$/, '7x': /^<7>$/, gs: /^S$/, fs: /^S$/, h: /^S$/, si: /^SIR$/ }
/** 这个车次在地图关系里的线号 */
export const refOf = (line: string): RegExp => REFS[line] ?? new RegExp(`^${line.toUpperCase()}$`)

interface Piece { readonly x: number; readonly z: number; readonly dx: number; readonly dz: number; readonly longM: number; readonly mph: number | null; readonly bare: boolean }

/** 地图写的英里每小时。没带单位的分不清是公里还是英里，不用 */
export function mphOf(tags: Readonly<Record<string, string>>, isForward: boolean): number | null {
  const said = /^([1-9]\d*) mph$/.exec(tags[`maxspeed:${isForward ? 'forward' : 'backward'}`] ?? tags['maxspeed'] ?? '')?.[1]
  return said === undefined ? null : Number(said)
}
const isBare = (tags: Readonly<Record<string, string>>): boolean => /^\d+$/.test(tags['maxspeed'] ?? '')

/** 关系里的轨道按行车先后排，看它和下一段接在哪一头，就知道是顺着画的方向开还是倒着开 */
export function directionsOf(ways: readonly Pick<OsmWay, 'refs' | 'tags'>[]): (boolean | null)[] {
  const touches = (node: number | undefined, way: Pick<OsmWay, 'refs'> | undefined): boolean => node !== undefined && way !== undefined && (way.refs[0] === node || way.refs.at(-1) === node)
  return ways.map((way, i) => {
    const [first, last] = [way.refs[0], way.refs.at(-1)], next = ways[i + 1], before = ways[i - 1]
    if (touches(last, next) !== touches(first, next)) return touches(last, next)
    if (touches(first, before) !== touches(last, before)) return touches(first, before)
    return way.tags['oneway'] === 'yes' ? true : null
  })
}

/** 每段里程写的是多少，合成一段一段。小的断口连上，太短的不要 */
export function spansOf(cells: readonly (number | null)[]): Map<number, [number, number][]> {
  const runs: { mph: number; fromM: number; toM: number }[] = []
  cells.forEach((mph, i) => {
    if (mph === null) return
    const last = runs.at(-1), fromM = i * STEP_M
    if (last && last.mph === mph && fromM - last.toM <= BRIDGE_M) last.toM = fromM + STEP_M
    else runs.push({ mph, fromM, toM: fromM + STEP_M })
  })
  const by = new Map<number, [number, number][]>()
  for (const { mph, fromM, toM } of runs) if (toM - fromM >= LEAST_M) by.set(mph, [...(by.get(mph) ?? []), [fromM, toM]])
  return by
}

function piecesOf(pack: OsmPack, wanted: RegExp, toLocal: (at: { lat: number; lon: number }) => { x: number; z: number }): Map<string, Piece[]> {
  const ways = new Map(pack.ways.map((way) => [way.id, way])), grid = new Map<string, Piece[]>(), seen = new Set<string>()
  for (const { tags, members } of pack.relations) {
    if (!wanted.test(tags['ref'] ?? '')) continue
    const own = members.flatMap(({ type, ref, role }) => { const way = type === 'way' && !role.startsWith('platform') ? ways.get(ref) : undefined; return way ? [way] : [] }), directions = directionsOf(own)
    own.forEach((way, i) => {
      const isForward = directions[i]
      if (isForward === null || isForward === undefined || seen.has(`${way.id}${isForward}`)) return
      seen.add(`${way.id}${isForward}`)
      const points = way.refs.flatMap((ref) => { const at = pack.at(ref); return at ? [toLocal(at)] : [] }), mph = mphOf(way.tags, isForward), bare = mph === null && isBare(way.tags)
      if (!isForward) points.reverse()
      points.forEach((b, k) => {
        const a = points[k - 1], longM = a ? Math.hypot(b.x - a.x, b.z - a.z) : 0
        if (!a || longM < 0.01) return
        const piece: Piece = { x: a.x, z: a.z, dx: (b.x - a.x) / longM, dz: (b.z - a.z) / longM, longM, mph, bare }, cells = new Set<string>()
        for (let s = 0; s <= longM + CELL_M; s += CELL_M / 2) { const at = Math.min(s, longM); cells.add(`${Math.floor((a.x + piece.dx * at) / CELL_M)},${Math.floor((a.z + piece.dz * at) / CELL_M)}`) }
        for (const cell of cells) { const list = grid.get(cell); if (list) list.push(piece); else grid.set(cell, [piece]) }
      })
    })
  }
  return grid
}

function mapCaps(city: string, file: string): Record<string, CityCap[]> {
  const pack = readCity(city, 'pack') as CityPack, network = readCity(city, 'network') as CityNetwork, routes = createShanghaiRoutes(network), { origin } = network
  // 和 tools/city-network.ts 的比例一样
  const metres = pack.origin.metresPerDegree ?? { lat: 110_900, lon: 111_320 * Math.cos(origin.lat * Math.PI / 180) }, toLocal = ({ lat, lon }: { lat: number; lon: number }) => ({ x: (lon - origin.lon) * metres.lon, z: -(lat - origin.lat) * metres.lat })
  const osm = readPbf(file, { node: () => false, way: () => false, relation: (tags) => tags['route'] === 'subway' }, { south: origin.lat - 1, north: origin.lat + 1, west: origin.lon - 1, east: origin.lon + 1 })
  const caps: Record<string, CityCap[]> = {}
  for (const { id: route, line, lengthM } of network.routes) {
    const grid = piecesOf(osm, refOf(line), toLocal), own = routes.route(route), order = pack.lines[line]?.stationOrder.value ?? [], isAlong = network.routes.find((other) => other.line === line)?.id === route
    const cells: (number | null)[] = [], offs: number[] = []
    let bare = 0
    for (let m = STEP_M / 2; m < lengthM; m += STEP_M) {
      const a = own.poseAt(Math.max(0, m - 5)), b = own.poseAt(Math.min(lengthM, m + 5)), here = own.poseAt(m), longM = Math.hypot(b.x - a.x, b.z - a.z), dx = (b.x - a.x) / longM, dz = (b.z - a.z) / longM
      let best: { offM: number; piece: Piece } | null = null
      const [cx, cz] = [Math.floor(here.x / CELL_M), Math.floor(here.z / CELL_M)]
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const piece of grid.get(`${cx + i},${cz + k}`) ?? []) {
        if (piece.dx * dx + piece.dz * dz < SAME_COS) continue
        const s = Math.min(piece.longM, Math.max(0, (here.x - piece.x) * piece.dx + (here.z - piece.z) * piece.dz)), offM = Math.hypot(piece.x + piece.dx * s - here.x, piece.z + piece.dz * s - here.z)
        if (offM <= NEAR_M && (best === null || offM < best.offM)) best = { offM, piece }
      }
      if (best) offs.push(best.offM)
      if (best?.piece.bare) bare += STEP_M
      cells.push(best && best.piece.mph !== null && best.piece.mph < USELESS_MPH ? best.piece.mph : null)
    }
    const spans = new Map([...spansOf(cells)].map(([mph, at]) => [mph, at.map(([fromM, toM]): [number, number] => [fromM, Math.min(toM, Math.floor(lengthM))])])), [first = '', last = ''] = [order[0], order.at(-1)], used = [...spans.values()].flat().reduce((sum, [fromM, toM]) => sum + toM - fromM, 0)
    for (const [mph, atM] of [...spans].sort(([a], [b]) => a - b)) {
      const value = Math.floor(mph * 1.609344 / 5) * 5
      caps[line] = [...(caps[line] ?? []), { kind: 'section', between: [first, last], toward: isAlong ? last : first, atM, value, level: 'inferred', source: 'map-cap', note: '地图轨道上写的，按位置套', raw: { value: mph, unit: 'mph' } }]
    }
    offs.sort((a, b) => a - b)
    console.log(`${route}：${(lengthM / 1000).toFixed(1)} km，靠得上 ${(offs.length * STEP_M / 1000).toFixed(1)}，套上低于 ${USELESS_MPH} mph 的 ${(used / 1000).toFixed(1)}，没写单位 ${(bare / 1000).toFixed(1)}；横向一半在 ${(offs[offs.length >> 1] ?? NaN).toFixed(1)} m 以内；${[...spans].map(([mph, at]) => `${mph}×${at.length}`).join(' ')}`)
  }
  return caps
}

if (process.argv[1]?.endsWith('city-map-caps.ts')) {
  const [city, file, out] = process.argv.slice(2)
  if (!city || !file || !out) throw new Error('要给城市、地图包和写到哪里')
  writeFileSync(out, `${JSON.stringify(mapCaps(city, file))}\n`)
}
