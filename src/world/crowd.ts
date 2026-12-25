import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import type { SimEvent } from '../core/index.ts'
import type { Section, TrackFrame } from './frame.ts'
import { scatter, type StationMaterials } from './materials.ts'
import { DOOR, footprintOf, isClear, ISLAND, type Footprint, type StationPlan } from './station.ts'

// 站台上的人。谁在哪里只由线路、时刻、车头里程和车门事件算出，不逐帧累加：
// 暂停就停住，重开就回到当初，换一批对象结果也一样。人的样子、站位和步速都是推定。

/** 人数三档见 docs/02 第 11.6 节，选哪一档由 T12 接 */
export const CROWD_SIZES = { low: 12, normal: 24, high: 40 } as const
export const BODY_TYPES = 3
export const PALETTES = 4
/** 肩宽一半，连同一点余量 */
export const BODY_RADIUS_M = 0.25

/** 02 第 11.5 节：开门时 8 至 15 人走入 */
export const boardersFor = (total: number): number => Math.max(8, Math.min(15, Math.round(total / 2)))
/** 下车的人另算，不占候车的人数。取双数，一个门两个。人数没有资料，推定 */
export const alightersFor = (total: number): number => Math.max(4, Math.min(8, 2 * Math.round(total / 8)))

// ---- 停站记录 ----

/** 车门在一座站开着的那段时间。frontM 是当时车头的里程；closeS 是开始响关门提示音的时刻，还没按为 null */
export interface DoorVisit { readonly station: number; readonly frontM: number; readonly openS: number; readonly closeS: number | null }

const TICK_S = 0.02
/** 第 tick 步走完的时刻 */
const endOf = (tick: number): number => (tick + 1) * TICK_S

/** 只看内核的车门事件。始发站开局就开着门，没有「门已开完」这一条 */
export function visitsOf(events: readonly SimEvent[], stopsM: readonly number[], fromStation = 0): DoorVisit[] {
  const visits: DoorVisit[] = [{ station: fromStation, frontM: stopsM[fromStation] ?? 0, openS: 0, closeS: null }]
  let errorM = 0
  for (const event of events) {
    if (event.type === 'arrived') errorM = event.errorM
    if (event.type === 'doorOpened') visits.push({ station: event.station, frontM: (stopsM[event.station] ?? 0) + errorM, openS: endOf(event.tick), closeS: null })
    const last = visits.at(-1)
    if (event.type === 'doorClosing' && last?.station === event.station) visits[visits.length - 1] = { ...last, closeS: endOf(event.tick) }
  }
  return visits
}

// ---- 站位 ----

/** 从候车处走到车里 */
export interface Route { readonly doorM: number; readonly side: 1 | -1; readonly delayS: number; readonly speedMs: number }
export interface Passenger {
  readonly body: number
  readonly palette: number
  readonly seed: number
  readonly m: number
  readonly lateral: number
  /** 面朝哪里：0 是行车方向，顺时针为正 */
  readonly turn: number
  /** 不上车的为 null，他们等对面方向的车 */
  readonly route: Route | null
}
/** 坐到这一站的人。门开之前站在车里门边 */
export interface Rider extends Pick<Passenger, 'body' | 'palette' | 'seed'> {
  readonly route: Route
  /** 出门以后依次走过这几处，在最后一处站定 */
  readonly way: readonly Spot[]
}
export interface CrowdPlan { readonly people: readonly Passenger[]; readonly riders: readonly Rider[] }
export interface CrowdNeeds { /** 各客门在车头后多远，由前到后 */ readonly doors: readonly number[]; readonly total: number }

/** 不上车的人散在站台前部这么长一段里，左侧视角看得到 */
const SPREAD_M = 78
const TRIES = 400

