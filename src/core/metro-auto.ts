import { powerOf, resistOf } from './metro-glide.ts'
import type { MetroCommand, MetroRules, MetroSnapshot } from './metro.ts'

// 全网驾驶的自动运行：看着快照，替司机给出手柄、开关门和发车。仿真本身不知道是谁在开。
// 只是个会开车的司机，用的手柄和玩家一样，不改仿真。同样的输入总给同样的结果，状态可 JSON 往返。
// 先后次序和用时都是游戏约定，不是任何一条线的信号系统或作业规程。

const STEP_S = 0.02
const HANDLE_FULL = 1000
/** 停得比这个还远，就慢慢挪过去 */
const CREEP_FROM_M = 1
/** 看这么远以内的限速 */
const LOOK_AHEAD_M = 2000
/** 车速差 1 m/s，就要这么大的加速度去补 */
const FOLLOW = 0.5
/** 巡航时为了压住车速，最多刹这么多 */
const TRIM_MS2 = 0.5
/** 刹车的力度留出余量，不到全制动 */
const MOST_BRAKE = 0.9
/** 已经在刹了，需要的减速度掉到计划的这么多以下才松开，免得一收一放 */
const KEEP_BRAKING = 0.4

/** GoA2 司机值守，GoA3 全自动但车上有人值守，GoA4 无人值守 */
export type AutoLevel = 'GoA2' | 'GoA3' | 'GoA4'
export interface AutoPlay {
  /** 上下客完成后再等多久关门 */
  readonly dwellS: number
  /** 关好门后隔多久自己发车 */
  readonly departS: number
  /** 无人值守的线，紧急制动停稳后等多久接着开 */
  readonly recoverS: number
  readonly brakeMs2: number
  /** 比上限低多少，m/s */
  readonly underMs: number
  readonly handlePerStep: number
}
/** 首尾相接、由近到远的一段限速 */
export interface AutoLimit { readonly fromM: number; readonly toM: number; readonly kmh: number }
export interface AutoPlan {
  readonly level: AutoLevel
  readonly rules: MetroRules
  readonly play: AutoPlay
  /** 这一趟有几站，算哪一站安排车门提示 */
  readonly stops: number
  /** 不给就只看车速上限 */
  readonly limits?: readonly AutoLimit[]
  /** 整列车长，有限速时才用 */
  readonly lengthM?: number
  /** 按时刻表开：每一站到第几步才许系统自己关门。不给就上下客完了就关 */
  readonly closeAtTick?: readonly number[]
  /** 每一站从停稳到起步停多久，秒。0 和没给一样，上下客完了就关 */
  readonly dwellS?: readonly number[]
  /** 开往第几站的那一段，巡航是限速的几成。不给就贴着上限开 */
  readonly cruise?: readonly number[]
  /** 比时刻表晚了多少秒。晚了就不按 cruise 慢慢开 */
  readonly lateS?: (now: MetroSnapshot) => number
  /** 每一站自动停车短几米，停下以后等人对位。只有「一个班」给，见 metro-shift.ts */
  readonly misses?: readonly number[]
  /** 每一站的站台门，停偏多少米以内才开。null 和没给都是没有站台门 */
  readonly gatesM?: readonly (number | null)[]
  /** 已经在刹了，为进站要的减速度掉到计划的这么多以下就先松开，到了该刹的地方再刹。不给就和为限速减速一样，是 KEEP_BRAKING */
  readonly keepStopping?: number
}
export interface AutoState {
  readonly isOn: boolean
  /** 系统现在推到哪里。关着时没有意义 */
  readonly handle: number
  readonly isBraking: boolean
  /** 车门已经看过一眼 */
  readonly isConfirmed: boolean
  /** 可以往下一站开了 */
  readonly isGoing: boolean
  /** 紧急制动停下来，还没有放行 */
  readonly isHeld: boolean
  /** 这一趟的车门提示已经处理过 */
  readonly isChecked: boolean
  readonly waitTicks: number
}
/** 要玩家做的事，一次只有一件 */
export type AutoAsk = 'align' | 'open' | 'close' | 'confirm' | 'depart' | 'check' | 'resume'

export const AUTO_OFF: AutoState = { isOn: false, handle: 0, isBraking: false, isConfirmed: false, isGoing: false, isHeld: false, isChecked: false, waitTicks: 0 }

