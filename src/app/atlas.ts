import type { VehicleData } from '../line/load.ts'
import { trainOf } from '../line/metro-fleet.ts'
import { areSightsNamed } from '../ui/sight-names.ts'
import { openAtlasWait } from '../ui/atlas-wait.ts'
import { offerUpdate } from '../ui/update.ts'
import { openAtlas, type AtlasLook, type AtlasView } from '../ui/atlas.ts'
import { el } from '../ui/start.ts'
import { text } from '../ui/text.zh.ts'
import type { AtlasScene } from '../world/atlas.ts'
import type { CityData } from '../world/city.ts'
import { CHASE_AT, createZoomRig, zoomFor, ZOOM, type CameraPose, type ZoomScene } from '../world/zoom.ts'
import { roamingOf, separateInfoOf } from './atlas-lines.ts'
import { roamBoards, roamLooks } from './atlas-stops.ts'
import { createRide, RATES, type AtlasRide } from './atlas-ride.ts'
import { createGuard } from './city-guard.ts'
import { STEP, wheelStep, zoomKeyOf, zoomTo } from './city-input.ts'
import { createPadMenu } from './pad-menu.ts'
import type { Settings } from './store.ts'
import { watchInterruptions, watchPicture } from './interruptions.ts'

// 全网漫游页：选线、选站、坐车看。和驾驶互不相干，不动成绩和存档。

type CityModule = typeof import('./city-load.ts')

const BUILD_MS = 40
const MAX_STEP_S = 0.25
/** 拖一个像素转多少，弧度，与驾驶页相同 */
const PER_PIXEL = 0.0052
const MOST_LABELS = 22
/** 画面不动时隔这么久画一次 */
const STILL_MS = 100
/** 挪得比这近，镜头滑过去；更远就直接切，免得贴着地面飞过半个城 */
const SLIDE_M = 4000
const LOOKS: Readonly<Record<AtlasLook, number>> = { whole: 1, area: zoomFor(900), train: CHASE_AT, front: 0 }

export interface AtlasOptions {
  readonly vehicle: VehicleData
  /** 玩家选的画质，在驾驶的暂停页上改 */
  readonly quality: Settings['quality']
  readonly onExit: () => void
  /** 去开徐家汇到常熟路。在点击里调用 */
  readonly onDrive: () => void
  /** 到全网驾驶去，先选好这条交路 */
  readonly onMetro: (route: string) => void
  readonly onError: (error: unknown) => void
}

export function openAtlasPage(root: HTMLElement, { vehicle, quality, onExit, onDrive, onMetro, onError }: AtlasOptions): () => void {
  let city: { readonly module: CityModule; readonly data: CityData } | null = null, scene: AtlasScene | null = null
  let tour: { step(nowMs: number): void; close(): void } | null = null, isClosed = false, frameId = 0
  const wait = openAtlasWait(root, { onExit, onRetry: () => { wait.say(0); load() } })

  function load(): void {
    import('./city-load.ts').then(async (module) => {
      const data = await module.loadCityData()
      if (!isClosed) city = { module, data }
    }).catch(() => { if (!isClosed) { wait.fail(); void offerUpdate() } })
  }

  function step(nowMs: number): void {
    if (tour) { tour.step(nowMs); return }
    if (!city) return
    scene ??= city.module.createAtlasScene({ data: city.data, vehicle, quality, boardOf: roamBoards(city.data.network) })
    if (scene.build(BUILD_MS)) {
      wait.close()
      tour = openTour(root, { ...city, scene, onExit, onDrive, onMetro })
    } else wait.say(scene.progress)
  }

  function onFrame(nowMs: number): void {
    try {
      step(nowMs)
      if (!isClosed) frameId = window.requestAnimationFrame(onFrame)
    } catch (error) {
      close()
      onError(error)
    }
  }
  function close(): void {
    if (isClosed) return
    isClosed = true
    window.cancelAnimationFrame(frameId)
    tour?.close()
    wait.close()
    scene?.dispose()
  }

  load()
  frameId = window.requestAnimationFrame(onFrame)
  return close
}

interface TourOptions extends Pick<AtlasOptions, 'onExit' | 'onDrive' | 'onMetro'> { readonly module: CityModule; readonly data: CityData; readonly scene: AtlasScene }

