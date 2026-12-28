import { Euler, Matrix4, PerspectiveCamera, Texture, WebGLRenderer, type BufferGeometry, type Mesh, type Scene, type ShaderMaterial } from 'three'
import { addedLine } from '../line/added-lines.ts'
import type { VehicleData } from '../line/load.ts'
import type { DoorSide } from '../line/metro-doors.ts'
import { isFormer } from '../line/former-rules.ts'
import { limitPack, limitsOf, rowsOf } from '../line/metro-limits.ts'
import { nearIdOf } from '../line/pier-plan.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import type { MetroRoute, Structure } from '../line/shanghai-schema.ts'
import { besideTracks } from '../line/station-tracks.ts'
import type { StationLevel, StationStyle } from '../line/station-styles.ts'
import { CAB_PLANES, cabSteps, IDLE_READING, renderBehindCab, renderCab, ROOM_A, type Cab, type CabStyle, type CabKey, type CabReading, type CabWords, type ScreenBox as CabBox } from './cab.ts'
import { EYE_BEHIND_FRONT_M, eyeOf, type HeadAngles } from './camera.ts'
import type { CityData } from './city.ts'
import type { ScreenBox } from './city-frame.ts'
import type { LabelSpot, PlacedLabel } from './city-labels.ts'
import { createSpots, type SpotView } from './city-spots.ts'
import { createOutdoors, slotOpenAt, zoomSceneOf, type Outdoors, type OutdoorShot } from './city-view.ts'
import type { BoardText } from './exterior-boards.ts'
import { aheadsOf, berthOf, besideOf, createRoutePath, elevatedAs, facingHalts, isRoofed, mateBreaks, mateHalts, mouthAt, strayStops, withMate, type ExteriorPath, type StopLook } from './exterior-path.ts'
import type { OtherTrain, Passing } from './exterior-others.ts'
import type { ExteriorShape } from './exterior-train.ts'
import { lowBridgesOf } from './low-bridges.ts'
import { oversOf } from './street-over.ts'
import type { MetroVisit } from './metro-crowd.ts'
import { trackLooksOf } from './power-supply.ts'
import { createPace, createPost, gpuIdle, pixelRatioFor, tierOf, type QualityChoice } from './quality.ts'
import { createShaderWarm } from './shader-warm.ts'
import { createBesides } from './rail-beside.ts'
import { mouthsOf } from './rail-mouths.ts'
import { designStops } from './station-hall.ts'
import { createRain } from './weather-rain.ts'
import { applySky, RAIN_SEEN_M, type SkyKind } from './weather-sky.ts'
import { cutOf, distanceAt, smooth, type CameraPose, type ZoomScene } from './zoom.ts'

// 全网的画面：城市、线路和列车。漫游没有驾驶室；全网驾驶给了 cab，最近端就叠上驾驶台。镜头由外面给，这里不管页面。

/** 全网驾驶才有：车门开度、转头和台面读数 */
export interface DriveShot { readonly doorProgress: number; readonly doorSide: DoorSide | null; readonly gaze: HeadAngles; readonly reading: CabReading; /** 开过门的停站，站台上的人照它上下车 */ readonly visits?: readonly MetroVisit[]; /** 路上别的车 */ readonly others?: readonly OtherTrain[] }

