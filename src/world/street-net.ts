import { isFlyover } from '../line/road-decks.ts'
import { isOnSpanRoad } from '../line/span-bridges.ts'
import { BUILT, HERE } from './city-style.ts'
import type { RealRoad, RoadClass, StreetTile } from '../line/street-tiles.ts'
import { STREET, type StreetKind } from '../line/street-scenes.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import type { Street } from './city-street-plan.ts'

// 路网：把一条条中线接成路、路口和车道。真实道路和示意街道用同一套，画法、信号和车流都只看这里。
// 角度由东向南为正，行进方向的右手边是 (-sin, cos)。靠右行驶。只算数，不碰画面。

/** lawn 是出入口四周垫的草地，lot 是停车场的一排车位 */
export type Paint = 'street' | 'alley' | 'path' | 'lawn' | 'lot'
/** 路口给每条车道定的去向：全直行、最外侧右转、最内侧左转、两样都有 */
export type Turns = 0 | 1 | 2 | 3
/** 这一点的路面多高 */
export type Lift = (at: Flat) => number
export interface Way {
  readonly id: number
  readonly points: readonly Flat[]
  readonly rank: number
  readonly paint: Paint
  /** 顺着画线方向、反着画线方向各几条机动车道 */
  readonly fwd: number; readonly back: number
  readonly halfM: number; readonly laneM: number; readonly bikeM: number; readonly parkM: number; readonly medianM: number
  /** 左右人行道多宽，0 是没有 */
  readonly walkL: number; readonly walkR: number
  /** 左边没有人行道、到对面那条路之间的一半，种绿化 */
  readonly gapL: number
  /** 大路两幅车道当中的开口，见 openingsOf：两头的路口几乎接上，当中不再像一截街 */
  readonly isOpening?: boolean
  readonly kind: StreetKind
  /** 名字相同的路，车流的样子接得上 */
  readonly salt: number
  readonly name: string | null
  readonly ends: readonly [number, number]
  /** 让过轨道的路才有，见 street-clear.ts：true 是通到断口，不放车和人。cutEnds 是哪一头断开 */
  readonly isShut?: boolean
  readonly cutEnds?: readonly [boolean, boolean]
  /** 抬起来的路才有，见 street-over.ts */
  readonly lift?: Lift
}
export interface Road extends Way {
  readonly at: readonly number[]
  readonly lengthM: number
  /** 两头各让出多少给路口 */
  readonly cut: [number, number]
  /** 两头有没有斑马线和停止线 */
  readonly zebra: [boolean, boolean]
  readonly stop: [boolean, boolean]
  readonly turns: [Turns, Turns]
}
/** 路在路口的一头。angle 从路口指向外面 */
export interface Leg { readonly road: Road; readonly end: 0 | 1; readonly angle: number; readonly tip: Flat }
/** 方向差不多的几条路算一臂：双向分开的大路一臂有两条 */
export interface Arm { readonly angle: number; readonly legs: readonly Leg[]; readonly enter: Leg | null; readonly leave: Leg | null; /** 第几个相位放行 */ phase: number }
export interface Node {
  readonly id: number
  readonly at: Flat
  readonly legs: readonly Leg[]
  readonly arms: readonly Arm[]
  /** cross 路口，mid 路段中间的过街，open 不停车的相接处 */
  readonly kind: 'cross' | 'mid' | 'open'
  /** 立不立信号灯。mid 没有灯的是让行 */
  readonly hasLamps: boolean
  /** 周期从什么时候起，秒 */
  readonly startS: number
  /** 进来的车道去哪条车道，见 laneKey */
  readonly moves: Map<string, LaneRef>
}
export interface LaneRef { readonly road: Road; /** 1 顺着画线，-1 反着 */ readonly way: 1 | -1; /** 从里往外数，BIKE 是非机动车道 */ readonly lane: number }
export interface Net { readonly roads: readonly Road[]; readonly nodes: ReadonlyMap<number, Node> }

