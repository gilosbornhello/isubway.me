import type { DoorSide } from '../line/metro-doors.ts'
import { gateAt } from '../line/gate-gaps.ts'
import { isAtGate } from '../line/metro-gates.ts'
import type { Person } from './crowd.ts'
import type { Range } from './frame.ts'
import { isSlimIsland, type Block, type Hall, type HallSide } from './station-hall.ts'

// 全网驾驶的站台乘客。谁在哪只由布局、停站记录和时刻算出，不逐帧累加：暂停就停住，重开就回到当初。
// 只看，不影响停站时间、计分和存档。人数、站位、步速都是推定。

/** 一次停站。时刻都是游戏时间 */
export interface MetroVisit {
  /** 车头实际停在哪 */
  readonly frontM: number
  /** 开的是哪一侧，null 是没有资料，两侧都开 */
  readonly side: DoorSide | null
  /** 门开始动 */
  readonly alignS: number
  /** 门全开了、开始关门，还没有就是 null */
  readonly openS: number | null
  readonly closeS: number | null
  /** 这一趟从这里出发：开局门就开着，没有人下车 */
  readonly isStart?: boolean
}
/** 和 data/shanghai/metro-drive.json 的开关门时间一致，测试里核对 */
export const DOOR_TIMES = { openS: 2.5, closeS: 3 } as const

export interface MetroPerson extends Person { readonly id: string; /** 身材，乘在标准身高上 */ readonly size: number }
type Looks = Pick<MetroPerson, 'id' | 'size' | 'body' | 'palette' | 'seed'>
/** m 沿线，u 是离本线中线多远，不分左右 */
type Spot = readonly [m: number, u: number]
interface Waiting extends Looks { readonly side: -1 | 1; readonly doorM: number; /** 站在门的哪边多远 */ readonly byM: number; readonly u: number; readonly rank: number }
interface Standing extends Looks { readonly m: number; readonly lateral: number; readonly turn: number }
export interface CrowdSetting { readonly hall: Hall; /** 各客门在车头后多远 */ readonly doors: readonly number[]; readonly halfM: number; /** 车到这里就不再往前开，没有人上车 */ readonly isTerminus: boolean }
export interface MetroCrowd extends CrowdSetting {
  readonly waiting: readonly Waiting[]
  /** 不上这趟车的：等对面的车、坐着歇的 */
  readonly standing: readonly Standing[]
  readonly random: (i: number, salt: number) => number
}

const SPEED_MS = 1.25
/** 每侧最多这么多人等、这么多人下 */
const MOST = { waiting: 42, leaving: 11, last: 18 } as const
/** 都从站台边（黄线那条边）量起。门口正中留空，队伍分站两旁 */
const QUEUE = { fromEdgeM: 1.08, spreadM: 0.3, besideM: 1.02, everyM: 0.62, holdM: 0.85, most: 5, /** 相邻车门近过这么多，两边的队伍会碰上，少排一个 */ roomyM: 5.2 } as const
/** 下车的人出门走到这条道上，再顺着它去楼梯。站牌立柱在它里侧，柱子和楼梯在外侧 */
const LANE_M = 4.1
/** 先下后上：下车的一个接一个，上车的等他们过去 */
const TURN = { leaveEveryS: 0.85, boardAfterS: 2.6, startAfterS: 0.4, boardEveryS: 1.05 } as const
/** 关门开始后这么久门还够宽。到那时整个身子还没过门扇的，就不进 */
const SQUEEZE_S = 1.4
/** 进了楼梯：地下往上走，露天往下走。走这么远就看不见了 */
const STAIR = { up: { riseM: 4.2, shareM: 0.62 }, down: { sink: 0.55, lengthM: 3.4 } } as const
const APART_M = 0.75
/** 最后一扇车门往后这么远还算在门边上 */
const UNSERVED_M = 3

