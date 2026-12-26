import type { DutyNow } from '../core/metro-duty.ts'
import { button, el } from './start.ts'
import { clockOf, dutyText as words, gapOf } from './text.duty.zh.ts'

// 按时刻表开：选线页的那颗按钮和发车时刻，开车时画面左上角的钟和早晚。

/** 几个能挑的发车时刻，当天的第几秒。游戏约定 */
export const LEAVE_TIMES = [7.5, 10, 14.5, 18, 21].map((hour) => hour * 3600)

/** 放在「开这趟车」旁边 */
export function createTimedStart(onBegin: (departS: number) => void): HTMLElement {
  const pick = el('select', '', ...LEAVE_TIMES.map((at) => { const option = el('option', '', words.leaveOf(at)); option.value = String(at); return option }))
  pick.setAttribute('aria-label', words.leave)
  pick.value = String(LEAVE_TIMES[1])
  const begin = button(words.begin, 'menu-secondary duty-begin', () => onBegin(Number(pick.value)))
  begin.title = words.basis
  return el('div', 'duty-start', begin, pick)
}

export interface DutyStrip { readonly node: HTMLElement; update(now: DutyNow | null, station: string): void }
export function createDutyStrip(): DutyStrip {
  const clock = el('strong', 'duty-clock'), plan = el('span', 'duty-plan'), late = el('strong', 'duty-late'), node = el('section', 'duty-strip', clock, plan, late, el('small', '', words.strip))
  node.setAttribute('aria-label', words.strip)
  node.hidden = true
  const write = (own: HTMLElement, value: string): void => { if (own.textContent !== value) own.textContent = value }
  return {
    node,
    update(now, station) {
      if (node.hidden !== (now === null)) node.hidden = now === null
      if (!now) return
      const { clockS, at, planS, lateS } = now, left = at === 'stop' && planS !== null ? planS - clockS : 0
      write(clock, clockOf(clockS))
      write(plan, planS === null ? '' : at === 'stop' ? words.depart(planS) : words.arrive(station, planS))
      write(late, at === 'stop' ? (left > 0 ? words.wait(left) : lateS < 3 ? words.go : gapOf(lateS)) : gapOf(lateS))
      const tone = at === 'stop' && left > 0 ? 'wait' : Math.abs(lateS) <= 5 ? 'good' : lateS > 0 ? 'late' : 'early'
      if (node.dataset.tone !== tone) node.dataset.tone = tone
    },
  }
}
