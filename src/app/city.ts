import type { VehicleData } from '../line/load.ts'
import type { Line } from '../line/schema.ts'
import { hasSampleLink } from '../line/shanghai-schema.ts'
import type { Bindings } from '../input/actions.ts'
import type { Snapshot } from '../core/index.ts'
import { text } from '../ui/text.zh.ts'
import { areSightsNamed } from '../ui/sight-names.ts'
import { openZoom, type ZoomState } from '../ui/zoom.ts'
import { offerUpdate } from '../ui/update.ts'
import { eyeOf, type HeadAngles } from '../world/camera.ts'
import type { Outdoors } from '../world/city-view.ts'
import type { ExteriorPath } from '../world/exterior-path.ts'
import { createTrackFrame } from '../world/frame.ts'
import type { OutsideView, WorldScene } from '../world/scene.ts'
import { createZoomRig, cutOf, distanceAt, ZOOM, type ZoomScene } from '../world/zoom.ts'
import { createGuard } from './city-guard.ts'
import { STEP, wheelStep, zoomKeyOf, zoomTo } from './city-input.ts'

// 驾驶页的缩放：滚轮、键盘、按钮和拖动都只动镜头，不碰内核。城市在第一次拉远时才读。

type CityModule = typeof import('./city-load.ts')
/** 城市没搭好之前，镜头最多到这里：台面刚开始往下收，看得出在动，还没有露出外面 */
const WAITING_AT = 0.018
/** 每帧最多花这么久搭城市，不耽误开车 */
const BUILD_MS = 6
/** 再远就不画隧道和站厅，列车两边只留示意 */
const TUNNEL_TO_M = 420
/** 拖一个像素转多少，弧度 */
const PER_PIXEL = 0.0052
const MOST_LABELS = 22
const MAX_STEP_S = 0.25

export interface DriveCityOptions {
  /** 滚轮在整个驾驶界面上都有效 */
  readonly root: HTMLElement
  readonly window: HTMLElement
  readonly scene: Pick<WorldScene, 'renderer' | 'camera'>
  readonly linePackage: Line
  readonly vehicle: VehicleData
  /** 中途会改，每次现取 */
  readonly bindings: () => Bindings
  /** 暂停、结算时不收 */
  readonly canZoom: () => boolean
  /** 从驾驶室往外拉的那一下。侧窗视角先回前面 */
  readonly onLeave: () => void
  /** 点了角上的「资料来源」 */
  readonly onSources: () => void
}
export interface CityMoment { readonly frontM: number; readonly doorProgress: number; readonly gaze: HeadAngles; readonly nowMs: number; readonly current: Snapshot; readonly handle: number }
export interface DriveCity {
  /** 台面收下去了，操作按钮改放在画面下方 */
  readonly isOutside: boolean
  /** 走一帧。还在驾驶室里为 undefined */
  frame(moment: CityMoment): OutsideView | undefined
  /** 画完之后标地名 */
  label(): void
  drag(rightPx: number, downPx: number): void
  /** 双指缩放。正数是拉远 */
  zoom(step: number): void
  /** 马上回到驾驶室 */
  home(): void
  close(): void
}

