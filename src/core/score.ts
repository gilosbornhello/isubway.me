import type { Sample } from './replay.ts'
import type { RouteSpec, SimEvent } from './types.ts'
import { msToKmh } from './units.ts'

// 评分，规则见 docs/01 第 5 节。只看事件和曲线，不产出中文；文案由界面按 code 取。

const TICKS_PER_S = 50
/** 曲线每 5 步一个采样，10 个就是 1 秒 */
const SAMPLES_PER_S = 10
/** 吸收浮点误差，免得恰好在边界上也留下一条失分为 0 的原因 */
const TOLERANCE = 1e-9
const FULL_STOP_ERROR_M = 0.1
const EDGE_STOP_SHARE = 0.8
const REALIGNED_SHARE = 0.7
const SOFT_STOP_MS2 = 0.35
const HARSH_STOP_MS2 = 0.9
const SOFT_STOP_POINTS = 10
const REBRAKING_POINTS = 10
const FREE_REBRAKES = 2
const COAST_POINTS = 5
/** 手柄千分数，即 10 个百分点 */
const REBRAKE_STEP = 100
const APPROACH_MARKER_M = 350
const ON_TIME_TICKS = 5 * TICKS_PER_S
const WORST_LATE_TICKS = 30 * TICKS_PER_S

export type ScoreItem = 'stop' | 'smooth' | 'speed' | 'schedule' | 'doors'
export const MAX_POINTS: Readonly<Record<ScoreItem, number>> = { stop: 30, smooth: 25, speed: 25, schedule: 10, doors: 10 }

/** 每种原因带的数值。count 是发生的次数，atM、codeKmh 取第一次 */
export type ReasonDetail =
  /** 停在允许范围内但不够准，或范围外还没开门。正为冲过 */
  | { readonly code: 'stoppedOver' | 'stoppedShort' | 'overrideOpened' | 'missed'; readonly values: { readonly errorM: number } }
  | { readonly code: 'realigned'; readonly values: { readonly errorM: number; readonly firstErrorM: number } }
  /** 这趟没有停到这一站，该站的分拿不到 */
  | { readonly code: 'notReached'; readonly values: Readonly<Record<string, never>> }
  | { readonly code: 'harshStop'; readonly values: { readonly decelMs2: number } }
  | { readonly code: 'rebraking' | 'noCoast' | 'wrongSide' | 'openedMoving' | 'closedEarly'; readonly values: { readonly count: number } }
  | { readonly code: 'serviceBrake'; readonly values: { readonly count: number; readonly atM: number; readonly codeKmh: number } }
  | { readonly code: 'overspeedEmergency' | 'manualEmergency'; readonly values: { readonly count: number; readonly atM: number } }
  | { readonly code: 'overspeedLamp'; readonly values: { readonly seconds: number } }
  | { readonly code: 'late'; readonly values: { readonly deltaS: number; readonly topKmh: number } }
  | { readonly code: 'early'; readonly values: { readonly deltaS: number } }
export type ReasonCode = ReasonDetail['code']

/** points 是实际失去的分，未取整，同一项相加不超过该项满分。station 是 stations 的下标，全程合计的没有 */
export type ScoreReason = ReasonDetail & { readonly item: ScoreItem; readonly station?: number; readonly points: number }

/** 对应 docs/01 第 5.2 节的七行 */
export type AdviceCode = 'over' | 'short' | 'harsh' | 'rebraking' | 'overspeed' | 'late' | 'doors'
/** points 是这一类合计的失分，reason 是其中最大的一条 */
export interface Advice { readonly code: AdviceCode; readonly points: number; readonly reason: ScoreReason }

export type Medal = 'gold' | 'silver' | 'bronze'
export interface ScoreCard {
  /** 各项已取整，相加正好等于 total */
  readonly items: Readonly<Record<ScoreItem, number>>
  readonly total: number
  readonly medal: Medal | null
  /** 为 false 时是中途结束的，奖章仍按分数给出，由界面决定是否显示 */
  readonly isFinished: boolean
  readonly reasons: readonly ScoreReason[]
  readonly advice: Advice | null
}

