import type { SoundDesk } from '../audio/desk.ts'
import { curvatureAt, momentOf } from '../audio/moment.ts'
import { STEEL_TRAIN } from '../audio/params.ts'
import type { SimEvent, Snapshot } from '../core/index.ts'
import { stripOfLine } from '../line/station-facts-strip.ts'
import { openHud, type HudHint, type LeftRefusal } from '../ui/hud.ts'
import { openPause, type LeaveActions, type PictureTrouble } from '../ui/pause.ts'
import { openPart } from '../ui/part.ts'
import { fullKeys } from '../ui/full-screen.ts'
import { touchText } from '../ui/text.settings.zh.ts'
import { text } from '../ui/text.zh.ts'
import { CAB_KEYS } from '../world/cab.ts'
import { canLookLeft, createHeadTurn, swayOf, type View } from '../world/camera.ts'
import { createWorldScene, type WorldScene } from '../world/scene.ts'
import { createDriveCity } from './city.ts'
import { createControls } from './controls.ts'
import type { Packages } from './data.ts'
import type { Game, GameView } from './game.ts'
import { watchPicture } from './interruptions.ts'
import { interpolate, type PauseReason } from './loop.ts'
import { createCaller } from './metro-calls.ts'
import { connectPage } from './page.ts'
import { rememberCurve } from './past-curve.ts'
import { reportPart, resultPart } from './parts.ts'
import type { PlayerSettings } from './player-settings.ts'
import { attachStrip } from './provenance-strip.ts'
import { evidenceAt } from './report-facts.ts'
import { createFlag, createReporter, labelFlag, minuteNow, type ReportStore, shotOf } from './reporter.ts'
import { openStationCard, prepareStationCards } from './station-card.ts'
import type { Settings, Store } from './store.ts'

// 驾驶界面：把画面、仪表、声音接到控制层。进来建一次，重开只换里程，退出时全部拆下。

/** 显卡丢了画面，等这么久还没回来就请玩家刷新 */
const PICTURE_WAIT_MS = 10_000
/** 镜头在车外时，车声算隔着这么远。进出驾驶室时用约这么久慢慢换过去 */
const OUTSIDE_AWAY = 0.3, AWAY_SMOOTH_MS = 350

export interface DriveOptions {
  readonly packages: Packages
  readonly game: Game
  /** 曲线和挑错存在这里 */
  readonly store: ReportStore & Pick<Store, 'loadCurve' | 'saveCurve'>
  /** 已经在点击里启动 */
  readonly sound: SoundDesk
  readonly settings: PlayerSettings
  readonly doneHints: readonly HudHint[]
  readonly onHintDone: (hint: HudHint) => void
  /** 玩家点了退出。由调用方拆下这一页 */
  readonly onExit: () => void
  readonly onError: (error: unknown) => void
  /** 打开「资料来源」，返回值用来关掉 */
  readonly openSources: () => () => void
}

resultPart.prefetch()
reportPart.prefetch() // 跟着驾驶室一起读好，开到终点才断网也看得到成绩，也记得下挑错

