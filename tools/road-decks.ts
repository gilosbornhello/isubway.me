// 由地图资料解出全网高架路和匝道的桥面：中线、宽度、车道和高低。结果写进 data/shanghai/road-decks.json 和 road-decks.md。
// 用法：node --import tsx tools/road-decks.ts [--check]
// 平面、车道数和「谁在上面」来自 OpenStreetMap 的 layer、bridge；高度没有公开数值，是照净空和坡度推的。
import { readFileSync, writeFileSync } from 'node:fs'
import { createRiverBridge } from '../src/line/river-bridge.ts'
import { isFlyover } from '../src/line/road-decks.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { createProjection } from '../src/line/shanghai-geo.ts'
import { laidTracks } from '../src/line/round-tracks.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { loadStreetTiles } from '../src/line/street-tiles-load.ts'
import type { RealRoad } from '../src/line/street-tiles.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { readCitySources, readSupplements } from './shanghai-packs.ts'
import { spotOn } from '../src/world/street-net.ts'
import { openNetwork } from './open-network.ts'
import { decodeGeo } from './shanghai-source.ts'

interface Flat { readonly x: number; readonly z: number }
interface Way { readonly points: readonly Flat[]; readonly lanes: number; readonly halfM: number; readonly layer: number; readonly name: string; readonly rank: number; readonly isPublic: boolean; from: number; to: number }
interface Node { readonly x: number; readonly z: number; readonly turnRad: number; halfM: number; readonly lanes: number; readonly layer: number; readonly name: string; readonly chain: number; y: number; capY: number; readonly next: [number, number][] }
interface Rail { readonly x: number; readonly z: number; readonly turnRad: number; readonly baseY: number; readonly layer: number; readonly track: number; readonly m: number; readonly line: string; readonly next: [number, number][] }

/** 净空和坡度，全是推定。净空从下面的路面或轨面量到上面的路面或轨面，含梁高 */
export const RULE = { usualY: 9, landY: 0.15, rampM: 170, overRoadM: 6.9, overRailM: 9.2, underRailM: 6.8, roadSlope: 0.045, dipSlope: 0.06, steepest: 0.12, stepM: 12.5, railHalfM: 2.9, besideM: 25, mostY: 34, exactM: 700, agreeM: 150, stationM: 130, besideStationM: 6.5, besideMaglev: { /** 桥面边离磁浮中线：半个车宽 1.85 m，再空 0.5 m */ clearM: 2.35, /** 高低差得比这多的不用让 */ nearM: 5 } } as const
const data = new URL('../data/shanghai/', import.meta.url), json = (name: string): unknown => JSON.parse(readFileSync(new URL(name, data), 'utf8'))
const hypot = (a: Flat, b: Flat): number => Math.hypot(a.x - b.x, a.z - b.z)
/** 按格子找附近的点 */
class Near<T extends Flat> {
  private readonly cells = new Map<string, T[]>()
  constructor(private readonly cellM: number) {}
  add(own: T): void { const key = `${Math.floor(own.x / this.cellM)},${Math.floor(own.z / this.cellM)}`, list = this.cells.get(key); if (list) list.push(own); else this.cells.set(key, [own]) }
  around({ x, z }: Flat): T[] { const i = Math.floor(x / this.cellM), j = Math.floor(z / this.cellM); return [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => this.cells.get(`${i + a},${j + b}`) ?? [])) }
}
/** 落在同一个点上的端头算一处 */
class Joints {
  private readonly near = new Near<Flat & { readonly id: number }>(4)
  count = 0
  at(p: Flat): number { const own = this.near.around(p).find((q) => hypot(p, q) < 0.8); if (own) return own.id; this.near.add({ ...p, id: this.count }); return this.count++ }
}
const RANK: Readonly<Record<string, number>> = { motorway: 7, trunk: 6 }
const isDeck = (road: RealRoad): boolean => road.bridge && (RANK[road.class] !== undefined || isFlyover(road))