export function planCrowd(plan: StationPlan, { doors, total }: CrowdNeeds): CrowdPlan {
  const boarders = boardersFor(total), blocks = [...plan.columns.map(footprintOf), ...plan.stairs, ...plan.benches]
  const random = (i: number, salt: number) => scatter(i, salt, 211 + plan.index)
  // 始发站没有人下车。上下车隔一个门错开，谁也不挡谁
  const riderCount = plan.index === 0 ? 0 : alightersFor(total), isForRiders = (door: number) => door % 2 === 1 && door < riderCount
  const boardingDoors = doors.filter((_, door) => !isForRiders(door)), riderDoors = doors.filter((_, door) => isForRiders(door))
  const people: Passenger[] = []
  for (let i = 0; i < total; i++) {
    const looks = { body: i % BODY_TYPES, palette: i % PALETTES, seed: random(i, 1) }
    // 一个门两个人，分站两旁，让出门口
    const doorM = boardingDoors[Math.floor(i / 2)], side = i % 2 === 0 ? 1 : -1
    if (i < boarders) {
      if (doorM === undefined) throw new RangeError('车门不够分')
      const lateral = -2.8 - 0.4 * random(i, 2), m = plan.stopM - doorM + side * (0.95 + 0.25 * random(i, 3))
      // 靠前的先走：授权开门时车停过了头，后面那个要从他站的地方经过
      const route: Route = { doorM, side, delayS: 0.3 + (side === 1 ? 0 : 2.2) + 4 * random(Math.floor(i / 2), 4), speedMs: 1.15 + 0.2 * random(i, 5) }
      people.push({ ...looks, m, lateral, turn: Math.PI / 2 + 0.5 * (random(i, 6) - 0.5), route })
    } else people.push({ ...looks, ...findSpot(plan, blocks, people, (salt) => random(i, salt)), route: null })
  }
  const riders: Rider[] = []
  for (let i = 0; i < riderCount; i++) {
    const doorM = riderDoors[Math.floor(i / 2)], side = i % 2 === 0 ? 1 : -1
    if (doorM === undefined) throw new RangeError('车门不够分')
    // 多数人往后走，所以靠后的先出门，另一个跟在后面，不必横穿
    const route: Route = { doorM, side, delayS: (side === -1 ? 0.2 : 1.3) + 0.4 * random(i, 8),speedMs: 1.15 + 0.2 * random(i, 9) }
    const looks = { body: (i + 1) % BODY_TYPES, palette: (i + 2) % PALETTES, seed: random(i, 3) }
    riders.push(findWayOut(plan, blocks, { people, riders }, { ...looks, route }, (salt) => random(i + total, salt)))
  }
  return { people, riders }
}

/** 停车误差和授权开门的范围，下车的路在这几处都要走得通 */
const WAY_ERRORS_M = [-0.25, 0, 0.25, 0.6, 1, 1.5] as const
const WAY_STEP_M = 0.15
const WAY_TRIES = 1600
/** 与别人的中心至少隔这么远 */
const WAY_GAP_M = 0.6

/** 给下车的人找一处站定的地方：从车门直着走过去，一路不碰东西、不碰候车和上车的人，也不和先找好的下车的人相遇 */
function findWayOut(plan: StationPlan, blocks: readonly Footprint[], { people, riders }: CrowdPlan, rider: Omit<Rider, 'way'>, random: (salt: number) => number): Rider {
  const doorM = plan.stopM - rider.route.doorM
  for (let k = 0; k < WAY_TRIES; k++) {
    const pick = (i: number) => random(10 + 5 * k + i)
    // 多数往后走，那边有楼梯，驾驶位回头也看得到背影
    const awayM = (4 + 12 * pick(0)) * (pick(1) < 0.8 ? -1 : 1), end: Spot = [doorM + awayM, -3.9 - 5.8 * pick(2)]
    // 先试直着走；柱子或人挡着时，出门几米内拐一次
    const found: Rider = { ...rider, way: k < WAY_TRIES / 4 ? [end] : [[doorM + 2 - 6 * pick(3), -3.4 - 3 * pick(4)], end] }
    if (end[0] < plan.platform.toM - 1.5 && WAY_ERRORS_M.every((errorM) => isWayClear(plan.stopM + errorM, blocks, { people, riders }, found))) return found
  }
  throw new Error(`${plan.name.zh}：第 ${riders.length + 1} 个下车的人找不到路`)
}

