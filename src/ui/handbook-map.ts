import { button, el } from './start.ts'
import { handbookText } from './text.handbook.zh.ts'

// 点亮全网那张图：真实走向，开过的亮、没开过的暗。拖动和缩放只改 viewBox。键盘和读屏走旁边的清单，图只给指针用。

const words = handbookText.map
export interface MapSection { readonly id: string; readonly line: string; readonly state: 'lit' | 'watched' | 'dark'; /** 米，x 东 z 南 */ readonly path: readonly (readonly [x: number, z: number])[] }
export interface HandbookMap { readonly node: HTMLElement; pick(id: string): void; /** 只突出这条线，null 是全看 */ focus(line: string | null): void; /** 放进页面以后叫一次 */ fit(): void; close(): void }

const SVG = 'http://www.w3.org/2000/svg'
const MARGIN = 0.04, NEAREST_M = 3000, STEP = 1.6
/** 拖动超过这么多像素就不算点 */
const TAP_PX = 6
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

function boxOf(sections: readonly MapSection[]): Box {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const { path } of sections) for (const [x, z] of path) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, z); bottom = Math.max(bottom, z) }
  const w = Math.max(NEAREST_M, right - left), h = Math.max(NEAREST_M, bottom - top)
  return { x: left - w * MARGIN, y: top - h * MARGIN, w: w * (1 + 2 * MARGIN), h: h * (1 + 2 * MARGIN) }
}

export function createMap(sections: readonly (MapSection & { readonly colour: string })[], onPick: (id: string) => void, credit: string): HandbookMap {
  const picture = document.createElementNS(SVG, 'svg'), whole = boxOf(sections), lines = document.createElementNS(SVG, 'g'), hits = document.createElementNS(SVG, 'g')
  picture.setAttribute('aria-hidden', 'true')
  const pathOf = (section: MapSection, className: string): SVGPathElement => {
    const path = document.createElementNS(SVG, 'path')
    for (const [name, value] of [['class', className], ['d', section.path.map(([x, z], i) => `${i ? 'L' : 'M'}${Math.round(x)} ${Math.round(z)}`).join('')], ['vector-effect', 'non-scaling-stroke']] as const) path.setAttribute(name, value)
    path.dataset.id = section.id
    return path
  }
  const drawn = new Map(sections.map((section) => { const path = pathOf(section, `map-section is-${section.state}`); path.style.setProperty('--line', section.colour); return [section.id, { path, line: section.line }] }))
  // 亮的后画，压在暗的上面
  const order = { dark: 0, watched: 1, lit: 2 } as const
  lines.append(...[...sections].sort((a, b) => order[a.state] - order[b.state]).flatMap(({ id }) => drawn.get(id)?.path ?? []))
  hits.append(...sections.map((section) => pathOf(section, 'map-hit')))
  picture.append(lines, hits)
  const zoomKey = (label: string, mark: string, by: number | null): HTMLButtonElement => { const key = button(mark, 'map-key', () => (by === null ? set(whole) : zoom(by))); key.setAttribute('aria-label', label); key.title = label; return key }
  const node = el('div', 'book-map', el('div', 'map-keys', zoomKey(words.nearer, '+', 1 / STEP), zoomKey(words.farther, '−', STEP), zoomKey(words.whole, '⤢', null)), el('p', 'map-credit', credit))
  node.prepend(picture)

  let box = whole, held: { readonly id: number; readonly x: number; readonly y: number; readonly from: Box; isDrag: boolean } | null = null, picked: string | null = null
  const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value))
  function set(next: Box): void {
    const w = clamp(next.w, NEAREST_M, whole.w), h = whole.h * w / whole.w
    box = { w, h, x: clamp(next.x, whole.x - w * 0.3, whole.x + whole.w - w * 0.7), y: clamp(next.y, whole.y - h * 0.3, whole.y + whole.h - h * 0.7) }
    picture.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`)
  }
  /** 一个像素是多少米，图按短的一边放满 */
  const perPx = (): number => { const { width, height } = picture.getBoundingClientRect(); return Math.max(box.w / Math.max(1, width), box.h / Math.max(1, height)) }
  /** at 是要留在原处的那一点，默认画面正中 */
  function zoom(by: number, at = { x: box.x + box.w / 2, y: box.y + box.h / 2 }): void {
    const w = clamp(box.w * by, NEAREST_M, whole.w), k = w / box.w
    set({ x: at.x - (at.x - box.x) * k, y: at.y - (at.y - box.y) * k, w, h: box.h * k })
  }
  const spot = ({ clientX, clientY }: MouseEvent): { x: number; y: number } => {
    const { left, top, width, height } = picture.getBoundingClientRect(), k = perPx()
    return { x: box.x + box.w / 2 + (clientX - left - width / 2) * k, y: box.y + box.h / 2 + (clientY - top - height / 2) * k }
  }
  picture.addEventListener('wheel', (event) => { event.preventDefault(); zoom(event.deltaY > 0 ? 1.18 : 1 / 1.18, spot(event)) }, { passive: false })
  picture.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || held) return
    held = { id: event.pointerId, x: event.clientX, y: event.clientY, from: box, isDrag: false }
  })
  picture.addEventListener('pointermove', (event) => {
    if (held?.id !== event.pointerId) return
    const right = event.clientX - held.x, down = event.clientY - held.y
    if (!held.isDrag && Math.hypot(right, down) < TAP_PX) return
    if (!held.isDrag) { held.isDrag = true; picture.setPointerCapture(event.pointerId) } // 一开始就捕获，点击会落不到那一段上
    const k = perPx()
    set({ ...held.from, x: held.from.x - right * k, y: held.from.y - down * k })
  })
  const release = (event: PointerEvent): void => {
    if (held?.id !== event.pointerId) return
    const { isDrag } = held, id = event.target instanceof SVGElement ? event.target.dataset.id : undefined
    held = null
    if (!isDrag && event.type === 'pointerup' && id !== undefined) onPick(id)
  }
  for (const type of ['pointerup', 'pointercancel'] as const) picture.addEventListener(type, release)

  return {
    node,
    pick(id) {
      if (picked !== null) drawn.get(picked)?.path.classList.remove('is-picked')
      picked = id
      const own = drawn.get(id)?.path
      own?.classList.add('is-picked')
      if (own) lines.append(own)
    },
    focus(line) {
      for (const { path, line: own } of drawn.values()) path.classList.toggle('is-aside', line !== null && own !== line)
      const seen = line === null ? whole : boxOf(sections.filter((section) => section.line === line)), k = Math.max(seen.w / whole.w, seen.h / whole.h)
      set({ x: seen.x + seen.w / 2 - whole.w * k / 2, y: seen.y + seen.h / 2 - whole.h * k / 2, w: whole.w * k, h: whole.h * k })
    },
    fit: () => set(box),
    close: () => node.remove(),
  }
}
