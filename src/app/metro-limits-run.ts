import { createMetroLog, type CurveSample, type CurveStop, type LogMark, type MetroLog } from '../core/metro-score.ts'
import { fastestAt, guardCommand, limitAt, METRO_ATC_START, readLimits, stepMetroAtc, untilEnd, type MetroAtcState, type MetroLimitView, type SpeedLimit } from '../core/metro-atc.ts'
import type { DutyState } from '../core/metro-watch.ts'
import type { EventState } from '../core/metro-events.ts'
import type { MetroCommand, MetroEvent, MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { ScoreCard } from '../core/score.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { limitSourceAt, type LimitSource, type RouteLimits } from '../line/metro-limits.ts'
import type { Evidence } from '../ui/report.ts'
import { limitText } from '../ui/text.metro-limits.zh.ts'

// 一趟车旁边看着限速的人：按限速开时在指令送进仿真之前把关，两种开法都记曲线和停站。
// 不碰页面。metro-run.ts 每一步前后各叫它一次，仿真本身不知道有它。

/** easy 轻松开：只看限速，不管不评分。limits 按限速开 */
export type DriveMode = 'easy' | 'limits'
/** 结算页要的：曲线、停站；按限速开才有成绩 */
export interface MetroReport { readonly samples: readonly CurveSample[]; readonly stops: readonly CurveStop[]; readonly score: ScoreCard | null }
export interface LimitSight extends MetroLimitView { readonly intervention: MetroAtcState['intervention']; readonly needHandleNeutral: boolean }

export interface LimitWatch {
  readonly mode: DriveMode
  /** 仿真动之前：该拦的拦下。isAuto 是系统在开：缓解后「手柄先回零」只管人，系统不用 */
  before(command: MetroCommand, now: MetroSnapshot, isAuto?: boolean): MetroCommand
  after(before: MetroSnapshot, now: MetroSnapshot, events: readonly MetroEvent[], handle: number): void
  sight(now: MetroSnapshot): LimitSight
  /** 防护现在在做什么。比 sight 省事，每一步都能问 */
  readonly intervention: MetroAtcState['intervention']
  /** 小屏上的「最快」最多写多少，不高于允许速度。轻松开不管，为 null */
  mostKmh(now: MetroSnapshot): number | null
  report(): MetroReport
  /** 记住这一刻，重开区间时退回 */
  mark(): LimitMark
  rewind(mark: LimitMark | null): void
}
/** 挑错时附上的限速。没有资料就只写未知，不带数值 */
export const limitEvidence = (kmh: number | null, isCited: boolean): Evidence => (kmh === null ? { field: 'speedLimit', level: 'unknown' } : { field: 'speedLimit', level: isCited ? 'public' : 'inferred', value: `${kmh} km/h` })

/** 限速牌上的数出自哪份公开资料，推定的是 null。车尾还在慢的那段里，依据也看那段，不看车头 */
export function ruledBy(limits: RouteLimits, spans: readonly SpeedLimit[], x: number, lengthM: number): LimitSource | null {
  const kmh = limitAt(spans, x, lengthM)
  let m = x
  while (m > x - lengthM && limitAt(spans, m, 0) > kmh) m -= 5
  return limitSourceAt(limits, m)
}

/** 为什么慢那一句留这么久 */
const WHY_TICKS = 750
/** 车头开过去这么远才算开进：停站压过停车点一点不算 */
const IN_M = 10
/** 开进一段资料写了原因的慢路，说一句为什么慢。半路上从中间站开出也说；一段里只说一遍 */
export function createWhy(limits: RouteLimits): (now: Pick<MetroSnapshot, 'tick' | 'x' | 'v'>) => string | null {
  let told: { readonly source: LimitSource; readonly fromTick: number } | null = null
  return ({ tick, x, v }) => {
    const m = x - IN_M, source = limitSourceAt(limits, m)
    if (!source?.why) told = null
    else if (v > 0 && (told?.source !== source || tick < told.fromTick)) told = { source, fromTick: tick }
    if (!told?.source.why || tick - told.fromTick >= WHY_TICKS) return null
    return limitText.why(limits.rows.find(([toM]) => m < toM)?.[1] ?? 0, told.source.why, told.source.level === 'secondary')
  }
}

/** 开始为进站刹车之前，得先为哪一处降速减速。先说最近的，和限速牌同一处；最近的不用减才说更远的。没有为 null */
export function dropFirst({ v, stop }: MetroSnapshot, { next, drop }: Pick<LimitSight, 'next' | 'drop'>, { assistMs2 }: Pick<MetroRules, 'assistMs2'>): LimitSight['drop'] {
  const first = next && !next.isTail && v * 3.6 > next.kmh ? next : drop
  return first && v * 3.6 > first.kmh && first.aheadM < stop.distanceM - v * v / (2 * assistMs2) ? first : null
}

/** 小屏上的「最快」不高于多少。轻松开看守不管，但也不写得比限速牌高，免得两处对不上 */
export const mostShownKmh = (limits: readonly SpeedLimit[], { x }: Pick<MetroSnapshot, 'x'>, lengthM: number, { assistMs2 }: Pick<MetroRules, 'assistMs2'>): number => fastestAt(limits, x, lengthM, assistMs2)

export interface LimitMark { readonly state: MetroAtcState; readonly log: LogMark; /** 运行事件走到哪一步，见 metro-events-run.ts */ readonly events?: EventState; /** 值守做得怎样，见 metro-watch-run.ts */ readonly duty?: DutyState }

export interface LimitWatchOptions { readonly mode: DriveMode; readonly plan: Pick<TripPlan, 'stations' | 'stopsM' | 'eased'>; readonly limits: readonly SpeedLimit[]; /** 整列车长 */ readonly lengthM: number; readonly rules: MetroRules; /** 会变的限速，每次现取。不给就一直是 limits */ readonly live?: () => readonly SpeedLimit[]; /** 见 MetroTrip */ readonly isExcused?: (station: number) => boolean }
export function createLimitWatch({ mode, plan: { stations, stopsM, eased }, limits, lengthM, rules, live = () => limits, isExcused }: LimitWatchOptions): LimitWatch {
  const log: MetroLog = createMetroLog({ stations, stopsM, limits, lengthM, eased, live, ...(isExcused && { isExcused }) }), start = log.mark(), endM = stopsM.at(-1) ?? Infinity
  let state = METRO_ATC_START
  return {
    mode,
    before(command, { tick, x, v }, isAuto = false) {
      if (mode === 'easy') return command
      const step = stepMetroAtc(state, { tick, x, v, a: log.a, handle: isAuto ? 0 : command.handle }, limitAt(live(), x, lengthM))
      state = step.state
      log.addAtc(step.events)
      return guardCommand(state, command)
    },
    after: log.add,
    get intervention() { return state.intervention },
    sight: ({ x, v }) => ({ ...readLimits(untilEnd(live(), endM), { x, v, a: log.a }, lengthM, rules, endM), intervention: state.intervention, needHandleNeutral: state.needHandleNeutral }),
    mostKmh: ({ x }) => (mode === 'limits' ? fastestAt(untilEnd(live(), endM), x, lengthM, rules.assistMs2) : null),
    report: () => ({ samples: log.curve(), stops: log.stops(), score: mode === 'limits' ? log.score(rules) : null }),
    mark: () => ({ state, log: log.mark() }),
    rewind(mark) {
      state = mark?.state ?? METRO_ATC_START
      log.rewind(mark?.log ?? start)
    },
  }
}
