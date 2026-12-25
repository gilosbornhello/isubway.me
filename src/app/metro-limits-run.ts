import { createMetroLog, type CurveSample, type CurveStop, type LogMark, type MetroLog } from '../core/metro-score.ts'
import { fastestAt, guardCommand, limitAt, METRO_ATC_START, readLimits, stepMetroAtc, type MetroAtcState, type MetroLimitView, type SpeedLimit } from '../core/metro-atc.ts'
import type { MetroCommand, MetroEvent, MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { ScoreCard } from '../core/score.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { Evidence } from '../ui/report.ts'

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
  /** 小屏上的「最快」最多写多少，不高于允许速度。轻松开不管，为 null */
  mostKmh(now: MetroSnapshot): number | null
  report(): MetroReport
  /** 记住这一刻，重开区间时退回 */
  mark(): LimitMark
  rewind(mark: LimitMark | null): void
}
/** 挑错时附上的限速。没有资料就只写未知，不带数值 */
export const limitEvidence = (kmh: number | null, isCited: boolean): Evidence => (kmh === null ? { field: 'speedLimit', level: 'unknown' } : { field: 'speedLimit', level: isCited ? 'public' : 'inferred', value: `${kmh} km/h` })

/** 开始为进站刹车之前，得先为哪一处降速减速。先说最近的，和限速牌同一处；最近的不用减才说更远的。没有为 null */
export function dropFirst({ v, stop }: MetroSnapshot, { next, drop }: Pick<LimitSight, 'next' | 'drop'>, { assistMs2 }: Pick<MetroRules, 'assistMs2'>): LimitSight['drop'] {
  const first = next && !next.isTail && v * 3.6 > next.kmh ? next : drop
  return first && v * 3.6 > first.kmh && first.aheadM < stop.distanceM - v * v / (2 * assistMs2) ? first : null
}

export interface LimitMark { readonly state: MetroAtcState; readonly log: LogMark }

export interface LimitWatchOptions { readonly mode: DriveMode; readonly plan: Pick<TripPlan, 'stations' | 'stopsM'>; readonly limits: readonly SpeedLimit[]; /** 整列车长 */ readonly lengthM: number; readonly rules: MetroRules }
export function createLimitWatch({ mode, plan: { stations, stopsM }, limits, lengthM, rules }: LimitWatchOptions): LimitWatch {
  const log: MetroLog = createMetroLog({ stations, stopsM, limits, lengthM }), start = log.mark()
  let state = METRO_ATC_START
  return {
    mode,
    before(command, { tick, x, v }, isAuto = false) {
      if (mode === 'easy') return command
      const step = stepMetroAtc(state, { tick, x, v, a: log.a, handle: isAuto ? 0 : command.handle }, limitAt(limits, x, lengthM))
      state = step.state
      log.addAtc(step.events)
      return guardCommand(state, command)
    },
    after: log.add,
    sight: ({ x, v }) => ({ ...readLimits(limits, { x, v, a: log.a }, lengthM, rules), intervention: state.intervention, needHandleNeutral: state.needHandleNeutral }),
    mostKmh: ({ x }) => (mode === 'limits' ? fastestAt(limits, x, lengthM, rules.assistMs2) : null),
    report: () => ({ samples: log.curve(), stops: log.stops(), score: mode === 'limits' ? log.score(rules) : null }),
    mark: () => ({ state, log: log.mark() }),
    rewind(mark) {
      state = mark?.state ?? METRO_ATC_START
      log.rewind(mark?.log ?? start)
    },
  }
}