export function createDriveCity({ root, window: view, scene, linePackage, vehicle, bindings, canZoom, onLeave, onSources }: DriveCityOptions): DriveCity {
  const rig = createZoomRig(), track = createTrackFrame(linePackage)
  let state: ZoomState = 'idle', isClosed = false, lastMs: number | null = null
  let city: { readonly module: CityModule; readonly outdoors: Outdoors; readonly path: ExteriorPath } | null = null
  let spots: ReturnType<CityModule['createSpots']> | null = null
  const guard = createGuard(root, view, () => { const lines = city?.outdoors.lines; return lines ? [...lines.spots, ...lines.samples] : [] })
  /** 最近一帧画的镜头和列车，标地名用 */
  let seen: { readonly outside: OutsideView; readonly where: ZoomScene } | null = null

  const ui = openZoom(view, { stations: linePackage.stations.map(({ name }) => name.zh) }, {
    onStep: (direction) => zoom(direction * STEP), onGoTo: goTo,
    onHome: () => goTo(0),
    onWhole: () => goTo(1),
    onReset: () => { if (canZoom()) rig.reset() },
    onFlat: () => { if (canZoom()) rig.setFlat(!rig.isFlat) },
    onSources,
  })

  function goTo(value: number): void {
    if (!canZoom()) return
    if (value > 0 && rig.target === 0) onLeave()
    rig.goTo(value)
    if (value > 0) prepare()
    else {
      rig.setFlat(false)
      rig.reset()
    }
  }
  function zoom(by: number): void { goTo(zoomTo(rig.target, by)) }

  function prepare(): void {
    if (state === 'loading' || state === 'ready') return
    state = 'loading'
    rig.hold(WAITING_AT)
    void import('./city-load.ts').then(async (module) => {
      const data = await module.loadCityData()
      if (isClosed) return
      const { network } = data
      if (!hasSampleLink(network)) throw new Error('这座城没有三站任务')
      const outdoors = module.createOutdoors({ data, vehicle }), path = module.createDrivePath(linePackage, network, outdoors.routes)
      outdoors.setPath(path)
      city = { module, outdoors, path }
      ui.credit(module.dataCredit())
    }).catch(() => {
      // 没有城市也能开车，只说明，不中断
      if (isClosed) return
      state = 'failed'
      rig.goTo(0)
      void offerUpdate()
    })
  }

  function build(): void {
    if (state !== 'loading' || !city || !city.outdoors.build(BUILD_MS)) return
    const { outdoors, module } = city
    spots = module.createSpots({ stations: outdoors.lines?.spots ?? [], asides: outdoors.lines?.asides ?? [], places: outdoors.city.places })
    state = 'ready'
    rig.hold(null)
  }

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault() // 不让双指捏合放大整个网页
    zoom(wheelStep(event))
  }
  const onKeyDown = ({ code, metaKey, ctrlKey, altKey }: KeyboardEvent): void => {
    const key = metaKey || ctrlKey || altKey ? null : zoomKeyOf(code, bindings())
    if (key === 'home') goTo(0)
    else if (key) zoom(key === 'out' ? STEP : -STEP)
  }
  root.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKeyDown)

  return {
    get isOutside() { return cutOf(rig.value).cab < 0.5 },
    frame({ frontM, doorProgress, gaze, nowMs, current, handle }) {
      build()
      const seconds = canZoom() ? Math.max(0, Math.min(MAX_STEP_S, (nowMs - (lastMs ?? nowMs)) / 1000)) : 0
      lastMs = nowMs
      const eye = eyeOf(track, frontM, gaze), at = track.at(frontM)
      if (rig.value >= ZOOM.outside && state === 'ready') guard.update(nowMs, seconds, rig.value)
      const where: ZoomScene = city?.module.zoomSceneOf(city.path, frontM, eye, guard.whole ?? undefined) ?? { eye, heading: at.heading, train: at, middle: at, groundY: at.y, whole: at, isBuried: true }
      rig.advance(seconds, where)
      const { value } = rig, cut = cutOf(value), isOutside = cut.cab < 0.5
      ui.update({ value, target: rig.target, isFlat: rig.isFlat, isOutside, state, progress: city?.outdoors.progress ?? 0 })
      if (isOutside) ui.read(current, handle)
      seen = null
      if (value === 0) return undefined
      const pose = rig.pose(where), hasTunnel = distanceAt(value) < TUNNEL_TO_M, outdoors = state === 'ready' ? city?.outdoors : undefined
      const outside: OutsideView = {
        value, pose, cut, hasTunnel, tunnelLidM: city?.module.tunnelLidAt(value) ?? Infinity,
        draw(renderer, camera, origin) {
          if (outdoors) outdoors.render(renderer, camera, origin, { pose, value, frontM, doorProgress, trainShown: cut.train, hasTunnel, heightPx: view.clientHeight, timeS: current.clockS })
          else renderer.clear()
        },
      }
      seen = { outside, where }
      return outside
    },
    label() {
      // 镜头升出地面以后才标，否则字会浮在土里
      if (!seen || !spots || !city || rig.value < ZOOM.outside) { ui.labels([]); return }
      const { outside: { value, pose }, where: { train, groundY } } = seen
      const picked = spots.pick({
        distanceM: distanceAt(value), focus: pose.focus,
        train: { x: train.x, y: train.y - groundY, z: train.z, text: text.zoom.yourTrain }, own: OWN_STATIONS, line: null, places: areSightsNamed(), asideText: text.atlas.separateSpot,
      })
      ui.labels(city.outdoors.label(picked, scene.camera, view.clientWidth, view.clientHeight, MOST_LABELS, guard.blocked))
    },
    drag(rightPx, downPx) { rig.orbit(-rightPx * PER_PIXEL, downPx * PER_PIXEL) },
    zoom,
    home() {
      rig.jump(0)
      rig.setFlat(false)
      rig.reset()
    },
    close() {
      isClosed = true
      root.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
      ui.close()
      city?.outdoors.dispose()
      city = null
    },
  }
}

/** 正在开的三站在全网资料里的编号 */
const OWN_STATIONS = ['1/xujiahui', '1/hengshan-road', '1/changshu-road'] as const
