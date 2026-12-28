import type { AutoLevel } from './metro-auto.ts'
import { idealRun, plannedRunS, type IdealRun, type MetroTrip } from './metro-score.ts'
import type { MetroEvent, MetroRules, MetroSnapshot } from './metro.ts'
import { isOnTime } from './on-time.ts'
import { STEP_S } from './units.ts'

export { isOnTime, ON_TIME_S } from './on-time.ts'

// 按时刻表开一趟：由推算时分排出每站几点到、几点开，再记下实际几点到、几点开。
// 时刻是推定的，不是任何一条线真实的时刻表。只看仿真，不改仿真；钟由发车时刻加步数算出，不问现在几点。

/** 没有另给时，停一站计划多久。开门、上下客、关门最少 11.5 秒，其余是余量，晚了可以从这里赶。推定 */
export const DWELL_S = 25
/** 坐进驾驶室到第一站发车。游戏约定 */
export const LEAD_S = 30

/** 一天里的第几秒，整数。过了半夜接着往上加 */
export interface DutyTimes { readonly arriveS: number | null; readonly departS: number | null }
export interface DutyPlan {
  /** 仿真第 0 步是几点 */
  readonly startS: number
  readonly stops: readonly DutyTimes[]
  /** 每一段照计划走到哪里该用多久 */
  readonly runs: readonly { readonly ideal: IdealRun; readonly runS: number }[]
}

export type DutyTrip = Pick<MetroTrip, 'stopsM' | 'limits' | 'lengthM' | 'eased'>
/** departS 是第一站几点开；dwellS 是每站停多久，不给就都是 DWELL_S */
export function planDuty(trip: DutyTrip, rules: MetroRules, startS: number, departS = startS + LEAD_S, dwellS?: readonly number[]): DutyPlan {
  const { stopsM } = trip, last = stopsM.length - 1
  const runs = stopsM.slice(1).map((toM, i) => {
    const ideal = idealRun(stopsM[i] ?? 0, toM, trip, rules)
    return { ideal, runS: plannedRunS(ideal.atS.at(-1) ?? 0, trip.eased, rules) }
  })
  let clockS = departS
  const stops = stopsM.map((_, i): DutyTimes => {
    if (i === 0) return { arriveS: null, departS }
    const arriveS = clockS + (runs[i - 1]?.runS ?? 0)
    clockS = arriveS + (dwellS?.[i] ?? DWELL_S)
    return { arriveS, departS: i === last ? null : clockS }
  })
  return { startS, stops, runs }
}

/** 从开始关门到能起步，还要这么久，提前这些才正点走。值守的线要按的几下都算在玩家手上，不多留，免得照提示按反而早发 */
const CLOSE_AHEAD_S: Readonly<Record<AutoLevel, number>> = { GoA2: 3, GoA3: 5, GoA4: 5 }
/** 系统开车时，每一站到第几步才该关门。终点是 0 */
export const closeAtTicks = ({ startS, stops }: Pick<DutyPlan, 'startS' | 'stops'>, level: AutoLevel): number[] => stops.map(({ departS }) => (departS === null ? 0 : Math.round((departS - startS - CLOSE_AHEAD_S[level]) / STEP_S)))

/** 照计划，离开第 leg 站后走到 x 该用多久，秒 */
export function plannedElapsedS({ runs }: Pick<DutyPlan, 'runs'>, leg: number, x: number): number {
  const run = runs[leg]
  if (!run) return 0
  const { ideal: { fromM, stepM, atS }, runS } = run, whole = atS.at(-1) ?? 0
  if (whole <= 0) return 0
  const at = Math.max(0, Math.min(atS.length - 1, (x - fromM) / stepM)), low = Math.floor(at), before = atS[low] ?? 0, after = atS[low + 1] ?? before
  return (before + (after - before) * (at - low)) * runS / whole
}

/** 实际几点到、几点开，停得准不准。没停、还没到都是 null */
export interface DutyFact { readonly arriveS: number | null; readonly departS: number | null; readonly errorM: number | null; readonly isSkipped: boolean }
export interface DutyLog {
  readonly facts: readonly DutyFact[]
  /** 每个事件都给它，now 是这一步之后 */
  note(event: MetroEvent, now: MetroSnapshot): void
  /** 只留第 tick 步以前的 */
  cut(tick: number): void
}

