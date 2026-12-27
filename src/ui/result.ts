import { MAX_POINTS, type Sample, type ScoreCard, type ScoreReason, type SimEvent, type SimOptions } from '../core/index.ts'
import type { LineData } from '../line/load.ts'
import { tipOf } from './advice.ts'
import { createChart, type ChartData } from './chart.ts'
import type { CurveSample, CurveStop } from './curve.ts'
import { restartButton, type LeaveActions } from './pause.ts'
import { button, el, noticeOf, openDialog, starsOf } from './start.ts'
import { resultText } from './text.result.zh.ts'
import { text, type Problem } from './text.zh.ts'

// 结算和失败页，见 docs/01 第 4.4、5 节；全网驾驶到终点的停站表和曲线也在这里。

type Item = keyof typeof MAX_POINTS
const ITEMS: readonly Item[] = ['stop', 'smooth', 'speed', 'schedule', 'doors']

/** 估算制动距离用的减速度，相当于手柄约七成，见 docs/01 第 4.2 节 */
const ADVISED_BRAKE_MS2 = 0.7
/** 减速超过这么多才算在制动，惰行和上坡都到不了 */
const BRAKING_MS2 = 0.15
/** 只看进站这一段，更早的减速与对标无关 */
const APPROACH_M = 600

export interface PastRun { readonly lineHash: string; readonly vehicleHash: string; readonly card: { readonly total: number } }

export interface ResultData {
  readonly line: LineData
  readonly card: ScoreCard
  readonly difficulty: SimOptions['difficulty']
  /** 没到终点为 null */
  readonly saved: boolean | null
  readonly canRestartSection: boolean
  /** 由旧到新。saved 为 true 时最后一条就是这一趟 */
  readonly runs: readonly PastRun[]
  readonly vehicleHash: string
  readonly problems: readonly Problem[]
  /** 这一趟有效的事件和曲线，重开作废的部分已去掉 */
  readonly events: readonly SimEvent[]
  readonly samples: readonly Sample[]
  /** 上一趟的曲线。还没有时不给 */
  readonly previous?: PastCurve | null
}
export interface PastCurve { readonly samples: readonly CurveSample[]; /** 当时的线路或车辆资料与现在不同 */ readonly isStale: boolean }
export interface ResultActions extends LeaveActions {
  /** 写满了没存下时，删掉最旧的成绩再存。dropped 是删了几趟 */
  readonly onMakeRoom?: () => { readonly isSaved: boolean; readonly dropped: number }
  /** 打开这一站的介绍。不给就没有按钮 */
  readonly onStation?: (station: number) => void
}

/** 每 20 毫秒一步 */
const TICK_S = 0.02
/** 内核的采样换成曲线用的 */
export const curveOf = (samples: readonly Sample[]): CurveSample[] =>
  samples.map(({ tick, x, v, handle, codeKmh }) => ({ m: x, speedKmh: v * 3.6, limitKmh: codeKmh, handle, atS: tick * TICK_S }))

type EventOf<T extends SimEvent['type']> = SimEvent & { readonly type: T }
const pick = <T extends SimEvent['type']>(events: readonly SimEvent[], type: T): EventOf<T>[] =>
  events.filter((event): event is EventOf<T> => event.type === type)

/** 盖在驾驶画面上。返回值用来关掉 */
export function openResult(root: HTMLElement, data: ResultData, actions: ResultActions): () => void {
  const { line, card, events } = data, curve = curveOf(data.samples), stops = stopsOf(data), chart = chartOf(curve, stops, data.previous)
  const nameOf = (station: number) => line.stations[station]?.name.zh ?? ''
  const from = pick(events, 'departed').at(-1)?.station ?? 0
  const notice = noticeOf(data.problems), { onMakeRoom, onStation } = actions
  if (onMakeRoom && data.saved === false && data.problems.some(({ area, reason }) => area === 'runs' && reason === 'full')) offerRoom(notice, data.runs.length, onMakeRoom)
  const restart = restartButton(text.restart.named(nameOf(from), nameOf(from + 1)), 'menu-primary', data.canRestartSection, actions, notice)
  const again = button(text.restart.trip, 'menu-secondary', actions.onRestartTrip)
  ;(restart.disabled ? again : restart).autofocus = true // 不然焦点先落在曲线上，回车就不能直接再开
  const footer = [
    notice,
    el('div', 'result-actions', restart, again, ...(onStation ? [button(resultText.station, 'menu-secondary', () => onStation(from + 1))] : []), button(text.restart.exit, 'menu-secondary', actions.onExit)),
  ]

  const [missed] = pick(events, 'missed')
  if (missed) return openDialog(root, 'result', text.missed.title(nameOf(missed.station)), [describeMissed(missed, data, chart), ...footer], stay)
  if (!card.isFinished) return openDialog(root, 'result', text.emergency.title, [describeEmergencies(data, nameOf, chart), ...footer], stay)
  return openDialog(root, 'result', text.result.title(nameOf(0), nameOf(line.stations.length - 1)), [
    el('div', 'result-body', describeTotal(data), describeItems(data, nameOf), chart, el('p', 'result-advice', adviceOf(card, nameOf, curve, stops))),
    ...footer,
  ], stay)
}

