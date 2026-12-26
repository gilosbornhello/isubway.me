import { Euler, Matrix4, PerspectiveCamera, WebGLRenderer } from 'three'
import type { VehicleData } from '../line/load.ts'
import type { DoorSide } from '../line/metro-doors.ts'
import { limitPack } from '../line/metro-limits.ts'
import { nearIdOf } from '../line/pier-plan.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import type { MetroRoute } from '../line/shanghai-schema.ts'
import { besideTracks } from '../line/station-tracks.ts'
import type { StationLevel, StationStyle } from '../line/station-styles.ts'
import { createCab, renderCab, ROOM_A, type CabStyle, type CabKey, type CabReading, type CabWords, type ScreenBox as CabBox } from './cab.ts'
import { EYE_BEHIND_FRONT_M, eyeOf, type HeadAngles } from './camera.ts'
import type { CityData } from './city.ts'
import type { ScreenBox } from './city-frame.ts'
import type { LabelSpot, PlacedLabel } from './city-labels.ts'
import { createSpots, type SpotView } from './city-spots.ts'
import { createOutdoors, slotOpenAt, zoomSceneOf, type Outdoors } from './city-view.ts'
import type { BoardText } from './exterior-boards.ts'
import { berthOf, besideOf, createRoutePath, mateBreaks, withMate, type ExteriorPath, type StopLook } from './exterior-path.ts'
import type { OtherTrain, Passing } from './exterior-others.ts'
import type { ExteriorShape } from './exterior-train.ts'
import type { MetroVisit } from './metro-crowd.ts'
import { supplyOf } from './power-supply.ts'
import { createBesides } from './rail-beside.ts'
import { createPace, createPost, pixelRatioFor, tierOf, type QualityChoice } from './quality.ts'
import { designStops } from './station-hall.ts'
import { createRain } from './weather-rain.ts'
import { applySky, RAIN_SEEN_M, type SkyKind } from './weather-sky.ts'
import { cutOf, distanceAt, smooth, type CameraPose, type ZoomScene } from './zoom.ts'

// 全网的画面：城市、线路和列车。漫游没有驾驶室；全网驾驶给了 cab，最近端就叠上驾驶台。镜头由外面给，这里不管页面。

/** 全网驾驶才有：车门开度、转头和台面读数 */
export interface DriveShot { readonly doorProgress: number; readonly doorSide: DoorSide | null; readonly gaze: HeadAngles; readonly reading: CabReading; /** 开过门的停站，站台上的人照它上下车 */ readonly visits?: readonly MetroVisit[]; /** 路上别的车 */ readonly others?: readonly OtherTrain[] }

export interface RouteTrain { readonly id: string; readonly shape: ExteriorShape & { readonly isTyred: boolean } }
/** 各站的样子。id 相同就当作没变：同一条交路开法不同，站台的侧也可能不同 */
export interface RouteLooks { readonly id: string; lookOf(station: string): StopLook; /** 给了才有站厅、站棚和站楼 */ styleOf?(station: string, level: StationLevel): StationStyle; /** 从不开门，右侧活动车门就不单独画。漫游给 */ readonly isShut?: boolean; /** 和对向轨道共用的另一条线走哪条交路 */ readonly beside?: string }