/** 交给系统。手柄从玩家现在的位置接着走；车在动就直接往前开，停着就按次序来 */
export const switchOn = (state: AutoState, { v, emergency }: MetroSnapshot, handle: number): AutoState => ({ ...AUTO_OFF, isChecked: state.isChecked, isOn: true, handle, isGoing: v !== 0 && !emergency, isHeld: emergency })
/** 玩家接手 */
export const switchOff = (state: AutoState): AutoState => ({ ...AUTO_OFF, isChecked: state.isChecked })

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value))
const isLate = ({ waitTicks }: AutoState, seconds: number): boolean => waitTicks >= Math.round(seconds / STEP_S)
/** 有人值守的线，中间那一站关好门后有一次提示 */
const checkStop = ({ stops }: AutoPlan): number => Math.ceil(stops / 2)

/** 停到这么近就开门，再远先慢慢挪 */
const nearM = ({ gatesM }: AutoPlan, stop: number): number => Math.min(CREEP_FROM_M, gatesM?.[stop] ?? CREEP_FROM_M)

/** 现在等玩家做什么。系统自己会做的不算，没有就是 null */
export function autoAsk(state: AutoState, { v, door, stop, emergency, finished, creeping }: MetroSnapshot, plan: AutoPlan): AutoAsk | null {
  if (!state.isOn || finished || plan.level === 'GoA4' || v !== 0 || emergency || creeping) return null
  if (state.isHeld) return 'resume'
  if (door.state === 'open') return door.boarded === 1 && !stop.isLast ? 'close' : null
  if (door.state !== 'closed') return null
  if (stop.alignment === 'ok' && (!plan.gatesM?.[stop.index] || Math.abs(stop.distanceM) <= nearM(plan, stop.index))) return 'open'
  if (stop.alignment === 'short' && missOf(plan, stop.index) > 0) return 'align'
  if (stop.alignment !== 'away' || state.isGoing) return null
  if (plan.level === 'GoA2') return state.isConfirmed ? 'depart' : 'confirm'
  return stop.index === checkStop(plan) && !state.isChecked && isLate(state, plan.play.departS) ? 'check' : null
}

const missOf = ({ misses }: AutoPlan, stop: number): number => misses?.[stop] ?? 0
/** 给了这一站停多久的，从开门数起，上下客的时候也数着 */
const countsAll = ({ dwellS }: AutoPlan, stop: number): boolean => (dwellS?.[stop] ?? 0) > 0
/** 站停够了还要多少秒才关门，0 是可以关了。门没有开好、终点站没有这回事，是 null */
export function closeInS(state: AutoState, { door, stop, tick }: MetroSnapshot, { play, rules, dwellS, closeAtTick }: AutoPlan): number | null {
  if (door.state !== 'open' || stop.isLast) return null
  const since = state.waitTicks * STEP_S, own = dwellS?.[stop.index] ?? 0
  // 给了停站秒数就从开门数起，留出关门和起步；没给就从上下客完数起
  const restS = own > 0 ? own - rules.doorCloseS - play.departS - since : door.boarded === 1 ? play.dwellS - since : play.dwellS
  return Math.max(0, restS, ((closeAtTick?.[stop.index] ?? 0) - tick) * STEP_S)
}