export const BIKE = 9
/** 一个周期四个相位，一臂一个，各走各的不相交 */
export const PHASE_S = 21, CYCLE_S = PHASE_S * 4
/** 从路口边往回：斑马线从 ZEBRA_M[0] 到 [1]，停止线在 STOP_M */
export const ZEBRA_M = [1.2, 5.2] as const, STOP_M = 6.4
export const laneKey = ({ road, way, lane }: LaneRef): string => `${road.id}:${way}:${lane}`
export const lanesOf = (road: Way, way: 1 | -1): number => (way === 1 ? road.fwd : road.back)
/** 车道中线离画线多远，右为正（按画线方向） */
export function laneOffM(road: Way, way: 1 | -1, lane: number): number {
  if (lane === BIKE) return way * (road.halfM - road.bikeM / 2)
  return road.back === 0 ? road.halfM - road.bikeM - road.parkM - (road.fwd - lane - 0.5) * road.laneM : way * (road.medianM / 2 + (lane + 0.5) * road.laneM)
}

export function milesOf(points: readonly Flat[]): number[] {
  const at = [0]
  for (let i = 1; i < points.length; i++) { const a = points[i - 1], b = points[i]; at.push((at[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.z - a.z) : 0)) }
  return at
}
export interface Spot extends Flat { readonly turnRad: number }
/** 沿线 m 米、往右 offM 处。两头之外顺着延长 */
export function spotOn({ points, at }: { readonly points: readonly Flat[]; readonly at: readonly number[] }, m: number, offM = 0): Spot {
  let low = 0, high = Math.max(0, points.length - 2)
  while (low < high) { const middle = (low + high + 1) >> 1; if ((at[middle] ?? 0) <= m) low = middle; else high = middle - 1 }
  const a = points[low] ?? { x: 0, z: 0 }, b = points[low + 1] ?? a, lengthM = (at[low + 1] ?? 0) - (at[low] ?? 0), t = lengthM > 0 ? (m - (at[low] ?? 0)) / lengthM : 0, turnRad = Math.atan2(b.z - a.z, b.x - a.x)
  return { x: a.x + (b.x - a.x) * t - Math.sin(turnRad) * offM, z: a.z + (b.z - a.z) * t + Math.cos(turnRad) * offM, turnRad }
}
/** 路灯隔多远一盏。两头各空出 LAMP_IN_M，光斑不在路口边上切断；窄街只立右边一排，不然两排光叠成一条带子 */
export const LAMP_IN_M = 12
export interface LampRow { readonly startM: number; readonly everyM: number; readonly count: number; readonly isBoth: boolean }
export function lampRow(road: Pick<Road, 'lengthM' | 'cut' | 'kind' | 'halfM' | 'walkL' | 'walkR'>): LampRow {
  const longM = road.lengthM - road.cut[0] - road.cut[1], isLong = longM >= LAMP_IN_M * 2 + 16, startM = isLong ? LAMP_IN_M : longM / 2, gaps = isLong ? Math.max(1, Math.round((longM - LAMP_IN_M * 2) / Math.max(28, road.kind.lampM))) : 0
  return { startM, everyM: gaps > 0 ? (longM - LAMP_IN_M * 2) / gaps : 1000, count: gaps + 1, isBoth: gaps > 0 && road.halfM >= 6.5 && road.walkL > 0 && road.walkR > 0 }
}
export const hashOf = (words: string): number => { let h = 7; for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 0x01000193); return h >>> 1 }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

// ---- 从资料来 ----

export const RANK: Readonly<Record<RoadClass, number>> = { motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, residential: 2, service: 1, pedestrian: 0, footway: 0, cycleway: 0 }
/** 非机动车道和人行道多宽。资料没有，按道路等级推定 */
const SIDE: Readonly<Record<number, { readonly bikeM: number; readonly walkM: number }>> = { 7: { bikeM: 0, walkM: 0 }, 6: { bikeM: 2.4, walkM: 3.5 }, 5: { bikeM: 2.4, walkM: 3.5 }, 4: { bikeM: 2.2, walkM: 3 }, 3: { bikeM: 1.8, walkM: 2.6 }, 2: { bikeM: 0, walkM: 1.8 } }

/** 高架、高速、过江桥隧落到地面的那一截和匝道只走汽车，两边没有非机动车道和人行道 */
const isCarsOnly = ({ name }: RealRoad): boolean => name !== undefined && name !== null && /高架|高速|匝道|立交|大桥|二桥|隧道/.test(name)

