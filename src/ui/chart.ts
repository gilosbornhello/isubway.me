import { type CurveSample, type CurveStop, limitKnown, limitPath, pickLabels, type Range, readAt, speedPath, stopAhead, thin, topOf, within } from './curve.ts'
import { button, el } from './start.ts'
import { resultText } from './text.result.zh.ts'

// 速度曲线：本次实线，上次虚线，允许速度红线。三站和全网共用，2 站到 40 站都能画。
// 图只画线，站名、刻度和游标是普通节点，按百分比摆放：窗口变宽变窄都不必重画，字也不会被拉扁。

export interface ChartData {
  readonly samples: readonly CurveSample[]
  readonly stops: readonly CurveStop[]
  readonly previous: readonly CurveSample[] | null
  /** 上次开的时候资料还是旧的 */
  readonly isPreviousStale?: boolean
  /** 虚线是哪一遍。不写是「上次」 */
  readonly previousName?: string | undefined
  /** 限速是推定的，图例上要写明。partly 是有的段有公开资料 */
  readonly isLimitInferred?: boolean | 'partly'
  /** 回看时和录像连在一起：玩家挪了游标就告诉它，它也能挪游标 */
  readonly link?: { readonly onMove: (m: number) => void; bind(moveTo: (m: number) => void): void }
}

/** 图内部的坐标，横竖各自拉伸 */
const WIDTH = 1000, HEIGHT = 100
const BUCKETS = 500
/** 估算站名占多宽时，按最窄的图和这么大的字 */
const NARROW_PX = 620, LETTER_PX = 13
/** 站多了才给分段看的按钮 */
const MANY_STOPS = 4
/** 分段看时两头多露一点，停车的那一下才看得清 */
const MARGIN_M = 30
const words = resultText.chart

