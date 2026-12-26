import { fullKeys } from '../ui/full-screen.ts'
import type { SoundDesk } from '../audio/desk.ts'
import type { MetroEvent, MetroSnapshot } from '../core/metro.ts'
import { DWELL_S, LEAD_S } from '../core/metro-duty.ts'
import { plannedTurnS, turnSteps } from '../core/turnback.ts'
import { DEFAULT_BINDINGS, type Bindings } from '../input/actions.ts'
import { attachKeyboard, type KeySink } from '../input/keyboard.ts'
import { cityId, partialOf, viewOnlyOf } from '../line/city-facts.ts'
import { linesFor, routesFor } from '../line/joined-lines.ts'
import type { VehicleData } from '../line/load.ts'
import { doorOf, sidesOf, type DoorSide } from '../line/metro-doors.ts'
import { endsOf, METRO_RULES, opposite, planTrip, startsOf, type TripPlan } from '../line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf, servicesOf, terminiOf, type ServiceId } from '../line/metro-fleet.ts'
import type { Ride } from '../line/metro-rides.ts'
import { trainSoundOf } from '../line/metro-sound.ts'
import { trainOf } from '../line/metro-cabs.ts'
import { stripOfRoute, type LimitAt } from '../line/station-facts-strip.ts'
import type { StationStyles } from '../line/station-styles.ts'
import { openMetro, openMetroEnd, openMetroPause, openPictureLost, type LeaveMetro, type MetroChoice } from '../ui/metro.ts'
import { deskOf } from '../ui/metro-guide.ts'
import { powerNote, powerParts } from '../ui/power-note.ts'
import { areSightsNamed } from '../ui/sight-names.ts'
import { createTimedStart } from '../ui/duty.ts'
import { el, noticeOf } from '../ui/start.ts'
import { dutyText } from '../ui/text.duty.zh.ts'
import { autoText } from '../ui/text.metro-auto.zh.ts'
import { limitText } from '../ui/text.metro-limits.zh.ts'
import { text } from '../ui/text.zh.ts'
import { CAB_KEYS, type CabWords } from '../world/cab.ts'
import { createHeadTurn, gustOf, leanOf, swayOf, type Sway } from '../world/camera.ts'
import type { CityData } from '../world/city.ts'
import { CHASE_AT, createZoomRig, cutOf, zoomFor, ZOOM } from '../world/zoom.ts'
import { roamingOf } from './atlas-lines.ts'
import { createGuard } from './city-guard.ts'
import { STEP, wheelStep, zoomKeyOf, zoomTo } from './city-input.ts'
import { createAtlasScene, dataCredit } from './city-load.ts'
import { watchInterruptions } from './interruptions.ts'
import { createControls } from './controls.ts'
import { createCaller, type Caller } from './metro-calls.ts'
import { cabStyleFor, createAutoDesk, readyFor } from './metro-auto-desk.ts'
import { createCurveLog, type CurveLog } from './metro-curve.ts'
import type { MetroDisplay, MetroOpening, MetroStore } from './metro-entry.ts'
import { guardPicture } from './metro-picture.ts'
import { createMetroRun, metroBindings, type MetroPause, type MetroRun } from './metro-run.ts'
import { createRideSound, type RideSound } from './metro-sound.ts'
import { createLimitDesk } from './metro-limits-page.ts'
import type { MetroTask } from './metro-task.ts'
import { createTaskDesk } from './metro-task-desk.ts'
import { gripOf } from '../line/metro-weather.ts'
import { createWeatherDesk } from './metro-weather-desk.ts'
import { aimLimits, createEventDesk, freshSeed, withEvents } from './metro-events-desk.ts'
import type { EventWatch } from './metro-events-run.ts'
import { watchEvents, worldOf } from './metro-events-world.ts'
import { clockOf, watchTraffic, type TrafficWatch } from './metro-traffic-run.ts'
import { besideRoute, USUAL_CLOCK_S, zonesOf, type Traffic } from '../line/metro-traffic.ts'
import { stationText } from '../ui/text.stations.zh.ts'
import type { PlayerSettings } from './player-settings.ts'
import type { DutySave, Tape, TripRecord, TripSetup } from './journal.ts'
import type { JournalStore } from './journal-store.ts'
import type { AutoPilot } from './metro-auto-run.ts'
import { tapeKeyOf } from './tape-key.ts'
import { sharedSections } from './journal.ts'
import { createTripDesk, type Timing } from './trip-desk.ts'
import { openTurnDesk, type TurnDesk } from './turn-desk.ts'
import type { ReplayDesk } from './replay-desk.ts'
import type { Settings } from './store.ts'
import { boardsFor, inkOf, looksFor } from './metro-stations.ts'
import { attachStrip } from './provenance-strip.ts'
import { openStationCard, prepareStationCards } from './station-card.ts'
import { replayPart, reportPart, resultPart } from './parts.ts'
import { rememberCurve } from './past-curve.ts'
import { metroEvidence } from './report-facts.ts'
import { createFlag, createReporter, labelFlag, minuteNow, shotOf } from './reporter.ts'

// 全网驾驶页：选线、开车、换线都在同一幅三维画面上，镜头从全城一直拉进驾驶室。
// 和三站任务互不相干：不经过它的控制层，不动成绩、解锁和存档。

export { loadStationStyles } from '../line/station-styles.ts'
export { loadCityData } from './city-load.ts'

const MAX_PIXEL_RATIO = 2, MAX_STEP_S = 0.25, MOST_LABELS = 22
/** 暂停、选车时画面不动，隔这么久画一次 */
const STILL_MS = 100
/** 拖一个像素转多少，弧度，与驾驶页相同 */
const PER_PIXEL = 0.0052
/** 一闪而过的话说这么久，按仿真的步数算，暂停时不消失 */
const NOTICE_TICKS = 200
/** 离通过站这么近，算停在它的站台上 */
const NO_CALL_M = 150
/** 选车时镜头最近到这里，没有驾驶室可进 */
const CHOOSING_FROM = CHASE_AT
const LOOKS = { front: 0, train: CHASE_AT, area: zoomFor(900), whole: 1 } as const

/** ride 是首页或链接指定的短程，不经过选线页 */
export interface MetroPageOptions { readonly data: CityData; readonly styles: StationStyles; readonly vehicle: VehicleData; readonly ride: Ride | null; /** 选线页先选好哪条交路。有 ride 时不管用 */ readonly route?: string | null; /** 练习或值守，不经过选线页 */ readonly task?: MetroTask | null; readonly display?: MetroDisplay; readonly sound?: SoundDesk; readonly store?: MetroStore; readonly settings?: PlayerSettings; /** 司机手册和没开完的交路。不给就不记 */ readonly journal?: JournalStore; readonly opening?: MetroOpening | null; readonly onExit: () => void; /** 打开「资料来源」，返回值用来关掉 */ readonly openSources: () => () => void }
/** 单独打开这一页、没有设置可存时 */
/** 选线页上手柄头一下落在哪里。照平时的方式开时，手动那两种按不了，落到「你来怎么开」上 */
const MODE_ON = '.metro-mode [aria-pressed="true"]:not(:disabled)', WAY_ON = '.metro-way-picks:not(.metro-way-trains) [aria-pressed="true"]'
const PLAIN_DISPLAY: MetroDisplay = { quality: 'medium', reduceFlashing: false, cameraShake: 0, onChange: () => undefined }
export interface MetroPage {
  /** 搭一小会儿，返回进度，1 是搭好 */
  build(budgetMs: number): number
  open(): void
  step(nowMs: number): void
  close(): void
}