/** 一口气走完 */
const atOnce = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
export const waysOfTiles = (tiles: readonly StreetTile[], kindAt: (at: Flat) => StreetKind): Way[] => atOnce(waySteps(tiles, kindAt))
/** 一批真实道路，分成几步。隧道、架空的快速路不在地面画 */
export function* waySteps(tiles: readonly StreetTile[], kindAt: (at: Flat) => StreetKind): Generator<void, Way[]> {
  const seen = new Set<number>(), kept: RealRoad[] = []
  for (const { roads } of tiles) for (const road of roads) {
    if (seen.has(road.id) || road.tunnel || isOnSpanRoad(road.id) || road.points.length < 2 || (road.bridge && RANK[road.class] >= 6) || isFlyover(road) || (road.ends[0] === road.ends[1] && road.ends[0] >= 0)) continue
    seen.add(road.id)
    kept.push(road)
  }
  yield
  const partner = yield* pairsOf(kept), between = BUILT ? null : openingsOf(kept), own = HERE?.roads, park = own?.parking, always = new Set(HERE?.bridges?.streets?.rows.map(({ street, parks }) => parks && street))
  yield
  const wayOf = (road: RealRoad): Way => {
    const rank = RANK[road.class], paint: Paint = rank === 0 ? 'path' : rank === 1 ? 'alley' : 'street', middle = road.points[road.points.length >> 1] ?? { x: 0, z: 0 }, kind = kindAt(middle), side = (isCarsOnly(road) ? null : (own?.sides ?? SIDE)[rank]) ?? { bikeM: 0, walkM: 0 }
    const lanes = Math.max(1, road.lanes), fwd = road.oneway ? lanes : Math.max(1, Math.ceil(lanes / 2)), back = road.oneway ? 0 : Math.max(1, lanes >> 1), count = fwd + back, apartM = partner.get(road.id) ?? null
    const base = { id: road.id, points: road.points, rank, paint, kind, name: road.name ?? null, salt: hashOf(road.name ?? `#${road.id}`), ends: road.ends }
    if (paint !== 'street') return { ...base, fwd: 0, back: 0, halfM: Math.max(paint === 'path' ? 1.2 : 1.9, road.widthM / 2), laneM: 3, bikeM: 0, parkM: 0, medianM: 0, walkL: 0, walkR: 0, gapL: 0 }
    // 资料里的宽多半只够机动车道，非机动车道往外加
    const sides = road.oneway ? 1 : 2, parkM = park ? ((chance(road.id, 1, 200) < (park.shares[rank] ?? 0) || always.has(road.name)) && road.widthM >= park.wideM * 2 + count * 2.7 ? park.wideM : 0) : rank === 2 && road.widthM >= 7.5 && chance(road.id, 1, 200) < 0.6 ? 2.2 : 0
    // 有自己资料的城，路宽里含着两边的停车带，单行路也是两边停
    const parks = park ? 2 : sides, laneM = Math.max(2.7, Math.min(park?.laneMostM ?? 3.6, (road.widthM - (park ? parkM * 2 : 0)) / count))
    const medianM = !road.oneway && fwd >= 3 ? 1.6 : 0, gutterM = 0.35, halfM = (count * laneM + sides * side.bikeM + parkM * parks + medianM) / 2 + gutterM * (road.oneway ? 1 : 0)
    const isOpening = between?.has(road.id) ?? false, walkM = isOpening ? 0 : side.walkM
    // 单行路的非机动车道只加在右边，中线跟着往右挪，左边不挤到对面去
    const line = { points: road.points, at: milesOf(road.points) }, points = road.oneway && side.bikeM > 0 ? line.at.map((m) => { const { x, z } = spotOn(line, m, side.bikeM / 2); return { x, z } }) : road.points
    return { ...base, ...(isOpening && { isOpening }), points, fwd, back, halfM, laneM, bikeM: side.bikeM, parkM, medianM, walkL: apartM === null ? walkM : 0, walkR: walkM, gapL: apartM === null ? 0 : Math.max(0, apartM / 2 - count * laneM / 2 - gutterM) }
  }
  const ways: Way[] = []
  for (const road of kept) { ways.push(wayOf(road)); if (ways.length % 60 === 0) yield }
  return yield* clearGaps(ways, HERE ? tiles.flatMap(({ areas }) => areas).filter(({ kind }) => kind === 'parking') : [])
}
export const isInside = (ring: readonly Flat[], { x, z }: Flat): boolean => {
  let isIn = false
  ring.forEach((a, i) => { const b = ring.at(i - 1) ?? a; if (a.z > z !== b.z > z && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) isIn = !isIn })
  return isIn
}
/** 对向两条路中间的绿化带让开夹在里面的路（多半是匝道和引桥），不然车像开在草地上。中间在资料里是停车场的，如高架底下，也不画绿化带 */
function* clearGaps(ways: readonly Way[], lots: readonly { readonly ring: readonly Flat[] }[]): Generator<void, Way[]> {
  const lines = ways.filter(({ paint }) => paint === 'street').map((way) => ({ way, line: { points: way.points, at: milesOf(way.points) }, west: Math.min(...way.points.map(({ x }) => x)), east: Math.max(...way.points.map(({ x }) => x)), north: Math.min(...way.points.map(({ z }) => z)), south: Math.max(...way.points.map(({ z }) => z)) })), room = new Map<number, number>()
  for (const { way, line } of lines) if (way.gapL > 0.3) {
    yield
    let least = way.gapL
    for (const k of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const p = spotOn(line, (line.at.at(-1) ?? 0) * k), reachM = way.halfM + way.gapL + 12, inGap = spotOn(line, (line.at.at(-1) ?? 0) * k, -way.halfM - way.gapL * 0.6)
      if (lots.some(({ ring }) => isInside(ring, inGap))) least = 0
      for (const { way: other, line: there, west, east, north, south } of lines) {
        if (other.id === way.id || p.x < west - reachM || p.x > east + reachM || p.z < north - reachM || p.z > south + reachM) continue
        const m = nearestOn(there, p), q = spotOn(there, m), leftM = (q.x - p.x) * Math.sin(p.turnRad) - (q.z - p.z) * Math.cos(p.turnRad), along = Math.cos(q.turnRad - p.turnRad)
        // 横着穿过的归路口管；只差在两头之外的不算并排
        if (leftM < way.halfM || Math.abs(along) < 0.85 || Math.abs((q.x - p.x) * Math.cos(p.turnRad) + (q.z - p.z) * Math.sin(p.turnRad)) > 3) continue
        const freeM = leftM - way.halfM - other.halfM - (along > 0 ? other.walkR : other.walkL)
        least = Math.min(least, along < 0 && other.gapL > 0 ? freeM / 2 : freeM)
      }
    }
    if (least < way.gapL) room.set(way.id, Math.max(0, least))
  }
  return ways.map((way) => { const gapL = room.get(way.id); return gapL === undefined ? way : { ...way, gapL } })
}
/** 横路穿过双向分开的大路，夹在两幅车道当中的一小段：是中间的开口，没有人行道。长过 mostM 就当成两个路口之间的街。推定 */
function openingsOf(roads: readonly RealRoad[], mostM = 60): ReadonlySet<number> {
  const heads = new Map<number, { readonly road: RealRoad; readonly turnRad: number }[]>()
  for (const road of roads) if (road.oneway && road.name) for (const end of [0, 1] as const) {
    const [a, b] = (end === 0 ? road.points.slice(0, 2) : road.points.slice(-2)), id = road.ends[end]
    if (a && b && id >= 0) heads.set(id, [...(heads.get(id) ?? []), { road, turnRad: Math.atan2(b.z - a.z, b.x - a.x) }])
  }
  return new Set(roads.filter(({ name, points, ends }) => (milesOf(points).at(-1) ?? 0) <= mostM && (heads.get(ends[0]) ?? []).some((a) => a.road.name !== name
    && (heads.get(ends[1]) ?? []).some((b) => a.road !== b.road && a.road.name === b.road.name && Math.cos(a.turnRad - b.turnRad) < -0.85))).map(({ id }) => id))
}
/** 双向分开的两条：左手边不远处有一条反向的单行路。返回两条中线离多远 */
function* pairsOf(roads: readonly RealRoad[]): Generator<void, Map<number, number>> {
  const out = new Map<number, number>(), lines = roads.filter((r) => r.oneway && RANK[r.class] >= 3).map((r) => ({ r, line: { points: r.points, at: milesOf(r.points) } }))
  for (const [i, { r, line }] of lines.entries()) {
    if (i % 8 === 7) yield
    const p = spotOn(line, (line.at.at(-1) ?? 0) / 2)
    let best = 34
    for (const other of lines) {
      if (other.r === r || (r.name && other.r.name && r.name !== other.r.name)) continue
      const m = nearestOn(other.line, p), q = spotOn(other.line, m), leftM = (q.x - p.x) * Math.sin(p.turnRad) - (q.z - p.z) * Math.cos(p.turnRad), awayM = Math.hypot(q.x - p.x, q.z - p.z)
      if (leftM > 0 && awayM < best && Math.cos(q.turnRad - p.turnRad) < -0.85) best = awayM
    }
    if (best < 34) out.set(r.id, best)
  }
  return out
}
export function nearestOn({ points, at }: { readonly points: readonly Flat[]; readonly at: readonly number[] }, { x, z }: Flat): number {
  let best = Infinity, m = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    if (!a || !b) continue
    const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0, away = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2
    if (away < best) { best = away; m = (at[i - 1] ?? 0) + Math.sqrt(square) * t }
  }
  return m
}