function isWayClear(frontM: number, blocks: readonly Footprint[], { people, riders }: CrowdPlan, rider: Rider): boolean {
  const trip = alightingTrip(rider, frontM), endM = lengthOf(trip.path), others = people.map((person) => (person.route ? boardingTrip(person, person.route, frontM).path : [[person.m, person.lateral]] as const))
  for (let alongM = 0; alongM < endM + WAY_STEP_M; alongM += WAY_STEP_M) {
    const at = pointAt(trip.path, Math.min(alongM, endM)), [m, lateral] = at, spot = { fromM: m - BODY_RADIUS_M, toM: m + BODY_RADIUS_M, lateral, halfWidthM: BODY_RADIUS_M }
    if (!blocks.every((block) => isClear(spot, block, 0.08)) || others.some((path) => distanceToPath(at, path) < WAY_GAP_M)) return false
  }
  // 下车的人之间只看同一时刻：路可以交叉，人不能相遇
  const visit = { station: 0, frontM, openS: 0, closeS: null }, positionOf = (other: Trip, nowS: number) => pointAt(other.path, walkOf(other, visit, nowS).alongM)
  const trips = riders.map((other) => alightingTrip(other, frontM)), lastS = Math.max(0, ...[trip, ...trips].map((other) => other.delayS + lengthOf(other.path) / other.speedMs + 1))
  for (let nowS = 0; nowS < lastS; nowS += 0.1) {
    const at = positionOf(trip, nowS)
    if (trips.some((other) => distance(at, positionOf(other, nowS)) < WAY_GAP_M)) return false
  }
  return true
}

/** 找一处空地：不碰东西，离别人至少 0.7 m，也不占上车的路 */
function findSpot(plan: StationPlan, blocks: readonly Footprint[], others: readonly Passenger[], random: (salt: number) => number): Pick<Passenger, 'm' | 'lateral' | 'turn'> {
  for (let k = 0; k < TRIES; k++) {
    const m = plan.platform.toM - 2 - SPREAD_M * random(10 + 2 * k), lateral = -4.6 - 5.3 * random(11 + 2 * k)
    const spot = { fromM: m - BODY_RADIUS_M, toM: m + BODY_RADIUS_M, lateral, halfWidthM: BODY_RADIUS_M }
    if (!blocks.every((block) => isClear(spot, block, 0.15)) || others.some((other) => Math.hypot(other.m - m, other.lateral - lateral) < 0.7)) continue
    return { m, lateral, turn: -Math.PI / 2 + 1.4 * (random(7) - 0.5) }
  }
  throw new Error(`${plan.name.zh}：站台上放不下这么多人`)
}

// ---- 走动 ----

export interface Person {
  readonly body: number
  readonly palette: number
  readonly seed: number
  readonly m: number
  readonly lateral: number
  readonly height: number
  readonly turn: number
  /** 从起步算起走了多远，步子按它摆 */
  readonly walkedM: number
  /** 0 站着，1 正常步幅 */
  readonly stride: number
}

/** 等门时最靠前站到这里，脚尖不过黄线 */
const HOLD_M = ISLAND.edgeM - 0.95
/** 走到这里，整个身子都过了门扇 */
const CLEAR_M = -1.2
const LANE_M = 0.33
const INSIDE = { lateral: 0.15, asideM: 0.8 } as const
/** 提示音响 2 s 门才动。算下来这么久以内过得去的继续走，过不去的停下等 */
const HURRY_S = 1.8
const START_S = 0.5

type Spot = readonly [m: number, lateral: number]
const distance = (a: Spot, b: Spot): number => Math.hypot(b[0] - a[0], b[1] - a[1])
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x))
const ease = (x: number): number => clamp01(x) ** 2 * (3 - 2 * clamp01(x))

function pointAt(path: readonly Spot[], alongM: number): Spot {
  let left = alongM
  for (const [i, from] of path.entries()) {
    const to = path[i + 1]
    if (!to) return from
    const lengthM = distance(from, to)
    if (left <= lengthM) return [from[0] + (to[0] - from[0]) * left / lengthM, from[1] + (to[1] - from[1]) * left / lengthM]
    left -= lengthM
  }
  return [NaN, NaN]
}

/** 起步后 tS 走了多远、多快。头半秒逐渐加到步速 */
function pace(speedMs: number, tS: number): { readonly alongM: number; readonly nowMs: number } {
  if (tS <= 0) return { alongM: 0, nowMs: 0 }
  return tS < START_S ? { alongM: speedMs * tS * tS / 2 / START_S, nowMs: speedMs * tS / START_S } : { alongM: speedMs * (tS - START_S / 2), nowMs: speedMs }
}