/** 结算后没有可返回的画面，Esc 不关 */
const stay = (): void => undefined

/** 限速来自线路包的推定值，图例写明 */
const chartOf = (samples: readonly CurveSample[], stops: readonly CurveStop[], previous: PastCurve | null = null): HTMLElement =>
  createChart({ samples, stops, previous: previous?.samples ?? null, isPreviousStale: previous?.isStale ?? false, isLimitInferred: true })

function stopsOf({ line, events }: ResultData): CurveStop[] {
  const arrived = pick(events, 'arrived')
  return line.stations.map(({ id, name, stopM }, i) => ({ m: stopM, station: id, name: name.zh, errorM: arrived.filter(({ station }) => station === i).at(-1)?.errorM ?? null }))
}

/** 先说明满了、旧的都在，玩家按了才删 */
function offerRoom(notice: HTMLElement, runs: number, onMakeRoom: NonNullable<ResultActions['onMakeRoom']>): void {
  const { room } = resultText, say = (words: string): void => notice.replaceChildren(el('p', '', words))
  say(room.why(runs))
  notice.append(button(room.make, 'menu-secondary', () => {
    const { isSaved, dropped } = onMakeRoom()
    say(isSaved ? room.done(dropped) : room.failed)
  }))
}

function describeTotal(data: ResultData): HTMLElement {
  const { card: { total, medal }, difficulty } = data
  const previous = previousTotal(data)
  const head = difficulty === 'easy' ? [starsOf(medal, 'result-stars')] : []
  return el('div', 'result-head', ...head,
    el('p', 'result-total', text.points(total)),
    el('p', 'result-medal', medal ? text.medal[medal] : text.noMedal),
    el('p', '', text.difficulty[difficulty].name),
    el('p', '', previous === null ? text.result.noPrevious : text.result.compared(total - previous)))
}

/** 线路或车辆资料换过的不可比 */
function previousTotal({ line, vehicleHash, runs, saved }: ResultData): number | null {
  const previous = runs.at(saved ? -2 : -1)
  return previous && previous.lineHash === line.hash && previous.vehicleHash === vehicleHash ? previous.card.total : null
}

function describeItems({ card, events }: ResultData, nameOf: (station: number) => string): HTMLElement {
  const arrived = pick(events, 'arrived')
  // 补对标会停几次，每站只看最后一次
  const finals = arrived.filter(({ station }, i) => !arrived.slice(i + 1).some((later) => later.station === station))
  const rows = ITEMS.flatMap((item) => {
    const reasons = card.reasons.filter((reason) => reason.item === item)
    const lines = item === 'stop'
      ? finals.map(({ station, errorM }) => {
        const special = reasons.find((reason) => reason.station === station && (reason.code === 'realigned' || reason.code === 'overrideOpened'))
        return `${nameOf(station)} ${text.result.error(errorM)}${special ? text.result.aside(text.reason(special)) : ''}`
      })
      : reasons.map((reason) => reasonAt(reason, nameOf))
    return [
      el('dt', '', text.result.items[item]),
      el('dd', 'result-points', `${card.items[item]}/${MAX_POINTS[item]}`),
      el('dd', 'result-why', ...(lines.length ? lines : [text.result.full]).map((line) => el('p', '', line))),
    ]
  })
  return el('dl', 'result-items', ...rows)
}

const reasonAt = (reason: ScoreReason, nameOf: (station: number) => string): string =>
  (reason.station === undefined ? '' : nameOf(reason.station)) + text.reason(reason)

function adviceOf({ advice }: Pick<ScoreCard, 'advice'>, nameOf: (station: number) => string, samples: readonly CurveSample[], stops: readonly CurveStop[]): string {
  return advice ? text.result.advice(reasonAt(advice.reason, nameOf), resultText.tip(tipOf(advice, samples, stops))) : text.result.noAdvice
}