/** 示意街道编号从这里起，和资料的编号不撞 */
const SKETCH_ID = 1e13
/** 示意街道每隔这么远一处过街 */
const CROSS_M = 260
/** 示意街道：单向两车道，每隔一段一处过街，绿灯一路接着放 */
export function waysOfStreet(street: Street): Way[] {
  const { id, kind, points, at, lengthM } = street, count = Math.max(1, Math.round(lengthM / CROSS_M)), line = { points, at }, base = SKETCH_ID + id * 1000
  return Array.from({ length: count }, (_, k): Way => {
    const fromM = lengthM * k / count, toM = lengthM * (k + 1) / count
    return {
      id: base + k, points: [spotOn(line, fromM), ...points.filter((_p, i) => (at[i] ?? 0) > fromM + 1 && (at[i] ?? 0) < toM - 1), spotOn(line, toM)].map(({ x, z }) => ({ x, z })), rank: 3, paint: 'street', fwd: 2, back: 0,
      halfM: STREET.halfM, laneM: 3.4, bikeM: 2.4, parkM: 0, medianM: 0, walkL: STREET.walkM, walkR: STREET.walkM, gapL: 0, kind, salt: id * 31 + 5, name: null, ends: [k === 0 ? -1 : base + k, k === count - 1 ? -1 : base + k + 1],
    }
  })
}
export const isSketch = ({ id }: { readonly id: number }): boolean => id >= SKETCH_ID