const hash = (text: string): number => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return h >>> 0 }
/** 同一座站每次都是同一串数 */
function randomOf(base: number): (i: number, salt: number) => number {
  return (i, salt) => { let h = Math.imul(base ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 15), 0x297a2d39); return ((h ^ (h >>> 13)) >>> 0) / 0x1_0000_0000 }
}
const distance = (a: Spot, b: Spot): number => Math.hypot(b[0] - a[0], b[1] - a[1])
const lengthOf = (path: readonly Spot[]): number => path.reduce((sum, at, i) => sum + distance(path[i - 1] ?? at, at), 0)
function pointAt(path: readonly Spot[], alongM: number): Spot {
  let left = Math.max(0, alongM), at: Spot = path[0] ?? [0, 0]
  for (const to of path.slice(1)) {
    const long = distance(at, to)
    if (left < long) return [at[0] + (to[0] - at[0]) * left / long, at[1] + (to[1] - at[1]) * left / long]
    left -= long
    at = to
  }
  return at
}
const ease = (t: number): number => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x) }
/** 面朝哪里：0 是行车方向，顺时针为正。toTrack 是面朝自己这侧的轨道 */
const toTrack = (side: number): number => -side * Math.PI / 2

// ---- 谁在哪等 ----

export function planMetroCrowd(setting: CrowdSetting): MetroCrowd {
  const { hall, doors, isTerminus } = setting, random = randomOf(hash(`${hall.design.style.seed}`))
  const looks = (id: string, i: number): Looks => ({ id, body: Math.floor(random(i, 1) * 3), palette: Math.floor(random(i, 2) * 8), seed: random(i, 3), size: random(i, 4) < 0.07 ? 0.72 : 0.93 + 0.13 * random(i, 5) })
  const waiting: Waiting[] = [], standing: Standing[] = [], share = Math.min(1.7, 28 / doors.length), gapM = Math.min(...doors.map((m, i) => Math.abs(m - (doors[i - 1] ?? Infinity))))
  for (const { side, nearM } of hall.sides) {
    let count = 0
    if (!isTerminus && !isShutSide(hall, side)) doors.forEach((doorM, door) => {
      // 队伍连同停车误差都要在站台上
      const base = hall.stopM - doorM, i = (side + 2) * 1000 + door * 10, isOn = base > hall.fromM + 6 && base < hall.toM - 5
      const people = isOn ? Math.min(QUEUE.most - (gapM < QUEUE.roomyM ? 1 : 0), Math.floor(share * (door < 8 ? 3.2 : 2.6) * random(i, 6) + 0.6)) : 0, first = random(i, 7) < 0.5 ? -1 : 1
      for (let rank = 0; rank < people && count < MOST.waiting; rank++, count++) {
        const back = Math.floor(rank / 2)
        waiting.push({ ...looks(`w${side}-${door}-${rank}`, i + rank), side, doorM, rank, byM: (rank % 2 ? -first : first) * (QUEUE.besideM + back * QUEUE.everyM + 0.12 * random(i + rank, 8)), u: nearM + QUEUE.fromEdgeM + back * 0.12 + QUEUE.spreadM * random(i + rank, 9) })
      }
    })
  }
  for (const place of idleSpots(hall, random, doors)) standing.push({ ...looks(`s${standing.length}`, 9000 + standing.length), ...place })
  return { ...setting, waiting, standing, random }
}

/** 一岛两侧的站，车在这一侧不开门：站台画着，没有人排在关着的门前 */
const isShutSide = ({ look }: Hall, side: number): boolean => look.isTwin === true && look.side !== 'both' && look.side !== null && (look.side === 'left' ? -1 : 1) !== side