/** 从头开一趟。返回值用来拆下 */
export function openDrive(root: HTMLElement, { packages: { linePackage, line, vehicle }, game, store, sound, settings: player, doneHints, onHintDone, onExit, onError, openSources }: DriveOptions): () => void {
  let { bindings } = game.settings, head = createHeadTurn({ recenters: game.settings.cameraRecenter })
  let view: View = 'front'
  let closeOverlay: (() => void) | null = null
  let hasResult = false, isClosed = false
  const curves = rememberCurve(store, `${line.id}:${line.stations[0]?.id ?? ''}>${line.stations.at(-1)?.id ?? ''}`, `${line.hash}+${vehicle.hash}`)
  let areDoorsConfirmed = false
  let away = 0, heardMs: number | null = null

  /** 键盘上按着的，键码对动作。只用来让台面上的实体按钮跟着陷下去 */
  const keyed = new Map<string, string>()
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  /** 玩家勾了，或系统要求了。两样都可能中途改 */
  const isSteady = (): boolean => game.settings.reduceFlashing || lessMotion.matches
  const wordsNow = () => text.hud.cab.words((action) => {
    const [code] = bindings[action]
    return code ? text.hud.keyName(code) : null
  })

  // 最可能失败的放最前面：没有 WebGL 时，后面的都还没建
  let scene = openScene()
  /** 显卡收走画面时不为 null。lost 和 stuck 期间什么都画不出，车也不能走 */
  let trouble: PictureTrouble | null = null
  const hasPicture = (): boolean => trouble !== 'lost' && trouble !== 'stuck'
  const hud = openHud(root, { layout: 'cab', line, keys: bindings, showTopBar: true, get showNextCode() { return game.settings.showNextCode }, reduceFlashing: isSteady(), doneHints }, {
    onPress: (action) => { game.press(action, 'hud', performance.now()) },
    onRelease: (action) => game.release(action, 'hud', performance.now()),
    onHintDone,
    onDoorsConfirmed(isConfirmed) { areDoorsConfirmed = isConfirmed },
    onWindowSize(width, height) {
      scene.resize(width, height, window.devicePixelRatio)
      draw(game.view) // 改尺寸会清空画布，暂停时要等很久才有下一帧
    },
  })
  hud.window.append(scene.canvas)
  let unwatchPicture = watchPicture(scene.canvas, { onLost: onPictureLost, onRestored: onPictureBack }), waiting = 0
  const isLive = (): boolean => game.view.frame.pausedBy === null && !hasResult
  const city = createDriveCity({
    root: hud.window.parentElement ?? root, window: hud.window, linePackage,
    // 画面会整个换新，每次都取现在的
    scene: { get renderer() { return scene.renderer }, get camera() { return scene.camera } }, vehicle, bindings: () => bindings, canZoom: isLive,
    onLeave() { if (view === 'left') look('front') },
    // 看资料时车停着，关掉以后在暂停页上
    onSources() { if (!isLive()) return; game.pause(); closeCard = openSources() },
  })

  function openScene(): WorldScene {
    const next = createWorldScene(linePackage, { vehicle, quality: game.settings.quality, cab: { words: wordsNow() } })
    next.setSteady(isSteady())
    return next
  }
  /** 画质和减少闪烁改了，当场换上。暂停时也要重画，玩家才看得到改成了什么样 */
  function applyDisplay(): void {
    scene.setQuality(game.settings.quality)
    scene.setSteady(isSteady())
    hud.setReduceFlashing(isSteady())
    draw(game.view)
  }
  function changeDisplay(change: Partial<Pick<Settings, 'quality' | 'reduceFlashing'>>): void {
    game.changeSettings({ ...game.settings, ...change })
    applyDisplay()
  }
  lessMotion.addEventListener('change', applyDisplay)

  function setTrouble(next: PictureTrouble | null): void {
    trouble = next
    window.clearTimeout(waiting)
    if (next === 'lost') waiting = window.setTimeout(() => setTrouble('stuck'), PICTURE_WAIT_MS)
    if (game.view.frame.pausedBy && !hasResult && !reporter.isOpen) showPause()
  }
  function onPictureLost(): void {
    trouble = 'lost' // 在暂停之前，暂停页才写得出原因
    game.interrupt()
    setTrouble('lost')
  }
  /** 贴图、反射环境和投影图都随旧的上下文没了，逐样补不如整个重建。车在哪里由内核记着，不受影响 */
  function onPictureBack(): void {
    renewScene()
    setTrouble('back')
    draw(game.view)
  }
  function renewScene(): void {
    unwatchPicture()
    const old = scene
    scene = openScene()
    old.dispose()
    hud.window.append(scene.canvas)
    unwatchPicture = watchPicture(scene.canvas, { onLost: onPictureLost, onRestored: onPictureBack })
    scene.resize(hud.window.clientWidth, hud.window.clientHeight, window.devicePixelRatio)
  }

  /** 设置页里改的当场换上。难度等从头再开时才换 */
  function onSettings(before: Settings, after: Settings): void {
    if (before.cameraRecenter !== after.cameraRecenter) head = createHeadTurn({ recenters: after.cameraRecenter })
    if (before.bindings !== after.bindings) {
      bindings = after.bindings
      controls.rekey()
      if (hasPicture()) renewScene() // 键名印在台面上，要重做
    }
    applyDisplay()
  }
  const openSettings = (): void => player.open({ root, onChange: onSettings, onClose: () => { if (!hasResult) showPause() } })

  /**
   * 人和门只看时刻、开度和事件，都来自内核，所以暂停就停住，重开就回到当初。
   * 台面上的车速和限速取当前这一步的，不插值，指针、数字和给读屏软件的读数才总是同一个数
   */
  function draw({ frame, handle }: GameView): void {
    if (!hasPicture()) return
    const { previous, current, alpha } = frame, { x, v, doorProgress } = interpolate(frame), sway = swayOf({ frontM: x, speedMs: v, curvature: curvatureAt(line, x) }, isSteady() ? 0 : game.settings.cameraShake / 100)
    const timeS = previous.clockS + (current.clockS - previous.clockS) * alpha, desk = hud.desk(), keysDown = new Set<string>([...desk.pressed, ...keyed.values()])
    const nowMs = performance.now(), gaze = { view, ...head.at(nowMs), sway }, outside = city.frame({ frontM: x, doorProgress, gaze, nowMs, current, handle })
    scene.render(x, {
      timeS, doorProgress, events: game.events(), gaze, ...(outside && { outside }),
      cab: { ...desk, pressed: CAB_KEYS.filter((key) => keysDown.has(key)), speedKmh: current.train.v * 3.6, limitKmh: current.atc.codeKmh, handle, timeS, isSteady: isSteady(), cover: controls.cover },
    })
    city.label()
    hud.placeControls(scene.cabControls())
    controls.update(desk.ready, handle, desk.lamps)
  }

  /** 现在为什么不能看左侧；能看为 null */
  function leftRefusal({ frame }: GameView): LeftRefusal | null {
    const { x, v } = interpolate(frame)
    if (!canLookLeft(v)) return 'tooFast'
    return scene.hasPlatformAt(x) ? null : 'noPlatform'
  }

  function look(next: View): void {
    view = next
    head.reset()
  }

  /** 暂停和结算页盖着时，按了不算 */
  function switchView(): void {
    const now = game.view
    if (!isLive()) return
    const refusal = city.isOutside ? 'outside' : view === 'front' ? leftRefusal(now) : null
    if (refusal) hud.refuseLeftView(refusal)
    else look(view === 'front' ? 'left' : 'front')
  }

  const { stations } = line
  const caller = createCaller({
    trip: {
      plan: { stations: stations.map(({ id }) => id), stopsM: stations.map(({ stopM }) => stopM), passes: [] }, sides: stations.map(({ doorSide }) => doorSide),
      lineName: linePackage.name.zh, loop: null, terminal: linePackage.direction.zh.replace(/^往/, ''), serviceName: null,
      nameOf: (id) => stations.find((station) => station.id === id)?.name.zh ?? id, transfersAt: () => [], // 线路包里没有换乘资料
    },
    now: () => game.view.frame.current.tick, show: hud.caption, say: sound.say,
  })
  function onEvents(events: readonly SimEvent[], current: Snapshot): void {
    hud.handleEvents(events, current)
    for (const event of events) {
      if (event.type === 'departed') caller.departed(event.station + 1)
      else if (event.type === 'doorOpened') caller.opened(event.station)
    }
  }
  function hear(current: Snapshot): void {
    const nowMs = performance.now(), passedMs = nowMs - (heardMs ?? nowMs)
    heardMs = nowMs
    away += ((city.isOutside ? OUTSIDE_AWAY : 0) - away) * (1 - Math.exp(-passedMs / AWAY_SMOOTH_MS))
    sound.update(momentOf(current, line, away))
    caller.update()
  }

  let closeCard = (): void => undefined
  const showStation = (index: number): void => { closeCard = openStationCard(root, stations[index]?.id ?? '', { stations: stations.map(({ id }) => id) }) }
  function showOverlay(open: (() => () => void) | null): void {
    closeCard()
    closeOverlay?.()
    closeOverlay = open?.() ?? null
  }

  function restarted(isTrip: boolean): void {
    hasResult = false
    look('front')
    city.home()
    showOverlay(null)
    sound.reset()
    caller.clear()
    if (isTrip) caller.begin()
    if (hasPicture()) return
    sound.pause()
    showPause() // 新的一趟也得等画面回来
  }

  const leave: LeaveActions = {
    onRestartSection() {
      if (hasResult && !player.mayStart(root)) return true
      if (!game.restartSection()) return false
      restarted(false)
      return true
    },
    onRestartTrip() {
      if (!player.mayStart(root)) return
      game.restartTrip()
      restarted(true)
    },
    onExit,
  }

  function onFrame(now: GameView): void {
    const { current } = now.frame, refusal = leftRefusal(now)
    if (view === 'left' && refusal) look('front')
    hud.update(now, { view, isLeftAvailable: refusal === null && !city.isOutside, isOutside: city.isOutside })
    draw(now) // 灯和按钮亮不亮由仪表定，所以在它后面
    // 重开会清掉控制层的确认，仪表在 update 里才跟着清，所以每帧以仪表为准
    game.confirmDoors(areDoorsConfirmed)
    hear(current)
    if (now.card && !hasResult) showResult(now, now.card)
  }

  function showResult({ difficulty, saved, canRestartSection, history: { runs }, problems }: GameView, card: NonNullable<GameView['card']>): void {
    hasResult = true
    player.tripDone()
    const events = game.events(), samples = game.samples()
    showOverlay(() => openPart(root, resultPart, ({ curveOf, openResult }) => openResult(root, {
      line, card, difficulty, saved, canRestartSection, runs, problems, vehicleHash: vehicle.hash, events, samples,
      previous: card.isFinished ? curves.finish(curveOf(samples)) : curves.previous,
    }, { ...leave, onMakeRoom: game.makeRoom, onStation: showStation }), { onBack: onExit }))
  }

  // ---- 挑错 ----

  const reporter = createReporter(root, store, () => { if (!isClosed && !hasResult) showPause() })
  /** 走到这里时已经暂停 */
  function report(): void {
    if (hasResult || isClosed) return
    draw(game.view)
    const { current } = game.view.frame, { train: { x, v }, clockS, atc, stop } = current, station = line.stations[stop.stationIndex]
    reporter.open({
      city: 'shanghai', lineId: line.id, lineHash: line.hash, clockS, x, speedMs: v, madeAt: minuteNow(), evidence: evidenceAt(linePackage, x, atc.codeKmh), screenshot: hasPicture() ? shotOf(scene.canvas) : null,
      place: { line: linePackage.name.zh, route: linePackage.direction.zh, station: station?.name.zh ?? '', aheadM: (station?.stopM ?? x) - x },
    })
  }

  function onPauseChange(pausedBy: PauseReason | null): void {
    if (!pausedBy && !hasPicture()) {
      game.interrupt() // 没有画面不能开车，按 Esc 或重开也不行
      return
    }
    if (pausedBy) {
      keyed.clear() // 控制层已把按着的都松开，继续后也不算
      sound.pause()
      drag.stop()
      controls.stop()
    } else {
      trouble = null
      controls.settle()
      sound.resume()
    }
    if (hasResult || reporter.isOpen) return // 结算页已经盖在上面；挑错关掉时会重新摆好暂停页
    showPause()
  }
  /** 没暂停就收起来 */
  function showPause(): void {
    const { frame: { current, pausedBy }, canRestartSection } = game.view, { quality, reduceFlashing } = game.settings
    showOverlay(pausedBy && (() => openPause(root, {
      line, pausedBy, current, canRestartSection, trouble, why: controls.notice, display: { quality, reduceFlashing, isReducedBySystem: lessMotion.matches },
      sound: { ...sound.settings, hasVoice: sound.hasVoice, trouble: sound.trouble },
    }, {
      ...leave, onResume: game.resume, onStationCard: () => showStation(current.stop.stationIndex), onReload: () => window.location.reload(), onSettings: openSettings,
      onQuality: (next) => changeDisplay({ quality: next }), onReduceFlashing: (isOn) => changeDisplay({ reduceFlashing: isOn }),
      onSound: sound.change,
      onSoundRetry() {
        sound.retry()
        showPause()
      },
    })))
    controls.raise()
  }

  const turnHead = (rightPx: number, downPx: number): void => {
    if (city.isOutside) city.drag(rightPx, downPx)
    else head.drag(rightPx, downPx, performance.now())
  }
  const drag = watchMouse(hud.window, { canStart: isLive, onMove: turnHead, onEnd: () => head.release(performance.now()) })
  game.restartTrip() // 在订阅之前，上一趟的暂停状态不会传进来
  const unsubscribe = game.subscribe({ onFrame, onPauseChange, onEvents, onShellAction(action) { if (action === 'view') switchView(); else if (action === 'report') report() } })
  const watched: Game = {
    ...game,
    get settings() { return game.settings },
    get view() { return game.view },
    frame(nowMs) {
      controls.poll(nowMs)
      game.frame(nowMs)
    },
    press(action, source, timeMs) {
      if (player.isOpen || reporter.isOpen || controls.isBlocked) return false // 上面盖着别的，按 P 也不能悄悄继续
      const isTaken = game.press(action, source, timeMs)
      if (isTaken) keyed.set(source, action)
      return isTaken
    },
    release(action, source, timeMs) {
      keyed.delete(source)
      game.release(action, source, timeMs)
    },
  }
  const { buttons } = touchText, flag = createFlag(bindings.report[0], () => { game.press('report', 'flag', performance.now()) })
  hud.window.parentElement?.querySelector('.hud-guide')?.append(...fullKeys('hud-key'), flag)
  const controls = createControls({
    root, hud: hud.window.parentElement ?? root, window: hud.window, names: buttons, whenReady: ['requestOverride', 'releaseEmergency'],
    bindings: () => bindings, handle: () => game.view.handle, press: watched.press, release: watched.release, move: game.move,
    canLook: isLive, onDrag: turnHead, onDragEnd: () => head.release(performance.now()), onZoom: (step) => city.zoom(step),
    onWords(words) { hud.setKeys(words); labelFlag(flag, words.keys.report[0]) }, onPadLost: game.interrupt, onPortrait: () => { if (!hasResult) game.pause() }, isDriving: () => !hasResult, onSettings: openSettings, onExit,
  })
  sound.setTrain(STEEL_TRAIN)
  caller.begin()
  const detachStrip = attachStrip({ window: hud.window, isLive, read() { const { train, atc } = game.view.frame.current; return stripOfLine(linePackage, train.x, atc.codeKmh) } })
  prepareStationCards()
  const disconnect = connectPage(watched, window, document, onError)

  return () => {
    detachStrip()
    isClosed = true
    reporter.close()
    disconnect()
    controls.close()
    player.close()
    unsubscribe()
    window.clearTimeout(waiting)
    lessMotion.removeEventListener('change', applyDisplay)
    unwatchPicture() // 拆场景时会自己交还上下文，那不算丢失
    showOverlay(null)
    city.close() // 要在画布之前，显存才还得掉
    hud.close()
    scene.dispose()
    game.interrupt() // 键盘已拆下，还按着的键不会再有松开
  }
}