async function realRoads(): Promise<RealRoad[]> {
  const index = json('streets/index.json') as { readonly tiles: readonly (readonly [number, number, ...unknown[]])[] }
  const tiles = await loadStreetTiles({ index: async () => index, tile: async (key) => Uint8Array.from(readFileSync(new URL(`streets/tiles/${key}.bin`, data))).buffer }, { nextFrame: async () => {}, keep: 1e6 })
  const out = new Map<number, RealRoad>()
  for (const [i, j] of index.tiles) { await tiles.want(i * 1000 + 500, j * 1000 + 500, 10); for (const { roads } of tiles.near(i * 1000 + 500, j * 1000 + 500, 10)) for (const road of roads) out.set(road.id, road) }
  tiles.dispose()
  return [...out.values()]
}
/** 沿线 400 米以外没有格子，用城市快照里的快速路接着；两份里一样的只留格子里的 */
function farWays(real: readonly RealRoad[]): { readonly ways: Omit<Way, 'from' | 'to'>[]; readonly grounds: Flat[] } {
  const { arteries } = readCitySources(), { elevated } = readSupplements(), { origin } = json('network.json') as ShanghaiNetwork, { toLocal } = createProjection(origin)
  const known = new Near<Flat>(8), ways: Omit<Way, 'from' | 'to'>[] = [], grounds: Flat[] = []
  for (const { points, class: own } of real) if (RANK[own]) points.forEach((b, i) => { const a = points[i - 1] ?? b, n = Math.max(1, Math.ceil(hypot(a, b) / 4)); for (let k = 0; k <= n; k++) known.add({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }) })
  for (const { tags, line } of [...arteries.elements, ...elevated.elements]) {
    if (!tags['highway'] || !line || tags['tunnel'] === 'yes') continue
    let lat = 0, lon = 0
    const points: Flat[] = []
    for (let i = 0; i < line.length; i += 2) { lat += line[i] ?? 0; lon += line[i + 1] ?? 0; const { x, y } = toLocal(decodeGeo([lat, lon])); points.push({ x, z: -y }) }
    const isBridge = tags['bridge'] !== undefined && tags['bridge'] !== 'no', isKnown = points.map((p) => known.around(p).some((q) => hypot(p, q) < 3)), ends = [points[0], points.at(-1)]
    if (!isBridge) { for (const p of ends) if (p) grounds.push(p); continue }
    const lanes = Number(tags['lanes']) || 3, rank = RANK[tags['highway']] ?? 6
    let own: Flat[] = []
    const close = (): void => { if (own.length > 1) ways.push({ points: own, lanes, halfM: (lanes * (rank === 7 ? 3.75 : 3.5) + (rank === 7 ? 3 : 1.5)) / 2, layer: Number(tags['layer'] ?? 1) || 1, name: tags['name'] ?? '', rank, isPublic: tags['lanes'] !== undefined }); own = [] }
    points.forEach((p, i) => { if (isKnown[i] && (isKnown[i - 1] ?? true) && (isKnown[i + 1] ?? true)) { if (own.length > 0) own.push(p); close(); if (!(isKnown[i + 1] ?? true)) own.push(p) } else { if (own.length === 0 && i > 0 && isKnown[i]) { /* 从接头开始 */ } own.push(p) } })
    close()
  }
  return { ways, grounds }
}

/** 一段接一段连成长线：同一个点上方向最顺的接着走 */
function chainsOf(ways: readonly Way[]): Way[][] {
  const starts = new Map<number, Way[]>(), ends = new Map<number, Way[]>(), angle = (a: Flat | undefined, b: Flat | undefined) => (a && b ? Math.atan2(b.z - a.z, b.x - a.x) : 0)
  for (const way of ways) { starts.set(way.from, [...(starts.get(way.from) ?? []), way]); ends.set(way.to, [...(ends.get(way.to) ?? []), way]) }
  const turn = (a: Way, b: Way): number => { const by = angle(b.points[0], b.points[1]) - angle(a.points.at(-2), a.points.at(-1)); return Math.abs(Math.atan2(Math.sin(by), Math.cos(by))) + (a.name === b.name ? 0 : 0.25) + Math.abs(a.lanes - b.lanes) * 0.06 }
  const nextOf = (way: Way): Way | null => {
    const best = (starts.get(way.to) ?? []).filter((own) => own !== way && turn(way, own) < 0.9).sort((a, b) => turn(way, a) - turn(way, b))[0]
    return best && (ends.get(best.from) ?? []).every((own) => own === way || turn(own, best) >= turn(way, best)) ? best : null
  }
  const next = new Map(ways.map((way) => [way, nextOf(way)])), hasBefore = new Set([...next.values()].filter((own) => own !== null)), used = new Set<Way>(), out: Way[][] = []
  const follow = (first: Way): void => { const chain: Way[] = []; for (let way: Way | null = first; way && !used.has(way); way = next.get(way) ?? null) { used.add(way); chain.push(way) } if (chain.length > 0) out.push(chain) }
  for (const way of ways) if (!hasBefore.has(way)) follow(way)
  for (const way of ways) if (!used.has(way)) follow(way)
  return out
}

