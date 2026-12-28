import type { MetroSnapshot } from '../core/metro.ts'
import { laidLine } from '../line/added-lines.ts'
import { isShanghai, partialOf, rideLineName, viewOnlyOf } from '../line/city-facts.ts'
import { linesFor } from '../line/joined-lines.ts'
import { isBare } from '../line/gate-gaps.ts'
import { doorOf, type DoorFact } from '../line/metro-doors.ts'
import { endsOf, lineNote, planTrip, startsOf, type TripPlan } from '../line/metro-drive.ts'
import { fleetOf, rulesOf, runOf, runsOf, serviceOf, servicesOf, terminiOf, type Fleet, type Service, type ServiceId } from '../line/metro-fleet.ts'
import { levelName, routeNoteOf } from '../line/metro-cabs.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import type { MetroLine, MetroRoute, ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { StyleFact } from '../line/station-styles.ts'
import { createCaption, createKeys, createOverlay, type DeskAction, type DeskBox, type HudAction } from './hud.ts'
import { createDoorCard, doorLine, doorMark, openDoorBasis, type DoorTrip } from './metro-doors.ts'
import { createFleetCard, createServicePicker, openFleetBasis, trainName } from './metro-fleet.ts'
import { deskOf, guideOf, passAhead, type DoorPlan, type Pace, type Tone } from './metro-guide.ts'
import type { KeyWords } from './key-words.ts'
import { bareSentence, gateSentence, powerSentence } from './power-note.ts'
import { createPart, openPart } from './part.ts'
import { chooseDisplay, chooseSound, stationLink, tuning, type DisplayChoice, type PictureTrouble, type Quality, type SoundActions, type SoundChoice } from './pause.ts'
import { button, el, openDialog } from './start.ts'
import { autoText } from './text.metro-auto.zh.ts'
import { settingsText } from './text.settings.zh.ts'
import { text, type ShownStructure } from './text.zh.ts'
import { sightNamesButton } from './sight-names.ts'
import { createCredit, createLabelLayer, createZoomSlider, keepToItself, type Credit, type ScreenLabel, type ZoomActions } from './zoom.ts'

// 全网驾驶的界面。选车时左边一块面板，开车时上面一条行程、下面一行提示；中间始终是同一幅三维画面。

const words = text.metro
/** service 只有几种开法可选的线才有，起讫都在它的停站表里 */
export interface MetroChoice { readonly route: RouteGeometry; readonly service: Service | null; readonly from: string; readonly to: string }
export interface MetroActions extends ZoomActions {
  readonly onLine: (line: string) => void
  readonly onRoute: (route: string) => void
  readonly onService: (service: ServiceId) => void
  /** 选全程或一种小交路：起讫一起换。不给就是全程 */
  readonly onRun: (from?: string, to?: string) => void
  readonly onFrom: (station: string) => void
  readonly onTo: (station: string) => void
  /** 看正在选的这一端的车站介绍 */
  readonly onStationCard: (station: string) => void
  readonly onAssist: () => void
  /** 自己选不选开门侧 */
  readonly onChoosesSide: () => void
  readonly onBegin: () => void
  readonly onExit: () => void
  readonly onPress: (action: HudAction) => void
  readonly onRelease: (action: HudAction) => void
  readonly onLook: (look: 'front' | 'train' | 'area' | 'whole') => void
  readonly onReset: () => void
  /** 点了角上的「资料来源」 */
  readonly onSources: () => void
}
export interface MetroOptions {
  readonly network: Pick<ShanghaiNetwork, 'lines' | 'routes' | 'stations'>
  readonly colourOf: (line: string) => string
  /** 车站造型的依据，没有登记的站为 null */
  readonly factOf: (station: string) => StyleFact | null
  readonly credit: Credit
  readonly keys: Readonly<Record<HudAction, readonly string[]>>
}
export interface MetroMoment {
  readonly now: MetroSnapshot
  /** 手柄实时值，-1000..1000 */
  readonly handle: number
  readonly assist: boolean
  readonly isOutside: boolean
  readonly structure: ShownStructure
  /** 刚发生的事，几秒后由 app 收走 */
  readonly notice: string | null
  /** 代替「离站约多少米开始刹车」的话。不给就照旧 */
  readonly plan?: string | null
  /** false 时不说什么时候刹车 */
  readonly saysBrake?: boolean
  /** 按时刻表自己开时才有 */
  readonly pace?: Pace | null
  /** 这里最快能开多少，不高于限速牌 */
  readonly mostKmh?: number | null
  /** 轻轻刹也赶得及前方每一处降速，现在能开多快 */
  readonly easyKmh?: number | null
  /** 现在这一站，或前面这一站 */
  readonly doors: DoorPlan
  /** 短程的第一段，把常用的几个键摆出来 */
  readonly teaches: boolean
  /** 系统在开时换成这句话，只亮这几个键 */
  readonly auto?: { readonly line: string; readonly isAsking: boolean; readonly ready: readonly DeskAction[] } | null
}
export interface MetroView {
  /** 三维画面放这里 */
  readonly window: HTMLElement
  readonly root: HTMLElement
  /** fleet 是选中的那种车，不给就是代表列车 */
  showChoice(choice: MetroChoice, assist: boolean, choosesSide: boolean, fleet?: Fleet): void
  /** 选了这条线，画法还在下载：先只写线名，方向和站等装好再出。null 是没下载成，回到原来选的 */
  waitFor(line: string | null): void
  showDrive(choice: MetroChoice, plan: TripPlan, choosesSide: boolean, fleet?: Fleet): void
  update(moment: MetroMoment): void
  /** 键位改了，或换成触屏、手柄控制器 */
  setKeys(words: KeyWords): void
  /** 报站字幕。null 收起来 */
  caption(words: string | null): void
  zoom(value: number): void
  placeControls(boxes: ReadonlyMap<DeskAction, DeskBox>): void
  pressed(): DeskAction[]
  labels(list: readonly ScreenLabel[]): void
  close(): void
}

