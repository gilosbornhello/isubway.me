import { eventNow, eventSpans, eventsStart, guardEvents, noteEvents, outcomes, overlay, planEvents, type Blocking, type EventMoment, type EventOptions, type EventOutcome, type PlannedEvent } from '../core/metro-events.ts'
import type { SpeedLimit } from '../core/metro-atc.ts'
import type { MetroRules, MetroSnapshot, MetroWorld } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { createLimitWatch, type LimitSight, type LimitWatch } from './metro-limits-run.ts'

// 一趟车旁边安排运行事件的人：套在看限速的人外面，metro-run.ts 仍只看见一个看守。
// 有事件时总是按限速开。不碰页面。

export interface EventWatchOptions extends Omit<EventOptions, 'stopsM'> { readonly plan: Pick<TripPlan, 'stations' | 'stopsM'>; readonly rules: MetroRules }
export interface EventWatch extends LimitWatch {
  readonly events: readonly PlannedEvent[]
  readonly world: MetroWorld
  /** 这一刻的限速，前车和临时限速都算上 */
  spans(): readonly SpeedLimit[]
  moment(now: MetroSnapshot, isAuto?: boolean): EventMoment | null
  outcomes(): EventOutcome[]
}
export function createEventWatch({ plan, rules, ...options }: EventWatchOptions): EventWatch {
  const { limits, lengthM, blocking } = options, events = planEvents({ ...options, stopsM: plan.stopsM })
  // 临时限速一开始就知道，参考时分照它算
  const known = overlay(limits, eventSpans(events, eventsStart(events), blocking, 0))
  let state = eventsStart(events), tick = 0, isAuto = false, cache: { readonly tick: number; readonly marks: typeof state.marks; readonly spans: readonly SpeedLimit[] } | null = null
  const lead = events.findIndex(({ kind }) => kind === 'ahead'), leader = events[lead]
  const isMoving = (): boolean => leader?.kind === 'ahead' && tick - (state.marks[lead]?.startTick ?? tick) > leader.clearTicks
  const spans = (): readonly SpeedLimit[] => {
    // 前车停着、还没等到它时，允许速度不变，不必每一步重排
    const key = isMoving() ? tick : -1
    if (cache?.tick !== key || cache.marks !== state.marks) cache = { tick: key, marks: state.marks, spans: overlay(limits, eventSpans(events, state, blocking, tick)) }
    return cache.spans
  }
  const watch = createLimitWatch({ mode: 'limits', plan, limits: known, lengthM, rules, live: spans, isExcused: (station) => events.some(({ kind, stop }) => (kind === 'ahead' || kind === 'fault') && stop === station - 1) })
  /** 限速牌平时把 0 当成没有资料，会跳过前车去说更前面的；这里的 0 是不许开 */
  function sight(now: MetroSnapshot): LimitSight {
    const own = watch.sight(now), stop = spans().find(({ fromM, kmh }) => kmh === 0 && fromM > now.x)
    if (own.limitKmh === 0) return { ...own, next: null }
    return stop && (own.next === null || own.next.aheadM > stop.fromM - now.x) ? { ...own, next: { aheadM: stop.fromM - now.x, kmh: 0, isTail: false } } : own
  }
  return {
    mode: watch.mode, sight, mostKmh: watch.mostKmh, report: watch.report, events, spans,
    get intervention() { return watch.intervention },
    world: { extraBoardTicks: (stop) => events.reduce((sum, event) => sum + (event.kind === 'crowd' && event.stop === stop ? event.extraTicks : 0), 0) },
    before(command, now, auto = false) {
      isAuto = auto
      tick = now.tick
      return watch.before(guardEvents(events, state, command, now, isAuto), now, isAuto)
    },
    after(before, now, happened, handle) {
      watch.after(before, now, happened, handle)
      state = noteEvents(events, state, now, happened, { handle: isAuto ? 0 : handle, isOver: watch.intervention !== 'none', lengthM })
      tick = now.tick
    },
    moment: (now, auto = isAuto) => eventNow(events, state, blocking, now, auto),
    outcomes: () => outcomes(events, state),
    mark: () => ({ ...watch.mark(), events: state }),
    rewind(mark) {
      state = mark?.events ?? eventsStart(events)
      tick = 0
      watch.rewind(mark)
    },
  }
}
/** 照这条线写的信号制式。写不清的按移动闭塞，由界面标推定 */
export const blockingOf = (signal: string): Blocking => (signal.includes('固定') ? 'fixed' : signal.includes('准移动') ? 'quasi' : 'moving')