/** 从一批点出发，沿路量到每个点多远 */
function spread(nodes: readonly { readonly next: readonly [number, number][] }[], from: readonly number[], mostM: number): Map<number, number> {
  const best = new Map<number, number>(from.map((i) => [i, 0])), buckets: number[][] = [[...from]], STEP = 2
  for (let b = 0; b < buckets.length; b++) for (const i of buckets[b] ?? []) {
    const own = best.get(i) ?? 0
    if (Math.floor(own / STEP) !== b) continue
    for (const [j, byM] of nodes[i]?.next ?? []) { const toM = own + byM; if (toM <= mostM && toM < (best.get(j) ?? Infinity)) { best.set(j, toM); const at = Math.floor(toM / STEP); while (buckets.length <= at) buckets.push([]); buckets[at]?.push(j) } }
  }
  return best
}
/** 抬高的地方两头按坡度放下来 */
function eased(nodes: readonly { readonly next: readonly [number, number][] }[], heights: Float64Array, slope: number): void {
  const queue = [...heights.keys()].sort((a, b) => (heights[b] ?? 0) - (heights[a] ?? 0))
  for (let q = 0; q < queue.length; q++) { const i = queue[q] ?? 0; for (const [j, byM] of nodes[i]?.next ?? []) { const least = (heights[i] ?? 0) - byM * slope; if (least > (heights[j] ?? 0) + 0.01) { heights[j] = least; queue.push(j) } } }
}

// 照页面上的线网：市域机场线不在线网包里，并进来才让得开它的高架
const { network, rise } = await openNetwork('shanghai'), routes = createShanghaiRoutes(network), bridge = createRiverBridge(routes)
const real = await realRoads(), joints = new Joints(), landed = new Set<number>(), onBridge = new Set<number>()
const near: Omit<Way, 'from' | 'to'>[] = real.filter((road) => isDeck(road) && !road.tunnel).map(({ points, lanes, lanesLevel, widthM, layer, name = '', class: own }) => ({ points, lanes: Math.max(1, lanes), halfM: widthM / 2 + 0.5, layer: Math.max(1, layer), name, rank: RANK[own] ?? 6, isPublic: lanesLevel === 'public' }))
const { ways: more, grounds } = farWays(real)
const ways = [...near, ...more].filter(({ points }) => !points.some(bridge.takes)).map((way): Way => ({ ...way, from: joints.at(way.points[0] ?? { x: 0, z: 0 }), to: joints.at(way.points.at(-1) ?? { x: 0, z: 0 }) }))
for (const road of real) if (!road.tunnel && !isDeck(road) && !['footway', 'cycleway', 'pedestrian'].includes(road.class)) for (const p of [road.points[0], road.points.at(-1)]) if (p) landed.add(joints.at(p))
for (const p of grounds) landed.add(joints.at(p))
for (const road of real) if (road.bridge && !road.tunnel && !isDeck(road)) for (const p of [road.points[0], road.points.at(-1)]) if (p) onBridge.add(joints.at(p))