/** 不上这趟车的人：岛的另一边、对面站台上等车的，还有在长椅、柱子边上歇着的 */
function idleSpots(hall: Hall, random: MetroCrowd['random'], doors: readonly number[]): Pick<Standing, 'm' | 'lateral' | 'turn'>[] {
  const out: Pick<Standing, 'm' | 'lateral' | 'turn'>[] = [], lengthM = hall.toM - hall.fromM, { across, mate } = hall
  /** 对面的站台跟着对向轨道弯，人也跟着挪 */
  const shiftAt = (m: number): number => (mate && hall.trackM !== null ? (mate.offsetAt(m) ?? hall.trackM) - hall.trackM : 0)
  const add = (m: number, lateral: number, turn: number, blocks: readonly Block[]): void => {
    const u = Math.abs(lateral)
    // 不靠着东西，也不堵楼梯口
    if (blocks.some((b) => (m > b.fromM - 0.4 && m < b.toM + 0.4 && u > b.nearM - 0.4 && u < b.farM + 0.4) || (b.mouthM !== undefined && Math.abs(m - b.mouthM) < 1.3)) ||out.some((other) => Math.hypot(other.m - m, other.lateral - lateral) < APART_M)) return
    out.push({ m, lateral, turn })
  }
  const along = (i: number, salt: number) => hall.fromM + 3 + (lengthM - 6) * random(i, salt), count = Math.round(Math.min(14, 4 + lengthM / 13))
  if (across) for (let i = 0; i < count; i++) if (along(i, 20) < across.toM - 1) add(along(i, 20), shiftAt(along(i, 20)) + across.side * (across.nearM + 1.05 + 0.5 * random(i, 21)), toTrack(across.side) + 0.5 * (random(i, 22) - 0.5), [])
  // 短车停在长站台上，后面开不了门的一段没有人等
  const leastM = hall.look.longest ? hall.stopM - (doors.at(-1) ?? 0) - UNSERVED_M : -Infinity
  for (const own of hall.sides) {
    const { side, farM, isIsland, blocks } = own
    if (isSlimIsland(own)) continue // 只站得下等车的
    if (isIsland) for (let i = 0; i < count; i++) add(along(i, 30), side * (farM - 1.05 - 0.4 * random(i, 31)), -toTrack(side) + 0.5 * (random(i, 32) - 0.5), blocks)
    // 门不开的一侧没有人朝这一股等车；是岛的，另一边还等着对面的车
    if (isShutSide(hall, side)) continue
    const depthM = Math.max(0, farM - (isIsland ? 2.6 : 0.6) - 4.85), from = out.length
    // 等下一班的：站在走道外侧，多半面朝轨道，三成带着同伴。侧式站台只有这一边有人，多放一些；两侧都是站台的分着放
    for (let i = 0; i < (isIsland ? 16 : 46) && out.length - from < (isIsland ? 12 : 26 / hall.sides.length ** 2); i++) {
      const m = along(i, 40 + side), u = 4.85 + depthM * random(i, 43 + side), turn = random(i, 47) < 0.7 ? toTrack(side) + 0.7 * (random(i, 46) - 0.5) : 2 * Math.PI * random(i, 46)
      if (m < leastM) continue
      add(m, side * u, turn, blocks)
      if (random(i, 48) < 0.3 && m + 0.8 < hall.toM - 3) add(m + 0.8, side * u, turn + (random(i, 49) - 0.5), blocks)
    }
  }
  return out
}

// ---- 下车的人往哪走 ----

interface Leaver extends Looks { readonly side: -1 | 1; readonly delayS: number; readonly path: readonly Spot[]; /** 从这里起在楼梯上 */ readonly stairM: number; /** 走到这里就看不见了。站定不走的是无穷 */ readonly goneM: number }
const plans = new WeakMap<MetroCrowd, Map<string, readonly Leaver[]>>()
/** 停在哪、开哪侧定了，下车的人和路就定了。算一次记住 */
function leaversOf(crowd: MetroCrowd, visit: MetroVisit): readonly Leaver[] {
  if (visit.isStart || isShutOut(crowd.hall, visit)) return []
  const made = plans.get(crowd) ?? new Map<string, readonly Leaver[]>(), key = `${visit.frontM} ${visit.side}`, own = made.get(key) ?? planLeavers(crowd, visit)
  plans.set(crowd, made)
  made.set(key, own)
  return own
}
/** 站台门对不上，没有打开：没有人上下 */
const isShutOut = (hall: Hall, visit: MetroVisit): boolean => hall.sides.some(({ side }) => { const gate = opens(visit, side) ? gateAt(hall, side) : null; return gate !== null && !isAtGate(gate.toleranceM, visit.frontM - hall.stopM) })
const opens = ({ side }: MetroVisit, own: number): boolean => side === null || side === 'both' || (side === 'left' ? -1 : 1) === own

