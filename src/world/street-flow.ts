import type { StreetKind } from '../line/street-scenes.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import { BIKE, CRUISE_MS, CYCLE_S, isEntering, isSketch, laneKey, laneOffM, lanesOf, milesOf, PHASE_S, spotOn, STOP_M, type LaneRef, type Lift, type Net, type Node, type Road } from './street-net.ts'

// 车和骑车的人怎么走。不逐帧推演：位置直接由时间算出来，同一时刻总是同一批，跳到哪一刻都行。
// 每条车道每个周期放同样多的车，第 i 辆比前一辆晚 lagS 起步、落后 gapM。自由行驶、排队、放行三条曲线取最靠后的一条，
// 三条曲线对第 i 辆都是同样的平移，所以前后两辆永远至少隔 gapM，不会叠在一起。

interface Pace { readonly cruiseMs: number; readonly gapM: number; readonly lagS: number; readonly pickMs2: number; /** 从开始收油到停住走多远 */ readonly easeM: number }
const CAR: Pace = { cruiseMs: CRUISE_MS, gapM: 7, lagS: 1.1, pickMs2: 1.8, easeM: 30 }, RIDER: Pace = { cruiseMs: 5.2, gapM: 2.6, lagS: 0.75, pickMs2: 1.1, easeM: 9 }
/** 一次放行多少份位置。路口一臂一个相位，过街处放得久 */
const CARS_A_PHASE = 9, CARS_A_WAVE = 22, RIDERS_A_PHASE = 8, RIDERS_A_WAVE = 24
/** 起步后 u 秒走了多远 */
const launched = ({ cruiseMs, pickMs2 }: Pace, u: number): number => { const top = cruiseMs / pickMs2; return u <= 0 ? 0 : u < top ? pickMs2 * u * u / 2 : cruiseMs * (u - top / 2) }
/** 两条曲线取小，接头处按匀减速过渡。整体平移时跟着平移 */
const softMin = (a: number, b: number, easeM: number): number => { const h = Math.max(easeM - Math.abs(a - b), 0) / easeM; return Math.min(a, b) - h * h * easeM / 4 }

/** 一条车道上从放行到下一处停车的一程 */
export interface Run {
  /** 起点的车道，见 laneKey */
  readonly key: string
  readonly road: Road
  readonly lane: number
  /** 从外往里数第几条，转弯前后不变 */
  readonly row: number
  readonly pace: Pace
  readonly points: readonly Flat[]
  readonly at: readonly number[]
  readonly lengthM: number
  /** 前面这么长在转弯，车慢下来；slow 是慢到几成 */
  readonly bendM: number; readonly slow: number
  /** 按匀速折算的长度 */
  readonly spanM: number
  readonly fromS: number
  /** null 是一直开到头 */
  readonly toS: number | null
  readonly count: number
  /** 从哪条车道来。null 是从路的尽头来的 */
  readonly feeder: LaneRef | null
  readonly before: Road | null
  /** 这一程排得下几辆 */
  cap: number
  /** 下一程的车道，见 laneKey */
  readonly toLane: string | null
  next: Run | null
  previous: Run | null
  /** 一路上抬起来的几段 */
  readonly lifts: readonly Lift[]
  readonly box: readonly [west: number, north: number, east: number, south: number]
}
export type VehicleKind = 'sedan' | 'suv' | 'van' | 'taxi' | 'bus' | 'truck' | 'sprinkler' | 'sweeper' | 'ebike' | 'bike' | 'trike'
export const VEHICLE_M: Readonly<Record<VehicleKind, number>> = { sedan: 4.6, suv: 4.7, van: 5, taxi: 4.6, bus: 11.4, truck: 8.6, sprinkler: 8.2, sweeper: 5.6, ebike: 1.75, bike: 1.7, trike: 2.4 }
export interface Mover extends Flat {
  /** 路面多高 */
  readonly y: number
  readonly id: string
  readonly kind: VehicleKind
  readonly turnRad: number
  readonly speedMs: number
  readonly isBraking: boolean
  /** 往哪边转：1 右，-1 左，0 直行 */
  readonly bend: number
  /** 走过的路程，轮子照着转 */
  readonly rolledM: number
  readonly shown: number
  readonly tone: number
}