// ---- 沿每条长线隔几米一个点 ----
const nodes: Node[] = [], atJoint = new Map<number, number[]>(), chains = chainsOf(ways), spans: { from: number; to: number }[] = []
const link = (list: { readonly next: [number, number][] }[], i: number, j: number, byM: number): void => { list[i]?.next.push([j, byM]); list[j]?.next.push([i, byM]) }
chains.forEach((chain, c) => {
  const from = nodes.length
  chain.forEach((way, k) => {
    way.points.forEach((b, i) => {
      const a = way.points[i - 1], turnRad = a ? Math.atan2(b.z - a.z, b.x - a.x) : 0
      const push = (p: Flat): void => { nodes.push({ ...p, turnRad, halfM: way.halfM, lanes: way.lanes, layer: way.layer, name: way.name, chain: c, y: 0, capY: Infinity, next: [] }); const last = nodes.length - 1, before = nodes[last - 1]; if (last > from && before) link(nodes, last - 1, last, hypot(before, p)) }
      if (!a) { if (k === 0) push(b) } else { const n = Math.max(1, Math.ceil(hypot(a, b) / RULE.stepM)); for (let s = 1; s <= n; s++) push({ x: a.x + (b.x - a.x) * s / n, z: a.z + (b.z - a.z) * s / n }) }
      if (i === 0 && k === 0) atJoint.set(way.from, [...(atJoint.get(way.from) ?? []), nodes.length - 1])
    })
    atJoint.set(way.to, [...(atJoint.get(way.to) ?? []), nodes.length - 1])
  })
  spans.push({ from, to: nodes.length - 1 })
})
// ---- 地上的轨道 ----
const heights = createTrackHeights(network, rise), rails: Rail[] = [], railEnds = new Map<string, number>(), seen = new Set<number>(), courses = laidTracks(network)
for (const route of network.routes) { const heightAt = heights.along(route.id); for (const index of route.tracks) {
  const track = network.tracks[index]
  if (!track || seen.has(index)) continue
  seen.add(index)
  let last = -1
  const startM = heights.startOf(route.id, index), course = courses(index), longM = course.at.at(-1) ?? 0, count = Math.max(1, Math.ceil(longM / RULE.stepM))
  // 弯里的点很密，匀着取，不然同一处要算好几遍
  const at = Array.from({ length: count + 1 }, (_, i) => longM * i / count), line = at.map((m) => spotOn(course, m))
  line.forEach((b, i) => {
    const a = line[i - 1] ?? b, longM = hypot(a, b), n = i === 0 ? 1 : Math.max(1, Math.ceil(longM / RULE.stepM))
    for (let s = 1; s <= n; s++) {
      const p = { x: a.x + (b.x - a.x) * s / n, z: a.z + (b.z - a.z) * s / n }, byM = longM / n, m = (at[i - 1] ?? 0) + ((at[i] ?? 0) - (at[i - 1] ?? 0)) * s / n
      rails.push({ ...p, turnRad: Math.atan2(b.z - a.z, b.x - a.x), baseY: heightAt(startM + m), layer: Number(track.layerTag ?? 0) || 0, track: index, m, line: route.id.split('-')[0] ?? '', next: [] })
      const own = rails.length - 1
      if (last >= 0) link(rails, last, own, byM)
      if (i === 0 || i === line.length - 1 && s === n) { const key = `${b.x.toFixed(1)},${b.z.toFixed(1)}`, other = railEnds.get(key); if (other !== undefined && other !== own) link(rails, other, own, 0.01); else railEnds.set(key, own) }
      last = own
    }
  })
} }

const lands: number[] = [], groundRails = rails.filter(({ baseY }) => baseY > -0.6)
for (const [joint, own] of atJoint) {
  // 这一头接的是主干路的桥，又紧挨着轨道：从这里起坡就横在轨道上了，不当它落了地
  const tip = nodes[own[0] ?? 0]
  if (onBridge.has(joint) && tip && groundRails.some((rail) => hypot(rail, tip) < RULE.besideM)) landed.delete(joint)
  own.slice(1).forEach((j) => { link(nodes, own[0] ?? 0, j, 0.01) }); if (landed.has(joint) || own.length === 1 && (nodes[own[0] ?? 0]?.next.length ?? 0) < 2 && (nodes[own[0] ?? 0]?.layer ?? 0) < 2) lands.push(...own) }
const toLand = spread(nodes, lands, 4000)
nodes.forEach((node, i) => { const m = toLand.get(i) ?? 4000, t = Math.min(1, m / RULE.rampM); node.y = RULE.landY + (RULE.usualY - RULE.landY) * t * t * (3 - 2 * t); node.capY = Math.min(RULE.landY + m * RULE.steepest, RULE.mostY) })