const DESK_ACTIONS: readonly DeskAction[] = ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'traction', 'neutral', 'brake', 'emergency']
const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

/** 车站卡，点「依据」才看。选线页一开就先读着 */
const basisPart = createPart('车站资料', () => import('./metro-stations.ts'))

export function openMetro(root: HTMLElement, { network, colourOf, factOf, credit: credited, keys: codes }: MetroOptions, actions: MetroActions): MetroView {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), nameOf = (id: string) => names.get(id) ?? id
  basisPart.prefetch()
  let closeBasis: (() => void) | null = null, driving: Fleet | null = null, keyed: KeyWords | null = null, keyNames: Partial<Record<HudAction, string>> = words.keys
  const showBasis = (lineName: string, route: MetroRoute): void => { closeBasis?.(); closeBasis = openFleetBasis(root, lineName, fleetOf(route.id), [...servicesOf(route.id), ...runsOf(route).map((run) => ({ ...run, name: words.fleet.run(run) }))]) }
  const showDoors = (lineName: string, trip: DoorTrip): void => { closeBasis?.(); closeBasis = openDoorBasis(root, lineName, trip, nameOf) }
  const showStations = (lineName: string, trip: DoorTrip): void => { closeBasis?.(); closeBasis = openPart(root, basisPart, ({ openStationBasis }) => openStationBasis(root, lineName, trip, factOf, nameOf), { onBack: () => { closeBasis?.(); closeBasis = null } }) }
  const chooser = createChooser(network, colourOf, nameOf, actions, showBasis, showDoors, showStations), keys = createKeys(codes, actions), overlay = createOverlay(keys.of), top = createTop(network.lines, nameOf)
  for (const action of DESK_ACTIONS) keys.name(action, words.keys[action])
  const slider = createZoomSlider(actions), labels = createLabelLayer(), credit = createCredit(actions.onSources)
  credit.set(credited)

  // ---- 车外才有的 ----
  const speed = el('p', 'zoom-speed'), lever = el('p', 'zoom-handle'), card = el('section', 'zoom-card', speed, lever)
  const look = (name: Parameters<MetroActions['onLook']>[0], label: string, isMain = false) => button(label, `zoom-tool${isMain ? ' is-main' : ''}`, () => actions.onLook(name))
  const home = look('front', words.lookIn, true)
  const tools = el('div', 'zoom-tools', home, look('train', words.looks.train), look('area', words.looks.area), look('whole', words.looks.whole), sightNamesButton(), button(text.zoom.reset, 'zoom-tool', actions.onReset))
  keepToItself(tools)
  const caption = createCaption(), layer = el('div', 'zoom', labels.node, slider.node, card, tools, credit.node), view = el('div', 'hud-window', layer, caption.node)

  // ---- 提示和按钮 ----
  const message = el('p', 'hud-message')
  message.setAttribute('role', 'status')
  const guide = el('div', 'hud-guide', message, keys.of('view'), keys.of('pause'))
  keys.name('view', words.lookOut) // 建好时写的是三站的「看左侧站台」，手机上放不下；等系统把车接过去的那一会儿也看得见
  const meter = (className: string, label: string, least: number, most: number) => {
    const node = el('p', className)
    for (const [name, value] of [['role', 'meter'], ['aria-label', label], ['aria-valuemin', least], ['aria-valuemax', most]] as const) node.setAttribute(name, String(value))
    return node
  }
  const speedNow = meter('gauge-kmh', text.hud.cab.speed, 0, 90), handleNow = meter('handle-percent', text.hud.handle, -100, 100)
  const stage = el('div', 'hud metro-stage', top.node, view, overlay.node, guide, el('section', 'hud-readings', speedNow, handleNow))
  const page = el('main', 'menu metro', chooser.node, stage)
  page.setAttribute('aria-label', words.title)
  // 鼠标点按钮不留焦点，接着按空格才是紧急制动
  page.addEventListener('mousedown', (event) => { if (event.target instanceof Element && event.target.closest('button')) event.preventDefault() })
  root.append(page)

  function setDriving(isDriving: boolean): void {
    page.classList.toggle('is-driving', isDriving)
    for (const node of [top.node, overlay.node, guide]) node.hidden = !isDriving
    chooser.node.hidden = isDriving
    home.hidden = card.hidden = !isDriving
  }

  return {
    window: view, root: page,
    showChoice(choice, assist, choosesSide, fleet) {
      setDriving(false)
      for (const node of [tools, credit.node]) node.hidden = false
      page.style.setProperty('--line', colourOf(choice.route.info.line))
      chooser.show(choice, assist, choosesSide, fleet)
    },
    waitFor: chooser.waitFor,
    showDrive({ route, service }, plan, choosesSide, fleet = fleetOf(route.id)) {
      page.style.setProperty('--line', colourOf(route.info.line))
      page.classList.toggle('picks-side', choosesSide)
      for (const action of ['openLeft', 'openRight'] as const) keys.name(action, (choosesSide ? words.sideKeys : words.keys)[action])
      keyNames = choosesSide ? { ...words.keys, ...words.sideKeys } : words.keys
      driving = fleet
      speedNow.setAttribute('aria-valuemax', String(driving.topKmh))
      top.set(route, plan, driving, service, choosesSide)
      setDriving(true)
      if (isShanghai()) tools.hidden = true // 第一次刷新才知道在不在车外；先露出来会和报站字幕叠在一起
    },
    update({ now, handle, assist, isOutside, structure, notice, plan, saysBrake, pace, mostKmh, easyKmh, doors, teaches, auto }) {
      if (!driving) return
      if (top.lesson.hidden === teaches) top.lesson.hidden = !teaches
      const rules = rulesOf(driving), [tone, line]: readonly [Tone, string] = auto && !notice && !now.emergency && !now.finished ? [auto.isAsking ? 'hint' : 'plain', auto.line] : guideOf(now, handle, top.nameAt(now.stop.index), notice, rules, top.passAhead(now.x), doors, plan, saysBrake, pace, mostKmh, easyKmh), kmh = Math.round(Math.abs(now.v) * 3.6), percent = Math.round(handle / 10)
      top.update(now, structure)
      write(message, keyed?.say(line, keyNames) ?? line)
      if (message.dataset.tone !== tone) message.dataset.tone = tone
      write(speed, words.speed(kmh))
      write(lever, words.handle(text.hud.percent(percent)))
      write(speedNow, String(kmh))
      speedNow.setAttribute('aria-valuenow', String(kmh))
      write(handleNow, text.hud.percent(percent))
      handleNow.setAttribute('aria-valuenow', String(percent))
      const ready = auto?.ready ?? deskOf(now, handle, assist, rules, doors, null, pace).ready
      for (const action of DESK_ACTIONS) keys.of(action).classList.toggle('is-ready', ready.includes(action))
      keys.of('requestOverride').setAttribute('aria-pressed', String(assist))
      keys.name('view', isOutside ? words.lookIn : words.lookOut)
      for (const node of [card, tools, credit.node]) node.hidden = !isOutside
      overlay.move(isOutside ? 'outside' : 'desk')
    },
    setKeys(words) {
      keyed = words
      keys.rekey({ ...words.keys, releaseEmergency: words.keys.pause.slice(-1) }) // 台面上那颗是暂停
      top.setKeys(words)
      chooser.setKeys(words)
    },
    caption: caption.show,
    zoom: (value) => slider.set(value),
    placeControls: (boxes) => overlay.place(boxes),
    pressed: () => DESK_ACTIONS.filter(keys.isHeld),
    labels: labels.show,
    close() {
      closeBasis?.()
      keys.releaseAll()
      page.remove()
    },
  }
}

