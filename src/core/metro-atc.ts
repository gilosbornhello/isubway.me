import type { MetroCommand, MetroRules } from './metro.ts'
import { helpOf } from './metro-glide.ts'
import { msToKmh } from './units.ts'

// 全网「按限速开」的超速防护。规则沿用 1 号线三站任务（atc.ts，docs/02 第 6 节）：
// 超过允许速度立即全常用制动，4 秒后减速度仍不够就紧急制动到停，低于允许速度后缓解，手柄先回零才能再牵引。
// 19 条线用同一套，是游戏规则，不代表任何一条线真实的信号制式。
// 与 atc.ts 不同的有两处：允许速度取整列车压着的最低一段；紧急制动停稳就缓解，和全网驾驶原来的紧急制动一样，不用另按缓解。

const TOLERANCE_KMH = 1e-9
const ASSURANCE_TICKS = 200
const ASSURED_ACCEL_MS2 = -0.715
/** 提示时把目标定得低一点，离分界留出看到提示再动手的时间 */
const UNDER_MS = 2 / 3.6
const REACT_S = 2
/** 照现在的加速度，这么多秒内会超过允许速度，就提醒收回牵引 */
const NEAR_S = 2
/** 这么多秒内要开进去的低限速区，也按它的限速算 */
const SOON_S = 5
const LOOK_AHEAD_M = 2000
/** 车尾刚好离开时，加减一趟车长会差一点舍入 */
const EDGE_M = 1e-6

/** 首尾相接、由近到远的一段 */
export interface SpeedLimit { readonly fromM: number; readonly toM: number; readonly kmh: number }
export interface MetroAtcState { readonly intervention: 'none' | 'service' | 'emergency'; readonly overspeedTick: number | null; readonly needHandleNeutral: boolean }
/** x 是车头。a 是上一步实际的加速度，含阻力 */
export interface MetroAtcInput { readonly tick: number; readonly x: number; readonly v: number; readonly a: number; readonly handle: number }
export type MetroAtcEvent =
  | { readonly type: 'overspeed'; readonly tick: number; readonly x: number; readonly kmh: number; readonly limitKmh: number }
  | { readonly type: 'intervention'; readonly tick: number; readonly x: number; readonly level: 'service' | 'emergency' }

export const METRO_ATC_START: MetroAtcState = { intervention: 'none', overspeedTick: null, needHandleNeutral: false }

/** 整列车压着的最低限速。车头恰好在分界上算右侧；车尾离开低限速区才放开。没有资料的地方是 0，与没有速度码相同 */
export function limitAt(limits: readonly SpeedLimit[], x: number, lengthM: number): number {
  let least = Infinity, isCovered = false
  for (const { fromM, toM, kmh } of limits) {
    if (fromM > x) break
    if (x < toM) isCovered = true
    if (toM > x - lengthM && kmh < least) least = kmh
  }
  return isCovered ? least : 0
}

/** 现在最快能开多少：不超过这里的允许速度，照 brakeMs2 刹也赶得及前方每一处降速。没有资料为 Infinity */
export function fastestAt(limits: readonly SpeedLimit[], x: number, lengthM: number, brakeMs2: number): number {
  return limits.reduce((least, { fromM, kmh }) => (fromM > x ? Math.min(least, msToKmh(Math.sqrt(kmh / 3.6 * (kmh / 3.6) + 2 * brakeMs2 * (fromM - x)))) : least), limitAt(limits, x, lengthM) || Infinity)
}

const isOver = (v: number, limitKmh: number): boolean => msToKmh(v) > limitKmh + TOLERANCE_KMH

/** 推进一步，在仿真动之前调用。不改动传入的状态 */
export function stepMetroAtc(state: MetroAtcState, input: MetroAtcInput, limitKmh: number): { readonly state: MetroAtcState; readonly events: readonly MetroAtcEvent[] } {
  const events: MetroAtcEvent[] = [], next = judge(state, input, limitKmh, events)
  return { state: { ...next, needHandleNeutral: next.needHandleNeutral && input.handle > 0 }, events }
}

function judge(state: MetroAtcState, { tick, x, v, a }: MetroAtcInput, limitKmh: number, events: MetroAtcEvent[]): MetroAtcState {
  const released: MetroAtcState = { intervention: 'none', overspeedTick: null, needHandleNeutral: true }
  if (state.intervention === 'emergency') return v === 0 ? released : state
  if (!isOver(v, limitKmh)) return state.intervention === 'service' ? released : state
  if (state.overspeedTick === null) {
    events.push({ type: 'overspeed', tick, x, kmh: msToKmh(v), limitKmh }, { type: 'intervention', tick, x, level: 'service' })
    return { ...state, intervention: 'service', overspeedTick: tick }
  }
  if (tick - state.overspeedTick < ASSURANCE_TICKS || a <= ASSURED_ACCEL_MS2) return state
  events.push({ type: 'intervention', tick, x, level: 'emergency' })
  return { ...state, intervention: 'emergency', overspeedTick: null }
}