export type ScoreRoute = Pick<RouteSpec, 'stations' | 'timetable' | 'stopToleranceM'>

type EventOf<T extends SimEvent['type']> = SimEvent & { readonly type: T }
type Arrival = EventOf<'arrived'>
/** 到一站的经过。arrived 按次序排列，补对标会有多次，评分取最后一次 */
interface Visit { readonly station: number; readonly arrived: readonly Arrival[]; readonly last: Arrival | undefined; readonly samples: readonly Sample[] }

/** 整趟的事件和曲线，从始发站算起。重开过的区间，调用前先丢掉作废的部分 */
export function score(events: readonly SimEvent[], samples: readonly Sample[], line: ScoreRoute): ScoreCard {
  const visits = line.stations.slice(1).map((_, i) => readVisit(i + 1, events, samples))
  const reasons = [
    ...cap(MAX_POINTS.stop, visits.flatMap((visit) => judgeStop(visit, events, line, MAX_POINTS.stop / visits.length))),
    ...cap(SOFT_STOP_POINTS, visits.flatMap((visit) => judgeSoftness(visit, SOFT_STOP_POINTS / visits.length))),
    ...cap(REBRAKING_POINTS, visits.flatMap((visit) => judgeRebraking(visit, events))),
    ...cap(COAST_POINTS, judgeCoasting(samples)),
    ...cap(MAX_POINTS.speed, judgeSpeed(events, samples)),
    ...cap(MAX_POINTS.schedule, visits.flatMap((visit) => judgeSchedule(visit, events, line, MAX_POINTS.schedule / visits.length))),
    ...cap(MAX_POINTS.doors, judgeDoors(events)),
  ]
  const left = (item: ScoreItem): number => {
    const lost = reasons.reduce((sum, reason) => sum + (reason.item === item ? reason.points : 0), 0)
    return Math.round(MAX_POINTS[item] - lost + TOLERANCE)
  }
  const items = { stop: left('stop'), smooth: left('smooth'), speed: left('speed'), schedule: left('schedule'), doors: left('doors') }
  const total = items.stop + items.smooth + items.speed + items.schedule + items.doors
  return { items, total, medal: medalOf(total), isFinished: events.some(({ type }) => type === 'finished'), reasons, advice: adviseOn(reasons) }
}

function medalOf(total: number): Medal | null {
  if (total >= 90) return 'gold'
  if (total >= 75) return 'silver'
  return total >= 60 ? 'bronze' : null
}

/** 依次扣，扣完为止；没扣到分的不列 */
function cap(maxPoints: number, reasons: readonly ScoreReason[]): ScoreReason[] {
  let left = maxPoints
  return reasons.flatMap((reason) => {
    const points = Math.min(left, reason.points)
    left -= points
    return points > TOLERANCE ? [{ ...reason, points }] : []
  })
}

const pick = <T extends SimEvent['type']>(events: readonly SimEvent[], type: T): EventOf<T>[] =>
  events.filter((event): event is EventOf<T> => event.type === type)

/** 从 full 到 zero 由 1 线性降到 0，两头取平 */
const fade = (value: number, full: number, zero: number): number => Math.max(0, Math.min(1, (zero - value) / (zero - full)))

function readVisit(station: number, events: readonly SimEvent[], samples: readonly Sample[]): Visit {
  const arrived = pick(events, 'arrived').filter((event) => event.station === station)
  const last = arrived.at(-1)
  const departedTick = departedFor(station, events)?.tick ?? Infinity
  const endTick = last?.tick ?? Infinity
  return { station, arrived, last, samples: samples.filter(({ tick }) => tick > departedTick && tick <= endTick) }
}

/** departed 记的是离开的那一站 */
const departedFor = (station: number, events: readonly SimEvent[]) => pick(events, 'departed').find((event) => event.station === station - 1)