// ---- 选车 ----

function createChooser(network: MetroOptions['network'], colourOf: MetroOptions['colourOf'], nameOf: (id: string) => string, actions: MetroActions, onBasis: (lineName: string, route: MetroRoute) => void, onDoorBasis: (lineName: string, trip: DoorTrip) => void, onStations: (lineName: string, trip: DoorTrip) => void) {
  const { lines } = network, lineNameOf = (line: string) => lines.find(({ id }) => id === line)?.name.zh ?? line
  const ask = (open: typeof onDoorBasis) => () => {
    if (!shown) return
    const { route, service } = shown
    open(lineNameOf(route.info.line), { route: route.id, stations: service?.stops ?? route.info.stops.map(({ station }) => station), service: service?.id })
  }
  const doors = createDoorCard(ask(onDoorBasis), ask(onStations))
  const fleet = createFleetCard(() => { if (shown) onBasis(lineNameOf(shown.route.info.line), shown.route.info) }), services = createServicePicker()
  const chips = new Map(lines.map(({ id, name }) => {
    const chip = button(text.atlas.short(id, name.zh), 'atlas-chip', () => actions.onLine(id))
    chip.style.setProperty('--line', colourOf(id))
    chip.setAttribute('aria-label', name.zh)
    return [id, chip]
  }))
  const title = el('h2', 'atlas-title'), routes = el('div', 'atlas-routes'), lineSays = el('p', 'metro-line-note'), powerSays = el('p', 'metro-power-note'), gateSays = el('p', 'metro-power-note metro-gate-note'), summary = el('p', 'metro-summary'), stops = el('ol', 'atlas-stops')
  routes.setAttribute('role', 'group')
  routes.setAttribute('aria-label', words.direction)
  const assist = el('input', '')
  assist.type = 'checkbox'
  assist.addEventListener('change', actions.onAssist)
  const side = el('input', '')
  side.type = 'checkbox'
  side.addEventListener('change', actions.onChoosesSide)
  const assistNote = el('span', '', words.assistNote), sideNote = el('span', '', words.doors.chooseNote)
  const begin = button(words.begin, 'menu-primary metro-begin', actions.onBegin)
  let picking: 'from' | 'to' = 'from', shown: MetroChoice | null = null
  const hint = el('p', 'metro-picking'), tabs = (['from', 'to'] as const).map((side) => {
    const name = el('strong', ''), node = button('', 'metro-end', () => { picking = side; if (shown) showStops(shown) })
    node.append(el('span', '', words[side]), name)
    return { side, node, name }
  })
  const ends = el('div', 'metro-ends', ...tabs.map(({ node }) => node))
  ends.setAttribute('role', 'group')
  ends.setAttribute('aria-label', words.fromTo)
  const basisNote = el('p', 'metro-note')
  const node = el('aside', 'metro-panel',
    el('header', 'atlas-head', el('h1', '', words.title), button(words.exit, 'menu-secondary atlas-exit', actions.onExit)),
    el('div', 'metro-pick', el('div', 'atlas-lines', ...chips.values()), title, routes, services.node, doors.node, fleet.node, lineSays, powerSays, gateSays, basisNote),
    el('div', 'metro-stations', ends, el('div', 'metro-picking-row', hint, ...stationLink(() => { if (shown) actions.onStationCard(shown[picking]) })), stops),
    el('footer', 'metro-go', el('label', 'metro-assist', assist, el('strong', '', words.assist), assistNote),
      el('label', 'metro-assist', side, el('strong', '', words.doors.choose), sideNote), summary, begin),
  )
  node.setAttribute('aria-label', words.choose)

  function showStops({ route, service, from, to }: MetroChoice): void {
    const only = service?.stops, starts = new Set(startsOf(route, only)), reachable = endsOf(route, from, only), isLap = to === from, plan = planTrip(route, from, to, only), chosen = new Set([...plan.stations, ...plan.passes.map(({ station }) => station)])
    for (const { side, node: tab, name } of tabs) {
      tab.setAttribute('aria-pressed', String(side === picking))
      write(name, side === 'to' && isLap ? words.lap : nameOf(side === 'from' ? from : to))
    }
    write(hint, words.picking[picking])
    // 半路折返的开法，折返点外面的站不列，免得写成「通过」
    const all = route.info.stops.map(({ station }) => station), [first, last] = terminiOf(route.info, service?.id), rows = (only ? all.slice(all.indexOf(first), all.indexOf(last) + 1) : all).map((station) => {
      const row = button(nameOf(station), 'atlas-stop', () => (picking === 'from' ? actions.onFrom(station) : actions.onTo(station))), kana = network.stations.find(({ id }) => id === station)?.name.kana
      if (kana) row.append(el('span', 'metro-pass-mark', kana))
      row.disabled = !(picking === 'from' ? starts.has(station) : reachable.includes(station))
      row.classList.toggle('is-outside-trip', !chosen.has(station))
      const mark = station === from ? words.from : station === to ? words.to : null
      if (only && !only.includes(station)) {
        row.classList.add('is-pass')
        row.append(el('span', 'metro-pass-mark', words.fleet.pass))
      }
      if (mark) row.append(el('span', 'metro-mark', isLap ? `${words.from} · ${words.to}` : mark))
      if (station === (picking === 'from' ? from : to)) row.setAttribute('aria-current', 'location')
      return el('li', 'metro-stop-row', row, ...(only && !only.includes(station) ? [] : [doorMark(route.id, station, service?.id)]))
    })
    stops.replaceChildren(...rows)
    const current = stops.querySelector<HTMLElement>('[aria-current]')
    if (current) stops.scrollTop = current.offsetTop - stops.clientHeight / 2
  }

  let again = (): void => undefined
  return {
    node,
    waitFor(line: string | null): void {
      node.classList.toggle('is-waiting', line !== null)
      if (line === null) { again(); return }
      for (const [id, chip] of chips) chip.setAttribute('aria-pressed', String(id === line))
      node.style.setProperty('--line', colourOf(line))
      write(title, lineNameOf(line))
      routes.replaceChildren(el('p', 'atlas-route-note', words.fitting))
    },
    setKeys({ say }: KeyWords): void {
      const names = { ...words.keys, ...words.sideKeys }
      write(assistNote, say(words.assistNote, names))
      write(sideNote, say(words.doors.chooseNote, names))
    },
    show(choice: MetroChoice, isAssisted: boolean, choosesSide: boolean, own: Fleet = fleetOf(choice.route.id)): void {
      again = () => this.show(choice, isAssisted, choosesSide, own)
      node.classList.remove('is-waiting')
      node.style.removeProperty('--line')
      const { route, service, from, to } = choice, { line } = route.info, plan = planTrip(route, from, to, service?.stops), note = lineNote(line) ?? own.remark
      fleet.show(own)
      write(basisNote, own.glide ? words.glideNote : laidLine()?.added.line === line ? words.suburbanNote : words.note)
      doors.show({ route: route.id, stations: plan.stations, service: service?.id })
      const runs = runsOf(route.info), isWhole = from === route.info.stops[0]?.station && to === route.info.stops.at(-1)?.station
      services.show(runs.length === 0 ? servicesOf(route.id).map(({ id, name, note }) => ({ name, note, isOn: id === service?.id, onPick: () => actions.onService(id) }))
        : [{ name: words.fleet.whole, note: '', isOn: isWhole, onPick: () => actions.onRun() }, ...runs.map((run) => ({ name: words.fleet.run(run), note: words.fleet.runNote(run), isOn: run.stops[0] === from && run.stops.at(-1) === to, onPick: () => actions.onRun(run.stops[0], run.stops.at(-1)) }))])
      if (shown?.route.id !== route.id) picking = 'from'
      shown = choice
      const joined = linesFor(network, route.info)
      for (const [id, chip] of chips) chip.setAttribute('aria-pressed', String(joined.includes(id)))
      write(title, joined.map(lineNameOf).join('、'))
      // 坡度、限速、司机台哪些是推定，别的城没有逐线查过，统一说在这里
      const reason = viewOnlyOf(line)
      write(lineSays, [note ?? '', isShanghai() ? '' : words.cityBasis].filter(Boolean).join(' '))
      begin.disabled = reason !== null
      write(powerSays, powerSentence(line))
      write(gateSays, [gateSentence(line), bareSentence(route.id, plan.stations, service?.id)].filter(Boolean).join(' '))
      routes.replaceChildren(...network.routes.filter((own) => own.line === line).flatMap((own) => {
        const [first, last] = terminiOf(own, serviceOf(own.id, service?.id)?.id), pick = button(text.atlas.routeName(own.loop, nameOf(first), nameOf(last)), 'atlas-route', () => actions.onRoute(own.id))
        pick.setAttribute('aria-pressed', String(own.id === route.id))
        const said = routeNoteOf(own.id)
        return said ? [pick, el('p', 'atlas-route-note', autoText.tagged(said.value, levelName(said.level)))] : [pick]
      }))
      showStops(choice)
      // 开不了的原因、只收了一段的说明，就写在按钮上面，不用往下翻
      const partial = partialOf(joined)
      write(summary, (partial === null ? '' : `${partial}。`) + (reason === null ? words.summary(plan.stations.length - 1, ((plan.stopsM.at(-1) ?? 0) - (plan.stopsM[0] ?? 0)) / 1000) : words.viewOnly(reason)))
      assist.checked = isAssisted
      side.checked = choosesSide
    },
  }
}