// ---- 哪里上下叠着，谁在上面 ----
interface Pair { readonly upper: number; readonly lower: number; readonly kind: 'road' | 'overRail'; readonly needM: number }
interface Case { readonly line: string; readonly road: string; readonly how: '并行' | '相交'; readonly above: '路在上' | '轨在上' | '并排'; readonly basis: string; readonly level: 'public' | 'inferred'; m: number; nearM: number; readonly spots: Rail[] }
const roadNear = new Near<Node & { readonly i: number }>(30), railNear = new Near<Rail & { readonly i: number }>(30), pairs: Pair[] = [], cases = new Map<string, Case>(), underM = nodes.map(() => 1e3)
nodes.forEach((node, i) => { roadNear.add({ ...node, i }) })
rails.forEach((rail, i) => { if (rail.baseY > -0.6) railNear.add({ ...rail, i }) })
const cross = (a: Flat & { readonly turnRad: number }, b: Flat & { readonly turnRad: number }): boolean => Math.abs(Math.cos(a.turnRad - b.turnRad)) < 0.94
type Above = Case['above']
interface Beside { readonly rail: Rail & { readonly i: number }; readonly awayM: number; readonly isCross: boolean; readonly touches: boolean; readonly above: Above }
/** 只看这一处的标注，谁在上面 */
const beside = nodes.map((node): (Beside & { readonly all: readonly Beside['rail'][] }) | null => {
  const all = railNear.around(node).map((rail) => ({ rail, awayM: hypot(node, rail) })).filter(({ awayM }) => awayM < RULE.besideM).sort((a, b) => a.awayM - b.awayM), first = all[0]
  if (!first) return null
  const { rail, awayM } = first, isCross = cross(node, rail), touches = awayM < (node.layer === rail.layer ? node.halfM : node.halfM + RULE.railHalfM + 0.4)
  return { rail, awayM, isCross, touches, above: node.layer < rail.layer && (touches || isCross) ? '轨在上' : node.layer > rail.layer || touches ? '路在上' : '并排', all: all.map((own) => own.rail) }
})
/** 同一条路前后一段对同一条线该是同一个答案：零星标得不一样的，跟着多数 */
const settled = nodes.map((node, i): Above => {
  const own = beside[i]
  if (!own || own.above === '并排' && own.awayM >= node.halfM + RULE.railHalfM + 0.4) return '并排'
  let above = 0, below = 0
  for (const j of spread(nodes, [i], RULE.agreeM).keys()) { const other = beside[j]; if (other?.rail.line !== own.rail.line || nodes[j]?.name !== node.name) continue; if (other.above === '路在上') above++; else if (other.above === '轨在上') below++ }
  // 边上擦着一点、标注又分不出上下的，也跟着前后
  return above === below ? own.above : above > below ? '路在上' : '轨在上'
})
nodes.forEach((node, i) => {
  const over = roadNear.around(node).filter((other) => other.chain !== node.chain && other.layer < node.layer && hypot(node, other) < (cross(node, other) ? node.halfM + other.halfM + 1 : Math.max(node.halfM, other.halfM) * 0.85))
  if (over.length > 0) { const close = spread(nodes, [i], 130); for (const other of over) if (!close.has(other.i)) pairs.push({ upper: i, lower: other.i, kind: 'road', needM: RULE.overRoadM }) }
  const near = beside[i], above = settled[i] ?? '并排'
  if (!near) return
  const { rail, awayM, isCross, touches } = near, isOdd = above !== near.above, level = isOdd || node.layer === rail.layer && touches ? 'inferred' : 'public'
  const basis = isOdd ? `这一小段路 layer=${node.layer}、轨 layer=${rail.layer}，分不出或和前后不一致，跟着前后` : node.layer !== rail.layer ? `路 layer=${node.layer}，轨 layer=${rail.layer}` : touches ? `两边 layer 都是 ${node.layer}，平面压着，只能上下分开；照本市合建段的做法推路在上` : `两边 layer 都是 ${node.layer}，平面不压`
  for (const own of near.all) if (above !== '并排' && hypot(node, own) < node.halfM + RULE.railHalfM + 0.4 || above === '路在上' && !isCross) { if (above === '轨在上') underM[i] = Math.min(underM[i] ?? 0, Math.max(RULE.landY, own.baseY - RULE.underRailM)); else pairs.push({ upper: i, lower: own.i, kind: 'overRail', needM: RULE.overRailM }) }
  const key = [rail.line, node.name, isCross, above, basis].join('|'), found = cases.get(key) ?? { line: rail.line, road: node.name || '匝道或无名', how: isCross ? '相交' : '并行', above, basis, level, m: 0, nearM: Infinity, spots: [] }
  cases.set(key, Object.assign(found, { m: found.m + (node.next[0]?.[1] ?? 0), nearM: Math.min(found.nearM, awayM) }))
  found.spots.push(rail)
})