export interface AutoStep { readonly state: AutoState; readonly command: MetroCommand }
/** 走一步，在仿真动之前叫。isPressed 是玩家照 autoAsk 说的做了。drive 见 MetroState */
export function stepAuto(state: AutoState, now: MetroSnapshot, drive: number, isPressed: boolean, plan: AutoPlan): AutoStep {
  const { level, play } = plan, { door, stop, v } = now, isStill = v === 0 && !now.creeping
  const ask = autoAsk(state, now, plan), isDone = isPressed ? ask : null
  const wait = (next: Partial<AutoState>, command: Partial<MetroCommand> = {}): AutoStep => rest(state, { waitTicks: state.waitTicks + 1, ...next }, command, play)
  const fresh = { waitTicks: 0 }

  if (now.emergency) return wait({ ...fresh, isHeld: true, isGoing: false, isBraking: false, handle: Math.min(0, state.handle) })
  if (state.isHeld && isStill) return isDone === 'resume' || (level === 'GoA4' && isLate(state, play.recoverS)) ? wait({ ...fresh, isHeld: false, isGoing: door.state === 'closed' }) : wait({})
  if (door.state === 'open') {
    const closes = isDone === 'close' || (level === 'GoA4' && door.boarded === 1 && !stop.isLast && (closeInS(state, now, plan) ?? 0) < STEP_S / 2)
    const isWaiting = !closes && (countsAll(plan, stop.index) || door.boarded === 1)
    return wait({ isGoing: false, isConfirmed: false, isBraking: false, ...(isWaiting ? {} : fresh) }, closes ? { door: 'close' } : {})
  }
  if (door.state !== 'closed') return wait({ ...(door.state === 'opening' && countsAll(plan, stop.index) ? {} : fresh), isGoing: false, isConfirmed: false })
  if (isStill && stop.alignment === 'ok' && Math.abs(stop.distanceM) <= nearM(plan, stop.index)) return wait({ isGoing: false, isBraking: false }, isDone === 'open' || level === 'GoA4' ? { door: 'open' } : {})
  // 停短或停过了一点，自己挪到位。手柄先回零才挪得动
  if (now.creeping || (isStill && stop.alignment !== 'away')) return isDone === 'open' ? wait({}, { door: 'open' }) : wait(fresh, { creep: state.handle <= 0 && ask !== 'align' })
  if (isStill && !state.isGoing) {
    if (isDone === 'confirm') return wait({ isConfirmed: true })
    const isChecked = state.isChecked || isDone === 'check'
    const goes = level === 'GoA2' ? isDone === 'depart' : isLate(state, play.departS) && (level === 'GoA4' || stop.index !== checkStop(plan) || isChecked)
    return wait({ isChecked, isGoing: goes, isBraking: false })
  }
  const aim = aimHandle(state, now, drive, plan), handle = state.handle + clamp(aim.handle - state.handle, -play.handlePerStep, play.handlePerStep)
  return { state: { ...state, handle, isBraking: aim.isBraking, isGoing: true, waitTicks: 0 }, command: { ...IDLE, handle } }
}

const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
/** 停着的时候手柄慢慢回零 */
function rest(state: AutoState, next: Partial<AutoState>, command: Partial<MetroCommand>, { handlePerStep }: AutoPlay): AutoStep {
  const from = next.handle ?? state.handle, handle = from - clamp(from, -handlePerStep, handlePerStep)
  return { state: { ...state, ...next, handle }, command: { ...IDLE, handle, ...command } }
}

// ---- 开多快 ----

/** 前面要降到的车速 */
interface Drop { readonly aheadM: number; readonly toMs: number }
function dropsOf(now: MetroSnapshot, plan: AutoPlan): Drop[] {
  const { x, stop } = now, { limits = [] } = plan, share = shareOf(now, plan)
  // 滑过停车点一点，这一站仍算没停：刹停，再慢慢对准。真过了站，仿真会换成下一站
  const drops: Drop[] = [{ aheadM: Math.max(0, stop.distanceM - missOf(plan, stop.index)), toMs: 0 }]
  for (const { fromM, kmh } of limits) if (fromM > x && fromM - x <= LOOK_AHEAD_M) drops.push({ aheadM: fromM - x, toMs: cruiseMs(kmh / 3.6, share, plan) })
  return drops
}
export const brakeOf = ({ rules, play }: Pick<AutoPlan, 'rules' | 'play'>): number => Math.min(play.brakeMs2, rules.serviceBrakeMs2 * 0.8)
const curveMs = ({ aheadM, toMs }: Drop, brakeMs2: number): number => Math.sqrt(toMs * toMs + 2 * brakeMs2 * Math.max(0, aheadM))

/** 晚这么多秒以内不赶；再晚这么多，就开到上限 */
const LATE_FROM_S = 2
const LATE_SPAN_S = 8
/** 这一段巡航开到限速的几成。晚点越多越接近上限，一点点变，不会一快一慢 */
function shareOf(now: MetroSnapshot, { cruise, lateS }: AutoPlan): number {
  const share = cruise?.[now.stop.index] ?? 1
  return lateS && share < 1 ? share + (1 - share) * clamp((lateS(now) - LATE_FROM_S) / LATE_SPAN_S, 0, 1) : share
}
/** 限速下实际开多快：至少留出余量 */
const cruiseMs = (limitMs: number, share: number, { play }: AutoPlan): number => (limitMs === 0 ? 0 : Math.max(1, Math.min(limitMs - play.underMs, limitMs * share)))
/** 整列车压着的最低限速和车速上限，取低的，再留出余量 */
function ceilingMs(now: MetroSnapshot, plan: AutoPlan): number {
  const { x } = now, { rules, limits = [], lengthM = 0 } = plan
  let least = rules.topSpeedMs
  for (const { fromM, toM, kmh } of limits) if (fromM <= x && toM > x - lengthM) least = Math.min(least, kmh / 3.6)
  return cruiseMs(least, shareOf(now, plan), plan)
}