export interface RouteTrain { readonly id: string; readonly shape: ExteriorShape & { readonly isTyred: boolean } }
/** 各站的样子。id 相同就当作没变：同一条交路开法不同，站台的侧也可能不同 */
export interface RouteLooks { readonly id: string; lookOf(station: string): StopLook; /** 给了才有站厅、站棚和站楼 */ styleOf?(station: string, level: StationLevel): StationStyle; /** 从不开门，右侧活动车门就不单独画。漫游给 */ readonly isShut?: boolean; /** 各站的站台门都不画 */ readonly isGateless?: boolean; /** 和对向轨道共用的另一条线走哪条交路 */ readonly beside?: string; /** 停车点照地图上的停靠点。放旧录带时给 */ readonly isDrawn?: boolean }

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
  /**
   * 每帧画之前问一声：新的驾驶台一帧搭一步，着色器编好了就换上。返回 false 是这个视角要看到它、却还差几帧，先留着上一幅。
   * 不问也行，render 时当场做完
   */
  isReady(m: number, value: number): boolean
  /** 停在 m 处要画的东西先备好，一次做一步，全好了返回 true。第一幅画出来之前用 */
  prepare(m: number, pose: CameraPose, value: number): boolean
  /** 对向轨道断开的几站，见 mateBreaks。trainM 是对向的车多长 */
  breaks(trainM: number): ReturnType<typeof mateBreaks>
  /** 对向的车头在它自己各站停在哪，见 mateHalts */
  halts(): readonly number[] | undefined
  /** 刚画的这一帧里正在和谁错车 */
  passing(): Passing | null
  /** 只看这条线，null 是全看 */
  highlight(line: string | null): void
  /** 给镜头用的：车在哪里、朝哪边。whole 是看全网时的取景 */
  whereAt(m: number, whole?: ZoomScene['whole'], gaze?: HeadAngles): ZoomScene
  /** 界面上写的线路高低：资料写地下、头上却没有洞顶的一截，要进洞是 mouth，刚出来是 exit，见 mouthAt；资料写高架、画在槽里的是 cutting，见 elevatedAs */
  shownAt(m: number): Structure | 'mouth' | 'exit' | 'cutting'
  /** timeS 是游戏时间，街上的车跟着它走，不动就停着。isStill：和上一次画的一样，只是隔一阵重画，「自动」不拿它来量快慢 */
  render(m: number, pose: CameraPose, value: number, drive?: DriveShot, timeS?: number, isStill?: boolean): void
  /** 最近一次画出来的驾驶台上，各个可点的地方在画面哪里。没画驾驶台时是空的 */
  cabControls(): ReadonlyMap<CabKey, CabBox>
  /** render 之后调用。own 是当前站和下一站 */
  label(view: Pick<SpotView, 'own' | 'line' | 'places'> & { readonly trainText: string }, most: number, blocked: readonly ScreenBox[]): PlacedLabel[]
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
type Doors = Pick<DriveShot, 'doorProgress' | 'doorSide' | 'visits' | 'others'>
const PARKED: Doors = { doorProgress: 0, doorSide: null }
/** 编好的着色器一帧最多取回多少毫秒 */
const TAKE_MS = 6
/** 着色器最多等这么久。再久就不等了，画的时候当场编 */
const MOST_WAIT_MS = 1500
/** 起点一带的真实街道最多等这么久。网慢没读到的，开出去以后照旧边读边换 */
const MOST_SETTLE_MS = 2500
/** 那时没人在看，摆街道、楼和草木每样一口气用这么多毫秒 */
const SETTLE_MS = 24
/** 换了线，近处的楼一帧最多备这么多毫秒 */
const FORESEE_MS = 6
/** 开车时原点隔这么远才挪一次，近景不必每帧重填 */
const ORIGIN_EVERY_M = 200
/** 每次变限速的地方。没有限速资料的交路不立牌子 */
const limitMarksOf = (id: string, { isThrough, isDrawn }: RouteGeometry) => { const all = limitPack().routes[id] && limitsOf(id), own = isThrough ? all?.through : all; return (own ? rowsOf(own, isDrawn) : []).flatMap(([, kmh], i, all) => { const before = all[i - 1]; return before && before[1] !== kmh ? [{ m: before[0], kmh }] : [] }) }

/** 场景里的材质用到的贴图，各一次 */
function texturesOf(scene: Scene): Set<Texture> {
  const found = new Set<Texture>()
  scene.traverseVisible((item) => {
    const { material } = item as Partial<Mesh<BufferGeometry, ShaderMaterial>>
    for (const { value } of Object.values(material?.uniforms ?? {})) if (value instanceof Texture && !value.isRenderTargetTexture) found.add(value)
  })
  return found
}

