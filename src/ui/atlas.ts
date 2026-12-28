import { fullKeys } from './full-screen.ts'
import { isShanghai } from '../line/city-facts.ts'
import { linesFor } from '../line/joined-lines.ts'
import { lineRides } from '../line/metro-rides.ts'
import type { MetroLine, MetroRoute, ShanghaiNetwork, Structure } from '../line/shanghai-schema.ts'
import { button, el, openDialog } from './start.ts'
import { text, type ShownStructure } from './text.zh.ts'
import { sightNamesButton } from './sight-names.ts'
import { createCredit, createLabelLayer, createZoomSlider, keepToItself, type Credit, type ScreenLabel, type ZoomActions } from './zoom.ts'

// 全网漫游的界面：左边选线、方向和站，下面是行车，右上是看法。只显示和转告，状态都由 app 给。

export type AtlasLook = 'whole' | 'area' | 'train' | 'front'
export interface AtlasActions extends ZoomActions {
  readonly onLine: (line: string) => void
  readonly onRoute: (route: string) => void
  readonly onStation: (station: string) => void
  readonly onPlay: () => void
  readonly onHop: (direction: 1 | -1) => void
  readonly onRate: (rate: number) => void
  readonly onLook: (look: AtlasLook) => void
  readonly onAlone: () => void
  readonly onFlat: () => void
  readonly onReset: () => void
  readonly onDrive: () => void
  /** 上海直接坐进正在看的这条线的驾驶室；别的城到全网驾驶，选好这条交路 */
  readonly onMetro: () => void
  readonly onExit: () => void
  /** 点了角上的「资料来源」 */
  readonly onSources: () => void
}
export interface AtlasOptions {
  readonly network: Pick<ShanghaiNetwork, 'lines' | 'routes' | 'stations' | 'drivable'>
  /** 线路颜色，写成 #rrggbb */
  readonly colourOf: (line: string) => string
  readonly rates: readonly number[]
  readonly credit: Credit
}
export interface AtlasMoment {
  readonly route: MetroRoute
  /** 停着的站 */
  readonly at: string | null
  /** 停着的站有没有查到站台在哪一侧。没有就写明，两侧是示意 */
  readonly isSideKnown: boolean
  readonly next: { readonly station: string; readonly distanceM: number } | null
  readonly progress: number
  readonly speedKmh: number
  readonly structure: ShownStructure
  readonly isPlaying: boolean
  readonly rate: number
  readonly zoom: number
  readonly isAlone: boolean
  readonly isFlat: boolean
  /** 能在这里换到的别的线 */
  readonly transfers: readonly { readonly line: string; readonly station: string; readonly walk?: 'inside' | 'outside' | null }[]
}
export interface AtlasView {
  /** 三维画面放这里 */
  readonly window: HTMLElement
  update(moment: AtlasMoment): void
  labels(list: readonly ScreenLabel[]): void
  close(): void
}

const words = text.atlas
/** 站很近时才报到 10 米以内 */
const roundM = (m: number) => (m < 1000 ? words.metres(Math.round(m / 10) * 10) : words.kilometres(m / 1000))

