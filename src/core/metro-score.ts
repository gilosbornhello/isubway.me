import { limitAt, type MetroAtcEvent, type SpeedLimit } from './metro-atc.ts'
import { powerOf, resistOf } from './metro-glide.ts'
import type { MetroEvent, MetroRules, MetroSnapshot } from './metro.ts'
import type { Sample } from './replay.ts'
import { score, type ScoreCard, type ScoreReason } from './score.ts'
import type { CodeKmh, SimEvent } from './types.ts'
import { msToKmh, STEP_S } from './units.ts'

// 全网「按限速开」的记录和评分。五项的分值和扣法就是 1 号线三站任务的（score.ts，docs/01 第 5 节），
// 这里只把全网驾驶的事件和曲线换成它认识的样子，另算准点用的参考时分。

const SAMPLE_TICKS = 5
/** 重新加大制动从离站这么远开始数，与三站任务相同 */
const MARKER_M = 350

/** 沿行程的速度曲线，供结算页使用。m 从起点停车点算起；handle 为 -1000..1000，是司机的手柄，不是自动制动 */
export interface CurveSample { readonly m: number; readonly speedKmh: number; readonly limitKmh: number | null; readonly handle: number; readonly atS: number }
/** errorM 正为冲过。起点和没停的站是 null */
export interface CurveStop { readonly m: number; readonly station: string; readonly errorM: number | null }

export interface MetroTrip {
  readonly stations: readonly string[]
  readonly stopsM: readonly number[]
  readonly limits: readonly SpeedLimit[]
  /** 整列车长 */
  readonly lengthM: number
  /** 参考时分里，短区间少留余量，见 plannedRunS。不给就每段都留够 15 秒 */
  readonly eased?: boolean | undefined
  /** 会变的限速，记曲线用。不给就是 limits */
  readonly live?: () => readonly SpeedLimit[]
  /** 这一站前面被耽误了，准点不扣分 */
  readonly isExcused?: (station: number) => boolean
}
/** 记到哪里了，重开区间时退回去 */
export interface LogMark { readonly events: number; readonly samples: number; readonly a: number }
export interface MetroLog {
  /** 防护自己的事件 */
  addAtc(events: readonly MetroAtcEvent[]): void
  /** 每一步之后调用一次。handle 是司机的手柄 */
  add(before: MetroSnapshot, now: MetroSnapshot, events: readonly MetroEvent[], handle: number): void
  /** 上一步实际的加速度 */
  readonly a: number
  mark(): LogMark
  rewind(mark: LogMark): void
  curve(): CurveSample[]
  stops(): CurveStop[]
  score(rules: MetroRules): ScoreCard
}

/** score() 对速度码只比大小、原样带回，不要求在 1 号线的档位表里 */
const asCode = (kmh: number): CodeKmh => kmh as CodeKmh

