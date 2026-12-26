import { isOnTime, sumDuty, type DutyTimes } from '../core/metro-duty.ts'
import type { TurnStep, TurnState } from '../core/turnback.ts'
import { turnShare } from '../core/turnback.ts'
import { button, el, openDialog } from './start.ts'
import { clockOf, dutyText as words, gapOf } from './text.duty.zh.ts'

// 按时刻表开完以后：每站到发的表、计划线和实际线的运行图，还有折返时一步一步的面板。点开才载入。

export interface EndStop { readonly station: string; readonly name: string; readonly m: number; readonly errorM: number | null; readonly plan: DutyTimes | null; readonly fact: DutyTimes }
export interface DutyEndData { /** 由先到后，最后一程就是刚开完的 */ readonly legs: readonly (readonly EndStop[])[] }

export function describeDuty({ legs }: DutyEndData): HTMLElement {
  const stops = legs.at(-1) ?? [], facts = stops.map(({ fact, errorM }) => ({ ...fact, errorM, isSkipped: false })), { onTime, called, meanS, early } = sumDuty({ stops: stops.map(({ plan }) => plan ?? { arriveS: null, departS: null }) }, facts)
  const node = el('section', 'duty-end', el('p', 'duty-sum', el('strong', '', words.sum(onTime, called, meanS)), ...(early > 0 ? [el('span', '', words.early(early))] : [])), drawDiagram(legs), tableOf(stops), el('p', 'chart-remark', words.rule))
  node.setAttribute('aria-label', words.title)
  return node
}

function tableOf(stops: readonly EndStop[]): HTMLElement {
  const { columns, none } = words, time = (at: number | null | undefined): string => (at === null || at === undefined ? none : clockOf(at))
  const row = ({ name, errorM, plan, fact }: EndStop, i: number): HTMLElement => {
    const gapS = plan && plan.arriveS !== null && fact.arriveS !== null ? fact.arriveS - plan.arriveS : null, isMissed = i > 0 && fact.arriveS === null
    const gap = el('td', gapS === null ? '' : isOnTime(gapS) ? 'is-good' : 'is-off', gapS === null ? (isMissed ? words.skipped : none) : gapOf(gapS)), head = el('th', '', name)
    head.scope = 'row'
    const error = errorM === null ? none : `${errorM < 0 ? '−' : errorM > 0 ? '+' : ''}${Math.abs(errorM).toFixed(2)} m`
    return el('tr', '', head, el('td', '', time(plan?.arriveS)), el('td', '', time(fact.arriveS)), gap, el('td', '', time(plan?.departS)), el('td', '', time(fact.departS)), el('td', '', error))
  }
  const heads = [columns.station, columns.arrive, columns.arrived, columns.gap, columns.depart, columns.departed, columns.error].map((label) => { const head = el('th', '', label); head.scope = 'col'; return head })
  return el('div', 'duty-table', el('table', '', el('thead', '', el('tr', '', ...heads)), el('tbody', '', ...stops.map(row))))
}

// ---- 运行图 ----

const WIDTH = 1000, HEIGHT = 200, LABEL_SHARE = 0.085
/** 竖直位置：往返的几程按第一程的站排；环线每圈都从头排 */
function heightsOf(legs: DutyEndData['legs']): (leg: number, i: number) => number | null {
  const first = legs[0] ?? [], startM = first[0]?.m ?? 0, lengthM = Math.max(1, (first.at(-1)?.m ?? 1) - startM), isLoop = first.length > 1 && first[0]?.station === first.at(-1)?.station
  const at = new Map(first.map(({ station, m }) => [station, (m - startM) / lengthM]))
  return (leg, i) => { const own = legs[leg], stop = own?.[i]; return !stop ? null : isLoop ? (stop.m - (own[0]?.m ?? 0)) / lengthM : at.get(stop.station) ?? null }
}