const right = (road: Road, way: 1 | -1, lane: number, m: number) => { const own = way === 1 ? m : road.lengthM - m, p = spotOn(road, own, laneOffM(road, way, lane)); return { x: p.x, z: p.z } }
/** 车道在一条路上的中线，从 fromM 到 toM，里程按行车方向数 */
function laneLine(road: Road, way: 1 | -1, lane: number, fromM: number, toM: number): Flat[] {
  const own = road.at.map((m) => (way === 1 ? m : road.lengthM - m)).filter((m) => m > fromM + 0.5 && m < toM - 0.5).sort((a, b) => a - b)
  // 折点上横向取前后的平均，转弯处不错开
  return [right(road, way, lane, fromM), ...own.map((m) => { const a = right(road, way, lane, m - 0.4), b = right(road, way, lane, m + 0.4); return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } }), right(road, way, lane, toM)]
}
const headOf = (road: Road, way: 1 | -1) => road.cut[way === 1 ? 0 : 1], tailOf = (road: Road, way: 1 | -1) => road.lengthM - road.cut[way === 1 ? 1 : 0]
const nodeAt = (net: Net, road: Road, way: 1 | -1, end: 'from' | 'to'): Node | undefined => net.nodes.get(road.ends[(way === 1) === (end === 'to') ? 1 : 0])

/** 从 a 到 b 的弯：两头各顺着自己的方向 */
export function curve(a: Flat, aRad: number, b: Flat, bRad: number, count: number): Flat[] {
  const reachM = Math.hypot(b.x - a.x, b.z - a.z) * (0.36 + 0.2 * Math.min(1, Math.abs(Math.sin((bRad - aRad) / 2)))), p = { x: a.x + Math.cos(aRad) * reachM, z: a.z + Math.sin(aRad) * reachM }, q = { x: b.x - Math.cos(bRad) * reachM, z: b.z - Math.sin(bRad) * reachM }
  return Array.from({ length: count + 1 }, (_, i) => { const t = i / count, u = 1 - t; return { x: u * u * u * a.x + 3 * u * u * t * p.x + 3 * u * t * t * q.x + t * t * t * b.x, z: u * u * u * a.z + 3 * u * u * t * p.z + 3 * u * t * t * q.z + t * t * t * b.z } })
}

/** 整张路网的行程。每条车道从放行处或路的尽头出发，走到下一处停车 */
export function createRuns(net: Net): Run[] {
  const fed = new Map<string, LaneRef>(), runs: Run[] = [], byStart = new Map<string, Run>()
  for (const node of net.nodes.values()) for (const { enter } of node.arms) if (enter) for (const lane of [0, 1, 2, 3, 4, 5, BIKE]) {
    const own = { road: enter.road, way: isEntering(enter), lane }, to = node.moves.get(laneKey(own))
    if (to) fed.set(laneKey(to), own)
  }
  for (const road of net.roads) for (const way of [1, -1] as const) {
    const count = lanesOf(road, way)
    if (count === 0 || road.isShut) continue
    for (const lane of [...Array(count).keys(), ...(road.bikeM > 0 ? [BIKE] : [])]) {
      const own: LaneRef = { road, way, lane }, feeder = fed.get(laneKey(own)) ?? null, from = nodeAt(net, road, way, 'from')
      if (feeder && from?.kind === 'open') continue // 从前一条路接着过来的，不另起一程
      const run = follow(net, own, feeder, from ?? null)
      runs.push(run)
      byStart.set(laneKey(own), run)
    }
  }
  for (const run of runs) { const to = run.toLane && byStart.get(run.toLane); if (to) { run.next = to; to.previous = run } }
  return runs
}