// ---- 一轮轮抬，直到都让得开 ----
// 从轨道底下过的地方先定上限，两头按坡度放开。轨道的高低别处已经定好，不动它
const caps = Float64Array.from(underM, (y) => -y)
eased(nodes, caps, RULE.dipSlope)
nodes.forEach((node, i) => { node.capY = Math.min(node.capY, -(caps[i] ?? 0)); node.y = Math.min(node.y, node.capY) })
const roadY = Float64Array.from(nodes, ({ y }) => y)
let rounds = 0
for (; rounds < 200; rounds++) {
  let moved = 0
  for (const { upper, lower, kind, needM } of pairs) {
    const least = Math.min(nodes[upper]?.capY ?? 0, needM + (kind === 'road' ? roadY[lower] ?? 0 : rails[lower]?.baseY ?? 0))
    if (least > (roadY[upper] ?? 0) + 0.02) { roadY[upper] = least; moved++ }
  }
  if (moved === 0) break
  eased(nodes, roadY, RULE.roadSlope)
  nodes.forEach(({ capY }, i) => { roadY[i] = Math.min(capY, roadY[i] ?? 0) })
}
/** 坡顶坡脚磨圆一点 */
const rounded = (list: readonly { readonly next: readonly [number, number][] }[], own: Float64Array, times: number): Float64Array => { let now = own; for (let k = 0; k < times; k++) now = now.map((y, i) => { const by = list[i]?.next ?? []; return by.length < 2 ? y : (y * 2 + by.reduce((sum, [j]) => sum + (now[j] ?? 0), 0) / by.length * 2) / 4 }); return now }
const smoothY = rounded(nodes, roadY, 4), tight = pairs.filter(({ upper, lower, kind, needM }) => (smoothY[upper] ?? 0) - (kind === 'road' ? smoothY[lower] ?? 0 : rails[lower]?.baseY ?? 0) < needM - 1.5)
// ---- 和车站并排的桥面，内沿让到站台外 ----
// 资料里桥和站贴得很近，照车道数推的宽度会蹭进站台半米：收窄这一段，两头 60 m 慢慢放开。已经高过站棚的不收
const stationSpots = network.routes.flatMap((route) => { const on = routes.route(route.id); return route.stops.map(({ m }) => on.poseAt(m)) }), stationNear = new Near<Flat>(200)
for (const spot of stationSpots) stationNear.add(spot)
nodes.forEach((node, i) => {
  const near = beside[i]
  if (!near || near.isCross) return
  const { rail } = near, sideM = Math.abs((node.x - rail.x) * Math.sin(rail.turnRad) - (node.z - rail.z) * Math.cos(rail.turnRad))
  if (sideM < RULE.besideStationM + 3.5) return
  const awayM = stationNear.around(node).reduce((least, spot) => Math.min(least, hypot(spot, node)), Infinity), k = Math.max(0, Math.min(1, (RULE.stationM + 60 - awayM) / 60)) * Math.max(0, Math.min(1, (RULE.overRailM - 0.3 - (smoothY[i] ?? 0) + rail.baseY) / 1.5)), overM = node.halfM - (sideM - RULE.besideStationM)
  if (k > 0 && overM > 0) node.halfM -= Math.min(overM, Math.max(0, node.halfM - 4)) * k
})

// ---- 和磁浮并排的桥面，内沿让到车体外 ----
// 磁浮车比梁宽，抱在梁两边；海天三路往东有一公里多，照车道数推的宽度会伸到裙边底下
nodes.forEach((node, i) => {
  for (const rail of beside[i]?.all ?? []) {
    if (rail.line !== 'maglev' || cross(node, rail) || Math.abs((smoothY[i] ?? 0) - rail.baseY) > RULE.besideMaglev.nearM) continue
    const sideM = Math.abs((node.x - rail.x) * Math.sin(rail.turnRad) - (node.z - rail.z) * Math.cos(rail.turnRad)), overM = node.halfM - (sideM - RULE.besideMaglev.clearM)
    if (overM > 0) node.halfM -= Math.min(overM, Math.max(0, node.halfM - 4))
  }
})

/** 离地上轨道远的地方只从远处看，点放稀一些 */
const railWide = new Near<Flat>(RULE.exactM)
rails.forEach((rail, i) => { if (rail.baseY > -0.6 && i % 12 === 0) railWide.add(rail) })
const isClose = (p: Flat): boolean => railWide.around(p).some((q) => hypot(p, q) < RULE.exactM)