// ---- 开车时上面那一条 ----

function createTop(lines: readonly MetroLine[], nameOf: (id: string) => string) {
  const chip = el('span', 'metro-chip'), toward = el('p', 'metro-toward'), before = el('p', 'metro-before'), after = el('p', 'metro-after')
  const label = el('span', 'metro-label'), station = el('strong', 'metro-next'), distance = el('strong', 'metro-distance'), count = el('p', 'metro-count')
  const fill = el('div', 'metro-fill'), ticks = el('div', 'metro-ticks'), bar = el('div', 'metro-bar', fill, ticks)
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', words.progress)
  const train = el('span', 'metro-train'), manual = el('span', 'metro-auto', words.fleet.manual), passing = el('span', 'metro-passing'), doorNote = el('span', 'metro-door')
  const nextPass = (x: number) => { const pass = passAhead(plan.passes, x); return pass && { station: nameOf(pass.station), distanceM: pass.m - x } }
  let plan: TripPlan = { stations: [], stopsM: [], passes: [] }, doors: readonly DoorFact[] = [], bare: readonly boolean[] = [], chooses = false
  // 自己占一行，不压画面，也不挡别的按钮
  const lesson = el('ul', 'metro-keys', ...words.ride.keys.map(([key, does]) => el('li', '', el('kbd', '', key), does)))
  lesson.setAttribute('aria-label', words.ride.keysLabel)
  lesson.hidden = true
  /** 说明里的键对应哪个动作。0 是镜头的键，不能改 */
  const taught: Readonly<Record<string, HudAction>> = { R: 'close', W: 'traction', C: 'view', G: 'requestOverride', Esc: 'pause' }
  let keyed: KeyWords | null = null
  const nameAt = (index: number) => { const id = plan.stations[index]; return id === undefined ? '' : nameOf(id) }
  return {
    node: el('header', 'metro-top', el('div', 'metro-line', chip, toward), before, el('p', 'metro-now', label, station, distance), after, count, el('p', 'metro-extra', doorNote, train, manual, passing), bar, lesson),
    lesson, nameAt, passAhead: nextPass,
    setKeys(next: KeyWords): void {
      keyed = next
      lesson.querySelectorAll('kbd').forEach((node, i) => {
        const key = words.ride.keys[i]?.[0] ?? '', action = taught[key], code = action && next.keys[action][0]
        write(node, code === undefined ? key : text.hud.keyName(code))
      })
    },
    set({ id, info }: RouteGeometry, next: TripPlan, fleet: Fleet, service: Service | null, choosesSide: boolean): void {
      plan = next
      doors = plan.stations.map((stop) => doorOf(id, stop, service?.id))
      bare = plan.stations.map((stop, i) => isBare(id, stop, doors[i]?.side ?? null))
      chooses = choosesSide
      write(train, service ? `${service.name} · ${trainName(fleet)}` : trainName(fleet))
      manual.hidden = !fleet.isDriverless
      passing.hidden = plan.passes.length === 0
      write(chip, rideLineName(lines.find(({ id }) => id === info.line)?.name.zh ?? info.line))
      write(toward, info.loop ? words.loop[info.loop] : words.toward(nameOf(runOf(info, plan.stations[0], plan.stations.at(-1))?.stops.at(-1) ?? terminiOf(info, service?.id)[1])))
      const firstM = plan.stopsM[0] ?? 0, lengthM = (plan.stopsM.at(-1) ?? 1) - firstM
      const tickAt = (m: number, className: string) => { const tick = el('i', className); tick.style.left = `${(m - firstM) / lengthM * 100}%`; return tick }
      ticks.replaceChildren(...plan.stopsM.map((m) => tickAt(m, '')), ...plan.passes.map(({ m }) => tickAt(m, 'is-pass')))
    },
    update({ x, stop, door, v, progress }: MetroSnapshot, structure: ShownStructure): void {
      const pass = nextPass(x)
      write(passing, pass ? words.fleet.passing(pass.station, words.distance(pass.distanceM), plan.passes.filter(({ m }) => m > x).length - 1) : words.fleet.passedAll)
      const isAt = v === 0 && (stop.alignment === 'ok' || !door.locked)
      write(label, isAt ? words.at : words.next)
      write(station, nameAt(stop.index))
      const fact = doors[stop.index]
      if (fact) {
        const line = doorLine(fact, chooses, bare[stop.index])
        write(doorNote, keyed?.say(line, chooses ? words.sideKeys : words.keys) ?? line)
        doorNote.dataset.side = fact.side ?? 'unknown'
      }
      write(distance, isAt && !door.locked ? '' : words.distance(stop.distanceM))
      write(before, stop.index > 0 ? words.previous(nameAt(stop.index - 1)) : '')
      write(after, stop.isLast ? words.last : words.then(nameAt(stop.index + 1)))
      write(count, `${words.count(stop.index + 1, plan.stations.length)} · ${words.structure[structure]}`)
      const percent = (progress * 100).toFixed(1)
      if (fill.style.width !== `${percent}%`) fill.style.width = `${percent}%`
      bar.setAttribute('aria-valuenow', String(Math.round(progress * 100)))
    },
  }
}