const TOUCH_M = { car: 2.3, rider: 1.45 } as const, SAMPLE_M = 3, CELL_M = 3
/** 资料里有些路并得太近，或者交叉处没有路口：小路让大路，挤在一起的车道不放车。抬起来的路排在最前，汇进来的匝道让它。每隔一会儿让出来一次 */
export function* settleRuns(runs: readonly Run[]): Generator<void> {
  const cells = new Map<number, { readonly x: number; readonly y: number; readonly z: number; readonly run: Run }[]>(), keyOf = (i: number, j: number) => i * 1_000_003 + j
  const order = [...runs].sort((a, b) => b.lifts.length - a.lifts.length || b.road.rank - a.road.rank || (a.lane === BIKE ? 1 : 0) - (b.lane === BIKE ? 1 : 0) || a.road.id - b.road.id)
  for (const [k, run] of order.entries()) {
    if (k % 40 === 39) yield
    if (run.cap === 0) continue
    const own: Spotted[] = []
    let isBlocked = false
    // 转弯的一段在路口里，由相位分开
    for (let m = run.bendM + 4; m < run.lengthM - 1 && !isBlocked; m += SAMPLE_M) {
      const p = spotOn(run, m), y = highOf(run, p), i = Math.floor(p.x / CELL_M), j = Math.floor(p.z / CELL_M)
      own.push({ x: p.x, y, z: p.z, i, j })
      for (let a = i - 1; a <= i + 1 && !isBlocked; a++) for (let b = j - 1; b <= j + 1 && !isBlocked; b++) for (const other of cells.get(keyOf(a, b)) ?? []) {
        const nearM = run.lane === BIKE || other.run.lane === BIKE ? TOUCH_M.rider : TOUCH_M.car
        if (Math.abs(other.y - y) < 3 && Math.hypot(other.x - p.x, other.z - p.z) < nearM) { isBlocked = true; break }
      }
    }
    if (isBlocked) { run.cap = 0; continue }
    for (const { x, y, z, i, j } of own) { const key = keyOf(i, j), list = cells.get(key); if (list) list.push({ x, y, z, run }); else cells.set(key, [{ x, y, z, run }]) }
  }
}
interface Spotted extends Flat { readonly y: number; readonly i: number; readonly j: number }