export interface AutoAim {
  /** 现在该开到多快，进站前沿着曲线降下来 */
  readonly kmh: number
  /** 前面最近要降到的车速，和它离多远 */
  readonly target: { readonly kmh: number; readonly aheadM: number } | null
}
/** 给屏幕看的目标速度和目标距离。手动开时同样有，那时不按系统的慢巡航 */
export function aimOf(now: MetroSnapshot, given: AutoPlan, isAuto = true): AutoAim {
  const plan = isAuto || !given.cruise ? given : { ...given, cruise: [] }
  // 已经在停车点上了就没有目标，屏幕不写 0
  const { stop: { isLast, distanceM } } = now
  // 到了终点就该停着，不去指后面的限速
  if (isLast && distanceM <= 0) return { kmh: 0, target: null }
  const drops = dropsOf(now, plan).filter(({ aheadM }) => aheadM > 0 && !(isLast && aheadM > distanceM)), brakeMs2 = brakeOf(plan), ceiling = ceilingMs(now, plan)
  const first = drops.filter(({ toMs }) => toMs < ceiling).sort((a, b) => curveMs(a, brakeMs2) - curveMs(b, brakeMs2))[0]
  return { kmh: Math.min(ceiling, ...drops.map((drop) => curveMs(drop, brakeMs2))) * 3.6, target: first ? { kmh: first.toMs * 3.6, aheadM: first.aheadM } : null }
}

function aimHandle(state: AutoState, now: MetroSnapshot, drive: number, plan: AutoPlan): { readonly handle: number; readonly isBraking: boolean } {
  const { v } = now, { rules, keepStopping = KEEP_BRAKING } = plan, brakeMs2 = brakeOf(plan), resist = resistOf(rules, v)
  const drops = dropsOf(now, plan)
  let needMs2 = 0
  for (const [i, { aheadM, toMs }] of drops.entries()) {
    if (v <= toMs) continue
    // 已经滑过停车点了，车再慢也要真的刹停
    if (aheadM <= 0) { needMs2 = Math.max(needMs2, brakeMs2); continue }
    const need = (v * v - toMs * toMs) / (2 * Math.max(0.01, aheadM))
    if (aheadM <= brakeFromM(state.handle, v, drive - resist, toMs, brakeMs2, plan) || (state.isBraking && need >= brakeMs2 * (i === 0 ? keepStopping : KEEP_BRAKING))) needMs2 = Math.max(needMs2, need)
  }
  if (needMs2 > 0) return { handle: brakeHandle(resist - needMs2, rules), isBraking: true }
  // 前面有低限速时，提前一秒照曲线走，不会刚降下来又加上去
  const allowed = Math.min(ceilingMs(now, plan), ...drops.map(({ aheadM, toMs }) => curveMs({ aheadM: aheadM - v, toMs }, brakeMs2)))
  const wanted = clamp((allowed - v) * FOLLOW, -TRIM_MS2, rules.startAccelMs2) + resist
  if (wanted <= 0) return { handle: brakeHandle(wanted, rules), isBraking: false }
  const power = rules.startAccelMs2 * powerOf(rules, v)
  return { handle: Math.min(HANDLE_FULL, Math.round(wanted / power * HANDLE_FULL)), isBraking: false }
}
const brakeHandle = (driveMs2: number, { serviceBrakeMs2 }: MetroRules): number => Math.round(clamp(driveMs2 / serviceBrakeMs2, -MOST_BRAKE, 0) * HANDLE_FULL)

/** 从多远开始刹：手柄拉过来、力道上来都要时间，这段路也算进去 */
function brakeFromM(handle: number, v: number, a: number, toMs: number, brakeMs2: number, { rules, play }: AutoPlan): number {
  const jerkS = (a + brakeMs2) / rules.jerkMs3, handleS = (Math.max(0, handle) + brakeMs2 / rules.serviceBrakeMs2 * HANDLE_FULL) / play.handlePerStep * STEP_S
  const seconds = Math.max(0, jerkS, a > -brakeMs2 * KEEP_BRAKING ? handleS : 0), after = Math.max(toMs, v + (a - brakeMs2) / 2 * seconds)
  return v * seconds + seconds * seconds * (2 * a - brakeMs2) / 6 + (after * after - toMs * toMs) / (2 * brakeMs2)
}