export function createChart({ samples, stops, previous, isPreviousStale = false, previousName = words.before, isLimitInferred = false, link }: ChartData): HTMLElement {
  const first = samples[0]?.m ?? 0, startM = Math.min(stops[0]?.m ?? first, first), endM = Math.max(stops.at(-1)?.m ?? 0, samples.at(-1)?.m ?? 0, startM + 1)
  const whole: Range = { fromM: startM, toM: endM }, top = topOf(samples, previous ?? []), known = limitKnown(samples)
  let range = whole, cursorM = samples.at(-1)?.m ?? endM

  const line = (className: string): SVGPathElement => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('class', className)
    path.setAttribute('vector-effect', 'non-scaling-stroke')
    return path
  }
  const grid = line('chart-grid'), before = line('chart-before'), limit = line('chart-limit'), now = line('chart-now')
  const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  for (const [name, value] of [['viewBox', `0 0 ${WIDTH} ${HEIGHT}`], ['preserveAspectRatio', 'none'], ['aria-hidden', 'true']] as const) picture.setAttribute(name, value)
  picture.append(grid, before, limit, now)

  const cursor = el('div', 'chart-cursor'), dot = el('div', 'chart-dot'), names = el('div', 'chart-names')
  const plot = el('div', 'chart-plot', picture, cursor, dot)
  for (const [name, value] of [['role', 'slider'], ['tabindex', '0'], ['aria-label', words.title], ['title', words.help]] as const) plot.setAttribute(name, value)
  const scale = el('div', 'chart-scale', ...Array.from({ length: top / 20 + 1 }, (_, i) => i * 20).map((kmh) => {
    const mark = el('span', '', String(kmh))
    mark.style.bottom = `${kmh / top * 100}%`
    return mark
  }))
  const place = el('span', 'chart-place'), speed = el('strong', ''), last = el('span', ''), allowed = el('span', ''), lever = el('span', '')
  const reading = el('p', 'chart-reading', place, speed, last, allowed, lever)
  const legend = el('p', 'chart-legend', el('span', 'chart-key is-now', words.now), ...(previous ? [el('span', 'chart-key is-before', previousName)] : []),
    ...(known === 'none' ? [] : [el('span', 'chart-key is-limit', isLimitInferred === 'partly' ? words.limitPartly : isLimitInferred ? words.limitInferred : words.limit)]), el('span', 'chart-unit', words.unit))
  const remarks = [previous ? (isPreviousStale ? words.staleBefore : '') : link ? '' : words.noBefore, words.limitMissing[known]].filter(Boolean).join('')

  const x = (m: number): number => (m - range.fromM) / (range.toM - range.fromM) * WIDTH, y = (kmh: number): number => HEIGHT - kmh / top * HEIGHT
  function draw(): void {
    const seen = stops.filter(({ m }) => m >= range.fromM && m <= range.toM), shown = thin(within(samples, range), BUCKETS)
    now.setAttribute('d', speedPath(shown, x, y))
    before.setAttribute('d', previous ? speedPath(thin(within(previous, range), BUCKETS), x, y) : '')
    limit.setAttribute('d', limitPath(within(samples, range), x, y))
    grid.setAttribute('d', [...Array.from({ length: top / 20 + 1 }, (_, i) => `M0 ${y(i * 20)}H${WIDTH}`), ...seen.map(({ m }) => `M${x(m).toFixed(2)} 0V${HEIGHT}`)].join(''))
    const at = seen.map(({ m }) => x(m) / WIDTH), widths = seen.map(({ name }) => (name.length + 1) * LETTER_PX / NARROW_PX)
    names.replaceChildren(...pickLabels(at, widths).map((i) => {
      const share = at[i] ?? 0, half = (widths[i] ?? 0) / 2, name = el('span', '', seen[i]?.name ?? '')
      name.style.left = `${share * 100}%`
      name.dataset.edge = share < half ? 'start' : share > 1 - half ? 'end' : ''
      return name
    }))
    plot.setAttribute('aria-valuemin', String(Math.round(range.fromM - startM)))
    plot.setAttribute('aria-valuemax', String(Math.round(range.toM - startM)))
    moveTo(cursorM)
  }

  function moveTo(m: number): void {
    cursorM = Math.max(range.fromM, Math.min(range.toM, m))
    const own = readAt(samples, cursorM), old = previous && readAt(previous, cursorM), stop = stopAhead(stops, cursorM), of = words.reading, share = `${x(cursorM) / WIDTH * 100}%`
    cursor.style.left = dot.style.left = share
    dot.hidden = !own
    if (own) dot.style.top = `${y(own.speedKmh)}%`
    place.textContent = of.place(cursorM - startM, stop?.name ?? '', (stop?.m ?? cursorM) - cursorM)
    speed.textContent = own ? of.speed(own.speedKmh) : of.missing
    last.textContent = old ? of.before(previousName, old.speedKmh) : ''
    allowed.textContent = own ? of.limit(own.limitKmh) : ''
    lever.textContent = own ? of.handle(own.handle) : ''
    plot.setAttribute('aria-valuenow', String(Math.round(cursorM - startM)))
    plot.setAttribute('aria-valuetext', [place, speed, last, allowed, lever].map((node) => node.textContent).filter(Boolean).join('，'))
  }

  const pick = (m: number): void => { moveTo(m); link?.onMove(cursorM) }
  link?.bind(moveTo)
  plot.addEventListener('keydown', (event) => {
    const widthM = range.toM - range.fromM, step = { ArrowLeft: -widthM / 200, ArrowRight: widthM / 200, PageDown: -widthM / 20, PageUp: widthM / 20, Home: -Infinity, End: Infinity }[event.code]
    if (step === undefined || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    pick(cursorM + step)
  })
  // 鼠标移过去就读数；手指按住横着拖，竖着划仍然滚动页面
  const follow = ({ clientX }: PointerEvent): void => {
    const { left, width } = plot.getBoundingClientRect()
    if (width > 0) pick(range.fromM + (clientX - left) / width * (range.toM - range.fromM))
  }
  plot.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    plot.setPointerCapture(event.pointerId)
    follow(event)
  })
  plot.addEventListener('pointermove', (event) => { if ((event.pointerType === 'mouse' && !link) || plot.hasPointerCapture(event.pointerId)) follow(event) })

  draw()
  const head = el('div', 'chart-head', legend, ...(stops.length > MANY_STOPS ? [chooseLeg(stops, whole, (next) => {
    range = next
    cursorM = next === whole ? cursorM : next.toM - MARGIN_M
    draw()
  })] : []))
  const node = el('section', 'chart', head, el('div', 'chart-body', scale, plot, names), reading, ...(remarks ? [el('p', 'chart-remark', remarks)] : []))
  node.setAttribute('aria-label', words.title)
  return node
}

/** 整趟，或者只看两站之间 */
function chooseLeg(stops: readonly CurveStop[], whole: Range, onRange: (range: Range) => void): HTMLElement {
  const legs = stops.slice(1).map((to, i) => ({ from: stops[i] ?? to, to }))
  const select = el('select', ''), earlier = button('‹', 'chart-step', () => go(select.selectedIndex - 1)), later = button('›', 'chart-step', () => go(select.selectedIndex + 1))
  select.append(...[words.whole, ...legs.map(({ from, to }) => words.leg(from.name, to.name))].map((label) => el('option', '', label)))
  select.setAttribute('aria-label', words.part)
  earlier.setAttribute('aria-label', words.earlier)
  later.setAttribute('aria-label', words.later)
  function go(index: number): void {
    select.selectedIndex = index
    const leg = legs[index - 1]
    earlier.disabled = index <= 0
    later.disabled = index >= legs.length
    onRange(leg ? { fromM: Math.max(whole.fromM, leg.from.m - MARGIN_M), toM: leg.to.m + MARGIN_M } : whole)
  }
  select.addEventListener('change', () => go(select.selectedIndex))
  earlier.disabled = true
  return el('div', 'chart-legs', earlier, select, later)
}