// ---- 接起来 ----

/** 首尾相接、样子一样的两条并成一条 */
function joined(ways: readonly Way[], isNode: (id: number) => boolean): Way[] {
  const byEnd = new Map<number, Way[]>(), alive = new Set(ways)
  const put = (way: Way) => { for (const end of new Set(way.ends)) if (end >= 0) byEnd.set(end, [...(byEnd.get(end) ?? []), way]) }
  const drop = (way: Way) => { alive.delete(way); for (const end of way.ends) byEnd.set(end, (byEnd.get(end) ?? []).filter((own) => own !== way)) }
  ways.forEach(put)
  for (const end of [...byEnd.keys()]) {
    const [a, b, more] = byEnd.get(end) ?? []
    if (!a || !b || more || isNode(end) || a.isShut !== undefined || b.isShut !== undefined || a.fwd !== b.fwd || a.back !== b.back || a.rank !== b.rank || a.name !== b.name || a.lift !== b.lift || a.walkL !== b.walkL || a.isOpening !== b.isOpening) continue
    // 双向的可以倒过来接，单行的要头接尾
    const first = a.ends[1] === end ? a : b.ends[1] === end ? b : flipped(a), other = first === b ? a : b, second = other.ends[0] === end ? other : flipped(other)
    if ((first.fwd !== first.back || first.parkM > 0) && (first !== a && first !== b || second !== a && second !== b)) continue
    drop(a); drop(b)
    const way: Way = { ...first, id: Math.min(a.id, b.id), points: [...first.points, ...second.points.slice(1)], ends: [first.ends[0], second.ends[1]] }
    alive.add(way)
    put(way)
  }
  return [...alive].sort((a, b) => a.id - b.id)
}
const flipped = (way: Way): Way => ({ ...way, points: [...way.points].reverse(), ends: [way.ends[1], way.ends[0]], walkL: way.walkR, walkR: way.walkL })