function judgeStop({ station, arrived, last }: Visit, events: readonly SimEvent[], { stopToleranceM }: ScoreRoute, full: number): ScoreReason[] {
  const lose = (points: number, detail: ReasonDetail): ScoreReason[] => [{ item: 'stop', station, points, ...detail }]
  const missed = pick(events, 'missed').find((event) => event.station === station)
  if (missed) return lose(full, { code: 'missed', values: { errorM: missed.errorM } })
  if (!last) return lose(full, { code: 'notReached', values: {} })
  const { errorM, realigned } = last
  if (pick(events, 'doorOpened').some((event) => event.station === station && event.override)) return lose(full, { code: 'overrideOpened', values: { errorM } })
  const share = Math.abs(errorM) > stopToleranceM + TOLERANCE ? 0
    : EDGE_STOP_SHARE + (1 - EDGE_STOP_SHARE) * fade(Math.abs(errorM), FULL_STOP_ERROR_M, stopToleranceM)
  if (realigned) return lose(full * (1 - share * REALIGNED_SHARE), { code: 'realigned', values: { errorM, firstErrorM: arrived[0]?.errorM ?? errorM } })
  return lose(full * (1 - share), { code: errorM > 0 ? 'stoppedOver' : 'stoppedShort', values: { errorM } })
}

function judgeSoftness({ station, last }: Visit, full: number): ScoreReason[] {
  if (!last) return [{ item: 'smooth', station, points: full, code: 'notReached', values: {} }]
  const points = full * (1 - fade(last.decelAtStop, SOFT_STOP_MS2, HARSH_STOP_MS2))
  return [{ item: 'smooth', station, points, code: 'harshStop', values: { decelMs2: last.decelAtStop } }]
}

/** 进站从 350 米标算起，看玩家的手柄。停着时拉手柄不算 */
function judgeRebraking({ station, samples }: Visit, events: readonly SimEvent[]): ScoreReason[] {
  const marker = pick(events, 'marker').find((event) => event.station === station && event.distance === APPROACH_MARKER_M)
  if (!marker) return []
  let count = 0
  let peak = 0
  /** 已减小够 10 个百分点后的最低点；还没减小够时为 null */
  let valley: number | null = null
  for (const { tick, v, handle } of samples) {
    if (tick <= marker.tick) continue
    const brake = v > 0 ? Math.max(0, -handle) : 0
    if (v === 0 || (valley !== null && brake - Math.min(valley, brake) >= REBRAKE_STEP)) {
      if (v > 0) count++
      peak = brake
      valley = null
    } else if (valley !== null) valley = Math.min(valley, brake)
    else if (peak - brake >= REBRAKE_STEP) valley = brake
    else peak = Math.max(peak, brake)
  }
  return [{ item: 'smooth', station, points: Math.max(0, count - FREE_REBRAKES) * 2, code: 'rebraking', values: { count } }]
}

/** 采样看不出不到 0.1 秒的差别，拿不准时不扣 */
function judgeCoasting(samples: readonly Sample[]): ScoreReason[] {
  let count = 0
  /** 上次牵引之后惰行了几个采样；没有牵引过为 null */
  let coasted: number | null = null
  for (const { v, handle } of samples) {
    if (handle > 0) coasted = 0
    else if (v === 0) coasted = null
    else if (handle === 0) coasted = coasted === null ? null : coasted + 1
    else {
      if (coasted !== null && coasted < SAMPLES_PER_S) count++
      coasted = null
    }
  }
  return [{ item: 'smooth', points: count, code: 'noCoast', values: { count } }]
}

const isLampOn = ({ v, codeKmh }: Sample): boolean => msToKmh(v) > codeKmh + TOLERANCE

