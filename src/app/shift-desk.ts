import { createShiftWatch, missesOf, scoreWatch, type ShiftLeg, type WatchCount } from '../core/metro-shift.ts'
import { isByHandTrip, SHIFT_ROUNDS } from '../line/metro-shift.ts'
import { lineCabOf } from '../line/metro-cabs.ts'
import { LEAVE_TIMES } from '../ui/duty.ts'
import { describeShift } from '../ui/shift.ts'
import { button, el } from '../ui/start.ts'
import { clockOf } from '../ui/text.duty.zh.ts'
import { shiftText as words } from '../ui/text.shift.zh.ts'
import { isOnTime } from '../core/on-time.ts'
import type { ShiftMark, TripRecord } from './journal.ts'
import type { MetroSnapshot } from '../core/metro.ts'

// 一个班：选多长、几点上班，开到第几趟，每趟记一行。排车在 line/metro-shift.ts，算分在 core/metro-shift.ts，metro.ts 只接线。

const DEFAULT_LEAVE_S = LEAVE_TIMES[1] ?? 36_000

export function createShiftDesk(nameOf: (station: string) => string) {
  /** 这一趟开始时的样子；开完了是下一趟开始时的样子 */
  let mark: ShiftMark | null = null, after: ShiftMark | null = null, watch = createShiftWatch()
  const begins = (count?: WatchCount): void => { after = null; watch = createShiftWatch(count) }
  return {
    /** 正在开的这一趟是第几趟，从 0 数。不在班上是 null */
    get at(): number | null { return mark && mark.legs.length },
    /** 存档里要的 */
    get mark(): ShiftMark | null { return after ?? (mark && { ...mark, watch: watch.count }) },
    begin(next: ShiftMark | null): void { mark = next; begins(next?.watch) },
    again(): void { begins() },
    /** 这一趟照平时的方式开，还是自己开。自动开的线，班里也排几趟手动 */
    isUsual: (line: string): boolean => mark !== null && mark.isUsual && !isByHandTrip(lineCabOf(line).way.value, mark.legs.length),
    /** 照平时的方式开着，下一趟却要自己开 */
    isNextByHand: (line: string): boolean => after !== null && after.isUsual && after.legs.length < after.of && isByHandTrip(lineCabOf(line).way.value, after.legs.length),
    misses: (seed: number, stops: number): readonly number[] | undefined => (mark ? missesOf(seed, stops) : undefined),
    note({ tick }: MetroSnapshot, isAuto: boolean, asks: string | null): void { if (mark) watch.note(tick, isAuto, asks) },
    /** 开完一趟，返回成绩单。total 是手动开的得分；isWatched 是系统开过，看值守。offs 是每站第一次停下差多少，慢慢挪准的不算停得准；没有的看最后停在哪里 */
    finish({ setup: { from, to }, stops }: TripRecord, total: number | null, isWatched: boolean, offs: ReadonlyMap<number, number>): HTMLElement | null {
      if (!mark) return null
      const calls = stops.slice(1), errors = calls.flatMap(({ station, errorM }, i) => (errorM === null ? [] : [{ station, errorM: offs.get(i + 1) ?? errorM }])).sort((a, b) => Math.abs(a.errorM) - Math.abs(b.errorM))
      const leg: ShiftLeg = {
        from, to, score: isWatched ? scoreWatch(watch.count) : total, called: calls.length, onTime: calls.filter(({ plan, fact }) => plan?.arriveS != null && fact.arriveS !== null && isOnTime(fact.arriveS - plan.arriveS)).length,
        meanM: errors.length > 0 ? errors.reduce((sum, { errorM }) => sum + Math.abs(errorM), 0) / errors.length : null, best: isWatched ? null : errors[0] ?? null, turn: null, ...(isWatched && { isAuto: true }),
      }
      after = { of: mark.of, isUsual: mark.isUsual, legs: [...mark.legs, leg] }
      return describeShift(after.legs, after.of, nameOf)
    },
    /** 开完了几趟；班上完了、不在班上是 null */
    get done(): number | null { return after && after.legs.length < after.of ? after.legs.length : null },
    /** 换好端了。把折返用时记在上一趟上 */
    turned(turn: ShiftLeg['turn']): ShiftMark | null { return after && { ...after, legs: after.legs.map((leg, i, all) => (i === all.length - 1 ? { ...leg, turn } : leg)) } },
  }
}

export interface ShiftPick { readonly departS: number; readonly rounds: number }
/** 选线页上代替「按时刻表开」的两个选单。lastsS 说这么长要多久，排不下是 null */
export function createShiftPick({ hasOld, lastsS, onBegin }: { readonly hasOld: () => boolean; readonly lastsS: (pick: ShiftPick) => { readonly seconds: number | null; readonly isLoop: boolean }; readonly onBegin: (pick: ShiftPick) => void }) {
  const lengths = SHIFT_ROUNDS.map((rounds) => { const option = el('option', ''); option.value = String(rounds); return option }), long = el('select', '', ...lengths)
  const leave = el('select', '', ...LEAVE_TIMES.map((at) => { const option = el('option', '', clockOf(at).slice(0, 5)); option.value = String(at); return option }))
  long.setAttribute('aria-label', words.length)
  leave.setAttribute('aria-label', words.leave)
  leave.value = String(DEFAULT_LEAVE_S)
  const pick = (): ShiftPick => ({ departS: Number(leave.value), rounds: Number(long.value) })
  let isAsked = false
  const go = button(words.begin, 'menu-primary metro-begin', () => {
    if (hasOld() && !isAsked) { isAsked = true; go.textContent = words.replace; return }
    onBegin(pick())
  })
  function show(): void {
    isAsked = false
    go.textContent = words.begin
    for (const option of lengths) {
      const rounds = Number(option.value), { seconds, isLoop } = lastsS({ ...pick(), rounds })
      option.textContent = words.option(rounds, isLoop, seconds)
      option.disabled = seconds === null
    }
    if (long.selectedOptions[0]?.disabled) long.value = String(SHIFT_ROUNDS[0])
    go.disabled = long.selectedOptions[0]?.disabled ?? true
  }
  leave.addEventListener('change', show)
  long.addEventListener('change', () => { isAsked = false; go.textContent = words.begin })
  return { node: el('div', 'duty-start shift-start', long, leave, el('p', 'metro-note', words.note)), go, show }
}