// ---- 写出 ----
/** 去掉直线上、匀坡上多余的点 */
function slim(own: readonly (Flat & { readonly y: number; readonly halfM: number; readonly lanes: number; readonly isFixed: boolean })[]): (typeof own)[number][] {
  const out: (typeof own)[number][] = [], isExact = own.map(isClose)
  let from = 0
  own.forEach((p, i) => {
    const next = own[i + 1], a = own[from], looseK = isExact[i] ? 1 : 3
    const isPlain = a && next && next.halfM === a.halfM && next.lanes === a.lanes && hypot(a, next) < 300 && own.slice(from + 1, i + 1).every((q) => { const dx = next.x - a.x, dz = next.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? ((q.x - a.x) * dx + (q.z - a.z) * dz) / square : 0; return Math.hypot(a.x + dx * t - q.x, a.z + dz * t - q.z) < 0.4 * looseK && Math.abs(a.y + (next.y - a.y) * t - q.y) < (q.isFixed ? 0.05 : 0.2 * looseK) })
    if (i > 0 && isPlain) return
    out.push(p); from = i
  })
  return out
}
const tenth = (v: number): number => Math.round(v * 10)
/** 宽的在下、先定；窄的压在它身上的一截跟它一样高，桥面才接得平。同宽的先来先定，和 street-deck.ts 的先后一致 */
const laid = new Near<Flat & { readonly y: number; readonly halfM: number; readonly turnRad: number }>(20), done = new Map<number, number[]>()
const widthOf = ({ from, to }: { readonly from: number; readonly to: number }): number => { let sum = 0; for (let i = from; i <= to; i++) sum += nodes[i]?.halfM ?? 0; return sum / (to - from + 1) }
for (const [k, { from, to }] of [...spans.entries()].sort(([i, a], [j, b]) => widthOf(b) - widthOf(a) || i - j)) {
  const own = nodes.slice(from, to + 1), lift = own.map((node, i): number | null => {
    const y = smoothY[from + i] ?? 0, near = laid.around(node).filter((other) => Math.abs(other.y - y) < 2.5 && Math.abs(Math.cos(other.turnRad - node.turnRad)) > 0.85 && hypot(other, node) < node.halfM + other.halfM).sort((p, q) => hypot(p, node) - hypot(q, node))[0]
    return near ? near.y - y : null
  })
  const blended = own.map((node, i) => {
    let up = lift[i] ?? 0, k2 = lift[i] === null ? 0 : 1
    if (k2 === 0) for (const step of [-1, 1]) { let m = 0; for (let j = i + step; j >= 0 && j < own.length && m < 90; j += step) { m += hypot(own[j] ?? node, own[j - step] ?? node); const there = lift[j]; if (there === undefined || there === null) continue; const t = Math.max(0, 1 - m / 90); if (t > k2) { k2 = t; up = there * t } break } }
    return { x: node.x, z: node.z, y: Math.max(RULE.landY, (smoothY[from + i] ?? 0) + up), halfM: node.halfM, lanes: node.lanes, isFixed: lift[i] !== null }
  })
  const line = slim(blended)
  if (line.length < 2 || line.reduce((sum, p, i) => sum + (i > 0 ? hypot(p, line[i - 1] ?? p) : 0), 0) < 4) continue
  line.forEach((b, i) => { const a = line[i - 1]; if (!a) return; const n = Math.max(1, Math.ceil(hypot(a, b) / 2)); for (let t = 0; t < n; t++) laid.add({ x: a.x + (b.x - a.x) * t / n, z: a.z + (b.z - a.z) * t / n, y: a.y + (b.y - a.y) * t / n, halfM: a.halfM, turnRad: Math.atan2(b.z - a.z, b.x - a.x) }) })
  let last = [0, 0, 0, 0, 0]
  done.set(k, line.flatMap((p) => { const now = [tenth(p.x), tenth(p.z), tenth(p.y), tenth(p.halfM), p.lanes], next = now.map((v, i) => v - (last[i] ?? 0)); last = now; return next }))
}
const lines = [...done].map(([, line]) => line)
const pack = { schema: 'itrain.road-decks/1', attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', note: '平面、宽度、车道和上下关系照 OpenStreetMap；高度是推定，见 road-decks.md。lines 每五个数一点：x、z、y、半宽、车道数，都是和上一点的差，前四样的单位 0.1 m', lines }
const text = `${JSON.stringify(pack).replaceAll('],[', '],\n[')}\n`
function stationAt(spot: Rail): string { const route = network.routes.find((own) => own.tracks.includes(spot.track)); if (!route) return ''; const on = routes.route(route.id), m = on.project(spot.x, spot.z).m, { station } = on.nearestStop(m); return network.stations.find(({ id }) => id === station)?.name.zh ?? station }
const rows = [...cases.values()].filter(({ m }) => m > 25).sort((a, b) => b.m - a.m).map(({ line, road, how, above, basis, level, m, nearM, spots }) => `| ${line} | ${road} | ${[...new Set(spots.map(stationAt))].slice(0, 5).join('、')} | ${how} | ${Math.round(m / 10) * 10} | ${nearM.toFixed(0)} | **${above}** | ${basis} | ${level} |`)
const doc = `# 高架路和轨道谁在上面

© OpenStreetMap contributors，ODbL 1.0。由 \`tools/road-decks.ts\` 生成，改了规则重跑它。

- **来源**：沿线用 \`streets/\` 的格子，400 m 以外用 \`source/arteries.json\`、\`source/supplements/elevated.json\`。取 \`highway=motorway、trunk\`（含匝道）里带 \`bridge\` 的，加上共和新路跨铁路的两幅（\`primary\`，匝道接在上面），共 ${ways.length} 段，接成 ${lines.length} 条。
- **谁在上面**：比两边的 \`layer\`，写明的算 public。两边一样、平面又压着的，只能上下分开，推路在上，算 inferred。
- **旁证**：1 号线汶水路至通河新村一段，[上海市土木工程学会的工程介绍](https://www.cnssce.org/51/201105/1173.html)写「由上而下为高架道路、高架地铁、地面道路」；[维基百科「南北高架路」](https://zh.wikipedia.org/wiki/南北高架路)写「三层为高架路，二层为轨道交通，地面为辅道」。与 \`layer\` 一致。
- **高度全是推定**，没有公开数值：平常 ${RULE.usualY} m；路压在轨上面，路面比轨面高 ${RULE.overRailM} m（梁约 2 m；站棚最高到轨面上 7 m，梁底要更高）；轨在路上面，轨道高低不动，路往下让到轨面以下 ${RULE.underRailM} m（轨面 11 m 时路面 4.2 m，比真的低）；路压路 ${RULE.overRoadM} m。两头按 4.5% 放下来，最陡 12%（只在资料里匝道本来就短的地方）。
- **让不开的**：${tight.length} 对采样点净空比规则少 1.5 m 以上，多在匝道刚起坡处。共 ${pairs.length} 对。
- **宽度**：资料每条线是单向一幅，照各自的车道数或 \`width\` 画，不再每幅都按 24 m 整桥画。

## 平面上相距 ${RULE.besideM} m 内的地方

只列 25 m 以上的。「最近」是两条中线的距离。

| 线 | 路 | 附近的站 | 走向 | 长 m | 最近 m | 结论 | 依据 | 等级 |
|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`
for (const [name, own] of [['road-decks.json', text], ['road-decks.md', doc]] as const) {
  const file = new URL(name, data)
  if (process.argv.includes('--check')) { if (readFileSync(file, 'utf8') !== own) throw new Error(`shanghai/${name} 与重算结果不同，请运行 node --import tsx tools/road-decks.ts`) } else writeFileSync(file, own)
}
console.log(`桥 ${ways.length} 段 → ${lines.length} 条，点 ${lines.reduce((sum, own) => sum + own.length / 5, 0)}，${(text.length / 1024).toFixed(0)} KB；叠放 ${pairs.length} 对，${rounds} 轮，让不开 ${tight.length}；30 m 以上 ${smoothY.filter((y) => y > 30).length} 点；最高路面 ${smoothY.reduce((a, b) => Math.max(a, b), 0).toFixed(1)} m；${rows.length} 处`)
if (process.argv.includes('--tight')) {
  const high = new Map<string, number>()
  nodes.forEach(({ name, layer, x, z }, i) => { if ((smoothY[i] ?? 0) > 24) { const key = `${name} L${layer} 在 ${Math.round(x / 500) / 2},${Math.round(z / 500) / 2} km`; high.set(key, Math.max(high.get(key) ?? 0, smoothY[i] ?? 0)) } })
  for (const [key, y] of high) console.log('高', y.toFixed(0), key)
  const by = new Map<string, number>()
  for (const { upper, lower, kind } of tight) { const u = nodes[upper]?.name ?? '', l = kind === 'overRail' ? `轨${rails[lower]?.line}` : nodes[lower]?.name ?? '', key = `${kind} ${u}(L${nodes[upper]?.layer}) 压 ${l} 离地点 ${Math.round((toLand.get(upper) ?? 9999) / 50) * 50}`; by.set(key, (by.get(key) ?? 0) + 1) }
  for (const [key, count] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(count, key)
}
if (process.argv.includes('--tight')) {
  const spots = new Map<string, number[]>()
  for (const { upper, lower, kind } of tight) { const a = nodes[upper], b = rails[lower]; if (kind !== 'overRail' || !a || !b || hypot(a, b) > a.halfM + RULE.railHalfM) continue; const key = `真压着 ${b.line} ${stationAt(b)} ${a.name} L${a.layer}`; spots.set(key, [...(spots.get(key) ?? []), (smoothY[upper] ?? 0) - b.baseY]) }
  for (const [key, list] of spots) console.log(key, list.length, '净高', Math.min(...list).toFixed(1), '至', Math.max(...list).toFixed(1))
}
if (process.argv.includes('--tight')) {
  const spots = new Map<string, number[]>()
  for (const { upper, lower, kind } of tight) { const a = nodes[upper], b = rails[lower]; if (kind !== 'overRail' || !a || !b || hypot(a, b) > a.halfM + RULE.railHalfM) continue; const key = `真压着 ${b.line} ${stationAt(b)} ${a.name} L${a.layer} 离地 ${Math.round(toLand.get(upper) ?? 9999)}`; spots.set(key, [...(spots.get(key) ?? []), (smoothY[upper] ?? 0) - b.baseY]) }
  for (const [key, list] of spots) console.log(key, list.length, '净高', Math.min(...list).toFixed(1), '至', Math.max(...list).toFixed(1))
}