function drawDiagram(legs: DutyEndData['legs']): HTMLElement {
  const times = legs.flatMap((leg) => leg.flatMap(({ plan, fact }) => [plan?.arriveS, plan?.departS, fact.arriveS, fact.departS].flatMap((at) => at ?? []))), from = Math.min(...times), to = Math.max(...times, from + 60)
  const heightAt = heightsOf(legs), x = (at: number): number => (at - from) / (to - from) * WIDTH, y = (share: number): number => 6 + share * (HEIGHT - 12)
  const line = (leg: number, stops: readonly EndStop[], pick: (stop: EndStop) => DutyTimes | null): string => stops.flatMap((stop, i) => {
    const share = heightAt(leg, i), own = pick(stop)
    return share === null || !own ? [] : [own.arriveS, own.departS].flatMap((at) => (at === null ? [] : [`${x(at).toFixed(2)} ${y(share).toFixed(2)}`]))
  }).map((point, i) => `${i ? 'L' : 'M'}${point}`).join('')
  const path = (className: string, d: string): SVGPathElement => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    for (const [name, value] of [['class', className], ['d', d], ['vector-effect', 'non-scaling-stroke']] as const) node.setAttribute(name, value)
    return node
  }
  const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), first = legs[0] ?? [], stepS = tickStep(to - from), ticks: number[] = []
  for (let at = Math.ceil(from / stepS) * stepS; at <= to; at += stepS) ticks.push(at)
  for (const [name, value] of [['viewBox', `0 0 ${WIDTH} ${HEIGHT}`], ['preserveAspectRatio', 'none'], ['role', 'img'], ['aria-label', words.diagram]] as const) picture.setAttribute(name, value)
  picture.append(
    path('chart-grid', [...first.map((_, i) => `M0 ${y(heightAt(0, i) ?? 0).toFixed(2)}H${WIDTH}`), ...ticks.map((at) => `M${x(at).toFixed(2)} 0V${HEIGHT}`)].join('')),
    path('duty-plan-line', legs.map((leg, i) => line(i, leg, ({ plan }) => plan)).join('')), path('duty-actual-line', legs.map((leg, i) => line(i, leg, ({ fact }) => fact)).join('')),
  )
  // 站名挤不下的不写，两头一定写
  const shown: number[] = [], shares = first.map((_, i) => heightAt(0, i) ?? 0)
  for (const i of [0, first.length - 1, ...first.keys()]) if (!shown.includes(i) && shown.every((own) => Math.abs((shares[own] ?? 0) - (shares[i] ?? 0)) >= LABEL_SHARE)) shown.push(i)
  const names = el('div', 'duty-names', ...shown.sort((a, b) => a - b).map((i) => { const name = el('span', '', first[i]?.name ?? ''); name.style.top = `${y(shares[i] ?? 0) / HEIGHT * 100}%`; return name }))
  names.setAttribute('aria-hidden', 'true')
  const scale = el('div', 'duty-times', ...ticks.map((at) => { const mark = el('span', '', stepS < 60 ? clockOf(at) : clockOf(at).slice(0, 5)); mark.style.left = `${x(at) / WIDTH * 100}%`; return mark }))
  return el('figure', 'duty-diagram', el('p', 'chart-legend', el('span', 'chart-key is-before', words.plan), el('span', 'chart-key is-now', words.actual), el('span', 'chart-unit', words.diagram)), el('div', 'duty-plot', names, picture, scale))
}
/** 横轴隔多久写一个时刻，最多七八个 */
const tickStep = (seconds: number): number => [30, 60, 120, 300, 600, 900, 1800, 3600].find((step) => seconds / step <= 8) ?? 7200

// ---- 折返 ----

export interface TurnPanel { /** clockS 为 null 就不显示钟 */ update(state: TurnState, clockS: number | null): void; close(): void }
export function openTurn(root: HTMLElement, { station, steps, isSystem, plan }: { readonly station: string; readonly steps: readonly TurnStep[]; readonly isSystem: boolean; readonly plan: string }, { onPress, onLeave }: { readonly onPress: () => void; readonly onLeave: () => void }): TurnPanel {
  const { turn } = words, clock = el('strong', 'duty-clock'), fill = el('div', 'duty-fill'), says = el('p', 'duty-says')
  says.setAttribute('role', 'status')
  const rows = steps.map(({ id }) => el('li', '', turn.steps[id].does)), press = button('', 'menu-primary', onPress)
  const close = openDialog(root, 'pause duty-turn', turn.title(station), [
    el('p', 'duty-turn-head', clock, plan), el('ol', 'duty-steps', ...rows), el('div', 'duty-bar', fill), says,
    el('div', 'pause-actions', press, button(turn.leave, 'menu-secondary', onLeave)), el('p', 'pause-note', isSystem ? turn.system + turn.note : turn.note),
  ])
  let shown = ''
  return {
    update(state, clockS) {
      const { index, isDoing } = state, now = steps[index], key = `${index} ${isDoing}`
      clock.textContent = clockS === null ? '' : clockOf(clockS)
      fill.style.width = `${turnShare(state, steps) * 100}%`
      if (key === shown) return
      shown = key
      rows.forEach((row, i) => { row.dataset.state = i < index ? 'done' : i === index ? 'now' : 'later'; if (i === index) row.setAttribute('aria-current', 'step'); else row.removeAttribute('aria-current') })
      const before = steps[index - 1]
      says.textContent = !now ? turn.steps.activate.done : isDoing ? turn.steps[now.id].doing : before ? turn.steps[before.id].done : ''
      press.textContent = now ? turn.steps[now.id].does : turn.go
      // 不禁用：禁用会丢掉焦点，下一步就按不到了
      press.setAttribute('aria-disabled', String(isDoing))
      press.focus({ preventScroll: true })
    },
    close,
  }
}