export interface NetOptions { /** 资料写明有信号灯的路口 */ readonly signals?: ReadonlySet<number>; readonly mids?: ReadonlySet<number> }
export function createNet(ways: readonly Way[], { signals = new Set() }: NetOptions = {}): Net {
  const isMid = (id: number) => id >= SKETCH_ID, streets = joined(ways.filter((w) => w.paint === 'street'), (id) => isMid(id) || signals.has(id))
  const roads = [...ways.filter((w) => w.paint !== 'street'), ...streets].map((way): Road => { const at = milesOf(way.points); return { ...way, at, lengthM: at.at(-1) ?? 0, cut: [0, 0], zebra: [false, false], stop: [false, false], turns: [0, 0] } }).filter((road) => road.lengthM > 2)
  const legs = new Map<number, Leg[]>(), nodes = new Map<number, Node>()
  for (const road of roads) if (road.paint === 'street') for (const end of [0, 1] as const) {
    const id = road.ends[end]
    if (id < 0) continue
    const tip = spotOn(road, end === 0 ? 0 : road.lengthM), inner = spotOn(road, end === 0 ? Math.min(14, road.lengthM / 2) : Math.max(road.lengthM - 14, road.lengthM / 2))
    legs.set(id, [...(legs.get(id) ?? []), { road, end, tip, angle: Math.atan2(inner.z - tip.z, inner.x - tip.x) }])
  }
  for (const [id, list] of legs) {
    if (list.length < 2) continue
    const arms = armsOf(list.sort((a, b) => a.angle - b.angle)), at = { x: list.reduce((s, l) => s + l.tip.x, 0) / list.length, z: list.reduce((s, l) => s + l.tip.z, 0) / list.length }
    const busy = arms.filter(({ legs: own }) => own.some(({ road }) => road.rank >= 3)).length, isCross = arms.length >= 3 && (signals.has(id) || busy >= 4 || (busy >= 3 && chance(id, 3, 201) < 0.6)), kind = isMid(id) ? 'mid' : isCross ? 'cross' : 'open'
    const node: Node = { id, at, legs: arms.flatMap((arm) => arm.legs), arms, kind, hasLamps: kind === 'cross' || (kind === 'mid' && chance(id, 5, 202) < 0.6), startS: isMid(id) ? waveAt(id, list[0]?.road.lengthM ?? CROSS_M) : chance(id, 7, 203) * CYCLE_S, moves: new Map() }
    if (!isMid(id)) cutBack(node)
    if (kind === 'open') passThrough(node)
    else guide(node)
    nodes.set(id, node)
  }
  return { roads, nodes }
}

/** 示意街道的过街一处接一处：车队开到时正好放行。CRUISE_MS 之外多留几秒，见 street-flow.ts */
const waveAt = (id: number, lengthM: number): number => chance(Math.floor(id / 1000) % 1_000_003, 7, 203) * CYCLE_S + (id % 1000) * (lengthM / CRUISE_MS + 6.2)
/** 城里道路的车速，与 street-scenes.json 的 40 km/h 一致 */
export const CRUISE_MS = STREET.speedKmh / 3.6

/** 角度差 28° 以内的算一臂 */
function armsOf(list: readonly Leg[]): Arm[] {
  const groups: Leg[][] = []
  for (const leg of list) { const own = groups.find((g) => g.some((other) => Math.abs(wrap(other.angle - leg.angle)) < 0.49)); if (own) own.push(leg); else groups.push([leg]) }
  const best = (own: readonly Leg[], count: (leg: Leg) => number) => own.reduce<Leg | null>((a, b) => (!b.road.isShut && count(b) > (a ? count(a) : 0) ? b : a), null)
  // 同一臂里并排的几条，从逆时针一侧排到顺时针一侧，转角才找得对邻居
  const middle = (own: readonly Leg[]) => Math.atan2(own.reduce((s, l) => s + Math.sin(l.angle), 0), own.reduce((s, l) => s + Math.cos(l.angle), 0))
  for (const own of groups) { const angle = middle(own), sideM = ({ tip }: Leg) => tip.z * Math.cos(angle) - tip.x * Math.sin(angle); own.sort((a, b) => sideM(a) - sideM(b)) }
  return groups.sort((a, b) => middle(a) - middle(b)).map((own) => ({ legs: own, angle: middle(own), enter: best(own, (leg) => lanesOf(leg.road, leg.end === 1 ? 1 : -1)), leave: best(own, (leg) => lanesOf(leg.road, leg.end === 0 ? 1 : -1)), phase: 0 }))
}
export const isEntering = (leg: Leg): 1 | -1 => (leg.end === 1 ? 1 : -1)
export const isLeaving = (leg: Leg): 1 | -1 => (leg.end === 0 ? 1 : -1)
/** 从路口往外看，这条路右手、左手的半宽 */
const RADIUS_M: Readonly<Record<number, number>> = { 2: 3.5, 3: 5.5, 4: 7.5, 5: 9, 6: 10, 7: 10 }