function follow(net: Net, start: LaneRef, feeder: LaneRef | null, from: Node | null): Run {
  const { road, way, lane } = start, pace = lane === BIKE ? RIDER : CAR, points: Flat[] = []
  let bendM = 0, slow = 1
  if (feeder && from) {
    const stopAt = tailOf(feeder.road, feeder.way) - STOP_M, a = laneLine(feeder.road, feeder.way, feeder.lane, stopAt, stopAt + 0.6), p = a[0], mouth = laneLine(road, way, lane, headOf(road, way), headOf(road, way) + 0.6), q = mouth[0]
    const aRad = Math.atan2((a.at(-1)?.z ?? 0) - (p?.z ?? 0), (a.at(-1)?.x ?? 0) - (p?.x ?? 0)), bRad = Math.atan2((mouth.at(-1)?.z ?? 0) - (q?.z ?? 0), (mouth.at(-1)?.x ?? 0) - (q?.x ?? 0))
    if (p && q) {
      const line = from.kind === 'mid' ? [p, q] : [p, ...curve({ x: p.x + Math.cos(aRad) * STOP_M, z: p.z + Math.sin(aRad) * STOP_M }, aRad, q, bRad, 12)], turned = Math.abs(Math.sin(bRad - aRad))
      points.push(...line.slice(0, -1))
      bendM = milesOf(line).at(-1) ?? 0
      slow = turned > 0.5 ? (Math.sin(bRad - aRad) > 0 ? 0.6 : 0.72) : 1
    }
  }
  let own = start, toS: number | null = null, toLane: string | null = null
  const visited = new Set<string>(), lifts = new Set<Lift>()
  for (;;) {
    visited.add(laneKey(own))
    if (own.road.lift) lifts.add(own.road.lift)
    const node = nodeAt(net, own.road, own.way, 'to'), isStop = own.road.stop[own.way === 1 ? 1 : 0], toM = tailOf(own.road, own.way) - (isStop ? STOP_M : 0), fromM = Math.min(headOf(own.road, own.way), toM - 1)
    points.push(...laneLine(own.road, own.way, own.lane, fromM, toM))
    const next = node?.moves.get(laneKey(own))
    if (isStop && node) {
      const arm = node.arms.find(({ enter }) => enter?.road === own.road && isEntering(enter) === own.way)
      toS = node.startS + (arm?.phase ?? 0) * PHASE_S
      toLane = next ? laneKey(next) : null
      break
    }
    if (!next || visited.has(laneKey(next))) break
    own = next
  }
  const at = milesOf(points), lengthM = at.at(-1) ?? 0, isWave = isSketch(road), count = lane === BIKE ? (isWave ? RIDERS_A_WAVE : RIDERS_A_PHASE) : isWave ? CARS_A_WAVE : CARS_A_PHASE
  const arm = feeder && from ? from.arms.find(({ enter }) => enter?.road === feeder.road && isEntering(enter) === feeder.way) : undefined
  const fromS = from && feeder ? from.startS + (arm?.phase ?? 0) * PHASE_S : toS !== null && isWave ? toS - lengthM / pace.cruiseMs - 8 : chance(road.id, way * 8 + lane, 210) * CYCLE_S
  const xs = points.map((p) => p.x), zs = points.map((p) => p.z), run: Run = {
    key: laneKey(start), road, lane, row: lane === BIKE ? BIKE : lanesOf(road, way) - 1 - lane, pace, points, at, lengthM, bendM, slow, spanM: bendM / slow + lengthM - bendM, fromS, toS, count, feeder, before: feeder?.road ?? null, cap: count, next: null, previous: null, toLane, lifts: [...lifts],
    box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
  }
  run.cap = roomOf(run)
  return run
}

/** 从起点算起，第 i 份位置在 t 时刻的三条曲线。batch 是下一处第几个周期放行 */
const waitOf = ({ fromS, toS, spanM, pace: { cruiseMs, pickMs2, easeM } }: Run): number => {
  // 开到停车线时，要比放行晚到的那条曲线领先一个 easeM，换到下一程才接得上
  if (toS === null) return 0
  const leastS = (easeM + spanM + cruiseMs * cruiseMs / 2 / pickMs2) / cruiseMs
  return toS + Math.ceil((leastS - (toS - fromS)) / CYCLE_S) * CYCLE_S - fromS
}
/** sinceS 是这一批在起点放行以后多久。负的是还没出发 */
function placeAt(run: Run, i: number, sinceS: number, waitS: number): number {
  const { pace, spanM, toS, count } = run, { lagS, gapM, easeM } = pace, own = sinceS - i * lagS, free = launched(pace, own) - i * gapM
  if (toS === null) return free
  const goes = spanM + launched(pace, own - waitS) - i * gapM, tail = spanM + launched(pace, sinceS - waitS + CYCLE_S - (count + i) * lagS) - (count + i) * gapM
  return softMin(free, softMin(goes, tail, easeM), easeM)
}
/** 排队排到了路口里的几份不放车 */
function roomOf(run: Run): number {
  const { pace, count, spanM, toS } = run
  if (toS === null) return spanM < 40 ? 0 : count
  const waitS = waitOf(run)
  for (let i = 0; i < count; i++) {
    // 刚过起点那一刻
    let enterS = i * pace.lagS + Math.sqrt(2 * i * pace.gapM / pace.pickMs2)
    if (i * pace.gapM > pace.cruiseMs ** 2 / 2 / pace.pickMs2) enterS = i * pace.lagS + i * pace.gapM / pace.cruiseMs + pace.cruiseMs / 2 / pace.pickMs2
    const tail = spanM + launched(pace, enterS - waitS + CYCLE_S - (count + i) * pace.lagS) - (count + i) * pace.gapM
    if (Math.min(tail, spanM - i * pace.gapM) < pace.easeM + 4) return i
  }
  return count
}