interface Mark { readonly tick: number; readonly stop: number; readonly type: 'arrived' | 'opened' | 'departed' | 'skipped'; readonly errorM: number }
export function createDutyLog(stops: number, startS: number): DutyLog {
  let marks: Mark[] = []
  const clock = (mark: Mark | undefined): number | null => (mark ? startS + mark.tick * STEP_S : null)
  const factOf = (stop: number): DutyFact => {
    const own = marks.filter((mark) => mark.stop === stop), opened = own.find(({ type }) => type === 'opened')
    // 开门之前最后一次停稳才算到站；挪过几次的，时刻和误差都看最后一次
    const arrived = opened && own.filter(({ type, tick }) => type === 'arrived' && tick <= opened.tick).at(-1)
    // 半路停下再起步也会报「离站」，只认关门后的第一次
    return { arriveS: clock(arrived ?? opened), departS: clock(own.find(({ type }) => type === 'departed')), errorM: arrived?.errorM ?? opened?.errorM ?? null, isSkipped: own.some(({ type }) => type === 'skipped') }
  }
  let facts: readonly DutyFact[] | null = null
  return {
    get facts() { return facts ??= Array.from({ length: stops }, (_, stop) => factOf(stop)) },
    note(event, { stop, tick }) {
      const add = (type: Mark['type'], errorM = 0): void => { marks.push({ tick, stop: event.stop, type, errorM }); facts = null }
      if (event.type === 'arrived') add('arrived', event.errorM)
      else if (event.type === 'doorOpened') add('opened', -stop.distanceM)
      else if (event.type === 'departed') add('departed')
      else if (event.type === 'skipped') add('skipped')
    },
    cut(tick) { marks = marks.filter((mark) => mark.tick <= tick); facts = null },
  }
}

export interface DutyNow {
  readonly clockS: number
  /** 停在站上（门还没关好，或关好了还没走）。index 是哪一站 */
  readonly at: 'stop' | 'run' | 'end'
  readonly index: number
  /** 停着时是计划开车，走着时是计划到站 */
  readonly planS: number | null
  /** 正为晚，负为早。走着时照现在的位置和计划走到这里该用的时间比 */
  readonly lateS: number
}
export function dutyNow(plan: DutyPlan, facts: readonly DutyFact[], { tick, x, stop, door, finished }: MetroSnapshot): DutyNow {
  const clockS = plan.startS + tick * STEP_S, isHere = door.state !== 'closed', from = isHere ? stop.index : stop.index - 1, last = plan.stops.length - 1
  const arrival = (index: number): number => { const own = facts[index]?.arriveS, planned = plan.stops[index]?.arriveS; return own === null || own === undefined || planned === null || planned === undefined ? 0 : own - planned }
  if (finished || (isHere && from === last)) return { clockS, at: 'end', index: last, planS: plan.stops[last]?.arriveS ?? null, lateS: arrival(last) }
  // 没停就开过去的站，按计划开车的时刻接着算
  const isWaiting = isHere || (facts[from]?.departS === null && !facts[from]?.isSkipped), planS = plan.stops[from]?.departS ?? null
  if (isWaiting) return { clockS, at: 'stop', index: from, planS, lateS: planS === null ? 0 : clockS >= planS ? clockS - planS : 0 }
  return { clockS, at: 'run', index: stop.index, planS: plan.stops[stop.index]?.arriveS ?? null, lateS: planS === null ? 0 : clockS - planS - plannedElapsedS(plan, from, x) }
}

export interface DutySum { readonly called: number; readonly stopped: number; readonly onTime: number; /** 到站平均差多少秒，不分早晚。一站没停为 null */ readonly meanS: number | null; readonly lastS: number | null; readonly early: number }
/** 起点不算到站。没停的站不算准点 */
export function sumDuty({ stops }: Pick<DutyPlan, 'stops'>, facts: readonly DutyFact[]): DutySum {
  const gaps = stops.slice(1).map(({ arriveS }, i) => { const own = facts[i + 1]?.arriveS; return arriveS === null || own === null || own === undefined ? null : own - arriveS }), known = gaps.flatMap((gap) => gap ?? [])
  return {
    called: gaps.length, stopped: known.length, onTime: known.filter(isOnTime).length, lastS: gaps.at(-1) ?? null,
    meanS: known.length > 0 ? known.reduce((sum, gap) => sum + Math.abs(gap), 0) / known.length : null,
    early: stops.filter(({ departS }, i) => { const own = facts[i]?.departS; return departS !== null && own !== null && own !== undefined && own < departS - 1 }).length,
  }
}