/** 过门的一趟路：start 起步，赶不上关门就停在 hold，过了 clear 整个身子都离开了门扇 */
interface Trip extends Pick<Route, 'delayS' | 'speedMs'> { readonly path: readonly [start: Spot, hold: Spot, clear: Spot, ...rest: Spot[]] }
interface Walk { readonly alongM: number; readonly stride: number }

const lengthOf = (path: readonly Spot[]): number => path.reduce((sum, at, i) => sum + distance(path[i - 1] ?? at, at), 0)

/** 点到折线的最近距离 */
function distanceToPath(at: Spot, path: readonly Spot[]): number {
  return Math.min(...path.map((from, i) => {
    const to = path[i + 1] ?? from, m = to[0] - from[0], lateral = to[1] - from[1], square = m * m + lateral * lateral
    const t = square > 0 ? clamp01(((at[0] - from[0]) * m + (at[1] - from[1]) * lateral) / square) : 0
    return distance(at, [from[0] + m * t, from[1] + lateral * t])
  }))
}

function boardingTrip({ m, lateral }: Passenger, { doorM, side, delayS, speedMs }: Route, frontM: number): Trip {
  const laneM = frontM - doorM + side * LANE_M
  return { delayS, speedMs, path: [[m, lateral], [laneM, HOLD_M], [laneM, CLEAR_M], [frontM - doorM + side * INSIDE.asideM, INSIDE.lateral]] }
}

/** 下车：从门里站的地方直着出门，过了黄线再转向要去的地方 */
const ALIGHT = { standM: -0.75, holdM: -0.95, clearM: -1.85, turnM: -2.3 } as const

function alightingTrip({ way, route: { doorM, side, delayS, speedMs } }: Rider, frontM: number): Trip {
  const laneM = frontM - doorM + side * LANE_M
  return { delayS, speedMs, path: [[laneM, ALIGHT.standM], [laneM, ALIGHT.holdM], [laneM, ALIGHT.clearM], [laneM, ALIGHT.turnM], ...way] }
}

function walkOf({ path, delayS, speedMs }: Trip, { openS, closeS }: DoorVisit, nowS: number): Walk {
  const [start, hold, clear] = path
  const holdM = distance(start, hold), clearM = holdM + distance(hold, clear), endM = lengthOf(path), startS = openS + delayS
  if (closeS !== null && nowS > closeS && startS + START_S / 2 + clearM / speedMs > closeS + HURRY_S) {
    // 赶不上：从当时的速度慢下来，停在门的这一边。上车的停在黄线后面，下车的留在车里
    const { alongM, nowMs } = pace(speedMs, closeS - startS), leftM = holdM - alongM
    if (nowMs === 0) return { alongM: 0, stride: 0 }
    const fade = Math.exp(-nowMs * (nowS - closeS) / leftM)
    return { alongM: alongM + leftM * (1 - fade), stride: nowMs / speedMs * fade }
  }
  const { alongM, nowMs } = pace(speedMs, nowS - startS)
  return { alongM: Math.min(alongM, endM), stride: nowMs / speedMs * clamp01((endM - alongM) / 0.4) }
}

/** 走了 alongM 的人。车里的跟着车走 */
function walker(still: Person, path: readonly Spot[], { alongM, stride }: Walk, trainMovedM: number): Person {
  const at = pointAt(path, alongM), from = pointAt(path, Math.max(0, alongM - 0.2)), to = pointAt(path, alongM + 0.2)
  const along = Math.atan2(to[1] - from[1], to[0] - from[0])
  return {
    ...still, m: at[0] + (at[1] >= CLEAR_M ? trainMovedM : 0), lateral: at[1], walkedM: alongM, stride,
    height: ISLAND.heightM + (DOOR.bottomM - ISLAND.heightM) * ease((at[1] - ISLAND.edgeM + 0.1) / 0.3),
    turn: still.turn + (along - still.turn) * ease(alongM / 0.5),
  }
}

