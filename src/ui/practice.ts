import type { Busy } from '../core/metro-events.ts'
import { DRILLS, isAligning, type AdviceCode, type DrillId, type DrillResult, type TryResult } from '../core/metro-drill.ts'
import type { MeterReading } from '../core/metro-meter.ts'
import { meanCloseS, type DutyScore, type DutyState } from '../core/metro-watch.ts'
import { isShanghai } from '../line/city-facts.ts'
import type { DrillLeg, DutyLine } from '../line/metro-practice.ts'
import type { Sky } from '../line/metro-weather.ts'
import { createCycle } from './metro-events.ts'
import { button, el, openDialog } from './start.ts'
import { eventText } from './text.metro-events.zh.ts'
import { weatherText } from './text.metro-weather.zh.ts'
import { practiceText as words } from './text.practice.zh.ts'

// 练习和值守的界面：选一样、开着时的小牌子、开完的成绩。

export interface PracticeChoice extends Sky { readonly busy: Busy; readonly line: string }
export interface PracticeData {
  readonly choice: PracticeChoice
  readonly lines: readonly { readonly line: string; readonly name: string; readonly leg: DrillLeg | null }[]
  readonly duty: readonly DutyLine[]
  bestDrill(id: DrillId, choice: PracticeChoice): number | null
  bestDuty(line: string, choice: PracticeChoice): number | null
}
export interface PracticeActions { readonly onDrill: (id: DrillId, choice: PracticeChoice) => void; readonly onDuty: (line: string, choice: PracticeChoice) => void; readonly onShift: () => void; readonly onExit: (choice: PracticeChoice) => void }

export function openPractice(root: HTMLElement, { choice: first, lines, duty, bestDrill, bestDuty }: PracticeData, { onDrill, onDuty, onShift, onExit }: PracticeActions): () => void {
  let choice = first
  const change = (next: Partial<PracticeChoice>): void => { choice = { ...choice, ...next }; show() }
  // 练习和值守各放一份天气和时段，选的是同一个
  const createSky = () => createCycle(weatherText.label, weatherText.names, (next) => change({ weather: next })), skies = [createSky(), createSky()] as const, createHour = () => createCycle(weatherText.hour, weatherText.hours, (next) => change({ hour: next })), hours = [createHour(), createHour()] as const, busy = createCycle(eventText.busy.label, eventText.busy.names, (next) => change({ busy: next }))
  const where = el('select', '', ...lines.map(({ line, name, leg }) => { const option = el('option', '', leg ? words.leg(name, leg.from, leg.to, leg.km) : name); option.value = line; return option }))
  where.setAttribute('aria-label', words.where)
  where.addEventListener('change', () => change({ line: where.value }))
  const cards = DRILLS.map((id) => {
    const best = el('strong', 'practice-best'), time = el('span', 'practice-time'), go = button('', 'practice-card', () => onDrill(id, choice))
    go.append(el('span', 'practice-name', words.names[id]), el('span', 'practice-about', words.about[id]), time, best)
    return { id, best, time, go }
  })
  const posts = duty.map(({ ride, way, level }) => {
    const best = el('strong', 'practice-best'), go = button('', 'practice-card practice-post', () => onDuty(ride.line, choice))
    go.style.setProperty('--line', ride.colour)
    go.append(el('span', 'practice-name', ride.name), el('span', 'practice-about', words.watch.tag(words.watch.way[way], level)), best)
    return { line: ride.line, best, go }
  })
  const page = el('main', 'menu practice',
    el('header', 'practice-head', el('h1', '', words.title), el('p', '', words.note), button(words.shift, 'menu-secondary practice-shift', onShift), button(words.exit, 'menu-secondary practice-exit', () => onExit(choice))),
    el('section', 'practice-part', el('div', 'practice-row', el('h2', '', words.drills), where, skies[0].node, hours[0].node), el('div', 'practice-cards', ...cards.map(({ go }) => go))),
    posts.length === 0 ? el('section', 'practice-part', el('h2', '', words.duty), el('p', 'practice-note', words.watch.none)) : el('section', 'practice-part', el('div', 'practice-row', el('h2', '', words.duty), busy.node, skies[1].node, hours[1].node), el('p', 'practice-note', words.watch.about), el('div', 'practice-cards', ...posts.map(({ go }) => go)), el('p', 'practice-basis', words.watch.basis)),
  )
  page.setAttribute('aria-label', words.title)
  page.addEventListener('keydown', (event) => { if (event.code === 'Escape') { event.preventDefault(); onExit(choice) } })
  function show(): void {
    for (const sky of skies) sky.show(choice.weather)
    for (const hour of hours) hour.show(choice.hour)
    where.value = choice.line
    busy.show(choice.busy)
    // 站距长的，一段就要好几分钟
    const runS = lines.find(({ line }) => line === choice.line)?.leg?.runS ?? 0, long = runS > 180 ? Math.ceil(runS / 60) : 0
    for (const { id, best, time } of cards) { const score = bestDrill(id, choice); best.textContent = score === null ? words.noBest : words.best(words.score[id](score)); const [from, to] = words.time[id], isLeg = long > 0 && !isAligning(id); time.textContent = words.minutes(isLeg ? long : from, isLeg ? long + 1 : to) }
    for (const { line, best } of posts) { const total = bestDuty(line, choice); best.textContent = total === null ? '' : words.watch.best(total) }
  }
  show()
  root.append(page)
  cards[0]?.go.focus({ preventScroll: true })
  return () => page.remove()
}