/** 自动制动压过手柄；缓解后没回零之前，推着手柄也没有牵引 */
export function guardCommand({ intervention, needHandleNeutral }: MetroAtcState, command: MetroCommand): MetroCommand {
  if (intervention === 'emergency') return { ...command, handle: 0, creep: false, emergency: true }
  if (intervention === 'service') return { ...command, handle: -1000, creep: false }
  return needHandleNeutral && command.handle > 0 ? { ...command, handle: 0 } : command
}

export interface MetroLimitView {
  /** 现在的允许速度，看整列车 */
  readonly limitKmh: number
  /** 前方最近一处不一样的限速。车尾还压着低限速区时也在这里 */
  readonly next: { readonly aheadM: number; readonly kmh: number; /** 要等车尾走完才升 */ readonly isTail: boolean } | null
  /** 为前方降速，现在就该有多大减速度。不用减为 0 */
  readonly needMs2: number
  /** needMs2 是为哪一处算的 */
  readonly drop: { readonly aheadM: number; readonly kmh: number } | null
  readonly shouldBrake: boolean
  /** 该收回牵引了：照现在的加速度，马上会超过这里或眼前那一段的限速 */
  readonly isNear: boolean
  /** isNear 是对哪个限速说的 */
  readonly soonKmh: number
  readonly isOver: boolean
}

/** 只看，不影响防护。照 shouldBrake 和 isNear 开，不会触发自动制动 */
export function readLimits(limits: readonly SpeedLimit[], { x, v, a }: Pick<MetroAtcInput, 'x' | 'v' | 'a'>, lengthM: number, rules: Pick<MetroRules, 'adviseMs2' | 'glide'>, endM = Infinity): MetroLimitView {
  const limitKmh = limitAt(limits, x, lengthM)
  let drop: MetroLimitView['drop'] = null, needMs2 = 0, soonKmh = limitKmh
  for (const { fromM, kmh } of limits) {
    const aheadM = fromM - x, target = Math.max(0, kmh / 3.6 - UNDER_MS)
    if (aheadM > LOOK_AHEAD_M) break
    if (aheadM > 0 && aheadM <= v * SOON_S) soonKmh = Math.min(soonKmh, kmh)
    if (aheadM <= 0 || v <= target) continue
    const need = (v * v - target * target) / (2 * Math.max(1, aheadM - v * REACT_S)) - helpOf(rules, v)
    if (need > needMs2) { needMs2 = need; drop = { aheadM, kmh } }
  }
  return { limitKmh, next: nextChange(limits, x, lengthM, limitKmh, endM), needMs2, drop, shouldBrake: needMs2 >= rules.adviseMs2, isNear: v > 0 && a > 0 && isOver(v + a * NEAR_S, soonKmh), soonKmh, isOver: isOver(v, limitKmh) }
}

/** 给人看的限速只到 endM，这一趟在那里结束：后面的都去掉，车头冲过一点也仍写那里的。防护照完整的算，不用这一份 */
export function untilEnd(limits: readonly SpeedLimit[], endM: number): readonly SpeedLimit[] {
  const own = limits.filter(({ fromM }) => fromM < endM), last = own.at(-1)
  return last && last.toM > endM ? [...own.slice(0, -1), { ...last, toM: Infinity }] : own
}
/** 限速牌怎么说终点：开进 2 公里以内是 ahead，停准了或冲过了是 here */
export function endOf({ x, v, stop: { isLast, alignment } }: { readonly x: number; readonly v: number; readonly stop: { readonly isLast: boolean; readonly alignment: string } }, endM: number): 'ahead' | 'here' | null {
  if (x > endM || isLast && v === 0 && alignment === 'ok') return 'here'
  return endM - x <= LOOK_AHEAD_M ? 'ahead' : null
}

/** 限速降，从车头越过分界算起；升，要等车尾离开低限速区 */
function nextChange(limits: readonly SpeedLimit[], x: number, lengthM: number, limitKmh: number, endM: number): MetroLimitView['next'] {
  const places = limits.flatMap(({ fromM, toM }) => [fromM, toM + lengthM + EDGE_M]).filter((m) => m > x && m < endM && m - x <= LOOK_AHEAD_M).sort((a, b) => a - b)
  for (const m of places) {
    const kmh = limitAt(limits, m, lengthM)
    if (kmh > 0 && kmh !== limitKmh) return { aheadM: m - x, kmh, isTail: kmh > limitKmh }
  }
  return null
}