/** 车和人的多少：busy 是高峰，night 是夜里，都是 0 至 1 */
export interface Tide { readonly night: number; readonly busy: number }
export const tideShare = ({ night, busy }: Tide): number => (0.8 + 0.2 * busy) * (1 - 0.62 * night)

const KINDS: readonly VehicleKind[] = ['sedan', 'suv', 'taxi', 'sedan', 'van', 'sedan', 'suv', 'sedan', 'taxi', 'sedan', 'suv']
const isLong = (kind: VehicleKind): boolean => kind === 'bus' || kind === 'truck' || kind === 'sprinkler'
/** 第 i 份位置上是什么车。只看位置和街的种类，转过弯还是同一种 */
export function kindOf(run: Run, i: number): VehicleKind {
  const { kind, rank } = run.road
  if (run.lane === BIKE) return i % 9 === 7 ? 'trike' : i % 5 < 3 ? 'ebike' : 'bike'
  const own = i % 11
  if (run.row === 0 && rank >= 3) {
    if (own === 2 && kind.busShare >= 0.1) return 'bus'
    if (own === 6 && kind.truckShare >= 0.03) return 'truck'
    if (own === 4 && kind.truckShare >= 0.3) return 'truck'
    if (i === 15) return 'sprinkler'
    if (i === 19) return 'sweeper'
  }
  return KINDS[(own + run.row * 4) % KINDS.length] ?? 'sedan'
}
function isThere(run: Run, i: number, share: number): boolean {
  const { kind, rank, salt } = run.road
  if (i >= run.cap || i >= (run.next?.cap ?? Infinity)) return false
  // 长车占两份位置
  if (run.lane !== BIKE && i > 0 && isLong(kindOf(run, i - 1))) return false
  const full = run.lane === BIKE ? bikesOf(kind) : Math.min(1, kind.carsPerKm / 26 + 0.12) * (rank <= 2 ? 0.45 : 1)
  return isLong(kindOf(run, i)) ? share > 0.35 : chance(salt, i * 16 + run.row, 211) < full * share
}
const bikesOf = ({ id }: StreetKind): number => (id === 'field' || id === 'port' ? 0.2 : id === 'works' || id === 'village' ? 0.35 : id === 'lane' || id === 'estate' || id === 'campus' ? 0.8 : 0.6)

const FADE_M = 22
/** 从里程（按匀速折算）换成沿线走了多远 */
const alongOf = ({ bendM, slow }: Run, s: number): number => (s < bendM / slow ? s * slow : s - bendM / slow + bendM)

