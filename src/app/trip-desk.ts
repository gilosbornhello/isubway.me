import '../styles/duty.css'
import { createDutyLog, dutyNow, planDuty, type DutyLog, type DutyPlan } from '../core/metro-duty.ts'
import { createMetroTape, readTape, type MetroTape } from '../core/metro-tape.ts'
import type { MetroEvent, MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { type CurveSample, type CurveStop, thin } from '../ui/curve.ts'
import type { DutyEndData } from '../ui/duty-end.ts'
import { createDutyStrip } from '../ui/duty.ts'
import { createPart } from '../ui/part.ts'
import { button, el } from '../ui/start.ts'
import { dutyText } from '../ui/text.duty.zh.ts'
import { addArrival, addTrip, litKey, sectionsBetween, settleShared, type DutySave, type LegRecord, type Shared, type StopRecord, type Tape, type TripRecord, type TripSetup } from './journal.ts'
import type { JournalStore } from './journal-store.ts'
import type { AutoPilot } from './metro-auto-run.ts'
import type { MetroRun } from './metro-run.ts'
import { minuteNow } from './reporter.ts'
import { tapeKeyOf } from './tape-key.ts'

// 这一趟旁边记事的人：时刻表、录带、点亮区间、中途存下。metro.ts 只接线。

export const dutyEndPart = createPart('时刻表和运行图', () => import('../ui/duty-end.ts'))
/** 系统关好门到车动，还要这么久，提前这些关门才正点走 */
const CLOSE_AHEAD_S = 5
const TICKS_PER_S = 50
/** 一趟交路最多带着前面几程，再多运行图也看不清 */
const MAX_LEGS = 6

/** 第 0 步是几点、第一站计划几点开，和这趟交路前面开完的几程 */
export interface Timing { readonly startS: number; readonly departS?: number; readonly legs: readonly LegRecord[] }
export interface TripStart {
  readonly setup: TripSetup; /** 练习和值守不进手册，也不留录带 */ readonly isKept: boolean; readonly route: RouteGeometry; readonly plan: TripPlan; readonly rules: MetroRules; readonly lengthM: number
  /** null 是不按时刻表 */
  readonly timing: Timing | null
  /** 接着开上次没开完的 */
  readonly tape?: string
}
export interface TripDeskOptions { readonly window: HTMLElement; readonly store: JournalStore | null; readonly networkHash: string; /** 几条线共用的区间 */ readonly shared: Shared; readonly nameOf: (station: string) => string; readonly lineNameOf: (line: string) => string; readonly say: (words: string) => void }
export interface TripDesk {
  readonly isTimed: boolean
  begin(start: TripStart): { readonly tape: MetroTape; /** 见 AutoPlan */ readonly closeAtTick?: readonly number[] }
  /** 照存档走回原处。对不上返回 false，这一趟就停在半路，要重新开 */
  catchUp(run: MetroRun, saved: Tape): boolean
  readonly isCatchingUp: boolean
  onStep(now: MetroSnapshot, isAuto: boolean): void
  onEvent(event: MetroEvent, now: MetroSnapshot): void
  /** 每画一次叫一次 */
  update(now: MetroSnapshot): void
  /** 重开之后 */
  rewound(now: MetroSnapshot): void
  /** 下一程：从到站算起过了 elapsedS，照计划该停 restS。不按时刻表为 null */
  nextTiming(elapsedS: number, restS: number): Timing | null
  /** 换端还没做完就先存下一程，走开了也能从那里接 */
  saveNext(setup: TripSetup, line: string, rules: MetroRules, timing: Timing | null): void
  /** 按时刻表开的才存。返回存没存下，不用存为 null */
  save(run: MetroRun, pilot: AutoPilot | undefined): boolean | null
  /** 开完了：记进手册、留录带、清掉存档。返回到站页上那一块 */
  finish(run: MetroRun, curve: { readonly samples: readonly CurveSample[]; readonly stops: readonly CurveStop[] }, autoS: number): { readonly record: TripRecord; readonly tape: Tape; readonly review: HTMLElement | null; /** 手册或录带没存下时的说明，能腾地方就带一颗按钮 */ readonly unsaved: HTMLElement | null }
  leave(): void
}

const round = (value: number, per: number): number => Math.round(value * per) / per

export function createTripDesk({ window: view, store: journalStore, networkHash, shared, nameOf, lineNameOf, say }: TripDeskOptions): TripDesk {
  let trip: (TripStart & { readonly recorder: MetroTape; readonly duty: DutyPlan | null; readonly log: DutyLog; record: TripRecord | null; endS: number }) | null = null
  let isCatchingUp = false
  /** 上次开门以后走的路，自己开的和系统开的 */
  let manualM = 0, autoM = 0, lastX = 0, wasAuto = false, fromStop = 0
  let store = journalStore
  const strip = createDutyStrip()
  view.append(strip.node)

  const own = (): NonNullable<typeof trip> => { if (!trip) throw new Error('还没有发车'); return trip }
  const reset = (x: number, stop: number): void => { manualM = autoM = 0; lastX = x; fromStop = stop }
  function stopRecords(errors: (stop: number) => number | null): StopRecord[] {
    const { plan: { stations, stopsM }, duty, log } = own()
    return stations.map((station, i) => { const { arriveS = null, departS = null } = log.facts[i] ?? {}; return { station, m: round(stopsM[i] ?? 0, 10), errorM: errors(i), plan: duty?.stops[i] ?? null, fact: { arriveS: arriveS && round(arriveS, 100), departS: departS && round(departS, 100) } } })
  }
  const tapeOf = (run: MetroRun): Tape => { const { setup, rules, recorder } = own(); return { key: tapeKeyOf(networkHash, setup, rules), text: recorder.write(), hash: run.hash() } }

  /** 手册和录带都存下为 null。先存录带：它会清掉过期的，手册才更可能放得下 */
  function keep(own: JournalStore, id: string, tape: Tape): HTMLElement | null {
    const save = (): boolean => { const isTaped = own.saveTape(id, tape); return own.update((journal) => journal) && isTaped }
    if (save()) return null
    const box = el('div', 'duty-unsaved'), { full } = dutyText
    box.setAttribute('role', 'status')
    function ask(): void {
      const old = own.oldestTape(id)
      if (!old) { box.replaceChildren(el('p', '', full.none)); return }
      const name = full.trip(nameOf(old.setup.from), nameOf(old.setup.to))
      box.replaceChildren(el('p', '', full.why), button(full.drop(name), 'menu-secondary', () => { own.dropTape(old.id); if (save()) box.replaceChildren(el('p', '', full.done(name))); else ask() }))
    }
    ask()
    return box
  }

  return {
    get isTimed() { return trip?.duty != null },
    get isCatchingUp() { return isCatchingUp },
    begin(start) {
      store = start.isKept ? journalStore : null
      const { route, plan, rules, lengthM, timing, tape } = start, spans = tripLimits(limitsOf(route.id), plan, route.loop)
      const duty = timing && planDuty({ stopsM: plan.stopsM, limits: spans, lengthM }, rules, timing.startS, timing.departS), recorder = tapeFrom(tape)
      trip = { ...start, recorder, duty, log: createDutyLog(plan.stations.length, timing?.startS ?? 0), record: null, endS: 0 }
      reset(plan.stopsM[0] ?? 0, 0)
      if (timing) dutyEndPart.prefetch()
      return { tape: recorder, ...(duty && { closeAtTick: duty.stops.map(({ departS }) => (departS === null ? 0 : Math.round((departS - duty.startS - CLOSE_AHEAD_S) * TICKS_PER_S))) }) }
    },
    catchUp(run, saved) {
      const { setup, rules } = own()
      if (saved.key !== tapeKeyOf(networkHash, setup, rules)) return false
      if (saved.text === '') return true // 这一程还没开出去
      isCatchingUp = true
      try { run.catchUp(readTape(saved.text)) } catch { return false } finally { isCatchingUp = false }
      return run.hash() === saved.hash
    },
    onStep({ x }, isAuto) {
      const went = Math.abs(x - lastX)
      if (went === 0) return
      if (isAuto) autoM += went
      else manualM += went
      wasAuto = isAuto
      lastX = x
    },
    onEvent(event, now) {
      const { log, duty, plan, setup, route } = own(), { stations } = plan
      log.note(event, now)
      if (event.type === 'departed' && duty && !isCatchingUp) {
        const planS = duty.stops[event.stop]?.departS, wentS = log.facts[event.stop]?.departS
        if (planS != null && wentS != null && planS - wentS > 1) say(dutyText.tooSoon(planS - wentS))
      }
      if (event.type !== 'doorOpened') return
      const station = stations[event.stop], from = stations[fromStop], fact = log.facts[event.stop], planS = duty?.stops[event.stop]?.arriveS ?? null
      if (!isCatchingUp && station !== undefined && from !== undefined && event.stop > fromStop) {
        store?.update((journal) => addArrival(settleShared(journal, shared), {
          line: route.info.line, fleet: setup.train, station, sections: sectionsBetween(route.info, from, station).map((key) => litKey(shared, route.info.line, key)), manualM, autoM,
          errorM: round(fact?.errorM ?? 0, 1000), isOwnStop: !wasAuto, gapS: planS === null || fact?.arriveS == null ? null : round(fact.arriveS - planS, 100),
        }))
      }
      reset(now.x, event.stop)
    },
    update(now) {
      const { duty, log, plan } = own(), at = duty && !now.finished ? dutyNow(duty, log.facts, now) : null
      strip.update(at, at ? nameOf(plan.stations[at.index] ?? '') : '')
    },
    rewound(now) {
      own().log.cut(now.tick)
      own().record = null
      reset(now.x, now.tick === 0 ? 0 : Math.max(0, now.stop.index - 1))
    },
    save(run, pilot) {
      if (!trip?.duty || !store || run.now.finished || isCatchingUp) return null
      const { timing, setup, route, plan: { stations }, duty, log } = trip, at = dutyNow(duty, log.facts, run.now)
      if (!timing) return null
      const duty0: DutySave = {
        setup, startS: duty.startS, departS: duty.stops[0]?.departS ?? duty.startS, legs: timing.legs, tape: tapeOf(run), pilot: pilot?.save() ?? null,
        where: { line: lineNameOf(route.info.line), from: nameOf(setup.from), to: nameOf(setup.to), station: nameOf(stations[at.index] ?? setup.to), isAt: at.at === 'stop', lateS: round(at.lateS, 1) },
      }
      return store.saveDuty(duty0)
    },
    finish(run, { samples, stops }, autoS) {
      const now = own(), { route, setup, duty, timing, plan } = now, { x, timeS } = run.now
      const review = (record: TripRecord): HTMLElement | null => (duty ? placeOf({ legs: [...timing?.legs ?? [], { route: route.id, stops: record.stops }].map((leg) => leg.stops.map((stop) => ({ ...stop, name: nameOf(stop.station) }))) }) : null)
      now.endS = (timing?.startS ?? 0) + timeS
      const tape = tapeOf(run)
      if (now.record) return { record: now.record, tape, review: review(now.record), unsaved: null }
      const errorAt = new Map(stops.map(({ errorM }, i) => [i, errorM])), points = thin(samples, Math.min(300, 40 + stops.length * 12))
      const record: TripRecord = now.record = {
        id: `${Date.now().toString(36)}`, at: minuteNow(), line: route.info.line, setup, km: round((x - (plan.stopsM[0] ?? x)) / 1000, 1000), seconds: round(timeS, 10), autoS: round(autoS, 10), isTimed: duty !== null,
        stops: stopRecords((i) => { const errorM = errorAt.get(i); return errorM == null ? null : round(errorM, 1000) }),
        points: points.map(({ m, speedKmh, limitKmh, handle, atS }) => [round(m, 10), round(speedKmh, 10), limitKmh, handle, round(atS, 10)]),
      }
      store?.update((journal) => addTrip(journal, record))
      const unsaved = store && keep(store, record.id, tape)
      if (duty) store?.dropDuty()
      return { record, tape, review: review(record), unsaved }
    },
    nextTiming(elapsedS, restS) {
      const { duty, record, timing, route, endS: clockS } = own(), endS = duty?.stops.at(-1)?.arriveS
      if (!duty || endS == null || !record || !timing) return null
      return { startS: clockS + elapsedS, departS: endS + restS, legs: [...timing.legs, { route: route.id, stops: record.stops }].slice(-MAX_LEGS) }
    },
    saveNext(setup, line, rules, timing) {
      if (!timing) return
      const { startS, departS = startS, legs } = timing
      store?.saveDuty({ setup, startS, departS, legs, tape: { key: tapeKeyOf(networkHash, setup, rules), text: '', hash: 'start' }, pilot: null, where: { line: lineNameOf(line), from: nameOf(setup.from), to: nameOf(setup.to), station: nameOf(setup.from), isAt: true, lateS: 0 } })
    },
    leave() { trip = null; strip.update(null, '') },
  }
}

/** 存的录带坏了就当没有，catchUp 会说对不上 */
function tapeFrom(text?: string): MetroTape { try { return createMetroTape(text) } catch { return createMetroTape() } }

/** 先占好位置，脚本读到了再填 */
function placeOf(data: DutyEndData): HTMLElement {
  const box = el('div', '')
  dutyEndPart.load().then(({ describeDuty }) => box.append(describeDuty(data)), (error: unknown) => { console.error(error); box.textContent = dutyText.replay.failed })
  return box
}