function describeMissed(missed: EventOf<'missed'>, { line, samples }: ResultData, chart: HTMLElement): HTMLElement {
  const stopM = line.stations[missed.station]?.stopM ?? NaN
  const braking = lastBraking(samples.filter(({ tick, x }) => tick <= missed.tick && x > stopM - APPROACH_M))
  // 没制动过就按冲过那一刻算，还要多少米才停得住
  const startV = braking?.v ?? missed.kmh / 3.6
  const distanceM = braking ? stopM - braking.x : -missed.errorM
  const lateM = startV * startV / 2 / ADVISED_BRAKE_MS2 - distanceM
  return el('div', 'result-body',
    el('p', 'result-fact', text.missed.over(missed.errorM, missed.kmh)),
    el('p', '', braking ? text.missed.brakedFrom(distanceM, startV * 3.6) : text.missed.noBraking),
    el('p', 'result-advice', lateM > 0 ? text.missed.late(lateM) : text.missed.weak),
    el('p', '', text.missed.unscored), chart)
}

/** 最后一次制动是从哪里开始的 */
function lastBraking(samples: readonly Sample[]): Sample | null {
  let start: Sample | null = null
  let wasBraking = false
  for (const sample of samples) {
    const isBraking = sample.a < -BRAKING_MS2
    if (isBraking && !wasBraking) start = sample
    wasBraking = isBraking
  }
  return start
}

function describeEmergencies({ line, events }: ResultData, nameOf: (station: number) => string, chart: HTMLElement): HTMLElement {
  const places = pick(events, 'intervention').filter(({ level }) => level === 'emergency').map(({ tick, x }) => {
    const from = pick(events, 'departed').filter((event) => event.tick <= tick).at(-1)?.station ?? 0
    return el('li', '', text.emergency.place(nameOf(from), nameOf(from + 1), (line.stations[from + 1]?.stopM ?? x) - x))
  })
  return el('div', 'result-body',
    el('p', 'result-fact', text.emergency.why(places.length)),
    el('ol', 'result-places', ...places),
    el('p', 'result-advice', text.emergency.advice), chart)
}

// ---- 全网驾驶到终点 ----

/** 评分由限速规则那条线给，形状与三站的成绩单相同。没有就不列分数 */
export type JourneyCard = Pick<ScoreCard, 'items' | 'total' | 'medal' | 'reasons' | 'advice'>
export interface JourneyData extends Pick<ChartData, 'samples' | 'stops' | 'isLimitInferred' | 'previousName'> {
  readonly previous: PastCurve | null
  readonly card: JourneyCard | null
}
/** 停准的范围，见 docs/01 第 4.2 节 */
const ALIGNED_M = 0.25

/** 停站表和曲线，放进到站页里。有成绩单时，前面加上总分和五项 */
export function describeJourney({ samples, stops, previous, previousName, card, isLimitInferred = false }: JourneyData): HTMLElement {
  const { stops: words } = resultText, called = stops.slice(1), stopped = called.flatMap(({ errorM }) => errorM ?? []), nameOf = (station: number): string => stops[station]?.name ?? ''
  const list = el('ol', 'journey-stops', ...stops.map(({ name, errorM }, i) => {
    const row = el('li', '', el('span', '', name), el('strong', '', errorM === null ? (i === 0 ? words.start : words.missed) : words.error(errorM)))
    if (errorM === null || Math.abs(errorM) > ALIGNED_M) row.classList.add(i === 0 ? 'is-start' : 'is-off')
    return row
  }))
  list.setAttribute('aria-label', words.title)
  const node = el('div', 'journey',
    ...(card ? [describeCard(card, nameOf), el('p', 'result-advice', adviceOf(card, nameOf, samples, stops))] : []),
    createChart({ samples, stops, previous: previous?.samples ?? null, isPreviousStale: previous?.isStale ?? false, previousName, isLimitInferred }),
    el('p', 'journey-summary', words.summary(stopped.length, called.length, stopped.filter((errorM) => Math.abs(errorM) <= ALIGNED_M).length), el('span', '', words.legend)),
    list, ...(card ? [] : [el('p', 'chart-remark', words.unscored)]))
  return node
}

function describeCard({ total, medal, items, reasons }: JourneyCard, nameOf: (station: number) => string): HTMLElement {
  return el('div', '', el('div', 'result-head', el('p', 'result-total', text.points(total)), el('p', 'result-medal', medal ? text.medal[medal] : text.noMedal)),
    el('dl', 'result-items', ...ITEMS.flatMap((item) => {
      const lines = reasons.filter((reason) => reason.item === item).map((reason) => reasonAt(reason, nameOf))
      return [el('dt', '', text.result.items[item]), el('dd', 'result-points', `${items[item]}/${MAX_POINTS[item]}`), el('dd', 'result-why', ...(lines.length ? lines : [text.result.full]).map((line) => el('p', '', line)))]
    })))
}