export interface AtlasScene {
  readonly canvas: HTMLCanvasElement
  readonly outdoors: Outdoors
  /** 搭一小会儿，搭好返回 true */
  build(budgetMs: number): boolean
  readonly progress: number
  /** CSS 像素。实际画多少像素还要看画质档，另有上限。只记下，到下一次画之前才换：换尺寸会清空画布，先换了再等下一帧就会黑一下 */
  resize(width: number, height: number, devicePixelRatio: number): void
  /** 显卡收走过画面，换一块新画布接着画，canvas 随之换掉。城市不用重搭 */
  renew(): void
  /** 当场换档：画多少像素、边缘多细、洞里有没有光晕、台面算几盏灯。线路、镜头和车都不动 */
  setQuality(quality: QualityChoice): void
  /** 减少闪烁：隧道灯扫过时抹匀 */
  setSteady(isSteady: boolean): void
  /** 换天气和时段。不叫就是晴天，画面照旧 */
  setWeather(kind: SkyKind, isNight: boolean): void
  /** 换一条交路。给了 train，列车、站台和走行面都按它重建；id 相同就当作同一列。给了 looks，站台才按侧画 */
  setRoute(id: string, train?: RouteTrain, looks?: RouteLooks): void
  /** 换一种驾驶室。不给就是宽车双针表的那一间。用到时才搭 */
  setCab(style?: CabStyle): void
  /** 对向轨道断开的几站，见 mateBreaks。trainM 是对向的车多长 */
  breaks(trainM: number): ReturnType<typeof mateBreaks>
  /** 刚画的这一帧里正在和谁错车 */
  passing(): Passing | null
  /** 只看这条线，null 是全看 */
  highlight(line: string | null): void
  /** 给镜头用的：车在哪里、朝哪边。whole 是看全网时的取景 */
  whereAt(m: number, whole?: ZoomScene['whole'], gaze?: HeadAngles): ZoomScene
  /** timeS 是游戏时间，街上的车跟着它走，不动就停着。isStill：和上一次画的一样，只是隔一阵重画，「自动」不拿它来量快慢 */
  render(m: number, pose: CameraPose, value: number, drive?: DriveShot, timeS?: number, isStill?: boolean): void
  /** 最近一次画出来的驾驶台上，各个可点的地方在画面哪里。没画驾驶台时是空的 */
  cabControls(): ReadonlyMap<CabKey, CabBox>
  /** render 之后调用。own 是当前站和下一站 */
  label(view: Pick<SpotView, 'own' | 'line' | 'places' | 'asideText'> & { readonly trainText: string }, most: number, blocked: readonly ScreenBox[]): PlacedLabel[]
  dispose(): void
}

export interface AtlasSceneOptions {
  readonly data: CityData
  readonly vehicle: VehicleData
  /** 示意站台的牌子上写什么 */
  /** service 是开法，几种开法的终点可能不同 */
  readonly boardOf: (route: MetroRoute, station: string, service?: string) => BoardText
  /** 台面上印的字。给了才有驾驶台 */
  readonly cab?: CabWords
  /** 头一趟用哪一种驾驶台。先说好就只搭一遍；说错了、没说也行，setCab 时重搭 */
  readonly cabStyle?: CabStyle | undefined
  /** 默认中档 */
  readonly quality?: QualityChoice
}
/** 开车时原点隔这么远才挪一次，近景不必每帧重填 */
const ORIGIN_EVERY_M = 200
/** 每次变限速的地方。没有限速资料的交路不立牌子 */
const limitMarksOf = (id: string, isThrough: boolean) => { const own = limitPack().routes[id]; return ((isThrough ? own?.through : own)?.rows ?? []).flatMap(([, kmh], i, all) => { const before = all[i - 1]; return before && before[1] !== kmh ? [{ m: before[0], kmh }] : [] }) }