interface MouseDrag { readonly canStart: () => boolean; readonly onMove: (rightPx: number, downPx: number) => void; readonly onEnd: () => void }

/** 在驾驶窗里按住鼠标左键拖动。触屏在 controls.ts。监听都挂在 node 上，node 移走就一起没了 */
function watchMouse(node: HTMLElement, { canStart, onMove, onEnd }: MouseDrag): { /** 不等松手就结束这次拖动 */ stop(): void } {
  let held: { readonly id: number; readonly x: number; readonly y: number } | null = null
  const stop = (): void => {
    if (!held) return
    held = null
    onEnd()
  }
  node.addEventListener('pointerdown', ({ pointerType, button, pointerId, clientX, clientY }) => {
    if (pointerType !== 'mouse' || button !== 0 || !canStart()) return
    node.setPointerCapture(pointerId) // 拖出窗口也收得到松手
    held = { id: pointerId, x: clientX, y: clientY }
  })
  node.addEventListener('pointermove', ({ pointerId, clientX, clientY }) => {
    if (held?.id !== pointerId) return
    onMove(clientX - held.x, clientY - held.y)
    held = { id: pointerId, x: clientX, y: clientY }
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    node.addEventListener(type, ({ pointerId }) => { if (held?.id === pointerId) stop() })
  }
  return { stop }
}