/** visit 是在这座站的停站记录，门还没开完时为 null。frontM 是车头现在的里程，上了车的人跟着走 */
export function peopleAt({ people }: CrowdPlan, visit: DoorVisit | null, nowS: number, frontM: number): Person[] {
  return people.map((passenger): Person => {
    const { body, palette, seed, m, lateral, turn, route } = passenger
    const still = { body, palette, seed, m, lateral, height: ISLAND.heightM, turn, walkedM: 0, stride: 0 }
    if (!route || !visit) return still
    const trip = boardingTrip(passenger, route, visit.frontM), walk = walkOf(trip, visit, nowS)
    return walk.alongM <= 0 ? still : walker(still, trip.path, walk, frontM - visit.frontM)
  })
}

/** 到这一站下车的人。门没开完时 visit 为 null，他们站在车里，跟着车走 */
export function ridersAt({ riders }: CrowdPlan, visit: DoorVisit | null, nowS: number, frontM: number): Person[] {
  return riders.map((rider): Person => {
    const { body, palette, seed } = rider, trip = alightingTrip(rider, visit?.frontM ?? frontM), [[m, lateral]] = trip.path, trainMovedM = visit ? frontM - visit.frontM : 0
    const still = { body, palette, seed, m: m + trainMovedM, lateral, height: DOOR.bottomM, turn: -Math.PI / 2, walkedM: 0, stride: 0 }
    const walk = visit && walkOf(trip, visit, nowS)
    return walk && walk.alongM > 0 ? walker(still, trip.path, walk, trainMovedM) : still
  })
}

// ---- 形体 ----

/** 衣着分几块上色，配色表在材质里 */
const SLOT = { skin: 0, top: 1, bottom: 2, dark: 3, bag: 4 } as const
type Ring = readonly [y: number, halfX: number, halfZ: number, x?: number, z?: number]
/** 会摆的部分：绕 pivotM 高处前后摆，swing 为正先往前。isHead 会左右看 */
interface Limb { readonly swing: number; readonly pivotM: number; readonly isHead?: boolean }
const STILL: Limb = { swing: 0, pivotM: 0 }
export interface Figure { readonly heightM: number; readonly widthScale: number; readonly coatM: number; readonly hasBag: boolean }
/** 外套下摆高度不同，一种背包 */
export const FIGURES: readonly Figure[] = [
  { heightM: 1.74, widthScale: 1, coatM: 0.8, hasBag: false },
  { heightM: 1.62, widthScale: 0.9, coatM: 0.62, hasBag: false },
  { heightM: 1.68, widthScale: 1.05, coatM: 0.84, hasBag: true },
]
const SIDES = 10

