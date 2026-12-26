import type { Snapshot } from '../core/index.ts'
import { sightNamesButton } from './sight-names.ts'
import { button, el } from './start.ts'
import { text } from './text.zh.ts'

// 镜头远近的控件：驾驶室里贴在左侧窗柱上，不挡玻璃和台面；到了车外再加上读数、地名和几个看法。
// 驾驶页和全网漫游共用滑杆和地名。

export type ZoomState = 'idle' | 'loading' | 'ready' | 'failed'
export interface ZoomActions {
  /** 正为拉远 */
  readonly onStep: (direction: 1 | -1) => void
  /** 0 在车里，1 看全城 */
  readonly onGoTo: (value: number) => void
}
export interface ZoomSlider { readonly node: HTMLElement; set(value: number): void }

/** 上面是拉近，下面是拉远，与滚轮方向一致 */
export function createZoomSlider({ onStep, onGoTo }: ZoomActions): ZoomSlider {
  const { labels } = text.zoom, knob = el('span', 'zoom-knob'), rail = el('div', 'zoom-rail', knob)
  for (const [name, value] of [['role', 'slider'], ['tabindex', '0'], ['aria-label', labels.slider], ['aria-orientation', 'vertical'], ['aria-valuemin', '0'], ['aria-valuemax', '100']] as const) rail.setAttribute(name, value)
  const follow = ({ clientY }: PointerEvent): void => {
    const { top, height } = rail.getBoundingClientRect()
    onGoTo(Math.max(0, Math.min(1, (clientY - top) / height)))
  }
  rail.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    rail.setPointerCapture(event.pointerId)
    follow(event)
  })
  rail.addEventListener('pointermove', (event) => { if (rail.hasPointerCapture(event.pointerId)) follow(event) })
  rail.addEventListener('keydown', (event) => {
    const direction = { ArrowDown: 1, ArrowUp: -1 }[event.code]
    if (direction !== 1 && direction !== -1) return
    event.preventDefault()
    event.stopPropagation() // 焦点在滑杆上时，方向键不当成牵引和制动
    onStep(direction)
  })
  const sign = (label: string, mark: string, direction: 1 | -1) => {
    const node = button(mark, 'zoom-step', () => onStep(direction))
    node.setAttribute('aria-label', label)
    return node
  }
  let shown = NaN
  const node = el('div', 'zoom-strip', sign(labels.nearer, '+', -1), rail, sign(labels.farther, '−', 1))
  keepToItself(node)
  return {
    node,
    set(value) {
      const percent = Math.round(value * 1000) / 10
      if (percent === shown) return
      shown = percent
      knob.style.top = `${percent}%`
      rail.setAttribute('aria-valuenow', String(Math.round(percent)))
      rail.setAttribute('aria-valuetext', text.zoom.place(value))
    },
  }
}

/** 点控件不算在画面上拖动，也不把焦点从原处抢走：否则接着按空格会变成按这个按钮 */
export function keepToItself(node: HTMLElement): void {
  node.addEventListener('pointerdown', (event) => event.stopPropagation())
  node.addEventListener('mousedown', (event) => event.preventDefault())
}

export interface ScreenLabel { readonly id: string; readonly text: string; readonly kind: string; readonly x: number; readonly y: number }
export interface LabelLayer { readonly node: HTMLElement; show(list: readonly ScreenLabel[]): void }
/** 画面上的地名。节点反复用，位置只改 transform */
export function createLabelLayer(): LabelLayer {
  const node = el('div', 'zoom-labels'), pool: HTMLElement[] = []
  node.setAttribute('aria-hidden', 'true') // 每帧都在动，读屏软件读读数那一块
  return {
    node,
    show(list) {
      list.forEach(({ text: words, kind, x, y }, i) => {
        const label = pool[i] ?? node.appendChild(el('span', ''))
        pool[i] = label
        if (label.textContent !== words) label.textContent = words
        const className = `zoom-label is-${kind}`
        if (label.className !== className) label.className = className
        label.hidden = false
        label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
      })
      for (const spare of pool.slice(list.length)) spare.hidden = true
    },
  }
}