// ---- 暂停和到终点 ----

export interface LeaveMetro { readonly onTrip: () => void; readonly onChoose: () => void; readonly onExit: () => void; /** 从练习和值守进来的，只回那一页，不写选线和首页 */ readonly isTask?: boolean }
export interface MetroPauseData { readonly where: string; readonly isInterrupted: boolean; readonly canSection: boolean; readonly display: DisplayChoice; readonly sound: SoundChoice | null; readonly trouble: PictureTrouble | null; /** 代替「刚才离开了页面」 */ readonly why?: string | null; /** 最下面那句，不给就说不计成绩 */ readonly note?: string | undefined; /** 按钮下面另加的开关 */ readonly extra?: readonly HTMLElement[] }
export interface MetroPauseActions extends LeaveMetro, SoundActions {
  readonly onResume: () => void
  readonly onSection: () => void
  readonly onQuality: (quality: Quality) => void
  readonly onReduceFlashing: (isOn: boolean) => void
  readonly onReload: () => void
  /** 不给就没有「设置」 */
  readonly onSettings?: () => void
  readonly onStationCard?: () => void
}
const troubleLine = (trouble: PictureTrouble): HTMLElement => {
  const line = el('p', 'pause-why', words.paused.picture[trouble])
  line.setAttribute('role', 'alert')
  return line
}
/** where 是现在在哪里。没有画面时只能等、重新载入或离开。返回值用来关掉。Esc 照常传给应用 */
export function openMetroPause(root: HTMLElement, { where, isInterrupted, canSection, display, sound, trouble, why = null, note, extra = [] }: MetroPauseData, actions: MetroPauseActions): () => void {
  const of = words.paused, isDark = trouble === 'lost' || trouble === 'stuck', second = (label: string, does: () => void, isOn = true) => { const node = button(label, 'menu-secondary', does); node.disabled = !isOn; return node }
  const main = trouble === 'stuck' ? button(of.picture.reload, 'menu-primary', actions.onReload) : button(of.resume, 'menu-primary', actions.onResume)
  main.disabled = trouble === 'lost'
  return openDialog(root, 'pause', of.title, [
    el('p', 'pause-where', where), ...stationLink(actions.onStationCard), ...(trouble ? [troubleLine(trouble)] : []), ...(isInterrupted ? [el('p', 'pause-why', why ?? of.interrupted)] : []),
    el('div', 'pause-actions', main, second(of.section, actions.onSection, canSection && !isDark), second(of.trip, actions.onTrip, !isDark), ...(actions.isTask ? [second(words.end.back, actions.onExit)] : [second(of.choose, actions.onChoose, !isDark), second(of.exit, actions.onExit)]), ...(actions.onSettings ? [second(settingsText.open, actions.onSettings)] : [])),
    ...extra, ...(isDark ? [] : tuning(sound ? chooseSound(sound, actions) : null, chooseDisplay(display, actions))),
    el('p', 'pause-note', note ?? of.note),
  ])
}
/** 没在开车时丢了画面：选线页和到站页上只说这一件事 */
export function openPictureLost(root: HTMLElement, trouble: 'lost' | 'stuck', { onReload, onExit }: Pick<MetroPauseActions, 'onReload' | 'onExit'>): () => void {
  const { picture, exit } = words.paused
  return openDialog(root, 'pause', picture.title, [troubleLine(trouble), el('div', 'pause-actions', ...(trouble === 'stuck' ? [button(picture.reload, 'menu-primary', onReload)] : []), button(exit, 'menu-secondary', onExit))])
}

