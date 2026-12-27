import { el } from './start.ts'
import { mateText as words } from './text.mate.zh.ts'

// 到站页上「和最好那遍比」：总的差多少、哪一段差得最多，再逐站列。

export interface MateReview {
  readonly score: number | null; readonly day: string
  readonly rows: readonly { readonly name: string; /** 晚几秒 */ readonly gapS: number | null; /** 停得比那遍远多少，近了为负 */ readonly offM: number | null }[]
  readonly widest: { readonly index: number; readonly gapS: number } | null
}
export function describeMate({ score, day, rows, widest }: MateReview): HTMLElement {
  const last = rows.at(-1)?.gapS ?? null, head = (label: string): HTMLElement => { const node = el('th', '', label); node.scope = 'col'; return node }
  return el('section', 'mate', el('h2', '', words.title(score, day)),
    el('p', '', (last === null ? '' : words.whole(last)) + (widest && Math.round(widest.gapS) !== 0 ? words.most(rows[widest.index - 1]?.name ?? '', rows[widest.index]?.name ?? '', widest.gapS) : '')),
    el('table', '', el('thead', '', el('tr', '', head(words.station), head(words.arrive), head(words.stop))), el('tbody', '', ...rows.slice(1).map(({ name, gapS, offM }) => el('tr', '', el('td', '', name), el('td', '', gapS === null ? words.none : words.lateBy(gapS)), el('td', '', offM === null ? words.none : words.closer(offM)))))))
}
/** 选线页上那个开关 */
export function createMateSwitch(): { readonly node: HTMLElement; readonly isOn: boolean; show(scores: readonly (number | null)[]): void } {
  const box = el('input', ''), note = el('span', ''), node = el('label', 'metro-assist metro-mate', box, el('strong', '', words.choose), note)
  box.type = 'checkbox'
  box.checked = true
  node.hidden = true
  return { node, get isOn() { return box.checked }, show(scores) { node.hidden = scores.length === 0; note.textContent = words.note(scores) } }
}