function planLeavers({ hall, doors, halfM, isTerminus, random }: MetroCrowd, visit: MetroVisit): Leaver[] {
  const out: Leaver[] = [], most = isTerminus ? MOST.last : MOST.leaving, chance = Math.min(0.85, (isTerminus ? 22 : 13) / doors.length)
  for (const side of hall.sides) if (opens(visit, side.side)) {
    let count = 0
    doors.forEach((doorM, door) => {
      const at = visit.frontM - doorM, i = (side.side + 2) * 2000 + door * 10
      if (at < hall.fromM + 2 || at > hall.toM - 2 || random(i, 50) > chance) return
      for (let rank = 0; rank < (random(i, 51) < 0.35 ? 2 : 1) && count < most; rank++) {
        const looks: Looks = { id: `l${side.side}-${door}-${rank}`, body: Math.floor(random(i + rank, 52) * 3), palette: Math.floor(random(i + rank, 53) * 8), seed: random(i + rank, 54), size: 0.94 + 0.12 * random(i + rank, 55) }
        // 去最近的楼梯；和先出门的人会碰上，就换一座楼梯，再不行这个人不下
        const stairs = side.blocks.filter(({ kind }) => kind === 'stair').sort((a, b) => Math.abs((a.mouthM ?? 0) - at) - Math.abs((b.mouthM ?? 0) - at))
        const found = stairs.map((stair) => leaverTo(hall, side, stair, looks, [at, halfM - 0.5 - 0.55 * rank], rank * TURN.leaveEveryS + 0.05)).find((next) => next && out.every((other) => other.side !== side.side || !meets(other, next)))
        if (!found) break
        out.push(found)
        count++
      }
    })
  }
  return out
}
function leaverTo(hall: Hall, { side }: HallSide, stair: Block, looks: Looks, from: Spot, delayS: number): Leaver | null {
  const mouthM = stair.mouthM ?? stair.fromM, inward = mouthM === stair.fromM ? 1 : -1, u = stair.nearM + (stair.farM - stair.nearM) * 0.27, run = stair.toM - stair.fromM - 0.4
  const way: Spot[] = [from, [from[0], LANE_M], [mouthM - inward * 0.3, LANE_M], [mouthM - inward * 0.25, u], [mouthM + inward * run, u]], stairM = lengthOf(way.slice(0, 4)) + 0.6
  return { ...looks, side, delayS, path: way, stairM, goneM: stairM + (hall.isUnder ? run * STAIR.up.shareM : STAIR.down.lengthM) }
}
const alongOf = ({ delayS }: Pick<Leaver, 'delayS'>, sinceS: number): number => Math.max(0, sinceS - delayS) * SPEED_MS
/** 两个人在同一时刻会不会挨得太近 */
function meets(a: Leaver, b: Leaver): boolean {
  const lastS = Math.min(a.goneM / SPEED_MS + a.delayS, b.goneM / SPEED_MS + b.delayS)
  for (let s = 0; s < lastS; s += 0.15) if (distance(pointAt(a.path, alongOf(a, s)), pointAt(b.path, alongOf(b, s))) < 0.52) return true
  return false
}

// ---- 这一刻在哪 ----

/** 走在路上的人：朝着前进的方向，刚起步、快停下时转得慢一点 */
function walkerAt(looks: Looks, side: number, path: readonly Spot[], alongM: number, isMoving: boolean, restTurn: number, height: number): MetroPerson {
  const [m, u] = pointAt(path, alongM), back = pointAt(path, alongM - 0.2), ahead = pointAt(path, alongM + 0.2), going = Math.atan2(side * (ahead[1] - back[1]), ahead[0] - back[0]), turned = ease(alongM / 0.4)
  let by = going - restTurn
  by -= 2 * Math.PI * Math.round(by / (2 * Math.PI))
  return { ...looks, m, lateral: side * u, height, turn: restTurn + by * turned, walkedM: alongM, stride: isMoving ? 1 : 0 }
}

/** visit 是在这座站的停站记录，没停过就是 null。以后的时刻不知道，所以没发生的事都写 null */
export function metroPeopleAt(crowd: MetroCrowd, visit: MetroVisit | null, nowS: number): MetroPerson[] {
  const { hall, waiting, standing } = crowd, { topM } = hall
  const out = standing.map((person): MetroPerson => ({ ...person, height: topM, walkedM: 0, stride: 0 }))
  for (const person of waiting) { const own = visit && opens(visit, person.side) && !isShutOut(hall, visit) ? boarderAt(crowd, person, visit, nowS) : waiterAt(crowd, person, 0, false); if (own) out.push(own) }
  if (visit && nowS >= visit.alignS) for (const person of leaversOf(crowd, visit)) { const own = leaverAt(crowd, person, visit, nowS); if (own) out.push(own) }
  return out
}