export interface EndFacts {
  /** 停站表和曲线。不给就没有 */
  readonly review?: HTMLElement
  /** 最下面那句，不给就说不计成绩 */
  readonly note?: string | undefined
  readonly station: string
  /** 回看没打开时说为什么 */
  readonly problem?: string
  readonly isLap: boolean
  readonly stops: number
  readonly km: number
  readonly time: string
  readonly skipped: readonly string[]
  /** 按钮上面那句：几个按钮有什么不同，下一趟谁来开 */
  readonly hint?: string
  /** 排在最前面的一两个按钮：折返、回看。不给就照旧 */
  readonly lead?: readonly { readonly label: string; readonly isMain: boolean; readonly onClick: () => void }[]
  readonly transfers: readonly { readonly line: string; readonly label: string; readonly name: string; readonly colour: string }[]
}
/** onOnward 只在前面还有路时给 */
export function openMetroEnd(root: HTMLElement, { station, isLap, stops, km, time, skipped, transfers, review, note, problem, hint, lead = [] }: EndFacts, actions: LeaveMetro & { readonly onOnward: (() => void) | null; readonly onReverse: (() => void) | null; readonly onLine: (line: string) => void; readonly onStationCard?: () => void }): () => void {
  const of = words.end, { onOnward, onReverse } = actions, hasMain = lead.some(({ isMain }) => isMain), kind = (isMain: boolean): string => (isMain && !hasMain ? 'menu-primary' : 'menu-secondary')
  const chips = transfers.map(({ line, label, name, colour }) => {
    const chip = button(label, 'atlas-chip is-small', () => actions.onLine(line))
    chip.style.setProperty('--line', colour)
    chip.setAttribute('aria-label', text.atlas.transferTo(name))
    return chip
  })
  return openDialog(root, 'pause metro-over', isLap ? of.lap(station) : of.title(station), [
    el('p', '', of.done(stops, km, time)), ...stationLink(actions.onStationCard), ...(skipped.length ? [el('p', 'pause-why', of.skipped(skipped.join('、')))] : []),
    ...(problem ? [el('p', 'pause-why', problem)] : []),
    ...(review ? [review] : []),
    ...(chips.length ? [el('p', 'atlas-transfers', of.transfer, ...chips)] : []),
    ...(hint ? [el('p', '', hint)] : []),
    el('div', 'pause-actions', ...lead.map(({ label, isMain, onClick }) => button(label, isMain ? 'menu-primary' : 'menu-secondary', onClick)),
      ...(onOnward ? [button(of.onward, kind(true), onOnward)] : []), ...(onReverse ? [button(of.reverse, kind(!onOnward), onReverse)] : []),
      ...(actions.isTask ? [button(of.again, 'menu-primary', actions.onTrip), button(of.back, 'menu-secondary', actions.onExit)] : [button(of.again, 'menu-secondary', actions.onTrip), button(of.choose, 'menu-secondary', actions.onChoose), button(words.paused.exit, 'menu-secondary', actions.onExit)])),
    el('p', 'pause-note', note ?? words.paused.note),
  ])
}