/** 限速牌下面的小牌子，练习用 */
export function createDrillCard(): { readonly node: HTMLElement; update(lines: readonly [name: string, state: string, more: string] | null): void } {
  const name = el('strong', ''), state = el('span', ''), more = el('p', 'metro-event-basis'), node = el('div', 'metro-event', el('p', 'metro-event-now', name, state), more)
  node.hidden = true
  return {
    node,
    update(lines) {
      if (node.hidden !== (lines === null)) node.hidden = lines === null
      if (!lines) return
      for (const [at, text] of [[name, lines[0]], [state, lines[1]], [more, lines[2]]] as const) if (at.textContent !== text) at.textContent = text
    },
  }
}

/** 一条建议。有几条上海另说 */
export const adviceOf = (code: AdviceCode): string => (isShanghai() ? words.result.advicesHere[code] : undefined) ?? words.result.advices[code]

export interface DrillEnd { readonly id: DrillId; readonly result: DrillResult; readonly tries: readonly TryResult[]; readonly reading: MeterReading; readonly plannedS: number; readonly mostS: number; readonly best: number | null; readonly isBest: boolean; readonly isFirst: boolean; readonly isSaved: boolean }
export function openDrillEnd(root: HTMLElement, { id, result: { score, miss, advice }, tries, reading, plannedS, mostS, best, isBest, isFirst, isSaved }: DrillEnd, { onAgain, onBack }: { readonly onAgain: () => void; readonly onBack: () => void }): () => void {
  const of = words.result
  return openDialog(root, 'pause practice-end', words.names[id], [
    el('p', 'practice-score', score === null ? (miss ? of.miss[miss] : '') : words.score[id](score)),
    el('p', 'practice-compare', score !== null && isBest ? (isFirst ? of.first : of.newBest) : best !== null ? of.best(words.score[id](best)) : words.noBest, ...(isSaved ? [] : [` ${of.unsaved}`])),
    ...(miss === 'slow' ? [el('p', '', of.late(reading.runS - mostS))] : []),
    ...(tries.length > 1 ? [el('ol', 'practice-tries', ...tries.map(({ errorM }) => el('li', '', of.error(errorM))))] : [el('p', '', of.took(reading.runS, plannedS))]),
    el('p', 'practice-advice', el('strong', '', of.advice), adviceOf(advice)),
    el('div', 'pause-actions', button(of.again, 'menu-primary', onAgain), button(of.back, 'menu-secondary', onBack)),
    el('p', 'pause-note', of.basis[id]),
  ], onBack)
}

/** 值守那几行，放在到站页上 */
export function describeDuty(state: DutyState, score: DutyScore, best: number | null): HTMLElement {
  const of = words.watch.result, closeS = meanCloseS(state), { slow, hasty, needless, late, faults } = score
  const wrong = [...(slow ? [of.slow(slow)] : []), ...(hasty ? [of.hasty(hasty)] : []), ...(needless ? [of.needless(needless)] : []), ...(late ? [of.late] : []), ...(faults ? [of.faults(faults)] : [])]
  return el('section', 'metro-events practice-duty', el('h2', '', of.title), el('p', 'practice-score', of.total(score.total)), ...(best === null ? [] : [el('p', 'practice-compare', of.best(best))]),
    el('p', '', [...(closeS === null ? [] : [of.close(closeS)]), ...(state.takeTicks === null ? [] : [of.take(state.takeTicks / 50)])].join('')), el('p', '', wrong.length === 0 ? of.perfect : `${wrong.join('，')}。`), el('p', 'metro-event-kept', of.rule))
}