export interface Credit { readonly attribution: string; readonly copyrightUrl: string; /** 线网以外另有一家的，挨着写 */ readonly more?: readonly Pick<Credit, 'attribution' | 'copyrightUrl'>[] }
/** 用到地图数据就必须显示，点了才打开，平时不连外部。许可和其余几家在「资料来源」里。lead 是写在前面的说明 */
export function createCredit(onSources: () => void, lead: string = text.zoom.schematic): { readonly node: HTMLElement; set(credit: Credit): void } {
  const node = el('p', 'zoom-credit')
  keepToItself(node)
  const link = (label: string, url: string) => {
    const a = el('a', '', label)
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  }
  // 夹在一行小字里，用链接不用按钮：按钮要 44 像素高，这一行就撑开了
  const sources = el('a', 'zoom-sources', text.zoom.sources)
  sources.href = '#'
  sources.setAttribute('aria-haspopup', 'dialog')
  sources.addEventListener('click', (event) => { event.preventDefault(); onSources() })
  return {
    node,
    set({ attribution, copyrightUrl, more = [] }) {
      node.replaceChildren(...(lead ? [el('span', 'zoom-lead', `${lead} `)] : []), link(attribution, copyrightUrl), ...more.flatMap((own) => [' · ', link(own.attribution, own.copyrightUrl)]), ' · ', sources)
    },
  }
}

// ---- 驾驶页 ----

export interface DriveZoomActions extends ZoomActions {
  readonly onHome: () => void
  readonly onWhole: () => void
  readonly onReset: () => void
  readonly onFlat: () => void
  /** 点了角上的「资料来源」 */
  readonly onSources: () => void
}
export interface ZoomView { readonly value: number; readonly target: number; readonly isFlat: boolean; readonly isOutside: boolean; readonly state: ZoomState; /** 0..1 */ readonly progress: number }
export interface DriveZoom {
  update(view: ZoomView): void
  read(current: Snapshot, handle: number): void
  labels(list: readonly ScreenLabel[]): void
  credit(credit: Credit): void
  close(): void
}

/** 近处才报到分米，远处取整到 10 米：车外看是游戏给的方便，不能代替路边的标 */
const FINE_WITHIN_M = 50

export function openZoom(host: HTMLElement, { stations }: { readonly stations: readonly string[] }, actions: DriveZoomActions): DriveZoom {
  const slider = createZoomSlider(actions), labels = createLabelLayer(), credit = createCredit(actions.onSources), words = text.zoom
  const hint = el('p', 'zoom-hint', words.hint)
  hint.setAttribute('role', 'status')
  hint.dataset.touch = words.touchHint // 触屏上由 touch.css 换成这一句
  const flat = button(words.flat, 'zoom-tool', actions.onFlat)
  const home = button(words.home, 'zoom-tool is-main', actions.onHome)
  home.append(el('span', 'tool-key', ' 0')) // 键盘上的键，触屏不写
  const tools = el('div', 'zoom-tools', home, button(words.whole, 'zoom-tool', actions.onWhole), flat, sightNamesButton(), button(words.reset, 'zoom-tool', actions.onReset))
  keepToItself(tools)
  const place = el('p', 'zoom-place'), speed = el('p', 'zoom-speed'), limit = el('p', 'zoom-limit'), handleAt = el('p', 'zoom-handle')
  const card = el('section', 'zoom-card', place, el('div', 'zoom-numbers', speed, limit), handleAt)
  card.setAttribute('aria-label', words.card)
  const node = el('div', 'zoom', labels.node, slider.node, hint, card, tools, credit.node)
  host.append(node)
  let isUsed = false
  const write = (target: Element, value: string) => { if (target.textContent !== value) target.textContent = value }

  return {
    update({ value, target, isFlat, isOutside, state, progress }) {
      isUsed ||= state === 'ready' && value > 0.1
      slider.set(state === 'loading' ? target : value)
      if (node.dataset.state !== state) node.dataset.state = state
      node.classList.toggle('is-outside', isOutside)
      const say = state === 'loading' ? words.loading(progress) : state === 'failed' ? words.failed : isUsed ? '' : words.hint
      write(hint, say)
      hint.hidden = say === '' || isOutside
      for (const part of [card, tools, credit.node]) part.hidden = !isOutside
      flat.setAttribute('aria-pressed', String(isFlat))
    },
    read({ stop, train, atc }, handle) {
      const name = stations[stop.stationIndex] ?? ''
      write(place, stop.errorM !== null ? words.at(name) : words.next(name, stop.distanceM <= FINE_WITHIN_M ? text.hud.metres(stop.distanceM) : words.about(Math.round(stop.distanceM / 10) * 10)))
      write(speed, words.speed(Math.round(train.v * 3.6)))
      write(limit, text.hud.code(atc.codeKmh))
      limit.classList.toggle('is-over', atc.overspeed)
      write(handleAt, words.handle(text.hud.percent(handle / 10)))
    },
    labels: labels.show,
    credit: credit.set,
    close: () => node.remove(),
  }
}