export function createMetroLog(trip: MetroTrip): MetroLog {
  const { stations, stopsM, limits, lengthM, live = () => limits } = trip, firstM = stopsM[0] ?? 0
  const events: SimEvent[] = [], samples: Sample[] = []
  let a = 0
  const arrivals = (station: number) => events.filter((event): event is SimEvent & { readonly type: 'arrived' } => event.type === 'arrived' && event.station === station)

  /** 换成 score() 认识的事件。没有对应扣分的不记 */
  function translate(event: MetroEvent, { x, v }: MetroSnapshot): SimEvent[] {
    const { tick, stop: station } = event
    switch (event.type) {
      case 'departed': case 'doorClosed': return [{ type: event.type, tick, station }]
      case 'doorOpened': return [{ type: 'doorOpened', tick, station, override: false }]
      case 'finished': return [{ type: 'finished', tick }]
      case 'arrived': {
        // 挪过才停准的，停得冲不冲看第一次
        const [first] = arrivals(station)
        return [{ type: 'arrived', tick, station, errorM: event.errorM, decelAtStop: first?.decelAtStop ?? Math.max(0, -a), realigned: first !== undefined }]
      }
      // 没停就开过去，下一段的时间从这里算
      case 'skipped': return [{ type: 'missed', tick, station, errorM: x - (stopsM[station] ?? x), kmh: msToKmh(v) }, { type: 'departed', tick, station }]
      case 'doorRefused':
        if (event.reason === 'boarding') return [{ type: 'doorClosing', tick, station, early: true }]
        return event.reason === 'moving' || event.reason === 'wrongSide' ? [{ type: 'doorRefused', tick, station, request: 'openLeft', reason: event.reason }] : []
      case 'doorBlocked': return []
      case 'endBrake': return [] // 紧急制动在 add 里统一记
    }
  }

  const writer = {
    addAtc(list: readonly MetroAtcEvent[]): void {
      for (const event of list) {
        if (event.type === 'overspeed') events.push({ type: 'overspeed', tick: event.tick, x: event.x, kmh: event.kmh, codeKmh: asCode(event.limitKmh) })
        // 升到紧急制动的，仿真动过之后由 add 记，免得记两次
        else if (event.level === 'service') events.push(event)
      }
    },
    add(before: MetroSnapshot, now: MetroSnapshot, list: readonly MetroEvent[], handle: number): void {
      const { tick, x, v } = now
      if (now.emergency && !before.emergency) events.push({ type: 'intervention', tick: before.tick, level: 'emergency', x: before.x })
      if (before.stop.index === now.stop.index && before.stop.distanceM > MARKER_M && now.stop.distanceM <= MARKER_M) events.push({ type: 'marker', tick: before.tick, station: now.stop.index, distance: MARKER_M })
      for (const event of list) events.push(...translate(event, now))
      // 停下的那一步没走完，算出来偏小，留着上一步的
      if (v !== 0 || before.v === 0) a = (v - before.v) / STEP_S
      if (tick % SAMPLE_TICKS === 0) samples.push({ tick, x, v, a, handle, codeKmh: asCode(limitAt(live(), x, lengthM)) })
    },
  }
  return {
    ...writer,
    get a() { return a },
    mark: () => ({ events: events.length, samples: samples.length, a }),
    rewind(mark) { events.length = mark.events; samples.length = mark.samples; a = mark.a },
    curve: () => samples.map(({ tick, x, v, handle, codeKmh }) => ({ m: x - firstM, speedKmh: Math.abs(msToKmh(v)), limitKmh: codeKmh === 0 ? null : codeKmh, handle, atS: tick * STEP_S })),
    stops: () => stations.map((station, i) => ({ m: (stopsM[i] ?? firstM) - firstM, station, errorM: arrivals(i).at(-1)?.errorM ?? null })),
    score: (rules) => scoreTrip(trip, events, samples, rules),
  }
}

// ---- 准点 ----

/** 理想驾驶：全牵引，离限速留 3 km/h，用七成左右的力制动 */
const IDEAL_UNDER_MS = 3 / 3.6
const IDEAL_STEP_M = 5
/** 与三站任务一样留约 15 秒余量；长区间按 8% */
const SLACK_S = 15
const SLACK_SHARE = 0.08
/** 三站任务的区间约 110 秒，满分差 5 秒、零分差 30 秒。更长的区间按比例放宽 */
const USUAL_RUN_S = 110

/** 照限速理想驾驶，走到每一小段末尾用了多久。第一个是 0，最后一个就是全程 */
export interface IdealRun { readonly fromM: number; readonly stepM: number; readonly atS: readonly number[] }
export function idealRun(fromM: number, toM: number, { limits, lengthM }: Pick<MetroTrip, 'limits' | 'lengthM'>, rules: MetroRules): IdealRun {
  const count = Math.max(1, Math.ceil((toM - fromM) / IDEAL_STEP_M)), stepM = (toM - fromM) / count
  // 从后往前：到哪里最多能有多快，后面才刹得住
  const caps: number[] = [0]
  for (let i = count - 1; i >= 0; i--) {
    const x = fromM + i * stepM, after = caps.at(-1) ?? 0, here = Math.max(1, Math.min(limitAt(limits, x, lengthM), limitAt(limits, x + stepM, lengthM)) / 3.6 - IDEAL_UNDER_MS)
    caps.push(Math.min(here, Math.sqrt(after * after + 2 * (rules.assistMs2 + (rules.glide ? resistOf(rules, after) : 0)) * stepM)))
  }
  caps.reverse()
  let v = 0, seconds = 0
  const atS = [0]
  for (let i = 1; i <= count; i++) {
    const speed = v / rules.topSpeedMs, pull = rules.startAccelMs2 * powerOf(rules, v)
    // 钢轮的两项分开减，次序不变，旧的参考时分才逐位相同
    const a = rules.glide ? pull - resistOf(rules, v) : pull - rules.rollingMs2 - rules.dragAtTopMs2 * speed * speed
    const next = Math.min(caps[i] ?? 0, Math.sqrt(v * v + 2 * a * stepM))
    seconds += 2 * stepM / (v + next)
    atS.push(seconds)
    v = next
  }
  return { fromM, stepM, atS }
}
/** 照限速理想驾驶要多久，秒。推定，不是时刻表 */
export const idealRunS = (fromM: number, toM: number, trip: Pick<MetroTrip, 'limits' | 'lengthM'>, rules: MetroRules): number => idealRun(fromM, toM, trip, rules).atS.at(-1) ?? 0
/** 参考时分，整秒。短区间大半在提速和刹车，巡航再慢也多用不了 15 秒，系统开就会早到；eased 时照上海各段按最慢巡航实走的用时取一条直线，90 秒以上仍是 15 秒。推定。磁浮一段就是全程，照 8% 会凭空多出四十秒，只留那 15 秒 */
export const plannedRunS = (idealS: number, eased = false, { glide }: Pick<MetroRules, 'glide'> = {}): number => Math.round(idealS + (glide ? SLACK_S : Math.max(idealS * SLACK_SHARE, eased ? Math.min(SLACK_S, idealS * 0.4 - 21) : SLACK_S)))