export function createMetroPage(root: HTMLElement, { data, styles, vehicle, ride, route = null, task = null, display = PLAIN_DISPLAY, sound, store, settings, journal, opening = null, onExit, openSources }: MetroPageOptions): MetroPage {
  // 选了线才写站牌，那时画面已经搭好，交路表直接用画面里的
  const roaming = roamingOf(data.network), firstId = ride?.route ?? (opening?.kind === 'trip' ? opening.route : route ?? data.network.drivable[0]?.route), first = data.network.routes.find(({ id }) => id === firstId), scene = createAtlasScene({ data, vehicle, quality: display.quality, boardOf: boardsFor(data.network, (station) => roaming.transfersAt(scene.outdoors.routes, station)), cab: cabWords(() => metroBindings(settings?.values.bindings ?? DEFAULT_BINDINGS)), cabStyle: first && cabStyleFor(first.line, trainOf(first.id, null)) })
  if (opening?.kind === 'replay') replayPart.prefetch() // 搭城市时就读好，进去时不闪一下暂停页
  let tour: { step(nowMs: number): void; close(): void } | null = null
  return {
    build: (budgetMs) => (scene.build(budgetMs) ? 1 : Math.min(0.99, scene.progress)),
    open() { tour = openTour(root, { data, styles, scene, ride, route, task, display, sound: sound ?? null, store: store ?? null, player: settings ?? null, journal: journal ?? null, opening, onExit, openSources }) },
    step: (nowMs) => tour?.step(nowMs),
    close() {
      tour?.close()
      scene.dispose()
    },
  }
}