function openTour(root: HTMLElement, { module, data: { network }, scene, onExit, onDrive, onMetro }: TourOptions): { step(nowMs: number): void; close(): void } {
  const { routes } = scene.outdoors, roaming = roamingOf(network), rig = createZoomRig(), [first] = network.drivable
  if (!first) throw new Error('资料里没有可以驾驶的区段')
  const ride: AtlasRide = createRide(routes, first.route)
  let isAlone = false, lastMs: number | null = null, drawnMs = -Infinity, lastPose = '', lastKey = ''
  /** 街上的车走了多久。只在列车也在走的时候往前，倍速不影响 */
  let streetS = 0
  ride.goTo(first.fromStation)
  dress()
  rig.jump(1)

  /** 场景换成现在这条交路：车和全网驾驶同一种，站台按它的开门侧画 */
  function dress(): void { scene.setRoute(ride.route.id, trainOf(ride.route.id), roamLooks(ride.route.info)) }
  /** 列车挪了地方：近的滑过去，远的直接切 */
  function follow(before: ZoomScene): void {
    dress()
    const after = scene.whereAt(ride.m)
    if (Math.hypot(after.train.x - before.train.x, after.train.z - before.train.z) > SLIDE_M) return
    rig.focus(before.train, before)
    rig.focus(null, after)
  }
  function move(change: () => void): void {
    const before = scene.whereAt(ride.m)
    change()
    follow(before)
  }
  function showAlone(next: boolean): void {
    isAlone = next
    scene.highlight(isAlone ? ride.route.info.line : null)
  }
  const zoom = (by: number): void => rig.goTo(zoomTo(rig.target, by))

  const view: AtlasView = openAtlas(root, {
    network: { ...network, routes: roaming.routes }, separate: separateInfoOf(network, routes), rates: RATES, credit: module.SHANGHAI_DATA,
    colourOf: (line) => `#${(module.LINE_COLOURS[line] ?? 0x59666c).toString(16).padStart(6, '0')}`,
  }, {
    onStep: (direction) => zoom(direction * STEP), onGoTo: (value) => rig.goTo(value),
    onLine(line) {
      const route = roaming.routes.find((own) => own.line === line)
      if (route && line !== ride.route.info.line) move(() => ride.choose(route.id))
      showAlone(true)
    },
    onRoute(id) {
      move(() => ride.choose(id))
      showAlone(true)
    },
    onStation(station) {
      // 换线过来时，默认那条分支不一定停这里
      const route = [ride.route.info, ...roaming.routes].find(({ stops }) => stops.some((stop) => stop.station === station))
      if (route) move(() => { if (route.id === ride.route.id) ride.goTo(station); else ride.choose(route.id, station) })
      showAlone(isAlone)
    },
    onPlay: () => ride.play(!ride.isPlaying && !isLost),
    onHop: (direction) => move(() => { ride.hop(direction) }),
    onRate(next) { const rate = RATES.find((own) => own === next); if (rate) ride.setRate(rate) },
    onLook(look) {
      rig.goTo(LOOKS[look])
      if (look === 'whole') return
      rig.setFlat(false)
      rig.reset()
    },
    onAlone: () => showAlone(!isAlone),
    onFlat: () => rig.setFlat(!rig.isFlat),
    onReset: rig.reset,
    onDrive, onExit, onMetro: () => onMetro(ride.route.id),
  })
  view.window.prepend(scene.canvas)
  const { lines } = scene.outdoors, guard = createGuard(view.window, view.window, () => (lines ? [...lines.spots, ...lines.samples] : []))

  const observer = new ResizeObserver(() => {
    scene.resize(view.window.clientWidth, view.window.clientHeight, window.devicePixelRatio)
    drawnMs = -Infinity // 改尺寸会清空画布，马上重画
  })
  observer.observe(view.window)

  /** 显卡收走了画面：停下车说明原因，恢复后换块新画布，还在原来的地方 */
  const notice = el('p', 'atlas-lost', text.status.contextLost)
  notice.setAttribute('role', 'alert')
  let isLost = false, unwatchPicture = watchPicture(scene.canvas, { onLost, onRestored })
  function onLost(): void {
    isLost = true
    ride.play(false)
    view.window.append(notice)
  }
  function onRestored(): void {
    unwatchPicture()
    scene.renew()
    unwatchPicture = watchPicture(scene.canvas, { onLost, onRestored })
    isLost = false
    drawnMs = -Infinity
    notice.remove()
  }
  view.window.addEventListener('wheel', (event) => {
    event.preventDefault()
    zoom(wheelStep(event))
  }, { passive: false })
  watchDrag(view.window, (rightPx, downPx) => rig.orbit(-rightPx * PER_PIXEL, downPx * PER_PIXEL))

  function onKeyDown(event: KeyboardEvent): void {
    const { code, target, metaKey, ctrlKey, altKey } = event
    if (metaKey || ctrlKey || altKey) return
    // 正在看资料，按键归那块面板
    if (target instanceof Element && target.closest('dialog')) return
    const key = zoomKeyOf(code, null)
    if (key) { if (key === 'home') rig.goTo(0); else zoom(key === 'out' ? STEP : -STEP) } else if (code === 'ArrowLeft') move(() => { ride.hop(-1) })
    else if (code === 'ArrowRight') move(() => { ride.hop(1) })
    // 焦点在按钮上时，空格归那个按钮
    else if (code === 'Space' && !(target instanceof HTMLButtonElement)) { if (!event.repeat) ride.play(!ride.isPlaying && !isLost) } else return
    event.preventDefault()
  }
  window.addEventListener('keydown', onKeyDown)
  const unwatch = watchInterruptions(window, document, () => ride.play(false))

  function show(): void {
    const { route, at, next, m } = ride, station = at?.station ?? next?.station
    const others = station ? roaming.transfersAt(routes, station).filter(({ line }) => line !== route.info.line) : []
    view.update({
      route: route.info, at: at?.station ?? null, isSideKnown: !at || roamLooks(route.info).lookOf(at.station).side !== null, next, progress: ride.progress, speedKmh: ride.speedMs * 3.6, structure: route.poseAt(m).structure,
      isPlaying: ride.isPlaying, rate: ride.rate, zoom: rig.value, isAlone, isFlat: rig.isFlat,
      transfers: others.filter(({ line }, i) => others.findIndex((other) => other.line === line) === i),
    })
  }

  const pad = createPadMenu(root, () => { const node = root.querySelector<HTMLElement>('.atlas'); return node && { node, first: '.atlas-metro' } })
  return {
    step(nowMs) {
      pad.poll(nowMs)
      const seconds = Math.max(0, Math.min(MAX_STEP_S, (nowMs - (lastMs ?? nowMs)) / 1000)), before = scene.whereAt(ride.m), from = ride.route.id
      lastMs = nowMs
      ride.advance(seconds)
      if (ride.isPlaying) streetS += seconds
      if (ride.route.id !== from) follow(before)
      guard.update(nowMs, seconds, rig.value)
      const where = scene.whereAt(ride.m, guard.whole ?? undefined)
      rig.advance(seconds, where)
      const { value } = rig, pose = rig.pose(where), own = poseKey(ride.m, pose), key = `${streetS} ${areSightsNamed()} ${own}`
      show()
      if (isLost) return
      if (key === lastKey && nowMs - drawnMs < STILL_MS) return
      // 停站时街上的车还在走，画照画；但车和镜头都没动，「自动」不拿它量快慢，停着看的画面才不会变糊
      const isStill = own === lastPose
      lastKey = key
      lastPose = own
      drawnMs = nowMs
      scene.render(ride.m, pose, value, undefined, streetS, isStill)
      const stations = [ride.at?.station, ride.next?.station].flatMap((station) => station ?? [])
      const labels = value < ZOOM.outside ? [] : scene.label({ own: stations, line: isAlone ? ride.route.info.line : null, places: areSightsNamed(), asideText: text.atlas.separateSpot, trainText: text.atlas.train }, MOST_LABELS, guard.blocked)
      view.labels(labels)
    },
    close() {
      observer.disconnect()
      window.removeEventListener('keydown', onKeyDown)
      unwatch()
      unwatchPicture()
      view.close()
    },
  }
}

/** 位置差不到 1 毫米、角度差不到十万分之一弧度，画出来是一样的。镜头滑到最后总差那么一点点，逐位去比就永远停不下来 */
const poseKey = (m: number, { x, y, z, yaw, pitch, fovDeg }: CameraPose): string =>
  [m, x, y, z].map((metres) => metres.toFixed(3)).concat([yaw, pitch, fovDeg].map((angle) => angle.toFixed(5))).join()

/** 监听都挂在 node 上，node 移走就一起没了 */
function watchDrag(node: HTMLElement, onMove: (rightPx: number, downPx: number) => void): void {
  let held: { readonly id: number; readonly x: number; readonly y: number } | null = null
  node.addEventListener('pointerdown', ({ button, pointerId, clientX: x, clientY: y }) => {
    if (button !== 0 || held) return
    node.setPointerCapture(pointerId)
    held = { id: pointerId, x, y }
  })
  node.addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
    if (held?.id !== pointerId) return
    onMove(x - held.x, y - held.y)
    held = { id: pointerId, x, y }
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) node.addEventListener(type, ({ pointerId }) => { if (held?.id === pointerId) held = null })
}