/** 两条路的路缘线在哪里相交，各离端点多远。差不多平行时为 null */
export function cornerOf(a: Leg, b: Leg, moreM = 0): { readonly at: Flat; readonly aM: number; readonly bM: number } | null {
  // a 的顺时针一侧（右手）挨着 b 的逆时针一侧（左手）
  const p = { x: a.tip.x - Math.sin(a.angle) * (a.road.halfM + moreM), z: a.tip.z + Math.cos(a.angle) * (a.road.halfM + moreM) }, q = { x: b.tip.x + Math.sin(b.angle) * (b.road.halfM + moreM), z: b.tip.z - Math.cos(b.angle) * (b.road.halfM + moreM) }
  const [ax, az, bx, bz] = [Math.cos(a.angle), Math.sin(a.angle), Math.cos(b.angle), Math.sin(b.angle)], cross = ax * bz - az * bx
  if (Math.abs(cross) < 0.3) return null
  const aM = ((q.x - p.x) * bz - (q.z - p.z) * bx) / cross, bM = ((q.x - p.x) * az - (q.z - p.z) * ax) / cross
  return { at: { x: p.x + ax * aM, z: p.z + az * aM }, aM, bM }
}
/** 从 a 顺时针转到 b 要转多少，0 至 2π */
export const turnTo = (a: Leg, b: Leg): number => ((b.angle - a.angle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
/** 路口占多大：每条路退到转角圆弧的起点 */
function cutBack({ legs }: Node): void {
  if (legs.length < 3) return
  const need = legs.map(() => 0)
  legs.forEach((a, i) => {
    const k = (i + 1) % legs.length, b = legs[k]
    if (!b || turnTo(a, b) > Math.PI - 0.25) return // 直着过去的一侧没有转角
    const corner = cornerOf(a, b), radiusM = Math.min(RADIUS_M[a.road.rank] ?? 4, RADIUS_M[b.road.rank] ?? 4)
    if (!corner) return
    need[i] = Math.max(need[i] ?? 0, corner.aM + radiusM)
    need[k] = Math.max(need[k] ?? 0, corner.bM + radiusM)
  })
  legs.forEach(({ road, end }, i) => { road.cut[end] = Math.max(0, Math.min(need[i] ?? 0, road.lengthM * (road.isOpening ? 0.48 : 0.42), 42)) })
}

/** 不停车的相接处：最直的两臂接着走，其他到头 */
function passThrough({ arms, moves }: Node): void {
  const pairs = arms.flatMap((a, i) => arms.slice(i + 1).map((b) => ({ a, b, bend: Math.abs(Math.abs(wrap(a.angle - b.angle)) - Math.PI), rank: Math.min(Math.max(...a.legs.map((l) => l.road.rank)), Math.max(...b.legs.map((l) => l.road.rank))) }))).filter(({ bend }) => bend < 1).sort((p, q) => q.rank - p.rank || p.bend - q.bend)
  const best = pairs[0]
  if (best) for (const [from, to] of [[best.a, best.b], [best.b, best.a]] as const) link(moves, from, to)
}
/** 车道一条对一条，按外侧对齐；非机动车道跟着 */
function link(moves: Node['moves'], from: Arm, to: Arm, taken = new Set<string>()): void {
  const { enter } = from, { leave } = to
  if (!enter || !leave) return
  const way = isEntering(enter), out = isLeaving(leave), nIn = lanesOf(enter.road, way), nOut = lanesOf(leave.road, out)
  const tie = (lane: number, target: number): void => {
    const own = { road: enter.road, way, lane }, next: LaneRef = { road: leave.road, way: out, lane: target }
    if (moves.has(laneKey(own)) || taken.has(laneKey(next))) return
    moves.set(laneKey(own), next)
    taken.add(laneKey(next))
  }
  for (let lane = 0; lane < nIn; lane++) { const target = lane + nOut - nIn; if (target >= 0) tie(lane, target) }
  if (enter.road.bikeM > 0 && leave.road.bikeM > 0) tie(BIKE, BIKE)
}

/** 有灯的路口：排相位，给每条车道定去向。一条出口车道只接一条进口车道，所以谁也不会和谁并到一起 */
function guide(node: Node): void {
  const { arms, moves, id, kind } = node, rankOf = (arm: Arm) => Math.max(...arm.legs.map((l) => l.road.rank))
  const main = [...arms].sort((a, b) => rankOf(b) - rankOf(a)).slice(0, 4).sort((a, b) => a.angle - b.angle), taken = new Set<string>()
  main.forEach((arm, i) => { arm.phase = i })
  for (const arm of arms) if (!main.includes(arm)) arm.phase = -1
  if (kind === 'mid') { const [a, b] = main; if (a && b) { a.phase = b.phase = 0; link(moves, a, b, taken); link(moves, b, a, taken) } }
  else {
    const toward = (arm: Arm, turn: number, within: number) => main.find((other) => other !== arm && Math.abs(wrap(other.angle - (arm.angle + turn))) < within)
    // 从路口往外看，来车的右手边是逆时针的下一臂
    const right = (arm: Arm) => toward(arm, -Math.PI / 2, 0.75), left = (arm: Arm) => toward(arm, Math.PI / 2, 0.75), ahead = (arm: Arm) => toward(arm, Math.PI, 0.62)
    const mode: Turns = main.length === 3 ? 3 : ([0, 1, 1, 2] as const)[Math.floor(chance(id, 11, 204) * 4)] ?? 1
    const tie = (arm: Arm, to: Arm | undefined, side: 'outer' | 'inner'): boolean => {
      const enter = arm.enter, leave = to?.leave
      if (!enter || !leave) return false
      const way = isEntering(enter), out = isLeaving(leave), nIn = lanesOf(enter.road, way), nOut = lanesOf(leave.road, out)
      for (const [lane, target] of side === 'outer' ? [[nIn - 1, nOut - 1], [BIKE, BIKE]] as const : [[0, 0]] as const) {
        if (lane === BIKE && (enter.road.bikeM === 0 || leave.road.bikeM === 0)) continue
        const own = { road: enter.road, way, lane }, next: LaneRef = { road: leave.road, way: out, lane: target }
        if (moves.has(laneKey(own)) || taken.has(laneKey(next))) return false
        moves.set(laneKey(own), next)
        taken.add(laneKey(next))
      }
      return true
    }
    for (const arm of main) {
      if (!arm.enter) continue
      const many = lanesOf(arm.enter.road, isEntering(arm.enter)) > 1
      let turns = 0
      if ((mode & 1) !== 0 && tie(arm, right(arm), 'outer')) turns |= 1
      if ((mode & 2) !== 0 && (many || !ahead(arm)) && tie(arm, left(arm), 'inner')) turns |= 2
      arm.enter.road.turns[arm.enter.end] = turns as Turns // 只会是 0 至 3
    }
    for (const arm of main) { const to = ahead(arm); if (to) link(moves, arm, to, taken) }
  }
  for (const arm of arms) for (const { road, end } of arm.legs) {
    const comes = arm.phase >= 0 && lanesOf(road, end === 1 ? 1 : -1) > 0
    road.stop[end] = comes
    road.zebra[end] = arm.phase >= 0 && (kind === 'cross' || comes)
  }
}

/** 这一臂的斑马线在哪几个相位没有车经过，人可以走 */
export function walkPhases(node: Node, arm: Arm): number[] {
  if (node.kind === 'mid') return [2]
  const busy = new Set([arm.phase])
  for (const other of node.arms) {
    const enter = other.enter
    if (!enter || other.phase < 0) continue
    for (const lane of [0, 1, 2, 3, 4, 5, BIKE]) { const to = node.moves.get(laneKey({ road: enter.road, way: isEntering(enter), lane })); if (to && arm.legs.some((leg) => leg.road === to.road && isLeaving(leg) === to.way)) busy.add(other.phase) }
  }
  return [0, 1, 2, 3].filter((phase) => !busy.has(phase))
}