type Scene = ReturnType<typeof createAtlasScene>
function openTour(root: HTMLElement, { data: { network }, styles, scene, ride, route, task, display, sound, store, player, journal, opening, onExit, openSources }: Pick<MetroPageOptions, 'data' | 'styles' | 'ride' | 'onExit' | 'openSources'> & { readonly scene: Scene; readonly route: string | null; readonly task: MetroTask | null; readonly display: MetroDisplay; readonly sound: SoundDesk | null; readonly store: MetroStore | null; readonly player: PlayerSettings | null; readonly journal: JournalStore | null; readonly opening: MetroOpening | null }): { step(nowMs: number): void; close(): void } {
  const { routes } = scene.outdoors, roaming = roamingOf(network), rig = createZoomRig()
  let bindings = metroBindings(player?.values.bindings ?? DEFAULT_BINDINGS), head = createHeadTurn({ recenters: player?.values.cameraRecenter ?? true })
  const nameOf = (id: string) => network.stations.find((station) => station.id === id)?.name.zh ?? id
  const colourOf = inkOf
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let { quality, reduceFlashing } = display
  const isSteady = (): boolean => reduceFlashing || lessMotion.matches, applySteady = (): void => { scene.setSteady(isSteady()); drawnMs = -Infinity }
  // 短程先开着辅助进站，按 G 随时能关
  let choice: MetroChoice = ride ? choiceOfRide(ride) : opening?.kind === 'trip' ? choiceOf(opening.route, opening.from, opening.to, opening.service ?? undefined) : route !== null ? choiceOf(route) : firstChoice(), assist = ride !== null, run: MetroRun | null = null, closeDialog: (() => void) | null = null
  let choosesSide = false, sides: readonly (DoorSide | null)[] = []
  /** isWrongSide：开对了就马上收走，不等时间到 */
  let notice: { readonly text: string; readonly untilTick: number; readonly isWrongSide: boolean } | null = null
  let lastMs: number | null = null, drawnMs = -Infinity, isClosed = false
  /** 正在开指定的那趟短程。接着开、换线以后就不是了 */
  let isLesson = false
  /** 练习做完了，正摆着成绩 */
  let isEnded = false
  /** 这一趟听起来的样子和报站。选车时没有 */
  let heard: RideSound | null = null, caller: Caller | null = null
  /** 这一趟的曲线，和到站页上要放的那一块。画面中断后再打开到站页，用的还是同一块 */
  let log: CurveLog | null = null, review: HTMLElement | null = null
  /** 照平时的方式开才有；正在换到另一头 */
  let pilot: AutoPilot | undefined, turn: TurnDesk | null = null
  /** 路上别的车。练习里没有 */
  let traffic: TrafficWatch | null = null
  /** 刚开完的一趟，能回看；正在回看 */
  let done: { readonly record: TripRecord; readonly tape: Tape } | null = null, replay: ReplayDesk | null = null
  /** 街上的车、站台上的人看的钟，跟着游戏时间 */
  let streetS = 0

  /** 起讫照登记的来，不像 choiceOf 那样退回默认；登记错了在发车时报出来 */
  function choiceOfRide({ route, service, from, to }: Ride): MetroChoice {
    return { route: routes.route(route, service ?? undefined), service: service && serviceOf(route, service), from, to }
  }
  function firstChoice(): MetroChoice {
    const [first] = roaming.routes
    if (!first) throw new Error('资料里没有线路')
    return choiceOf(network.drivable[0]?.route ?? first.id)
  }
  /** 这种开法能从这一站出发。上面定 choice 时就要用，不能写成 const */
  function startsAt(id: string, station: string, called?: ServiceId): boolean { return startsOf(routes.route(id), serviceOf(id, called)?.stops).includes(station) }
  /** 不给的都取默认：第一种开法，起点是第一站，终点是最后能到的一站。起讫不在停站表里也退回默认 */
  function choiceOf(id: string, from?: string, to?: string, called?: ServiceId): MetroChoice {
    // 没有指定开法、默认的又不从这站出发，就换一种能出发的
    const fits = called === undefined && from !== undefined && !startsAt(id, from) ? servicesOf(id).find((own) => startsAt(id, from, own.id))?.id : called
    const service = serviceOf(id, fits), route = routes.route(id, service?.id), starts = startsOf(route, service?.stops), start = from !== undefined && starts.includes(from) ? from : starts[0]
    if (start === undefined) throw new Error(`${id} 没有能发车的站`)
    const ends = endsOf(route, start, service?.stops)
    return { route, service, from: start, to: to !== undefined && ends.includes(to) ? to : ends.at(-1) ?? start }
  }
  /** 玩家自己挑的终点。还是默认的就不算，换起点、换开法时让它跟着走 */
  function pickedEnd(): string | undefined {
    const { route, from, to, service } = choice
    return to === choiceOf(route.id, from, undefined, service?.id).to ? undefined : to
  }
  /** 换线时优先挑这一站还能往前开的方向 */
  function routeAt(line: string, station?: string): MetroChoice {
    const own = routesFor(roaming, line), fits = (station !== undefined ? own.find(({ id }) => startsAt(id, station)) ?? own.find(({ id }) => startsOf(routes.route(id)).includes(station)) : null) ?? own[0]
    if (!fits) throw new Error(`没有 ${line} 的交路`)
    return choiceOf(fits.id, station)
  }
  /** 场景换成这条交路和它的车。没变就什么都不做 */
  function dress({ route, service }: MetroChoice): void {
    scene.setRoute(route.id, { id: auto.trainOf(route.id).fleet.id, shape: auto.shapeOf(route) }, looksFor(route.info, service?.id, styles, besideRoute(routes, route)?.id))
    scene.setCab(auto.cabOf(route))
    scene.highlight(route.info.line)
  }

  const view = openMetro(root, { network: { ...network, routes: roaming.routes }, colourOf, factOf: styles.factOf, credit: dataCredit(), keys: labelled(bindings) }, {
    onStep: (direction) => zoom(direction * STEP), onGoTo: goTo,
    onLine: (line) => choose(routeAt(line)), onRoute: (id) => choose(choiceOf(id, choice.from, undefined, choice.service?.id ?? serviceOf(id)?.id)),
    onService: (id) => choose(choiceOf(choice.route.id, choice.from, pickedEnd(), id)),
    // 起点挪到终点后面，终点就回到默认；原来是默认的也跟着走
    onFrom: (station) => choose(choiceOf(choice.route.id, station, pickedEnd(), choice.service?.id)),
    onTo: (station) => choose({ ...choice, to: station }),
    onStationCard: (station) => showStation(station, choice.service?.stops ?? choice.route.info.stops.map((stop) => stop.station)),
    onAssist() { assist = !assist }, onChoosesSide() { choosesSide = !choosesSide },
    onBegin: () => begin(), onExit,
    onPress: (action) => { run?.press(action, 'hud', performance.now()) }, onRelease: (action) => run?.release(action, 'hud', performance.now()),
    onLook(look) { goTo(LOOKS[look]) },
    onReset: rig.reset,
    // 正在开就先停下，关掉以后在暂停页上
    onSources() { if (!isLive()) return; run?.pause('player'); closeCard = openSources() },
  })
  view.window.prepend(scene.canvas)
  const limits = createLimitDesk(view.root, view.window), weather = createWeatherDesk(({ weather: kind, hour }) => { scene.setWeather(kind, hour === 'night'); drawnMs = -Infinity }), events = createEventDesk(view.root, view.window, nameOf, weather.nodes), job = task && createTaskDesk(view.root, view.window, task)
  const lineNameOf = (line: string): string => network.lines.find(({ id }) => id === line)?.name.zh ?? line
  const auto = createAutoDesk({ root, page: view.root, window: view.window, nameOf, lineNameOf, onTrain: () => choose(choice), onUsual: limits.setAuto, bindings: () => bindings, isLive: () => isLive() && run !== null, say })
  const trips = createTripDesk({ window: view.window, store: journal, networkHash: network.hash, shared: sharedSections(roaming.routes), nameOf, lineNameOf, say })
  view.root.querySelector('.metro-go')?.append(createTimedStart((departS) => begin({ startS: departS - LEAD_S, departS, legs: [] })))
  const unread = el('p', 'metro-trip-note is-basis')
  view.root.querySelector('.metro-trip')?.append(unread)
  const { lines } = scene.outdoors, guard = createGuard(view.root, view.window, () => (lines ? [...lines.spots, ...lines.samples] : []))

  // ---- 选车 ----

  function choose(next: MetroChoice): void {
    run = null
    limits.leave()
    events.leave()
    sound?.stop()
    caller?.clear()
    heard = caller = null
    closeOver()
    auto.leave()
    trips.leave()
    choice = next
    dress(next)
    view.showChoice(next, assist, choosesSide, auto.trainOf(next.route.id).fleet)
    auto.show(next.route)
    const { basis, guessed } = zonesOf(next.route, USUAL_CLOCK_S.day), { headway, headwayNote, someUnread } = stationText.strip
    unread.hidden = basis !== 'unknown' && guessed.length === 0
    unread.textContent = `${headway}：${basis === 'unknown' ? headwayNote.unknown() : someUnread}`
    drawnMs = -Infinity
    if (picture.isDark) showTrouble()
  }
  function openChooser(next: MetroChoice = choice): void {
    choose(next)
    rig.goTo(1)
  }
  let closeCard = (): void => undefined
  function showStation(station: string, stations: readonly string[]): void { closeCard = openStationCard(root, station, { stations: [...new Set(stations)], network }) }
  function closeOver(): void {
    closeCard()
    closeDialog?.()
    closeDialog = turn = null
  }

  // ---- 开车 ----

  const setupOf = ({ route, service, from, to }: MetroChoice, seed: number, timing: Timing | null): TripSetup => ({ route: route.id, service: service?.id ?? null, from, to, train: auto.trainOf(route.id).fleet.id, mode: limits.mode, isUsual: auto.isUsual, choosesSide, busy: events.busy, seed, sky: weather.sky, clock: clockOf(weather.sky.hour, timing) })
  const trafficOf = ({ route, service }: MetroChoice, stations: readonly string[], { seed, clock }: TripSetup, seen: EventWatch | undefined): TrafficWatch | null =>
    (clock ? watchTraffic({ routes, route, stations, only: service?.stops, clock, seed, breaks: scene.breaks(fleetOf(route.info.opposite).lengthM), ...(seen && { events: seen.events }) }) : null)
  /** 不给 timing 就不按时刻表。seed 定下路上有哪些事，接着开时照原来的。tape 是上次录到哪里 */
  function begin(timing: Timing | null = null, seed = freshSeed(), tape?: string): void {
    // 按时刻表开、手册里点区间也走到这里。先只能看的线一律停在选线页，那里写着原因
    if (viewOnlyOf(choice.route.info.line) !== null) { openChooser(); return }
    if (player && !player.mayStart(root)) return
    closeOver()
    notice = null
    isLesson = false
    dress(choice)
    const plan = planTrip(choice.route, choice.from, choice.to, choice.service?.stops)
    sides = sidesOf(choice.route.id, plan.stations, choice.service?.id)
    const setup = setupOf(choice, seed, timing)
    const { fleet } = auto.trainOf(choice.route.id), rules = rulesOf(fleet), { lengthM } = fleet, curve = log = createCurveLog(plan, nameOf)
    const { tape: recorder, ...pace } = trips.begin({ setup, isKept: job === null, route: choice.route, plan, rules, lengthM, timing, ...(tape !== undefined && { tape }) })
    const grip = weather.begin(choice.route, plan, fleet), duty = task?.kind === 'duty' ? task : undefined, seen = events.begin(choice.route, plan, { rules, lengthM, seed }, duty), happenings = seen && duty && job ? job.watch(seen, plan.stations.length) : seen
    traffic = task?.kind === 'drill' ? null : trafficOf(choice, plan.stations, setup, happenings)
    pilot = auto.begin(choice.route, plan, { ...pace, live: happenings && (() => aimLimits(happenings.spans())), isDuty: duty !== undefined })
    const watch = limits.begin(choice.route, plan, { rules, lengthM, pilot, events: happenings, mode: task?.kind === 'drill' ? 'limits' : undefined })
    job?.begin(choice.route, plan, rules, fleet)
    review = null
    run = createMetroRun({ plan, rules, pilot, watch, tape: recorder, ...(job?.begins && { begins: job.begins }), ...worldOf(happenings, grip), sides, choosesSide, assist, onEvent, onStep(now, handle, isAuto) { curve.note(now, handle, limits.limitKmh(now)); trips.onStep(now, isAuto); if (run) job?.step(now, run.save().drive) }, onReport: report, onPause, onView: () => goTo(rig.target > ZOOM.opened ? LOOKS.front : LOOKS.train), onAssist(next) { assist = next; say(text.metro.say.assist(next)) } })
    view.showDrive(choice, plan, choosesSide, fleet)
    controls.rename(touchNames())
    openSound(plan)
    head.reset()
    rig.reset()
    rig.goTo(0)
  }

  /** 换回当时的开法、车和起讫 */
  function dressAs({ route, service, from, to, train, mode, isUsual, choosesSide: isSided, busy, sky }: TripSetup): void {
    events.set(busy)
    weather.set(sky)
    auto.restore(isUsual, train)
    limits.setMode(mode)
    choosesSide = isSided
    choice = choiceOf(route, from, to, service ?? undefined)
  }
  /** 接着开上次存下的那一趟：照录带走回原处，停在暂停页上 */
  function resumeDuty({ setup, startS, departS, legs, tape, pilot: mark }: DutySave): void {
    const timing: Timing = { startS, departS, legs }
    dressAs(setup)
    begin(timing, setup.seed, tape.text)
    if (!run) return // 休息提醒没让开
    if (!trips.catchUp(run, tape)) { begin(timing); say(dutyText.stale); return }
    if (mark) pilot?.restore(mark)
    notice = null
    caller?.clear()
    if (run.now.tick > 0) run.pause('player')
  }
  /** 换成这一趟的车、线路和报站。上一趟的余音不带过来 */
  function openSound(plan: TripPlan): void {
    const { route, service } = choice, { info } = route, { fleet } = auto.trainOf(route.id), lineOf = lineNameOf
    heard = createRideSound({ route, fleet, rules: rulesOf(fleet), depthAt(m) { const { groundY, train } = scene.whereAt(m); return groundY - train.y } })
    caller?.clear()
    caller = createCaller({
      trip: {
        plan, sides, lineName: lineOf(info.line), loop: info.loop, terminal: nameOf(terminiOf(info, service?.id)[1]), serviceName: service?.id === 'express' || service?.id === 'direct' ? service.name : null, nameOf,
        transfersAt: (station) => [...new Set(roaming.transfersAt(routes, station).flatMap(({ line }) => (line === info.line ? [] : [lineOf(line)])))],
      },
      now: () => run?.now.tick ?? 0, show: view.caption, say: (words) => sound?.say(words),
    })
    sound?.setTrain(trainSoundOf(fleet))
    sound?.start()
    sound?.reset()
    caller.begin()
  }
  /** 重开之后：声音清空，报过的站可以再报 */
  function rewound(isTrip: boolean): void {
    log?.cut(isTrip ? 0 : run?.now.tick ?? 0)
    if (run) trips.rewound(run.now)
    review = null
    sound?.reset()
    caller?.clear()
    if (isTrip) caller?.begin()
  }

  function say(words: string, isWrongSide = false): void {
    if (run) notice = { text: words, untilTick: run.now.tick + NOTICE_TICKS, isWrongSide }
  }
  function onEvent(event: MetroEvent): void {
    const { say: words } = text.metro
    if (run) trips.onEvent(event, run.now)
    if (trips.isCatchingUp) { if (event.type === 'doorOpened' && run) log?.opened(event.stop, run.now); return }
    if (event.type === 'departed' || event.type === 'skipped') caller?.departed(event.stop + 1)
    else if (event.type === 'doorOpened') { caller?.opened(event.stop); if (run) log?.opened(event.stop, run.now) }
    // 停在通过站的站台上：有站台，只是这趟不停
    const passing = event.type === 'doorRefused' && event.reason === 'away' ? run?.plan.passes.find(({ m }) => Math.abs(m - (run?.now.x ?? Infinity)) < NO_CALL_M) : undefined
    const { x = Infinity, stop } = run?.now ?? {}, isJustClosed = event.type === 'doorRefused' && event.reason === 'away' && stop !== undefined && Math.abs(x - (run?.plan.stopsM[stop.index - 1] ?? Infinity)) <= METRO_RULES.recoverM
    if (passing) say(words.noCall(nameOf(passing.station)))
    else if (isJustClosed) say(words.justClosed)
    else if (event.type === 'doorRefused') { if (event.reason === 'wrongSide') say(words.wrongSide[event.side], true); else say(words.refused[event.reason]) }
    else if (event.type === 'skipped') say(words.skipped(stationAt(event.stop)))
    else if (event.type === 'endBrake') say(words.endBrake)
    else if (event.type === 'doorClosed' || event.type === 'doorOpened') { notice = null; if (event.type === 'doorClosed' && run && trips.save(run, pilot) === false) say(dutyText.unsaved) }
    else if (event.type === 'finished') { player?.tripDone(); finish() }
  }
  const stationAt = (stop: number): string => nameOf(run?.plan.stations[stop] ?? '')

  const leave: LeaveMetro = {
    onTrip() { if (player && !player.mayStart(root)) return; closeOver(); notice = null; job?.restart(); run?.restartTrip(); rewound(true) },
    onChoose: () => openChooser(), onExit, isTask: Boolean(job),
  }
  function onPause(pausedBy: MetroPause | null): void {
    if (reporter?.isOpen) return // 挑错关掉时会重新摆好暂停页
    closeOver()
    if (pausedBy) { sound?.pause(); controls.stop() } else { sound?.resume(); controls.settle() }
    if (!run) return
    if (pausedBy && isEnded && job) { closeDialog = job.openEnd(root, { onAgain() { isEnded = false; leave.onTrip() }, onBack: onExit }); return }
    if (!pausedBy) {
      // 按 P、重开都会走到这里：没有画面就再停下，不能盲开
      if (picture.isDark) run.pause('player')
      else picture.settle()
      return
    }
    const isSaved = trips.save(run, pilot), dutyNote = isSaved === null ? undefined : isSaved ? dutyText.paused : dutyText.unsaved
    const { now: { stop, v, door } } = run, station = stationAt(stop.index), isAt = v === 0 && (stop.alignment === 'ok' || !door.locked)
    closeDialog = openMetroPause(root, {
      where: isAt ? text.metro.paused.standing(station) : text.metro.paused.where(station, text.metro.distance(stop.distanceM)), isInterrupted: pausedBy === 'interrupted', note: dutyNote ?? auto.note(run.now) ?? limits.note, canSection: run.canSection,
      display: { quality, reduceFlashing, isReducedBySystem: lessMotion.matches }, trouble: picture.trouble, why: controls.notice,
      sound: sound && { ...sound.settings, hasVoice: sound.hasVoice, trouble: sound.trouble },
    }, {
      ...leave, onResume: () => run?.resume(), onStationCard: () => { const { stations } = run?.plan ?? { stations: [] }, id = stations[stop.index]; if (id !== undefined) showStation(id, stations) }, onSection() { notice = null; run?.restartSection(); rewound(false) }, onReload, ...(player && { onSettings: openSettings }),
      onQuality(next) { quality = next; scene.setQuality(next); drawnMs = -Infinity; display.onChange({ quality: next }) },
      onReduceFlashing(isOn) { reduceFlashing = isOn; applySteady(); display.onChange({ reduceFlashing: isOn }) },
      onSound: (change) => sound?.change(change), onSoundRetry() { sound?.retry(); if (run?.pausedBy) onPause(run.pausedBy) },
    })
    controls.raise()
  }

  /** 设置页里改的当场换上 */
  function onSettings(before: Settings, after: Settings): void {
    if (before.cameraRecenter !== after.cameraRecenter) head = createHeadTurn({ recenters: after.cameraRecenter })
    if (before.quality !== after.quality) scene.setQuality(quality = after.quality)
    reduceFlashing = after.reduceFlashing
    if (before.bindings !== after.bindings) {
      bindings = metroBindings(after.bindings)
      keyboard.setBindings(bindings)
      controls.rekey()
      picture.refresh() // 键名印在台面上，要重做
      resize()
    }
    applySteady()
  }
  const openSettings = (): void => player?.open({ root, onChange: onSettings, onClose() { if (run?.pausedBy) onPause(run.pausedBy) } })

  // ---- 挑错和到站的曲线 ----

  resultPart.prefetch()
  reportPart.prefetch()
  const reporter = store && createReporter(root, store, () => { if (run?.pausedBy) onPause(run.pausedBy) })
  function report(): void {
    if (!run || !reporter || run.now.finished) return
    run.pause('player')
    if (!picture.isDark) draw(performance.now(), 0)
    const { now: { x, v, timeS, stop }, plan } = run, { route, service } = choice, id = plan.stations[stop.index] ?? '', station = stationAt(stop.index), { line, loop } = route.info
    reporter.open({
      city: cityId(), lineId: `${cityId()}-${line}`, lineHash: network.hash, clockS: timeS, x, speedMs: Math.abs(v), madeAt: minuteNow(), screenshot: picture.isDark ? null : shotOf(scene.canvas),
      evidence: metroEvidence(doorOf(route.id, id, service?.id), station, auto.trainOf(route.id).fleet, limits.evidence(run.now)),
      place: { line: network.lines.find((own) => own.id === line)?.name.zh ?? line, route: loop ? text.metro.loop[loop] : text.metro.toward(nameOf(terminiOf(route.info, service?.id)[1])), station, aheadM: stop.distanceM },
    })
  }
  const flag = reporter && createFlag(bindings.report[0], report)
  view.root.querySelector('.hud-guide')?.append(...fullKeys('hud-key'), ...(flag ? [flag] : []))

  /** 先占好位置，脚本读到了再填。按限速开才有成绩单；轻松开、系统开过的一趟，card 是 null */
  function reviewOf(plan: TripPlan, own: CurveLog, at: MetroSnapshot): HTMLElement {
    const driven = auto.driven(at), met = job ? job.result(events.result()) : events.result()
    // 全程系统开的只说明，不列停准和曲线
    if (driven?.isAllAuto) { if (met) driven.note.append(met); return driven.note }
    const box = document.createElement('div'), { route, service } = choice, { samples, stops } = own
    const memory = driven || met || weather.weather === 'rain' ? null : store && rememberCurve(store, `${route.id}:${service?.id ?? 'all'}:${plan.stations[0] ?? ''}>${plan.stations.at(-1) ?? ''}`, `${network.hash}+${auto.trainOf(route.id).fleet.id}`), previous = memory?.finish(samples) ?? null, card = driven ? null : limits.card(), { isInferred } = limits
    // 存不下就当面说，不然玩家以为下次还能对照
    const unsaved = memory && store ? store.problems.filter(({ area, reason }) => area === 'curves' && reason !== 'damaged') : []
    box.className = 'journey-place'
    resultPart.load().then(({ describeJourney }) => { box.replaceWith(...(driven ? [driven.note] : []), withEvents(describeJourney({ samples, stops, previous, card, isLimitInferred: isInferred }), met), ...(unsaved.length > 0 ? [noticeOf(unsaved)] : [])) }).catch((error: unknown) => {
      console.error(error)
      box.textContent = text.review.failed
    })
    return box
  }

  // ---- 画面被显卡收走 ----

  const onReload = (): void => window.location.reload()
  const picture = guardPicture({ canvas: () => scene.canvas, renew: scene.renew, onChange: showTrouble })
  /** 正在开就停下，手柄留在原位；已经停着就换成新的说明 */
  function showTrouble(): void {
    const { trouble } = picture
    drawnMs = -Infinity
    if (replay) { replay.close(); replay = null; onExit(); return }
    if (run && !run.now.finished) { if (run.pausedBy) onPause(run.pausedBy); else run.pause('player'); return }
    closeOver()
    if (trouble === 'lost' || trouble === 'stuck') { closeDialog = openPictureLost(root, trouble, { onReload, onExit }); return }
    picture.settle()
    if (run) finish() // 到站页刚才让位给说明，再打开
  }

  /** 环线接着绕下一圈，不用换端 */
  function lapAgain(): void { begin(trips.nextTiming(DWELL_S, DWELL_S)) }
  /** 换到另一头，再往回开到这一趟的起点 */
  function turnBack(): void {
    if (!run) return
    const { route, service } = choice, { fleet } = auto.trainOf(route.id), station = run.plan.stations.at(-1) ?? choice.to
    const back = opposite(routes, route.id, station, service ? serviceOf(route.info.opposite, service.id)?.stops : undefined), next = choiceOf(back.route.id, back.from, run.plan.stations[0], service?.id)
    const steps = turnSteps(fleet.isDriverless ? 'system' : 'cab', fleet.lengthM, rulesOf(fleet).doorCloseS), restS = plannedTurnS(steps), seed = freshSeed(), timing = trips.nextTiming(0, restS)
    closeOver()
    rig.reset()
    rig.goTo(LOOKS.train)
    const desk = openTurnDesk({
      root, station: nameOf(station), steps, isSystem: fleet.isDriverless, clockS: timing?.startS ?? null, plan: timing?.departS === undefined ? '' : dutyText.turn.depart(timing.departS, nameOf(next.from)),
      onOrbit: (rad) => rig.orbit(rad, 0),
      onTurned(elapsedS) {
        rig.orbit(-desk.turnedRad, 0) // 换到反方向的交路，默认朝向正好差半圈，画面不跳
        choice = next
        begin(trips.nextTiming(elapsedS, restS), seed)
      },
      onLeave: onExit,
    })
    closeDialog = desk.close
    turn = desk
    const saved = timing && { ...timing, startS: (timing.departS ?? timing.startS) - LEAD_S }
    trips.saveNext(setupOf(next, seed, saved), route.info.line, rulesOf(fleet), saved)
  }

  function finish(problem?: string): void {
    if (!run) return
    const { plan, tally, now } = run, station = plan.stations.at(-1) ?? choice.to, { route, service } = choice
    const others = roaming.transfersAt(routes, station).filter(({ line }) => line !== route.info.line), isLap = route.loop && plan.stations[0] === station
    // 环线没绕完就开回起点，把这一圈补上
    const onward = isLap ? null : (route.loop ? plan.stations[0] : endsOf(route, station, service?.stops).at(-1)) ?? null
    closeOver()
    if (!review && log) {
      const { review: duty, unsaved, ...kept } = trips.finish(run, log, pilot?.driven(now).autoS ?? 0), own = reviewOf(plan, log, now)
      done = kept
      review = document.createElement('div')
      review.className = 'journey-all'
      review.append(...(unsaved ? [unsaved] : []), ...(duty ? [duty] : []), own)
    }
    const { isTimed } = trips, lead = job ? [] : isLap ? (isTimed ? [{ label: dutyText.turn.lap, isMain: true, onClick: lapAgain }] : []) : route.loop ? [] : [{ label: dutyText.turn.offer, isMain: isTimed, onClick: turnBack }]
    const start = (next: MetroChoice) => () => { choice = next; begin() }
    const again = job ? null : done, watchIt = again ? [{ label: dutyText.replay.open, isMain: false, onClick: () => watchTrip(again.record, again.tape, finish) }] : []
    closeDialog = openMetroEnd(root, {
      ...(review && { review }), lead: [...lead, ...watchIt], note: auto.note(now) ?? limits.note, station: nameOf(station), isLap, ...(problem !== undefined && { problem }), stops: tally.served, km: (now.x - (plan.stopsM[0] ?? now.x)) / 1000, time: text.hud.time(now.timeS), skipped: tally.skipped.map(stationAt),
      transfers: job ? [] : others.filter(({ line }, i) => others.findIndex((other) => other.line === line) === i).map(({ line }) => { const name = network.lines.find(({ id }) => id === line)?.name.zh ?? line; return { line, name, label: text.atlas.short(line, name), colour: colourOf(line) } }),
    }, {
      ...leave, onStationCard: () => showStation(station, plan.stations), onOnward: onward === null || job ? null : start(choiceOf(route.id, station, onward, service?.id)),
      // 反方向有自己的停站表，开法不变
      onReverse: isTimed || job ? null : () => {
        const back = opposite(routes, route.id, station, service ? serviceOf(route.info.opposite, service.id)?.stops : undefined)
        start(choiceOf(back.route.id, back.from, undefined, service?.id))()
      },
      // 同名站在别的线上是另一个编号
      onLine: (line) => openChooser(routeAt(line, others.find((other) => other.line === line)?.station)),
    })
  }

  // ---- 回看 ----

  /** 载入了才换画面。看完回到 onBack，说不出话的原因记在到站页或手册上 */
  function watchTrip(record: TripRecord, tape: Tape, onBack: (problem?: string) => void): void {
    closeOver()
    replayPart.load().then(({ openReplay }) => {
      const before = run, usual = traffic
      if (isClosed || !before) return
      const { route } = choice, { fleet } = auto.trainOf(route.id), rules = rulesOf(fleet)
      const back = (problem?: string): void => { replay?.close(); replay = null; run = before; traffic = usual; rig.reset(); resize(); onBack(problem) }
      const happenings = watchEvents(route, before.plan, { rules, lengthM: fleet.lengthM, seed: record.setup.seed }, record.setup.busy)
      replay = tape.key === tapeKeyOf(network.hash, record.setup, rules) ? openReplay({
        page: view.root, record, tape, plan: before.plan, rules, lengthM: fleet.lengthM, sides, loop: route.loop, nameOf, happenings, grip: gripOf(record.setup.sky.weather, route, before.plan, fleet), whereAt: scene.whereAt,
        onView: (to) => goTo(to === 'cab' ? LOOKS.front : LOOKS.train), onSeek() { sound?.reset() }, onClose: () => back(),
      }) : null
      if (!replay) { back(dutyText.replay.stale); return }
      run = replay.run
      traffic = trafficOf(choice, before.plan.stations, record.setup, happenings)
      caller?.clear()
      notice = null
      goTo(LOOKS.train)
    }).catch((error: unknown) => { console.error(error); if (!isClosed) onBack(dutyText.replay.failed) })
  }

  /** 从手册来的：先照当时的选法把车和线路摆好，再换成录像 */
  function openPast(record: TripRecord, tape: Tape): void {
    dressAs(record.setup)
    begin()
    caller?.clear()
    run?.pause('player')
    watchTrip(record, tape, onExit)
  }

  // ---- 镜头和输入 ----

  const isLive = (): boolean => closeDialog === null
  function goTo(value: number): void {
    if (!isLive()) return
    rig.goTo(run ? value : Math.max(CHOOSING_FROM, value))
    if (run && value === 0) rig.reset()
    else head.reset()
  }
  const zoom = (by: number): void => goTo(zoomTo(rig.target, by))

  const keyed = new Map<string, string>()
  const sink: KeySink = {
    press(action, source, timeMs) {
      if (player?.isOpen || reporter?.isOpen || controls.isBlocked) return false // 上面盖着别的，按 P 也不能悄悄继续
      const isTaken = run?.press(action, source, timeMs) ?? false
      if (isTaken) keyed.set(source, action)
      return isTaken
    },
    release(action, source, timeMs) { keyed.delete(source); run?.release(action, source, timeMs) },
  }
  const keyboard = attachKeyboard(window, sink, bindings)
  function onKeyDown({ code, metaKey, ctrlKey, altKey }: KeyboardEvent): void {
    const key = metaKey || ctrlKey || altKey ? null : zoomKeyOf(code, bindings)
    if (key === 'home') goTo(0)
    else if (key) zoom(key === 'out' ? STEP : -STEP)
  }
  window.addEventListener('keydown', onKeyDown)
  view.window.parentElement?.addEventListener('wheel', (event) => { event.preventDefault(); zoom(wheelStep(event)) }, { passive: false })
  const turnHead = (rightPx: number, downPx: number): void => {
    if (run && cutOf(rig.value).cab >= 0.5) head.drag(rightPx, downPx, performance.now())
    else rig.orbit(-rightPx * PER_PIXEL, downPx * PER_PIXEL)
  }
  watchDrag(view.window, isLive, turnHead, () => head.release(performance.now()))
  /** 不选开门侧时，左右两个键一样，触屏上只留一个。汽笛还没有，不放 */
  const touchNames = () => { const { keys: { openLeft, close, creep, requestOverride, emergency }, sideKeys } = text.metro; return { openLeft, close, creep, requestOverride, emergency, ...(choosesSide && sideKeys) } }
  const controls = createControls({
    root, hud: view.window.parentElement ?? view.root, window: view.window, names: touchNames(), whenReady: [],
    bindings: () => bindings, handle: () => run?.handle ?? 0, press: sink.press, release: sink.release, move: (motion, timeMs) => run?.move(motion, timeMs) ?? false,
    canLook: isLive, onDrag: turnHead, onDragEnd: () => head.release(performance.now()), onZoom: zoom,
    onWords(words) { view.setKeys(words); auto.setKeys(words.source); if (flag) labelFlag(flag, words.keys.report[0]) }, onPadLost: () => run?.pause('interrupted'), onPortrait: () => { if (run && !run.now.finished) run.pause('player') }, isDriving: () => run !== null && !replay,
    page: () => (replay ? { node: replay.node, first: '.replay-play' } : run ? null : { node: view.root, first: view.root.querySelector(MODE_ON) ? MODE_ON : WAY_ON }), pilot: auto.pilot, ...(player && { onSettings: openSettings }), onExit,
  })
  const unwatch = watchInterruptions(window, document, () => { keyed.clear(); run?.pause('interrupted') })
  function resize(): void {
    scene.resize(view.window.clientWidth, view.window.clientHeight, Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO))
    drawnMs = -Infinity // 新尺寸到下一次画时才换上，别等
  }
  const observer = new ResizeObserver(resize)
  observer.observe(view.window)
  /** 和限速牌同一个数：整列车的允许速度，等级跟着分段限速走 */
  const limitAt: LimitAt = () => {
    const kmh = run && limits.limitKmh(run.now), level = run && limits.evidence(run.now).level
    return kmh && level && level !== 'unknown' ? { kmh, level } : null
  }
  const detachStrip = attachStrip({ window: view.window, isLive: () => run !== null && !run.now.finished && isLive(), read: () => run && { ...stripOfRoute(choice.route, run.now.x, limitAt), mainRail: scene.outdoors.city.mainRailNote() }, power: () => powerNote(choice.route.info.line), partial: () => partialOf(linesFor(network, choice.route.info)), parts: () => powerParts(choice.route.info.line), notes: () => (traffic ? trafficNotes(traffic.plan, besideRoute(routes, choice.route) !== undefined, lineNameOf) : []) })
  prepareStationCards(network)
  lessMotion.addEventListener('change', applySteady)
  applySteady()

  const past = opening?.kind === 'replay' ? { record: journal?.load().recent.find(({ id }) => id === opening.id), tape: journal?.loadTape(opening.id) } : null
  const saved = opening?.kind === 'resume' ? journal?.loadDuty() ?? null : null
  if (job && task) {
    const { route: id, from, calls } = job.trip, { route: line, service } = choiceOf(id, from), start = job.startOf(line, service?.stops)
    weather.set(task.sky)
    choice = choiceOf(id, start, endsOf(line, start, service?.stops)[calls - 1], service?.id)
    choose(choice)
    begin()
    rig.jump(0)
  } else if (saved) {
    choose(choice)
    resumeDuty(saved)
    rig.jump(run ? 0 : 1)
  } else if (past?.record && past.tape) {
    choose(choice)
    openPast(past.record, past.tape)
  } else if (ride && (player?.mayStart(root) ?? true)) {
    begin()
    isLesson = true
    rig.jump(0)
  } else {
    choose(choice)
    rig.jump(1)
  }

  /** 车身晃动加上过弯侧倾。选车、停着、减少闪烁（自己勾的或跟随系统）时没有 */
  function swayAt(frontM: number): { readonly sway?: Sway } {
    if (!heard || !run || isSteady()) return {}
    const speedMs = run.now.v, curvature = heard.bendAt(frontM), amount = (player?.values.cameraShake ?? display.cameraShake) / 100, sway = swayOf({ frontM, speedMs, curvature }, amount)
    const passing = scene.passing(), gust = passing ? gustOf({ ...passing, closingMs: speedMs + passing.speedMs }, amount * passing.share) : null
    return { sway: { lateralM: sway.lateralM + (gust?.lateralM ?? 0), heightM: sway.heightM, rollRad: sway.rollRad + leanOf(speedMs, curvature) + (gust?.rollRad ?? 0) } }
  }
  function draw(nowMs: number, seconds: number): void {
    const m = run ? run.motion().x : choice.route.stop(choice.from).m, gaze = { ...head.at(nowMs), ...swayAt(m) }
    guard.update(nowMs, seconds, rig.value)
    // 仿真一步一跳，中间按画面时间补，不超过仿真走到的时刻。暂停时两样都不走，街上的车就停着
    if (run) streetS = isLive() && !run.now.finished ? Math.max(run.now.timeS - 0.1, Math.min(run.now.timeS, streetS + seconds)) : turn ? streetS + seconds : streetS
    const where = scene.whereAt(m, guard.whole ?? undefined, gaze)
    turn?.step(seconds)
    rig.advance(isLive() || turn ? seconds : 0, where)
    const from = replay?.pose() ?? null, value = from?.value ?? rig.value, pose = from?.pose ?? rig.pose(where), isOutside = cutOf(value).cab < 0.5
    view.zoom(value)
    if (run) {
      if (replay) replay.update()
      else trips.update(run.now)
      const limited = limits.update(run.now, run.handle)
      if (heard) { const passing = scene.passing(), moment = { ...heard.momentOf(run.now, run.save().drive, value), passing: passing && { share: passing.share, closingMs: Math.abs(run.now.v) + passing.speedMs }, notice: replay ? null : events.notice }; sound?.update(limited.isOver && moment.alarm === null ? { ...moment, alarm: 'overspeed' } : moment) }
      caller?.update()
      const { now, handle, assist: isAssisted } = run, { fleet } = auto.trainOf(choice.route.id), system = auto.update(now), event = events.update(now, system.isAuto, system.guide?.asks ?? null), wet = weather.update(now, system.isAuto), told = job?.update(now, system.isAuto, system.guide?.asks ?? null) ?? null, due = job?.due(now) ?? null
      if (due === 'next') { run.restartTrip(); rewound(true) } else if (due === 'end' && !isEnded) { isEnded = true; run.pause('player') }
      const doors = { side: sides[now.stop.index] ?? null, chooses: choosesSide }
      if (notice && (now.tick >= notice.untilTick || (notice.isWrongSide && now.door.state !== 'closed'))) notice = null
      const desk = deskOf(now, handle, isAssisted, rulesOf(fleet), doors, limited.mostKmh), { lamps, next } = desk, ready = system.guide ? readyFor(desk.ready, system.guide.asks) : desk.ready, down = new Set<string>([...view.pressed(), ...keyed.values()])
      view.update({ now, handle, assist: isAssisted, isOutside, structure: choice.route.poseAt(choice.route.loop ? m : Math.max(0, Math.min(choice.route.lengthM, m))).structure, notice: event.isFirst && event.line !== null ? event.line : told?.isWhole && !now.emergency ? told.line : notice?.text ?? wet ?? limited.say ?? (system.guide?.asks ? null : event.line ?? told?.line ?? null), plan: limited.plan, doors, teaches: isLesson && (now.stop.index === 0 || (now.stop.index === 1 && now.door.state === 'closed')), auto: system.guide && { ...system.guide, ready } })
      scene.render(m, pose, value, {
        doorProgress: turn?.doorProgress ?? run.motion().doorProgress, doorSide: run.motion().doorSide, gaze, visits: turn?.visits(run.visits, streetS) ?? run.visits, others: traffic?.at(run.motion().timeS, m, run.leaves) ?? [],
        reading: { speedKmh: Math.abs(now.v) * 3.6, limitKmh: limited.needleKmh, topKmh: fleet.topKmh, handle, lamps: limited.isOver ? { ...lamps, overspeed: true } : lamps, next: job?.isBlind ? null : next, ready, pressed: CAB_KEYS.filter((key) => down.has(key)), timeS: now.timeS, isSteady: isSteady(), isVirtual: fleet.isDriverless, choosesSide, isAuto: system.isAuto, cover: controls.cover, aim: job?.isBlind ? { ...system.aim, target: null } : system.aim },
      }, streetS, !isLive()) // 暂停时隔一阵也重画，「自动」不拿它量快慢
      view.placeControls(scene.cabControls())
      controls.update(ready, handle, lamps)
    } else scene.render(m, pose, value, undefined, streetS)
    const own = run ? [run.plan.stations[run.now.stop.index - 1], run.plan.stations[run.now.stop.index]].flatMap((id) => id ?? []) : [choice.from, choice.to]
    view.labels(value < ZOOM.outside ? [] : scene.label({ own, line: choice.route.info.line, places: areSightsNamed(), asideText: text.atlas.separateSpot, trainText: text.metro.train }, MOST_LABELS, guard.blocked))
  }

  return {
    step(nowMs) {
      const seconds = Math.max(0, Math.min(MAX_STEP_S, (nowMs - (lastMs ?? nowMs)) / 1000))
      controls.poll(nowMs)
      run?.frame(nowMs)
      const isStill = !isLive() && !turn && nowMs - drawnMs < STILL_MS
      if (isStill || picture.isDark) return
      lastMs = nowMs
      drawnMs = nowMs
      draw(nowMs, seconds)
    },
    close() {
      isClosed = true
      reporter?.close()
      closeOver()
      controls.close()
      player?.close()
      detachStrip()
      sound?.stop()
      picture.close() // 拆场景时会自己交还画布，那不算丢失
      lessMotion.removeEventListener('change', applySteady)
      observer.disconnect()
      keyboard.detach()
      window.removeEventListener('keydown', onKeyDown)
      unwatch()
      auto.close()
      view.close()
    },
  }
}

