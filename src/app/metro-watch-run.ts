import { DUTY_START, stragglers, type DutyState } from '../core/metro-watch.ts'
import type { MetroSnapshot } from '../core/metro.ts'
import type { EventWatch } from './metro-events-run.ts'

// 值守时看着车门的人：套在安排运行事件的人外面。还有人在上车就关门，门关到一半会再打开。不碰页面。

export interface DutyWatch extends EventWatch {
  readonly duty: DutyState
  /** 现在站台上怎样：还在上下、有人赶、没有人了。没开着门是 null */
  platform(now: MetroSnapshot): 'boarding' | 'late' | 'clear' | null
}
export function createDutyWatch(watch: EventWatch, seed: number, stops: number): DutyWatch {
  const late = stragglers(seed, stops)
  let state = DUTY_START, wasAuto = true
  const clearTick = ({ stop }: MetroSnapshot): number | null => (state.boardedTick === null ? null : state.boardedTick + (late[stop.index] ?? 0))
  const isStuck = (now: MetroSnapshot): boolean => { const moment = watch.moment(now); return moment?.kind === 'obstruct' && moment.phase === 'stuck' }

  return {
    mode: watch.mode, events: watch.events, world: watch.world, spans: watch.spans, sight: watch.sight, mostKmh: watch.mostKmh, report: watch.report, moment: watch.moment, outcomes: watch.outcomes,
    get intervention() { return watch.intervention },
    get duty() { return state },
    platform(now) {
      if (now.door.state !== 'open' || now.stop.isLast) return null
      const at = clearTick(now)
      return now.door.boarded < 1 || at === null ? 'boarding' : now.tick < at ? 'late' : 'clear'
    },
    before(command, now, isAuto = false) {
      const { tick, door, stop, v } = now
      if (door.state === 'closed' || door.state === 'opening') { if (state.boardedTick !== null && door.state === 'closed') state = { ...state, boardedTick: null } } else if (state.boardedTick === null && door.state === 'open' && door.boarded === 1 && !stop.isLast) state = { ...state, boardedTick: tick }
      const at = clearTick(now)
      let next = command
      if (command.door === 'close' && door.state === 'open' && door.boarded === 1 && at !== null && !isStuck(now)) {
        if (tick < at) state = { ...state, hasty: state.hasty + 1 }
        // 夹住以后重新关的不算第二次
        else if (!state.closes.some((own) => own.stop === stop.index)) state = { ...state, closes: [...state.closes, { stop: stop.index, waitTicks: tick - at }] }
      }
      if (door.state === 'closing' && at !== null && tick < at) next = { ...next, blocked: true }

      const moment = watch.moment(now, wasAuto), isFault = moment?.kind === 'fault'
      if (isFault && wasAuto && v === 0 && state.stoppedTick === null) state = { ...state, stoppedTick: tick }
      if (wasAuto && !isAuto) {
        if (!isFault) state = { ...state, needless: state.needless + 1 }
        else if (state.takeTicks === null) state = { ...state, takeTicks: state.stoppedTick === null ? 0 : tick - state.stoppedTick }
      }
      wasAuto = isAuto
      return watch.before(next, now, isAuto)
    },
    after: watch.after,
    mark: () => ({ ...watch.mark(), duty: state }),
    rewind(mark) {
      state = mark?.duty ?? DUTY_START
      wasAuto = true
      watch.rewind(mark)
    },
  }
}
