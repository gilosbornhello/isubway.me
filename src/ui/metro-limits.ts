import type { MetroLimitView } from '../core/metro-atc.ts'
import { button, el } from './start.ts'
import { limitText as words } from './text.metro-limits.zh.ts'

// 全网限速的小块界面：选车时的开法、开车时右上角的限速牌。成绩由到站页显示，见 result.ts。

type Mode = keyof typeof words.modes
const MODES: readonly Mode[] = ['easy', 'limits']
const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

export function createModePicker(onMode: (mode: Mode) => void): { readonly node: HTMLElement; show(mode: Mode, isAuto: boolean): void; /** 限速从哪里来，不给就写各线通用的那句 */ setSource(said?: string): void } {
  const source = el('p', 'metro-mode-source', words.source), note = el('p', 'metro-mode-note'), picks = MODES.map((mode) => ({ mode, node: button(words.modes[mode].name, 'atlas-route', () => onMode(mode)) }))
  const group = el('div', 'metro-mode-picks', ...picks.map(({ node }) => node))
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', words.choose)
  return {
    node: el('div', 'metro-mode', el('span', 'metro-mode-label', words.choose), group, note, source),
    setSource(said = words.source) { write(source, said) },
    show(mode, isAuto) {
      for (const { node, mode: own } of picks) {
        node.disabled = isAuto
        node.setAttribute('aria-pressed', String(!isAuto && own === mode))
      }
      write(note, isAuto ? words.autoOnly() : words.modes[mode].note)
    },
  }
}

export type SignTone = 'plain' | 'soon' | 'over'
export interface SignMoment extends Pick<MetroLimitView, 'limitKmh' | 'next'> { readonly mode: Mode | keyof typeof words.autoModes; readonly isCited: boolean; readonly isSecondary?: boolean; readonly tone: SignTone; /** 0 是不许开，不是没有资料 */ readonly isZero?: boolean; /** 这一趟的终点：前方，或者已经停好 */ readonly end?: 'ahead' | 'here' | null }
export function createLimitSign(): { readonly node: HTMLElement; update(moment: SignMoment | null): void } {
  const kmh = el('strong', 'metro-limit-kmh'), level = el('span', 'metro-limit-level'), next = el('p', 'metro-limit-next'), mode = el('p', 'metro-limit-mode')
  const node = el('section', 'metro-limit', el('p', 'metro-limit-now', el('span', '', words.label), kmh, level), next, mode)
  node.hidden = true
  return {
    node,
    update(moment) {
      if (node.hidden !== (moment === null)) node.hidden = moment === null
      if (!moment) return
      const { limitKmh, next: change, isCited, isSecondary = false, tone, isZero = false, end = null } = moment, shown = limitKmh > 0 || isZero ? String(limitKmh) : words.unknown, from = isSecondary ? words.secondary : isCited ? words.cited : words.inferred
      if (kmh.textContent !== shown || level.textContent !== from) {
        write(kmh, shown)
        write(level, from)
        node.classList.toggle('is-wide', shown.length > 2)
        node.setAttribute('aria-label', words.sign(shown, from))
      }
      write(next, end === 'here' ? words.arrived : change ? (change.isTail ? words.rise : words.drop)(change.aheadM, change.kmh) : isZero && limitKmh === 0 ? words.stopHere : end ? words.toEnd : words.steady)
      write(mode, moment.mode === 'auto' || moment.mode === 'taken' ? words.autoModes[moment.mode] : words.modes[moment.mode].name)
      if (node.dataset.tone !== tone) node.dataset.tone = tone
      next.classList.toggle('is-drop', end !== 'here' && change !== null && !change.isTail)
    },
  }
}