/** 资料条上关于别的车的两行 */
function trafficNotes({ basis, headwayS, leastS, isPatched, joined, undrawn }: Traffic, isShared: boolean, nameOf: (line: string) => string): (readonly [string, string])[] {
  const { headway, headwayNote, minutes, noTrains, least, patched, others, othersNote, joinedNote, undrawnNote, sharedNote } = stationText.strip, isAlone = joined.length + undrawn.length === 0 && !isShared
  const often = headwayS === 0 ? noTrains : leastS === null || basis === 'unknown' ? headwayNote[basis](minutes(headwayS)) : least(headwayNote[basis](minutes(leastS)))
  return [[headway, often + (isPatched ? patched : '')], [others, othersNote + (joined.length > 0 ? joinedNote : '') + (undrawn.length > 0 ? undrawnNote(undrawn.map(nameOf)) : '') + (isAlone ? '' : sharedNote)]]
}

/** 台面上那颗「暂停」写暂停的第二个键，平时是 P */
const labelled = (bindings: Bindings): Bindings => ({ ...bindings, releaseEmergency: bindings.pause.slice(-1) })

/** 键名每次现取：改了键位以后重做台面，印的就是新的 */
function cabWords(bindings: () => Bindings): CabWords {
  const { keys, sideKeys, lamps, ahead, aheadLimit, plate, virtualPlate } = text.metro
  const label = (key: (typeof CAB_KEYS)[number], name: string = keys[key]): string => { const [code] = labelled(bindings())[key]; return code ? `${name} ${text.hud.keyName(code)}` : name }
  return {
    get keys() { return Object.fromEntries(CAB_KEYS.map((key) => [key, label(key)])) as CabWords['keys'] }, // 键来自同一张表
    get sideKeys() { return { openLeft: label('openLeft', sideKeys.openLeft), openRight: label('openRight', sideKeys.openRight) } },
    lamps, detents: text.hud.detents, unit: 'km/h', limit: limitText.label, ahead, aheadLimit, plate, virtualPlate, screen: autoText.screen,
  }
}

/** 只管鼠标，手指在 controls.ts。监听都挂在 node 上，node 移走就一起没了 */
function watchDrag(node: HTMLElement, canStart: () => boolean, onMove: (rightPx: number, downPx: number) => void, onEnd: () => void): void {
  let held: { readonly id: number; readonly x: number; readonly y: number } | null = null
  node.addEventListener('pointerdown', ({ button, pointerId, pointerType, clientX: x, clientY: y }) => {
    if (pointerType !== 'mouse' || button !== 0 || held || !canStart()) return
    node.setPointerCapture(pointerId)
    held = { id: pointerId, x, y }
  })
  node.addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
    if (held?.id !== pointerId) return
    onMove(x - held.x, y - held.y)
    held = { id: pointerId, x, y }
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) node.addEventListener(type, ({ pointerId }) => { if (held?.id === pointerId) { held = null; onEnd() } })
}
