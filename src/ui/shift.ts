import { scoreShift, type ShiftLeg } from '../core/metro-shift.ts'
import { el } from './start.ts'
import { shiftText as words } from './text.shift.zh.ts'

// 「一个班」的成绩单。只列开过的，没开完不给总分。

export function describeShift(legs: readonly ShiftLeg[], of: number, nameOf: (station: string) => string): HTMLElement {
  const total = scoreShift(legs, of), head = (label: string, scope: 'col' | 'row'): HTMLElement => { const node = el('th', '', label); node.scope = scope; return node }
  const [best] = legs.flatMap((leg) => leg.best ?? []).sort((a, b) => Math.abs(a.errorM) - Math.abs(b.errorM))
  const rows = legs.map(({ from, to, score, onTime, called, meanM, turn, isAuto = false }) => el('tr', '', head(`${nameOf(from)} → ${nameOf(to)}`, 'row'), ...[
    score === null ? words.none : words.score(score, isAuto), words.onTime(onTime, called, isAuto), meanM === null ? words.none : words.mean(meanM), turn ? words.turn(turn.tookS, turn.planS) : words.none,
  ].map((cell) => el('td', '', cell))))
  const node = el('section', 'duty-end shift-end', el('h2', '', words.title), el('p', 'duty-sum', el('strong', '', legs.length < of ? words.sofar(legs.length, of) : total === null ? words.unscored : words.total(total))),
    el('div', 'duty-table', el('table', '', el('thead', '', el('tr', '', ...words.columns.map((label) => head(label, 'col')))), el('tbody', '', ...rows))),
    ...(best ? [el('p', '', words.best(nameOf(best.station), best.errorM))] : []), el('p', 'chart-remark', words.rule))
  node.setAttribute('aria-label', words.title)
  return node
}
