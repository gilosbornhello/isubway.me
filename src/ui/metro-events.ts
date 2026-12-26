import type { Busy, EventMoment, EventOutcome } from '../core/metro-events.ts'
import { button, el } from './start.ts'
import { eventText as words } from './text.metro-events.zh.ts'

// 路上的事的小块界面：选线页底部一按一换的钮、限速牌下面的小牌子、到站页的几行。

const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

/** 一按换下一个，占地方小，键盘、触屏、手柄都是按一下 */
export function createCycle<T extends string>(label: string, names: Readonly<Record<T, string>>, onPick: (next: T) => void): { readonly node: HTMLButtonElement; show(now: T, isOn?: boolean): void } {
  const order = Object.keys(names) as T[], name = el('strong', ''); let shown = order[0]
  const node = button('', 'metro-cycle', () => { const next = order[(order.findIndex((own) => own === shown) + 1) % order.length]; if (next !== undefined) onPick(next) })
  node.append(el('span', '', label), name)
  return {
    node,
    show(now, isOn = true) {
      shown = now
      write(name, names[now])
      node.setAttribute('aria-label', words.busy.press(label, names[now]))
      node.classList.toggle('is-changed', now !== order[0])
      node.disabled = !isOn
    },
  }
}

export interface BusyPick { readonly node: HTMLElement; show(busy: Busy): void }
/** 选线页底部那一行。more 是放在同一行的别的钮，例如天气 */
export function createBusyPick(onBusy: (busy: Busy) => void, more: readonly HTMLElement[] = []): BusyPick {
  const cycle = createCycle(words.busy.label, words.busy.names, onBusy), note = el('p', 'metro-trip-note')
  return {
    node: el('div', 'metro-trip', cycle.node, ...more, note),
    show(busy) { cycle.show(busy); write(note, words.busy.notes[busy]) },
  }
}

/** 小牌子的第二行 */
function stateOf(now: EventMoment): string {
  const { state } = words
  switch (now.kind) {
    case 'ahead': return now.phase === 'clearing' ? state.clearing : state.ahead(now.aheadM)
    case 'slow': return now.phase === 'inside' ? state.slow.inside : state.slow.coming(now.aheadM)
    case 'hold': return state.hold[now.phase]
    case 'obstruct': return state.obstruct[now.phase]
    case 'crowd': return state.crowd
    case 'fault': return state.fault[now.phase]
  }
}
export interface EventCard { readonly node: HTMLElement; update(now: EventMoment | null): void }
/** signal 是这条线靠什么隔开前后车，和它的资料等级 */
export function createEventCard(signal: () => string): EventCard {
  const name = el('strong', ''), state = el('span', ''), basis = el('p', 'metro-event-basis')
  const node = el('div', 'metro-event', el('p', 'metro-event-now', name, state), basis)
  node.hidden = true
  return {
    node,
    update(now) {
      if (node.hidden !== (now === null)) node.hidden = now === null
      if (!now) return
      write(name, words.names[now.kind])
      write(state, stateOf(now))
      write(basis, now.kind === 'ahead' ? signal() : words.rule)
      node.dataset.kind = now.kind
    },
  }
}

/** 到站页上的几行。whereOf 写清在哪一站或哪一段 */
export function describeEvents(outcomes: readonly EventOutcome[], whereOf: (outcome: EventOutcome) => string): HTMLElement {
  const { result } = words
  const rows = outcomes.map((own) => {
    const { kind, isMet, faults, tookS } = own, how = !isMet ? result.notMet : faults === 0 ? result.right : result.wrong(faults), where = whereOf(own)
    const row = el('li', 'metro-event-row', el('strong', '', words.names[kind]), el('span', 'metro-event-where', where), el('span', 'metro-event-how', how), ...(tookS !== null ? [el('span', 'metro-event-took', result.took(tookS))] : []),
      ...(isMet ? [el('p', '', faults > 0 ? `${result.missed[kind]}下次：${result.advice[kind]}` : result.advice[kind])] : []))
    row.dataset.how = !isMet ? 'none' : faults === 0 ? 'right' : 'wrong'
    return row
  })
  return el('section', 'metro-events', el('h2', '', result.title), el('ul', '', ...rows), el('p', 'metro-event-kept', `${words.rule}。${result.kept}`))
}