/** at 附近 reachM 以内的车和骑车的人 */
export function moversNear(runs: readonly Run[], { x, z }: Flat, reachM: number, timeS: number, tide: Tide): Mover[] {
  const out: Mover[] = [], share = tideShare(tide)
  for (const run of runs) {
    const { box: [west, north, east, south], cap, spanM, lengthM, fromS, pace, road, lane, row } = run
    if (cap === 0 || x < west - reachM || x > east + reachM || z < north - reachM || z > south + reachM) continue
    const waitS = waitOf(run), longestS = (run.toS === null ? spanM / pace.cruiseMs : waitS) + run.count * (pace.lagS + pace.gapM / pace.cruiseMs) + 12
    for (let batch = Math.ceil((timeS - fromS - longestS) / CYCLE_S); batch <= Math.floor((timeS - fromS) / CYCLE_S); batch++) {
      const sinceS = timeS - fromS - batch * CYCLE_S
      for (let i = 0; i < run.count; i++) {
        const s = placeAt(run, i, sinceS, waitS)
        // 头一辆等灯时正好停在线上，还算在这一程
        if (s < 0 || (s >= spanM && (run.toS === null || sinceS - i * pace.lagS >= waitS))) continue
        const isHere = isThere(run, i, share), wasHere = run.previous ? isThere(run.previous, i, share) : false
        if (!isHere && !wasHere) continue
        const m = alongOf(run, s), before = placeAt(run, i, sinceS - 0.3, waitS), then = placeAt(run, i, sinceS - 0.6, waitS), factor = m < run.bendM ? run.slow : 1, speedMs = (s - before) / 0.3 * factor
        // 换了一程，前一程有而这一程没有的，过了路口渐渐收掉；反过来渐渐长出来
        const since = Math.max(0, Math.min(1, (m - run.bendM) / FADE_M)), leaves = run.next || run.toS !== null ? 1 : Math.min(1, (lengthM - m) / FADE_M)
        const shown = Math.min(isHere && wasHere ? 1 : isHere ? since : 1 - since, leaves)
        if (shown <= 0.02) continue
        const kind = kindOf(run, i), halfM = VEHICLE_M[kind] / 2, a = spotOn(run, m), b = spotOn(run, m - halfM * 2 * 0.85), turnRad = m > halfM * 2 ? Math.atan2(a.z - b.z, a.x - b.x) : tailRad(run, a, m, halfM), sideM = lane === BIKE ? (chance(i, 3, 212) - 0.5) * Math.max(0, road.bikeM - 1.1) : 0
        // 车头在 m，车身中心往后半个车长
        const cx = a.x - Math.cos(turnRad) * halfM - Math.sin(turnRad) * sideM, cz = a.z - Math.sin(turnRad) * halfM + Math.cos(turnRad) * sideM
        if (Math.hypot(cx - x, cz - z) > reachM) continue
        const mine = chance(road.salt, i * 16 + row, 213), theirs = run.before ? chance(run.before.salt, i * 16 + row, 213) : mine
        out.push({ id: `${run.key}:${batch}:${i}`, kind, x: cx, y: highOf(run, { x: cx, z: cz }), z: cz, turnRad, speedMs, isBraking: speedMs < 0.4 || speedMs / factor - (before - then) / 0.3 < -0.22, bend: run.slow < 1 && m < run.bendM ? (run.slow < 0.65 ? 1 : -1) : 0, rolledM: m, shown, tone: since < 0.5 ? theirs : mine })
      }
    }
  }
  return out
}
const highOf = ({ lifts }: Run, at: Flat): number => Math.max(0, ...lifts.map((lift) => lift(at)))
/** 刚过起点，车尾还在前一程上：顺着前一程的方向 */
function tailRad(run: Run, a: Flat, m: number, halfM: number): number {
  const start = spotOn(run, 0), backM = halfM * 1.7 - m, tail = backM > 0 ? { x: start.x - Math.cos(start.turnRad) * backM, z: start.z - Math.sin(start.turnRad) * backM } : spotOn(run, m - halfM * 1.7)
  return Math.atan2(a.z - tail.z, a.x - tail.x)
}

/** 灯：0 红、1 黄、2 绿。绿灯只亮到这一批放完，后来的车赶上的是黄灯 */
export function carLamp(node: Node, phase: number, timeS: number): 0 | 1 | 2 {
  const at = ((timeS - node.startS - phase * PHASE_S) % CYCLE_S + CYCLE_S) % CYCLE_S, goM = node.kind === 'mid' ? 38 : 16.5
  return at < goM ? 2 : at < goM + 3 ? 1 : 0
}
/** 行人灯绿不绿，见 walkPhases。最后几秒不让再进 */
export const walkLamp = (node: Node, phases: readonly number[], timeS: number): boolean => { const at = ((timeS - node.startS) % CYCLE_S + CYCLE_S) % CYCLE_S; return phases.some((phase) => at >= phase * PHASE_S + 1 && at < phase * PHASE_S + 12) }