function judgeSpeed(events: readonly SimEvent[], samples: readonly Sample[]): ScoreReason[] {
  const interventions = pick(events, 'intervention')
  const service = interventions.filter(({ level }) => level === 'service')
  const emergency = interventions.filter(({ level }) => level === 'emergency')
  const isOverspeed = ({ tick }: SimEvent): boolean => {
    const before = samples.filter((sample) => sample.tick <= tick).at(-1)
    return before !== undefined && isLampOn(before)
  }
  const reasons: ScoreReason[] = []
  for (const [code, list] of [['overspeedEmergency', emergency.filter(isOverspeed)], ['manualEmergency', emergency.filter((event) => !isOverspeed(event))]] as const) {
    if (list[0]) reasons.push({ item: 'speed', points: list.length * 25, code, values: { count: list.length, atM: list[0].x } })
  }
  const codeKmh = pick(events, 'overspeed')[0]?.codeKmh ?? 0
  if (service[0]) reasons.push({ item: 'speed', points: service.length * 8, code: 'serviceBrake', values: { count: service.length, atM: service[0].x, codeKmh } })
  const seconds = Math.floor(samples.filter(isLampOn).length / SAMPLES_PER_S)
  return [...reasons, { item: 'speed', points: seconds, code: 'overspeedLamp', values: { seconds } }]
}

function judgeSchedule({ station, last, samples }: Visit, events: readonly SimEvent[], { stations, timetable }: ScoreRoute, full: number): ScoreReason[] {
  const departed = departedFor(station, events)
  const planned = timetable.find(({ from, to }) => from === stations[station - 1]?.id && to === stations[station]?.id)
  if (!planned) throw new RangeError(`时刻表缺少到第 ${station} 站的运行时间`)
  if (!last || !departed) return [{ item: 'schedule', station, points: full, code: 'notReached', values: {} }]
  const deltaTicks = last.tick - departed.tick - planned.runS * TICKS_PER_S
  const head = { item: 'schedule', station, points: full * (1 - fade(Math.abs(deltaTicks), ON_TIME_TICKS, WORST_LATE_TICKS)) } as const
  const deltaS = deltaTicks / TICKS_PER_S
  if (deltaS < 0) return [{ ...head, code: 'early', values: { deltaS } }]
  const topKmh = samples.reduce((top, { v }) => Math.max(top, msToKmh(v)), 0)
  return [{ ...head, code: 'late', values: { deltaS, topKmh } }]
}

function judgeDoors(events: readonly SimEvent[]): ScoreReason[] {
  const refused = pick(events, 'doorRefused')
  const kinds = [
    ['wrongSide', 5, refused.filter(({ reason }) => reason === 'wrongSide')],
    ['openedMoving', 3, refused.filter(({ reason }) => reason === 'moving')],
    ['closedEarly', 2, pick(events, 'doorClosing').filter(({ early }) => early)],
  ] as const
  return kinds.flatMap(([code, each, list]) => [...new Set(list.map(({ station }) => station))].map((station): ScoreReason => {
    const count = list.filter((event) => event.station === station).length
    return { item: 'doors', station, points: count * each, code, values: { count } }
  }))
}

/** 次序就是 docs/01 第 5.2 节的次序，失分相同时排前面的优先 */
const ADVICE_RULES: readonly (readonly [AdviceCode, readonly ReasonCode[]])[] = [
  ['over', ['stoppedOver', 'overrideOpened', 'missed']],
  ['short', ['stoppedShort', 'realigned']],
  ['harsh', ['harshStop']],
  ['rebraking', ['rebraking']],
  ['overspeed', ['serviceBrake', 'overspeedEmergency', 'overspeedLamp']],
  ['late', ['late']],
  ['doors', ['wrongSide', 'openedMoving', 'closedEarly']],
]

/** 没有对应规则的原因（没到站、早到、惰行不足、司机自己拍紧急制动）不参与 */
function adviseOn(reasons: readonly ScoreReason[]): Advice | null {
  let best: Advice | null = null
  for (const [code, causes] of ADVICE_RULES) {
    const matching = reasons.filter((reason) => causes.includes(reason.code))
    const points = matching.reduce((sum, reason) => sum + reason.points, 0)
    const [first, ...others] = matching
    if (!first || points <= (best?.points ?? 0) + TOLERANCE) continue
    best = { code, points, reason: others.reduce((top, reason) => (reason.points > top.points + TOLERANCE ? reason : top), first) }
  }
  return best
}