function waiterAt({ hall }: MetroCrowd, { doorM, byM, u, side, rank: _, ...looks }: Waiting, movedM: number, isMoving: boolean): MetroPerson {
  return { ...looks, m: hall.stopM - doorM + byM + movedM, lateral: side * u, height: hall.topM, turn: toTrack(side) + 0.6 * (looks.seed - 0.5), walkedM: Math.abs(movedM), stride: isMoving ? 0.6 : 0 }
}
/** 上车：车停偏了，先跟着门挪；下车的走完，一个一个从门口正中进去。赶不上就留在黄线后面 */
function boarderAt(crowd: MetroCrowd, person: Waiting, visit: MetroVisit, nowS: number): MetroPerson | null {
  // 有站台门的站，队伍排在站台门口，不跟着车门挪
  const { hall, halfM } = crowd, offM = gateAt(hall, person.side) ? 0 : visit.frontM - hall.stopM, { openS, closeS } = visit, shift = ease((nowS - visit.alignS) / (visit.isStart ? 0.01 : DOOR_TIMES.openS - 0.05)), still = waiterAt(crowd, person, offM * shift, shift > 0 && shift < 1 && Math.abs(offM) > 0.3)
  if (openS === null || nowS < openS) return still
  const { side, doorM, byM, u, rank } = person, edgeM = (hall.sides.find((own) => own.side === side)?.nearM ?? 1.65), door = visit.frontM - doorM, from = hall.stopM + offM - doorM + byM, inside = byM > 0 ? 1.05 : -1.05
  const path: Spot[] = [[from, u], [door, edgeM + QUEUE.holdM], [door, halfM - 0.5], [door + inside, halfM - 0.95]], holdM = distance([from, u], [door, edgeM + QUEUE.holdM]), clearM = holdM + edgeM + QUEUE.holdM - (halfM - 0.35)
  const startS = openS + (visit.isStart ? TURN.startAfterS : TURN.boardAfterS) + rank * TURN.boardEveryS, endM = lengthOf(path)
  if (closeS !== null && nowS >= closeS) {
    if (startS >= closeS) return still
    if (nowS >= closeS + DOOR_TIMES.closeS && startS + clearM / SPEED_MS <= closeS + SQUEEZE_S) return null // 门关好了，车里的人不再画
    if (startS + clearM / SPEED_MS > closeS + SQUEEZE_S) { const alongM = Math.min(holdM, (nowS - startS) * SPEED_MS); return walkerAt(person, side, path.slice(0, 2), alongM, alongM < holdM, still.turn, hall.topM) }
  }
  const alongM = (nowS - startS) * SPEED_MS
  if (alongM <= 0) return still
  // 往车厢里面走开，到了滑开的门扇后面就看不见了
  return alongM >= endM ? null : walkerAt(person, side, path, alongM, true, still.turn, hall.topM)
}
function leaverAt({ hall }: MetroCrowd, person: Leaver, visit: MetroVisit, nowS: number): MetroPerson | null {
  const alongM = visit.openS === null ? 0 : alongOf(person, nowS - visit.openS), { path, side, stairM, goneM } = person
  if (alongM >= goneM) return null
  // 开始关门还没迈步的就不下了，门关好以后随车走，不再画
  if (visit.openS !== null && visit.closeS !== null && visit.openS + person.delayS >= visit.closeS) return nowS < visit.closeS + DOOR_TIMES.closeS ? walkerAt(person, side, path, 0, false, -toTrack(side), hall.topM) : null
  const onStairM = Math.max(0, alongM - stairM), height = hall.topM + (hall.isUnder ? onStairM * STAIR.up.riseM / (goneM - stairM) * STAIR.up.shareM : -onStairM * STAIR.down.sink)
  return walkerAt(person, side, path, alongM, alongM > 0, -toTrack(side), height)
}

/** 这座站的停站记录。停过不止一次（环线绕回来的是另一个里程）取最近的一次 */
export function visitAt(visits: readonly MetroVisit[], hall: Range): MetroVisit | null {
  return visits.filter(({ frontM }) => frontM > hall.fromM && frontM < hall.toM).at(-1) ?? null
}