export function createAtlasScene({ data, vehicle, boardOf, cab: words, cabStyle, quality: chosen = 'medium' }: AtlasSceneOptions): AtlasScene {
  const camera = new PerspectiveCamera(), outdoors = createOutdoors({ data, vehicle }), { light } = outdoors, cabFromWorld = new Matrix4(), turn = new Euler(0, 0, 0, 'YXZ')
  /** 跟着画布走的几样，换画布时一起重建。边缘的多重采样在后期那张离屏画面上做，画布自己不必再做 */
  let style = cabStyle, making: Generator<void, Cab | null> | null = null, ready: Cab | null = null, cab: Cab | undefined
  const openCanvas = () => {
    const own = new WebGLRenderer({ stencil: true }) // 常开的路堑靠模板缓冲挖洞，见 city-cut-paint.ts
    return { renderer: own, pace: createPace(own.getContext()), post: createPost(own) }
  }
  /** 搭着的时候着色器就在后台编 */
  let shaders = createShaderWarm()
  let { renderer, pace, post } = openCanvas(), quality = chosen, dpr = 1, ratio = 1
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
  /** 搭好了又不要的几间。着色器还在后台编就删，浏览器会报错，等编好了再拆 */
  const leaving: Cab[] = []
  /** 着手另搭一间驾驶室。没搭完的那间就地丢掉 */
  function startCab(): void {
    dropCab()
    making = words ? cabSteps(renderer, words, light.cab, style) : null
  }
  function dropCab(): void {
    making?.return(null)
    making = null
    if (ready) leaving.push(ready)
    ready = null
  }
  const sweepCabs = (): void => { for (const own of leaving.splice(0)) own.dispose() }
  const finishCab = (): void => { while (making) stepCab() }
  function stepCab(): void {
    const step = making?.next()
    if (!step?.done) return
    making = null
    ready = step.value
    if (ready) for (const planes of [[], CAB_PLANES]) shaders.offer(renderer, ready.scene, ready.camera, planes)
  }
  function swapCab(): void {
    if (!ready) return
    cab?.dispose()
    cab = ready
    ready = null
  }
  const originAt = (m: number) => pathNow().frame.at(Math.round(m / ORIGIN_EVERY_M) * ORIGIN_EVERY_M)
  /** 镜头摆到这里，说出这一幅要画什么 */
  function aim(m: number, pose: CameraPose, value: number, drive: Doors | undefined, timeS: number, speedKmh: number) {
    if (isResized) {
      isResized = false
      applySize()
      camera.aspect = size.width / size.height
    }
    const { frame } = pathNow(), origin = drive ? originAt(m) : frame.at(m), cut = cutOf(value)
    camera.position.set(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z)
    camera.rotation.set(pose.pitch, -pose.yaw, -pose.roll, 'YXZ')
    camera.fov = pose.fovDeg
    camera.near = pose.near
    camera.far = pose.far
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const isCab = drive !== undefined && slotOpenAt(value) === 0 && value < 0.5
    const shot: OutdoorShot = { pose, value, frontM: m, doorProgress: drive?.doorProgress ?? 0, doorSide: drive?.doorSide ?? null, trainShown: cut.train, hasTunnel: false, isCab, heightPx: size.height, timeS, visits: drive?.visits ?? [], speedMs: speedKmh / 3.6, others: drive?.others ?? [] }
    return { origin, cut, isCab, shot }
  }
  /** 第一幅之前：先把着色器全交出去，在等它编的时候一样一样摆好 */
  function* prepared(m: number, pose: CameraPose, value: number): Generator<void> {
    const { origin, shot } = aim(m, pose, value, PARKED, 0, 0)
    yield* outdoors.foresee(m, origin)
    yield
    yield* outdoors.prepare(camera, origin, { ...shot, workMs: SETTLE_MS })
    yield
    // 坐在驾驶室里的，等真实街道都摆上再揭开，免得一块一块冒出来
    if (cutOf(value).cab > 0) for (const settleMs = performance.now() + MOST_SETTLE_MS; !outdoors.city.isSettled && performance.now() < settleMs;) { yield* outdoors.prepare(camera, origin, { ...shot, workMs: SETTLE_MS }); yield }
    shaders.offer(renderer, outdoors.scene, camera)
    const untilMs = performance.now() + MOST_WAIT_MS
    while (!shaders.take(renderer, TAKE_MS) && performance.now() < untilMs) yield
    // 贴图一张一张交给显卡，再在等待页后面真画一遍。显卡忙着的时候画第一幅，要停下来等它，忙时能等一秒
    for (const map of texturesOf(outdoors.scene)) { renderer.initTexture(map); yield }
    yield* gpuIdle(renderer, MOST_WAIT_MS)
    api.render(m, pose, value, cutOf(value).cab > 0 && cab ? { ...PARKED, gaze: { yaw: 0, pitch: 0 }, reading: IDLE_READING } : undefined, 0, true)
    yield* gpuIdle(renderer, MOST_WAIT_MS)
    pace.interrupt()
  }
  let work: Generator<void> | 'done' | null = null, isNewPath = false, isForeseeing = false, foreseenM = 0
  startCab()
  applyTier()

  const api: AtlasScene = {
    get canvas() { return renderer.domElement },
    outdoors,
    renew() {
      if (isDisposed) return
      const old = renderer
      if (!old.getContext().isContextLost()) old.forceContextLoss() // 还回来的是空的，先交还，免得再去删早已没了的东西
      pace.dispose()
      post.dispose()
      dropCab()
      sweepCabs()
      cab?.dispose()
      cab = undefined
      // 驾驶台的贴图、反射环境和后期的离屏画面跟着旧画布没了，照新的重做
      ;({ renderer, pace, post } = openCanvas())
      shaders = createShaderWarm()
      startCab()
      finishCab()
      swapCab()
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
      // 先搭驾驶台：它的着色器最费时，早点交出去编
      if (making) { stepCab(); if (!making) post.warm(); return false }
      const isBuilt = outdoors.build(budgetMs)
      shaders.offer(renderer, outdoors.scene, camera)
      swapCab()
      if (!isBuilt) return false
      spots ??= createSpots({ stations: outdoors.lines?.spots ?? [], places: outdoors.city.places })
      return true
    },
    resize(width, height, devicePixelRatio) {
      if (isDisposed || !(width > 0 && height > 0)) return
      pace.interrupt()
      if (width === size.width && height === size.height && devicePixelRatio === dpr) return // 重设一遍会清空画布，还要等显卡
      size = { width, height }
      dpr = devicePixelRatio
      isResized = true
    },
    setRoute(id, train, looks) {
      const key = `${id} ${train?.id ?? ''} ${looks?.id ?? ''} ${looks?.isGateless ? 'gateless' : ''}${looks?.isDrawn ? ' drawn' : ''}${isFormer() ? ' former' : ''}`
      if (isDisposed || key === shown) return
      shown = key
      pace.interrupt()
      const routes = looks?.isDrawn ? outdoors.routes.drawn : outdoors.routes, route = routes.route(id, looks?.id), opposite = routes.route(route.info.opposite, looks?.id), along = outdoors.heights.along(id, looks?.id), { bridge } = outdoors.city
      ways = { route, opposite }
      const mated = withMate(createRoutePath(route, along, train && berthOf(train.shape), looks && designStops(route, opposite, along, looks)), route, opposite, outdoors.heights.along(opposite.id, looks?.id)), besides = createBesides(mated, besideTracks(data.network, id, looks?.id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m), piers = data.piers?.near[nearIdOf(id, route.isThrough)]
      const lows = lowBridgesOf(mated.frame, (x, z) => route.project(x, z).m, oversOf(data.rise?.overs))
      const mouths = data.rise?.yards && mouthsOf(mated.frame, data.rise.yards, mated.lapM), halts = mateHalts(mated, route, opposite), strays = train && strayStops(mated, route, opposite, halts, train.shape.lengthM)
      path = { ...mated, ...(strays && { strays, facing: facingHalts(route, opposite, halts, strays) }), ...(besides && { besides }), ...(mouths && { mouths, aheadsM: aheadsOf(mated, mouths) }), ...(piers && { piers }), ...(lows.length > 0 && { lows }), carries: bridge.carries, trussPanelM: bridge.size.lengthM / bridge.size.panels, waters: outdoors.heights.waters(id, looks?.id), cuttings: outdoors.heights.cuttings(id, looks?.id), lids: outdoors.heights.lids(id, looks?.id), gates: outdoors.heights.gates(id, looks?.id), ...trackLooksOf(route.info.line), ...(addedLine()?.line === route.info.line && { bends: addedLine()?.switches?.[id] ?? [] }), ...(looks?.isShut && { isShut: true }), ...(looks?.beside && { beside: besideOf(routes.route(looks.beside), outdoors.heights.along(looks.beside), opposite) }), limits: limitMarksOf(id, route) }
      outdoors.setPath(path, route.info.stops.map(({ station }) => boardOf(route.info, station, looks?.id)), train?.shape, true)
      shaders.offer(renderer, outdoors.scene, camera)
      isNewPath = true
    },
    breaks(trainM) {
      const own = pathNow()
      return ways ? mateBreaks(own, ways.route, ways.opposite, trainM, mateHalts(own, ways.route, ways.opposite)) : new Map()
    },
    halts: () => (ways ? mateHalts(pathNow(), ways.route, ways.opposite) : undefined),
    passing: outdoors.passing,
    setCab(next) {
      if (next?.id === style?.id) return
      style = next
      startCab()
    },
    isReady(m, value) {
      if (making) stepCab()
      else if (isNewPath) {
        isNewPath = false
        isForeseeing = true
        foreseenM = m
        for (const _ of outdoors.foresee(m, originAt(m)));
      } else if (!isForeseeing && Math.abs(m - foreseenM) > ORIGIN_EVERY_M) {
        // 同一条线换了起点
        isForeseeing = true
        foreseenM = m
      } else if (isForeseeing) isForeseeing = !outdoors.city.foresee(pathNow().frame.at(m), FORESEE_MS)
      else if (shaders.take(renderer, TAKE_MS)) { sweepCabs(); swapCab() }
      return (!making && !ready) || cutOf(value).cab === 0
    },
    prepare(m, pose, value) {
      if (isDisposed || work === 'done') return true
      work ??= prepared(m, pose, value)
      if (!work.next().done) return false
      work = 'done'
      return true
    },
    highlight(line) { outdoors.lines?.highlight(line) },
    shownAt(m) {
      const laid = ways?.route.poseAt(m).structure ?? 'unknown'
      if (laid === 'elevated') return elevatedAs(pathNow(), m)
      return laid === 'underground' && !isRoofed(pathNow(), m) ? mouthAt(pathNow(), m) : laid
    },
    whereAt(m, whole, gaze) {
      const now = pathNow()
      return zoomSceneOf(now, m, eyeOf(now.frame, m, gaze), whole)
    },
    render(m, pose, value, drive, timeS = 0, isStill = false) {
      if (isDisposed) return
      const { dataset } = renderer.domElement, { tilesUsed } = outdoors.city
      if (dataset.tiles !== tilesUsed) dataset.tiles = tilesUsed
      const { origin, cut, isCab, shot } = aim(m, pose, value, drive, timeS, drive?.reading.speedKmh ?? 0)
      const draw = (): void => {
        post.begin()
        if (drive && cut.cab > 0) { finishCab(); swapCab() }
        const own = drive && cut.cab > 0 ? cab : undefined
        // 雨在街上面、驾驶台下面。洞里没有雨，玻璃上的水刮干就不再画
        const rainNow = (nearest: number): void => {
          if (!rain || !isRaining) return
          const gl = renderer.getContext()
          gl.depthRange(nearest, nearest) // 压在窗外的最前面：盖住街，不盖先画好的驾驶台
          rain.render(renderer, camera, {
            night: outdoors.city.uniforms.night.value, amount: isCab ? light.eyeSky : 1 - smooth(RAIN_SEEN_M.full, RAIN_SEEN_M.none, distanceAt(value)), timeS, speedMs: (drive?.reading.speedKmh ?? 0) / 3.6,
            glass: isCab && drive ? { hole: (style?.room ?? ROOM_A).windshield, frontM: (style?.room ?? ROOM_A).frontM, yaw: drive.gaze.yaw, pitch: drive.gaze.pitch } : null,
          })
          gl.depthRange(0, 1)
        }
        outdoors.render(renderer, camera, origin, shot, (city) => {
          const outside = (nearest = 0): void => { city(); rainNow(nearest) }
          if (!own || !drive) return outside()
          own.update(drive.reading)
          lightCab(own, m, origin)
          own.follow(camera, drive.gaze)
          if (cut.cab === 1) return renderBehindCab(own, renderer, outside)
          outside() // 台面正在收，切口后面要看得见
          renderCab(own, renderer, cut.cab)
        })
        isCabShown = own !== undefined && cut.cab >= 0.5 // 台面收下去一半，就不能再点了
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
      dropCab()
      sweepCabs()
      cab?.dispose()
      post.dispose()
      pace.dispose()
      renderer.dispose()
      // 浏览器同时只给十来个上下文，和驾驶画面一样主动交还
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
  return api
}