/** 系统巡航再慢也不低于限速的这么多，不然看着像在磨蹭。游戏约定 */
export const LEAST_CRUISE = 0.8
/** 按时刻表开时，不慢到这个程度就会站站早到。游戏约定 */
export const LEAST_TIMED_CRUISE = 0.65
const CRUISE_TRIES = 8
/** 巡航只开到限速的 share 成，走到每一小段末尾用了多久。理想驾驶自己还要留 3 km/h，先加回去 */
export const cruiseRun = (fromM: number, toM: number, { limits, lengthM }: Pick<MetroTrip, 'limits' | 'lengthM'>, rules: MetroRules, share: number): IdealRun =>
  idealRun(fromM, toM, { limits: limits.map((own) => ({ ...own, kmh: own.kmh === 0 ? 0 : Math.min(own.kmh, own.kmh * share + 3) })), lengthM }, rules)
/** 开往第几站的那一段，巡航开到限速的几成，正好用完参考时分。第一站没有，写 1 */
export function cruiseShares({ stopsM, limits, lengthM, eased }: Pick<MetroTrip, 'stopsM' | 'limits' | 'lengthM' | 'eased'>, rules: MetroRules, least = LEAST_CRUISE): number[] {
  return stopsM.map((toM, i) => {
    if (i === 0 || rules.glide) return 1 // 磁浮照限速走满，早到的那几秒不算磨蹭
    const fromM = stopsM[i - 1] ?? 0
    const took = (share: number): number => cruiseRun(fromM, toM, { limits, lengthM }, rules, share).atS.at(-1) ?? 0
    const wantS = plannedRunS(idealRunS(fromM, toM, { limits, lengthM }, rules), eased, rules)
    if (took(least) <= wantS) return least
    let slow = least, fast = 1
    for (let n = 0; n < CRUISE_TRIES; n++) { const middle = (slow + fast) / 2; if (took(middle) > wantS) slow = middle; else fast = middle }
    return fast
  })
}

function scoreTrip(trip: MetroTrip, events: readonly SimEvent[], samples: readonly Sample[], rules: MetroRules): ScoreCard {
  const { stations, stopsM } = trip
  const planned = stations.slice(1).map((_, i) => plannedRunS(idealRunS(stopsM[i] ?? 0, stopsM[i + 1] ?? 0, trip, rules), trip.eased, rules))
  const scales = planned.map((runS) => Math.max(1, runS / USUAL_RUN_S))
  /** 长区间允许差得多一些：把实际相差的秒数按比例缩小，再交给同一套算法 */
  const timetable = planned.map((runS, i) => {
    const departed = events.find((event) => event.type === 'departed' && event.station === i), arrived = events.filter((event) => event.type === 'arrived' && event.station === i + 1).at(-1)
    const tookS = departed && arrived ? (arrived.tick - departed.tick) * STEP_S : runS
    return { from: `${i}`, to: `${i + 1}`, runS: trip.isExcused?.(i + 1) ? tookS : tookS - (tookS - runS) / (scales[i] ?? 1) }
  })
  // 环线首尾是同一站，编号改用次序。名称等字段评分用不到
  const card = score(events, samples, { stations: stations.map((_, i) => ({ id: `${i}` })) as unknown as Parameters<typeof score>[2]['stations'], timetable, stopToleranceM: rules.alignM })
  /** 说明里的秒数写实际的 */
  const real = (reason: ScoreReason): ScoreReason => {
    const scale = scales[(reason.station ?? 1) - 1] ?? 1
    if (reason.code === 'late') return { ...reason, values: { ...reason.values, deltaS: reason.values.deltaS * scale } }
    return reason.code === 'early' ? { ...reason, values: { deltaS: reason.values.deltaS * scale } } : reason
  }
  return { ...card, reasons: card.reasons.map(real), advice: card.advice && { ...card.advice, reason: real(card.advice.reason) } }
}