export function createAtlasScene({ data, vehicle, boardOf, cab: words, cabStyle, quality: chosen = 'medium' }: AtlasSceneOptions): AtlasScene {
  const camera = new PerspectiveCamera(), outdoors = createOutdoors({ data, vehicle }), { light } = outdoors, cabFromWorld = new Matrix4(), turn = new Euler(0, 0, 0, 'YXZ')
  /** 跟着画布走的几样，换画布时一起重建。边缘的多重采样在后期那张离屏画面上做，画布自己不必再做 */
  let style = cabStyle, isStale = false
  const openCab = (own: WebGLRenderer) => words && createCab(own, words, light.cab, style)
  const openCanvas = () => {
    const own = new WebGLRenderer()
    return { renderer: own, pace: createPace(own.getContext()), post: createPost(own), cab: openCab(own) }
  }
  let { renderer, pace, post, cab } = openCanvas(), quality = chosen, dpr = 1, ratio = 1
  let rain: ReturnType<typeof createRain> | null = null, isRaining = false, isSteady = false
  let path: ExteriorPath | null = null, ways: { readonly route: RouteGeometry; readonly opposite: RouteGeometry } | null = null, shown = '', spots: ReturnType<typeof createSpots> | null = null, isDisposed = false, isCabShown = false
  let seen: { readonly m: number; readonly pose: CameraPose; readonly value: number } | null = null, size = { width: 1, height: 1 }, isResized = false
  const pathNow = (): ExteriorPath => {
    if (!path) throw new Error('还没有选线路')
    return path
  }
  const ratioNow = (): number => pixelRatioFor({ ...size, devicePixelRatio: dpr, scale: tierOf(quality).scale * (quality === 'auto' ? pace.scale : 1) })
  function applySize(): void {
    ratio = ratioNow()
    renderer.setPixelRatio(ratio)
    renderer.setSize(size.width, size.height)
  }
  function applyTier(): void {
    const tier = tierOf(quality)
    post.setSamples(tier.isSmoother ? 4 : tier.hasPost ? 2 : 0)
    light.setCount(tier.lamps)
    applySize()
  }
  /** 沿线的灯换到驾驶室里。阴雨天室内也暗一些，仪表的背光跟着亮起来一点。转头不算：身子朝着车头，灯照在台面上的位置才不跟着头转 */
  function lightCab(own: NonNullable<typeof cab>, m: number, origin: ReturnType<ExteriorPath['frame']['at']>): void {
    const { x, y, z, yaw, pitch, roll } = eyeOf(pathNow().frame, m)
    light.toCab(cabFromWorld.makeRotationFromEuler(turn.set(pitch, -yaw, -roll)).setPosition(x - origin.x, y - origin.y, z - origin.z).invert(), m - EYE_BEHIND_FRONT_M)
    own.setDaylight(light.eyeSky * (1 - 0.94 * outdoors.city.uniforms.night.value) * (1 - 0.3 * outdoors.city.uniforms.cloud.value))
  }
  applyTier()

  return {
    get canvas() { return renderer.domElement },
    outdoors,
    renew() {
      if (isDisposed) return
      const old = renderer
      if (!old.getContext().isContextLost()) old.forceContextLoss() // 还回来的是空的，先交还，免得再去删早已没了的东西
      pace.dispose()
      post.dispose()
      cab?.dispose()
      // 驾驶台的贴图、反射环境和后期的离屏画面跟着旧画布没了，照新的重做
      ;({ renderer, pace, post, cab } = openCanvas())
      isStale = false
      old.domElement.replaceWith(renderer.domElement)
      old.dispose()
      applyTier()
    },
    setQuality(next) {
      if (isDisposed || next === quality) return
      quality = next
      pace.reset()
      applyTier()
    },
    setSteady(next) { isSteady = next; light.setSteady(next); rain?.setSteady(next) },
    setWeather(kind, isNight) {
      applySky(outdoors.city.uniforms, kind, isNight)
      isRaining = kind === 'rain'
      if (isRaining && !rain) { rain = createRain(); rain.setSteady(isSteady) }
    },
    get progress() { return outdoors.progress },
    build(budgetMs) {
      if (!outdoors.build(budgetMs)) return false
      spots ??= createSpots({ stations: outdoors.lines?.spots ?? [], asides: outdoors.lines?.asides ?? [], places: outdoors.city.places })
      return true
    },
    resize(width, height, devicePixelRatio) {
      if (isDisposed || !(width > 0 && height > 0)) return
      size = { width, height }
      dpr = devicePixelRatio
      pace.interrupt()
      isResized = true
    },
    setRoute(id, train, looks) {
      const key = `${id} ${train?.id ?? ''} ${looks?.id ?? ''}`
      if (isDisposed || key === shown) return
      shown = key
      pace.interrupt()
      const route = outdoors.routes.route(id, looks?.id), opposite = outdoors.routes.route(route.info.opposite, looks?.id), along = outdoors.heights.along(id, looks?.id), { bridge } = outdoors.city, supply = supplyOf(route.info.line)
      ways = { route, opposite }
      const mated = withMate(createRoutePath(route, along, train && berthOf(train.shape), looks && designStops(route, opposite, along, looks)), route, opposite, outdoors.heights.along(opposite.id, looks?.id)), besides = createBesides(mated, besideTracks(data.network, id, looks?.id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m), piers = data.piers?.near[nearIdOf(id, route.isThrough)]
      path = { ...mated, ...(besides && { besides }), ...(piers && { piers }), carries: bridge.carries, trussPanelM: bridge.size.lengthM / bridge.size.panels, waters: outdoors.heights.waters(id, looks?.id), ...(supply && { supply }), ...(looks?.isShut && { isShut: true }), ...(looks?.beside && { beside: besideOf(outdoors.routes.route(looks.beside), outdoors.heights.along(looks.beside), opposite) }), limits: limitMarksOf(id, route.isThrough) }
      outdoors.setPath(path, route.info.stops.map(({ station }) => boardOf(route.info, station, looks?.id)), train?.shape)
    },
    breaks(trainM) {
      const own = pathNow()
      return ways ? mateBreaks(own, ways.route, ways.opposite, trainM) : new Map()
    },
    passing: outdoors.passing,
    setCab(next) {
      isStale ||= next?.id !== style?.id
      style = next
    },
    highlight(line) { outdoors.lines?.highlight(line) },
    whereAt(m, whole, gaze) {
      const now = pathNow()
      return zoomSceneOf(now, m, eyeOf(now.frame, m, gaze), whole)
    },
    render(m, pose, value, drive, timeS = 0, isStill = false) {
      if (isDisposed) return
      if (isResized) {
        isResized = false
        applySize()
        camera.aspect = size.width / size.height
      }
      const { frame } = pathNow(), origin = frame.at(drive ? Math.round(m / ORIGIN_EVERY_M) * ORIGIN_EVERY_M : m), cut = cutOf(value)
      camera.position.set(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z)
      camera.rotation.set(pose.pitch, -pose.yaw, -pose.roll, 'YXZ')
      camera.fov = pose.fovDeg
      camera.near = pose.near
      camera.far = pose.far
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      const isCab = drive !== undefined && slotOpenAt(value) === 0 && value < 0.5
      const draw = (): void => {
        post.begin()
        outdoors.render(renderer, camera, origin, { pose, value, frontM: m, doorProgress: drive?.doorProgress ?? 0, doorSide: drive?.doorSide ?? null, trainShown: cut.train, hasTunnel: false, isCab, heightPx: size.height, timeS, visits: drive?.visits ?? [], speedMs: (drive?.reading.speedKmh ?? 0) / 3.6, others: drive?.others ?? [] })
        // 雨在街上面、驾驶台下面。洞里没有雨，玻璃上的水刮干就不再画
        if (rain && isRaining) rain.render(renderer, camera, {
          night: outdoors.city.uniforms.night.value, amount: isCab ? light.eyeSky : 1 - smooth(RAIN_SEEN_M.full, RAIN_SEEN_M.none, distanceAt(value)), timeS, speedMs: (drive?.reading.speedKmh ?? 0) / 3.6,
          glass: isCab && drive ? { hole: (style?.room ?? ROOM_A).windshield, frontM: (style?.room ?? ROOM_A).frontM, yaw: drive.gaze.yaw, pitch: drive.gaze.pitch } : null,
        })
        isCabShown = cab !== undefined && drive !== undefined && cut.cab > 0
        if (cab && drive && isCabShown) {
          if (isStale) {
            isStale = false
            // 先拆后搭：窗洞的位置写在着色器里，旧的不放掉，新的会错拿旧的来用
            cab.dispose()
            cab = openCab(renderer) ?? cab
          }
          cab.update(drive.reading)
          lightCab(cab, m, origin)
          cab.follow(camera, drive.gaze)
          renderCab(cab, renderer, cut.cab)
          if (cut.cab < 0.5) isCabShown = false // 台面收下去一半，就不能再点了
        }
        // 光晕和暗角只在洞里：露天的天和楼本来就亮，加上去会发白
        post.finish(isCab && tierOf(quality).hasPost ? 1 - light.eyeSky : 0)
      }
      if (quality === 'auto') {
        // 停住的画面不自己变小：停下前刚嫌慢的，留到再动时才换。改尺寸会清空画布，所以赶在画之前
        if (!isStill && ratioNow() !== ratio) applySize()
        pace.run(draw, isStill)
      } else draw()
      seen = { m, pose, value }
    },
    cabControls: () => (cab && isCabShown ? cab.controls() : new Map()),
    label({ trainText, ...view }, most, blocked) {
      if (!seen || !spots) return []
      const { m, pose, value } = seen, { frame, groundY } = pathNow(), train = frame.at(m)
      const picked: LabelSpot[] = spots.pick({
        distanceM: distanceAt(value), focus: pose.focus,
        train: { x: train.x, y: train.y - groundY, z: train.z, text: trainText }, ...view,
      })
      return outdoors.label(picked, camera, size.width, size.height, most, blocked)
    },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      outdoors.dispose()
      rain?.dispose()
      cab?.dispose()
      post.dispose()
      pace.dispose()
      renderer.dispose()
      // 浏览器同时只给十来个上下文，和驾驶画面一样主动交还
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