/** 面朝 −z，脚底在 0。先按 1.74 m 的人写，再整体缩放。sides 是一圈几条边，全网驾驶的人多，用得少些 */
export function buildFigure({ heightM, widthScale, coatM, hasBag }: Figure, sides = SIDES): BufferGeometry {
  const positions: number[] = [], slots: number[] = [], limbs: number[] = [], indices: number[] = [], scale = heightM / 1.74
  /** 一圈圈椭圆连成的管子，由下往上，两头收口 */
  const tube = (rings: readonly Ring[], slot: number | ((y: number, z: number) => number), { swing, pivotM, isHead = false }: Limb): void => {
    const first = positions.length / 3
    const closed = [rings[0], ...rings, rings.at(-1)].flatMap((ring, i, all) => ring ? [i === 0 || i === all.length - 1 ? [ring[0], 0.001, 0.001, ring[3], ring[4]] as const : ring] : [])
    for (const [y, halfX, halfZ, x = 0, z = 0] of closed) for (let j = 0; j < sides; j++) {
      const angle = j / sides * 2 * Math.PI, atZ = z + Math.sin(angle) * halfZ
      positions.push((x + Math.cos(angle) * halfX) * scale * widthScale, y * scale, atZ * scale)
      slots.push(typeof slot === 'number' ? slot : slot(y, atZ))
      limbs.push(swing, pivotM * scale, isHead ? 1 : 0)
    }
    for (let i = 0; i + 1 < closed.length; i++) for (let j = 0; j < sides; j++) {
      const a = first + i * sides + j, b = first + i * sides + (j + 1) % sides
      indices.push(a, a + sides, b + sides, a, b + sides, b)
    }
  }
  for (const side of [-1, 1]) {
    const x = side * 0.085, leg: Limb = { swing: side, pivotM: 0.86 }, arm: Limb = { swing: -side * 0.7, pivotM: 1.4 }
    tube([[0, 0.045, 0.12, x, -0.035], [0.05, 0.047, 0.12, x, -0.035], [0.09, 0.04, 0.06, x, 0]], SLOT.dark, leg)
    tube([[0.07, 0.05, 0.056, x], [0.45, 0.06, 0.066, x], [0.76, 0.072, 0.084, x], [0.88, 0.05, 0.06, x * 0.8]], SLOT.bottom, leg)
    tube([[0.82, 0.036, 0.042, side * 0.222, -0.03], [1.1, 0.042, 0.048, side * 0.218], [1.36, 0.052, 0.058, side * 0.195], [1.42, 0.03, 0.04, side * 0.17]], SLOT.top, arm)
    tube([[0.74, 0.02, 0.028, side * 0.222, -0.04], [0.79, 0.03, 0.038, side * 0.222, -0.035], [0.84, 0.024, 0.03, side * 0.222, -0.03]], SLOT.skin, arm)
  }
  // 下摆要宽过腿，迈步时裤腿才不会戳出来
  tube([[coatM, 0.195, 0.165], [0.86, 0.18, 0.14], [0.98, 0.16, 0.115], [1.2, 0.175, 0.12], [1.36, 0.185, 0.11], [1.43, 0.12, 0.08], [1.47, 0.06, 0.06]], SLOT.top, STILL)
  const head: Limb = { swing: 0, pivotM: 1.5, isHead: true }
  tube([[1.44, 0.048, 0.05, 0, 0.005], [1.53, 0.048, 0.055, 0, 0]], SLOT.skin, head)
  tube([[1.5, 0.04, 0.05, 0, -0.03], [1.54, 0.062, 0.078, 0, -0.015], [1.61, 0.075, 0.095], [1.68, 0.066, 0.085, 0, 0.005], [1.72, 0.036, 0.05, 0, 0.01], [1.735, 0.01, 0.01, 0, 0.01]], SLOT.skin, head)
  // 头发是单独一层壳，露出脸
  tube([[1.54, 0.066, 0.05, 0, 0.045], [1.61, 0.083, 0.068, 0, 0.038], [1.67, 0.079, 0.1, 0, 0.006], [1.72, 0.05, 0.07, 0, 0.004], [1.74, 0.012, 0.012, 0, 0.004]], SLOT.dark, head)
  if (hasBag) tube([[1, 0.12, 0.06, 0, 0.17], [1.04, 0.14, 0.08, 0, 0.18], [1.3, 0.135, 0.075, 0, 0.175], [1.38, 0.09, 0.04, 0, 0.155]], SLOT.bag, STILL)

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('slot', new BufferAttribute(new Float32Array(slots), 1))
  geometry.setAttribute('limb', new BufferAttribute(new Float32Array(limbs), 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** 脚下的影子：中间深、边上透明的圆片，半径 1 */
export function buildShadow(): BufferGeometry {
  const COUNT = 20, positions = [0, 0, 0], colors = [0, 0, 0, 0.62], indices: number[] = []
  for (const [radius, alpha] of [[0.5, 0.36], [1, 0]] as const) for (let j = 0; j < COUNT; j++) {
    const angle = j / COUNT * 2 * Math.PI
    positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    colors.push(0, 0, 0, alpha)
  }
  for (let j = 0; j < COUNT; j++) {
    const a = 1 + j, b = 1 + (j + 1) % COUNT
    indices.push(0, b, a, a, b, b + COUNT, a, b + COUNT, a + COUNT)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 4))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// ---- 画 ----

export interface CrowdMoment { readonly plan: StationPlan; readonly visit: DoorVisit | null; readonly timeS: number; readonly frontM: number; readonly origin: Section
  /** 列车画出来了没有。没画时，门开之前也不画车里等着下车的人 */
  readonly hasTrain?: boolean
}
export interface Crowd {
  readonly objects: readonly Object3D[]
  place(moment: CrowdMoment): void
  dispose(): void
}
export interface CrowdOptions extends CrowdNeeds {
  readonly frame: TrackFrame
  readonly plans: readonly StationPlan[]
  /** peopleDepth 给了才投影 */
  readonly materials: Pick<StationMaterials, 'people' | 'shadow'> & Partial<Pick<StationMaterials, 'peopleDepth'>>
}

/** 走一个来回（左右各一步）前进多远 */
export const STRIDE_M = 1.35
const UP = new Vector3(0, 1, 0)

export function createCrowd({ frame, plans, doors, total, materials }: CrowdOptions): Crowd {
  const crowds = new Map(plans.map((plan) => [plan.id, planCrowd(plan, { doors, total })]))
  const mostOf = (count: (crowd: CrowdPlan) => number) => Math.max(...[...crowds.values()].map(count))
  const countOf = (body: number) => mostOf(({ people, riders }) => [...people, ...riders].filter((person) => person.body === body).length)
  const bodies = FIGURES.map((figure, i) => {
    const geometry = buildFigure(figure), stance = new InstancedBufferAttribute(new Float32Array(countOf(i) * 4), 4)
    geometry.setAttribute('stance', stance)
    const mesh = new InstancedMesh(geometry, materials.people, countOf(i))
    mesh.name = `body-${i}`
    if (materials.peopleDepth) {
      mesh.castShadow = mesh.receiveShadow = true
      mesh.customDepthMaterial = materials.peopleDepth
    }
    return { mesh, stance }
  })
  const shadows = new InstancedMesh(buildShadow(), materials.shadow, total + mostOf(({ riders }) => riders.length) + Math.max(...plans.map(({ columns, benches }) => columns.length + benches.length)))
  shadows.name = 'shadows'
  const meshes = [...bodies.map(({ mesh }) => mesh), shadows]
  for (const mesh of meshes) mesh.frustumCulled = false // 人散在几十米里，整体的包围球没有用
  const matrix = new Matrix4(), position = new Vector3(), turned = new Quaternion(), size = new Vector3()

  return {
    objects: meshes,
    place({ plan, visit, timeS, frontM, origin, hasTrain = false }) {
      const crowd = crowds.get(plan.id)
      if (!crowd) throw new RangeError(`没有 ${plan.id} 的乘客`)
      const next = FIGURES.map(() => 0)
      let shadowCount = 0
      const set = (mesh: InstancedMesh, i: number, { m, lateral, height, turn }: Pick<Person, 'm' | 'lateral' | 'height' | 'turn'>, halfX = 1, halfZ = 1): void => {
        const section = frame.at(m), [x, y, z] = section.place(lateral, height)
        mesh.setMatrixAt(i, matrix.compose(position.set(x - origin.x, y - origin.y, z - origin.z), turned.setFromAxisAngle(UP, -section.heading - turn), size.set(halfX, 1, halfZ)))
      }
      /** 影子浮起一点，不和地面抢 */
      const shade = (m: number, lateral: number, height: number, halfX: number, halfZ: number): void =>
        set(shadows, shadowCount++, { m, lateral, height: height + 0.008, turn: 0 }, halfX, halfZ)

      const riders = visit || hasTrain ? ridersAt(crowd, visit, timeS, frontM) : []
      for (const person of [...peopleAt(crowd, visit, timeS, frontM), ...riders]) {
        const body = bodies[person.body], i = next[person.body]
        if (!body || i === undefined) continue
        next[person.body] = i + 1
        set(body.mesh, i, person)
        body.stance.setXYZW(i, person.walkedM / STRIDE_M * 2 * Math.PI, person.stride, person.seed, person.palette)
        shade(person.m, person.lateral, person.height, 0.36, 0.36)
      }
      for (const { m, lateral, halfM } of plan.columns) shade(m, lateral, ISLAND.heightM, halfM * 1.9, halfM * 1.9)
      for (const { fromM, toM, lateral, halfWidthM } of plan.benches) shade((fromM + toM) / 2, lateral, ISLAND.heightM, halfWidthM * 2, (toM - fromM) * 0.62)
      shadows.count = shadowCount
      for (const [i, { mesh, stance }] of bodies.entries()) {
        mesh.count = next[i] ?? 0
        stance.needsUpdate = true
      }
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
    },
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose()
        mesh.dispose()
      }
    },
  }
}