export function openAtlas(root: HTMLElement, { network, colourOf, rates, credit: credited }: AtlasOptions, actions: AtlasActions): AtlasView {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), nameOf = (id: string) => names.get(id) ?? id
  const drivable = new Set(network.drivable.map(({ line }) => line)), { lines } = network
  const slider = createZoomSlider(actions), labels = createLabelLayer(), credit = createCredit(actions.onSources)
  credit.set(credited)
  const write = (node: Element, value: string) => { if (node.textContent !== value) node.textContent = value }

  // ---- 选线 ----
  const chips = new Map(lines.map((line) => [line.id, chipOf(line)]))
  function chipOf({ id, name }: MetroLine): HTMLButtonElement {
    const chip = button(words.short(id, name.zh), 'atlas-chip', () => actions.onLine(id))
    chip.style.setProperty('--line', colourOf(id))
    chip.setAttribute('aria-label', drivable.has(id) ? words.drivableLine(name.zh) : name.zh)
    chip.classList.toggle('is-drivable', drivable.has(id))
    return chip
  }
  const routes = el('div', 'atlas-routes'), stops = el('ol', 'atlas-stops'), title = el('h2', 'atlas-title'), isDirect = isShanghai(), metro = button(isDirect ? words.toCab : words.toMetro, `${isDirect ? 'menu-primary' : 'menu-secondary'} atlas-metro`, actions.onMetro), grade = el('p', 'atlas-grade')
  routes.setAttribute('role', 'group')
  routes.setAttribute('aria-label', words.direction)
  const drive = button(words.drive, 'menu-secondary atlas-drive', actions.onDrive)
  const panel = el('aside', 'atlas-panel',
    el('header', 'atlas-head', el('h1', '', words.title), button(words.exit, 'menu-secondary atlas-exit', actions.onExit)),
    el('div', 'atlas-lines', ...chips.values()), el('p', 'atlas-legend', words.legend),
    el('div', 'atlas-named', title, metro), grade, drive, routes, stops)
  panel.setAttribute('aria-label', words.choose)

  // ---- 行车 ----
  const play = button('', 'menu-primary atlas-play', actions.onPlay), place = el('p', 'atlas-place'), detail = el('p', 'atlas-detail'), fill = el('div', 'atlas-fill'), bar = el('div', 'atlas-bar', fill)
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', words.progress)
  const speeds = rates.map((rate) => { const node = button(words.rate(rate), 'atlas-rate', () => actions.onRate(rate)); return { rate, node } })
  const transfers = el('p', 'atlas-transfers')
  // 小屏上左边那块和不常用的行车按钮收起来，这两个按钮打开。大屏不显示它们
  const openLines = button(words.openLines, 'menu-secondary atlas-open-lines', () => toggle('lines')), openMore = button(words.openMore, 'menu-secondary atlas-open-more', () => toggle('more'))
  const ride = el('section', 'atlas-ride',
    openLines,
    el('div', 'atlas-now', place, detail, transfers), bar,
    el('div', 'atlas-buttons', button(words.previous, 'menu-secondary', () => actions.onHop(-1)), play, button(words.following, 'menu-secondary', () => actions.onHop(1)),
      el('div', 'atlas-rates', ...speeds.map(({ node }) => node)), openMore))
  ride.setAttribute('aria-label', words.ride)

  // ---- 看法 ----
  const looks = (['whole', 'area', 'train', 'front'] as const).map((look) => button(words.looks[look], 'zoom-tool', () => actions.onLook(look)))
  const alone = button(words.alone, 'zoom-tool', actions.onAlone), flat = button(text.zoom.flat, 'zoom-tool', actions.onFlat)
  const tools = el('div', 'zoom-tools', ...looks, alone, flat, sightNamesButton(), button(text.zoom.reset, 'zoom-tool', actions.onReset), ...fullKeys('zoom-tool'))
  keepToItself(tools)
  const layer = el('div', 'zoom is-atlas', labels.node, slider.node, tools, credit.node), view = el('div', 'atlas-window', layer)
  const page = el('main', 'menu atlas', panel, view, ride)
  page.setAttribute('aria-label', words.title)
  // 鼠标点按钮不留焦点，接着按空格才是播放和暂停。站名表的滚动条不受影响
  page.addEventListener('mousedown', (event) => { if (event.target instanceof Element && event.target.closest('button')) event.preventDefault() })
  root.append(page)

  /** 两块一次只开一块，再按一次收起 */
  let opened: 'lines' | 'more' | null = null
  function toggle(part: 'lines' | 'more' | null): void {
    opened = part === opened ? null : part
    for (const [name, node] of [['lines', openLines], ['more', openMore]] as const) {
      page.classList.toggle(`is-${name}`, opened === name)
      node.setAttribute('aria-expanded', String(opened === name))
    }
    if (opened === 'lines') centreStop()
  }
  let shownRoute = '', shownAt = '', shownTransfers = ''
  const rows = new Map<string, HTMLElement>()
  toggle(null)

  /** 换了交路才重排左边 */
  function showRoute(route: MetroRoute): void {
    if (route.id === shownRoute) return
    shownRoute = route.id
    shownAt = ''
    const line = lines.find(({ id }) => id === route.line), canDrive = drivable.has(route.line), trip = isDirect ? lineRides().find(({ id }) => id === route.line)?.stations : undefined
    page.style.setProperty('--line', colourOf(route.line))
    const joined = linesFor(network, route)
    for (const [id, chip] of chips) chip.setAttribute('aria-pressed', String(joined.includes(id)))
    write(title, joined.map((id) => lines.find((own) => own.id === id)?.name.zh ?? id).join('、'))
    metro.setAttribute('aria-label', (isDirect ? words.toCabLabel : words.toMetroLabel)(line?.name.zh ?? route.line))
    write(grade, trip ? words.cabTrip(trip[0] ?? '', trip.at(-1) ?? '') + (canDrive ? words.canDrive : '') : words.roamOnly)
    drive.hidden = !canDrive
    routes.replaceChildren(...network.routes.filter(({ line: own }) => own === route.line).map((other) => {
      const node = button(words.routeName(other.loop, nameOf(other.stops[0]?.station ?? ''), nameOf(other.stops.at(-1)?.station ?? '')), 'atlas-route', () => actions.onRoute(other.id))
      node.setAttribute('aria-pressed', String(other.id === route.id))
      return node
    }))
    rows.clear()
    stops.replaceChildren(...route.stops.map(({ station }) => {
      const node = button(nameOf(station), 'atlas-stop', () => { actions.onStation(station); toggle(null) })
      rows.set(station, node)
      return el('li', '', node)
    }))
  }

  /** 站名表跟着车走，但不打断正在翻看的人：只在换站时挪 */
  function showStop(station: string | null): void {
    if (!station || station === shownAt) return
    rows.get(shownAt)?.removeAttribute('aria-current')
    shownAt = station
    const row = rows.get(station)
    row?.setAttribute('aria-current', 'location')
    centreStop()
  }
  /** 收起的时候量不到高矮，打开时再挪一次 */
  function centreStop(): void {
    const row = rows.get(shownAt)
    if (row) stops.scrollTop = row.offsetTop - stops.clientHeight / 2 + row.offsetHeight / 2
  }

  function showTransfers(list: AtlasMoment['transfers']): void {
    const key = list.map(({ station }) => station).join()
    if (key === shownTransfers) return
    shownTransfers = key
    transfers.replaceChildren(...(list.length ? [words.transfer, ...list.map(({ line, station, walk }) => {
      const name = lines.find(({ id }) => id === line)?.name.zh ?? line, from = nameOf(shownAt), to = nameOf(station), via = (own: string): string => (walk !== 'outside' && to === from ? own : words.transferVia(own, to, walk === 'outside')), node = button(via(words.short(line, name)), 'atlas-chip is-small', () => { actions.onLine(line); actions.onStation(station) })
      node.style.setProperty('--line', colourOf(line))
      node.setAttribute('aria-label', words.transferTo(via(name)))
      return node
    })] : []))
  }

  return {
    window: view,
    update({ route, at, isSideKnown, next, progress, speedKmh, structure, isPlaying, rate, zoom, isAlone, isFlat, transfers: list }) {
      showRoute(route)
      showStop(at ?? next?.station ?? null)
      showTransfers(list)
      write(place, at ? words.at(nameOf(at)) : words.next(nameOf(next?.station ?? '')))
      const ahead = next ? (at ? words.then(nameOf(next.station), roundM(next.distanceM)) : roundM(next.distanceM)) : words.last
      write(detail, [ahead, words.structure[structure], ...(isSideKnown ? [] : [words.board.sideUnknown]), words.speed(Math.round(speedKmh))].join(' · '))
      const percent = Math.round(progress * 1000) / 10
      fill.style.width = `${percent}%`
      bar.setAttribute('aria-valuenow', String(Math.round(percent)))
      write(play, isPlaying ? words.pause : words.play)
      for (const { rate: own, node } of speeds) node.setAttribute('aria-pressed', String(own === rate))
      slider.set(zoom)
      alone.setAttribute('aria-pressed', String(isAlone))
      flat.setAttribute('aria-pressed', String(isFlat))
    },
    labels: labels.show,
    close: () => page.remove(),
  }
}
