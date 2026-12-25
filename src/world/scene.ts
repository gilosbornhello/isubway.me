import { AgXToneMapping, Color, DoubleSide, Euler, Fog, Group, Matrix4, MeshBasicMaterial, NoToneMapping, PCFShadowMap, PerspectiveCamera, Plane, Scene, Vector3, WebGLRenderer, type Object3D } from 'three'
import type { SimEvent } from '../core/index.ts'
import type { VehicleData } from '../line/load.ts'
import type { Line } from '../line/schema.ts'
import { createCab, IDLE_READING, renderCab, type Cab, type CabKey, type CabReading, type CabWords, type ScreenBox } from './cab.ts'
import { eyeOf, FRONT_GAZE, placeCamera, type Gaze, type View } from './camera.ts'
import { createCrowd, visitsOf, type Crowd } from './crowd.ts'
import { createQuadMesh, createTrackFrame, originMAt, overlap, type Quad, type Range, type Section, type TrackFrame } from './frame.ts'
import { createHeadlight, createLightField, createPlatformLamp, type LightField } from './lights.ts'
import { createGradeUniforms, createStationMaterials, createTunnelMaterials, type GradeUniforms } from './materials.ts'
import { createPace, createPost, GRADE, pixelRatioFor, tierOf, TIERS, type QualityChoice, type Tier } from './quality.ts'
import { createSigns, createStationSegment, createTrain, drawStation, hallsOf, paintSigns, placeSign, planStations, signCells, type Hall } from './station.ts'
import { drawTrack } from './track-mesh.ts'
import { createTunnelSegment, drawTunnel } from './tunnel.ts'
import { mix, smooth, ZOOM, type CameraPose, type Cut } from './zoom.ts'

// 场景：分段回收、原点平移、镜头和释放只有一套，外观分正式和灰盒两种。
// 画面完全由车头里程决定，不记历史，所以重开就是换个里程再画。

const SEGMENT_M = 60
const BEHIND_M = 60
/** 窗口 windowM 长时，最多压到这么多段 */
const slotsFor = (windowM: number): number => Math.ceil(windowM / SEGMENT_M) + 1
/** 按看得最远的那一档建，近的那档空着几段 */
const SLOTS = slotsFor(TIERS.high.aheadM + BEHIND_M)
/** 左侧视角回头看，同样长的窗口往后挪，盖住整列车和整个站台 */
const LEFT_BEHIND_M = 240
const FLAT_QUADS_PER_SEGMENT = 1500

interface Reach { readonly behindM: number; readonly aheadM: number }
/** farM 是这一档往前看得多远 */
const windowOf = (view: View, farM: number): Reach =>
  view === 'left' ? { behindM: LEFT_BEHIND_M, aheadM: farM + BEHIND_M - LEFT_BEHIND_M } : { behindM: BEHIND_M, aheadM: farM }

/** 除里程以外，画面还取决于这些。全部由调用方从快照和事件里取来，场景自己不计时 */
export interface Moment {
  /** 仿真时刻，插值后的 */
  readonly timeS: number
  /** 车门开度，0 关严、1 全开，插值后的 */
  readonly doorProgress: number
  /** 这一趟有效的全部事件，重开作废的已去掉 */
  readonly events: readonly SimEvent[]
  readonly gaze: Gaze
  /** 驾驶台上的读数。选了驾驶台才用得到 */
  readonly cab?: CabReading
  /** 镜头拉到车外。不给就是坐在车里，画法与没有这一项时完全相同 */
  readonly outside?: OutsideView
}
/** 车外的镜头。城市由调用方画，这里只把隧道剖开叠上去，共用一块画布和深度 */
export interface OutsideView {
  /** 缩放到哪里，0 是驾驶室 */
  readonly value: number
  /** 线路坐标 */
  readonly pose: CameraPose
  readonly cut: Cut
  /** 隧道本身从轨面以上多高切开 */
  readonly tunnelLidM: number
  /** 远了就不画隧道和站厅 */
  readonly hasTunnel: boolean
  /** 先画城市，清屏也归它 */
  draw(renderer: WebGLRenderer, camera: PerspectiveCamera, origin: Section): void
}
/** 揭开顶盖以后按左侧视角的窗口画，盖住整列车；没揭开时还是前视的窗口 */
const sideOf = ({ gaze: { view }, outside }: Moment): View => (outside && outside.value >= ZOOM.opened ? 'left' : view)
const NO_MOMENT: Moment = { timeS: 0, doorProgress: 0, events: [], gaze: FRONT_GAZE }

export interface WorldScene {
  /** 由调用方放进页面 */
  readonly canvas: HTMLCanvasElement
  readonly renderer: WebGLRenderer
  readonly scene: Scene
  readonly camera: PerspectiveCamera
  /** frontM 是插值后的车头里程，可以任意跳；超出线路两端按端点画。不给 moment 就是门关着、往前看 */
  render(frontM: number, moment?: Moment): void
  /** 车头停在这里时，左边是不是站台。隧道里看左侧，镜头会贴进管片 */
  hasPlatformAt(frontM: number): boolean
  /** 最近一次画出来的驾驶台上，各个可点的地方在画面哪里。没画驾驶台时是空的 */
  cabControls(): ReadonlyMap<CabKey, ScreenBox>
  /** CSS 像素。宽或高为 0 时不处理。实际画多少像素还要看画质档 */
  resize(width: number, height: number, devicePixelRatio?: number): void
  /** 换画质档，立刻生效；画布可能清空，调用方要接着画一次。灰盒不分档 */
  setQuality(choice: QualityChoice): void
  /** 减少闪烁：灯扫过时的起伏变弱 */
  setSteady(isSteady: boolean): void
  /** 释放显存并摘下画布，之后不能再用；可重复调用 */
  dispose(): void
}

export interface WorldOptions {
  /** 默认是正式画面 tunnel。graybox 是 T08 的灰盒，留作基准，明确选了才有 */
  readonly look?: 'tunnel' | 'graybox'
  /** 正式界面必须给：有了它才有正式车站、列车和乘客。不给时是 T09 单独的隧道，车站仍是灰盒 */
  readonly vehicle?: VehicleData
  /** 每座站多少人。不给就跟着画质档 */
  readonly crowd?: number
  /** 默认中档 */
  readonly quality?: QualityChoice
  /** 给了就在前视时画驾驶台，words 是台面上印的字。不给就没有，单独测世界画面时用 */
  readonly cab?: { readonly words: CabWords }
}

/** 一段的内容。反复填，不新建显存 */
interface Segment {
  readonly objects: readonly Object3D[]
  /** 顶点相对 origin 存放 */
  fill(range: Range, origin: Section): void
  dispose(): void
}
/** 一种外观：背景、雾、每段画什么，以及各段共用的资源 */
interface Look {
  readonly haze: number
  /** 从多远开始起雾；到可见距离正好全部遮住，新的一段冒出来时看不见 */
  readonly fogFromM: number
  createSegment(): Segment
  /** 不分段的东西：列车和人 */
  readonly objects?: readonly Object3D[]
  /** 每帧绘制之前。reach 是这一帧前后各看多远 */
  follow?(frontM: number, moment: Moment, origin: Section, reach: Reach): void
  setTier?(tier: Tier): void
  /** 隧道和车站的灯，驾驶室也用它 */
  readonly lights?: LightField
  /** 隧道从这个平面以上不画，null 是完整的 */
  open?(lid: Plane | null): void
  /** 各段都释放之后调用 */
  dispose(): void
}
interface Site {
  readonly renderer: WebGLRenderer
  readonly scene: Scene
  readonly frame: TrackFrame
  readonly halls: readonly Hall[]
  /** 右侧标牌的里程，正式隧道要给它们装支架 */
  readonly signMs: readonly number[]
  readonly line: Line
  readonly vehicle: VehicleData | undefined
  /** 指定了人数；没有就跟着画质档 */
  readonly crowd: number | undefined
  readonly grade: GradeUniforms
}

/** 只有色块、不受光的分段 */
function createFlatSegments(draw: (quad: Quad, range: Range) => void): Pick<Look, 'createSegment' | 'dispose'> {
  const material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })
  return {
    createSegment() {
      const { mesh, refill, dispose } = createQuadMesh(FLAT_QUADS_PER_SEGMENT, material)
      return {
        objects: [mesh], dispose,
        fill(range, origin) {
          refill(origin, (quad) => draw(quad, range))
          mesh.visible = mesh.geometry.drawRange.count > 0 // 空的不必占一次绘制
        },
      }
    },
    dispose: () => material.dispose(),
  }
}

function createGraybox({ frame, halls }: Site): Look {
  return {
    haze: 0x10161b, fogFromM: 15,
    ...createFlatSegments((quad, range) => {
      drawTunnel(quad, frame, range, halls)
      drawTrack(quad, frame, range)
      for (const hall of halls) drawStation(quad, frame, range, hall)
    }),
  }
}

/** 反射环境取车头前方这么远处的方向，画面里最显眼的高光在那一带 */
const REFLECTION_AHEAD_M = 25

type StationLook = Pick<Look, 'createSegment' | 'objects' | 'follow' | 'setTier' | 'dispose'>

/** 正式车站连同停靠的列车和乘客 */
function createStationLook({ renderer, line, frame, crowd: fixedTotal, grade }: Site, vehicle: VehicleData): StationLook {
  const plans = planStations(line), cells = signCells(line), materials = createStationMaterials(renderer, paintSigns(cells), grade), stopsM = plans.map(({ stopM }) => stopM)
  const train = createTrain({ frame, vehicle, material: materials.parts }), lamp = createPlatformLamp(), people = new Group()
  let crowd: Crowd | null = null, total = 0
  const [first] = plans
  if (!first) throw new Error('线路上没有车站')
  return {
    createSegment: () => createStationSegment({ frame, plans, cells, materials }),
    objects: [...train.objects, people, ...lamp.objects],
    setTier({ crowd: wanted, hasShadow }) {
      lamp.setOn(hasShadow)
      const next = fixedTotal ?? wanted
      if (crowd && next === total) return
      // 谁走到哪里只由时刻和事件算出，换一批人，上下车的进度不变
      crowd?.dispose()
      people.clear()
      crowd = createCrowd({ frame, plans, doors: train.layout.doors, total: next, materials })
      total = next
      people.add(...crowd.objects)
    },
    follow(frontM, moment, origin, { behindM, aheadM }) {
      const { timeS, doorProgress, events } = moment, view = sideOf(moment)
      const plan = plans.reduce((best, next) => Math.abs(next.stopM - frontM) < Math.abs(best.stopM - frontM) ? next : best, first)
      const isNear = overlap({ fromM: frontM - behindM, toM: frontM + aheadM }, plan) !== null
      const { fromM, toM } = plan.platform, middle = frame.at((fromM + toM) / 2)
      materials.light({ origin: new Vector3(middle.x - origin.x, middle.y - origin.y, middle.z - origin.z), heading: middle.heading, halfLengthM: (toM - fromM) / 2, tint: plan.scheme.tint })
      materials.setTime(timeS)
      // 前视时镜头在车头里，画出车体只会挡住；驾驶台由 T11 做
      // 车外看的整列车另画，见 exterior-train.ts
      const isTrainShown = view === 'left' && !moment.outside
      for (const object of train.objects) object.visible = isTrainShown
      if (isTrainShown) train.place(frontM, doorProgress, origin)
      lamp.place(frame, plan.stopM, origin, isNear)
      people.visible = isNear
      if (isNear) crowd?.place({ plan, visit: visitsOf(events, stopsM).filter(({ station }) => station === plan.index).at(-1) ?? null, timeS, frontM, origin, hasTrain: view === 'left' })
    },
    dispose() {
      train.dispose()
      crowd?.dispose()
      lamp.dispose()
      materials.dispose()
    },
  }
}

function createTunnelLook(site: Site): Look {
  const { renderer, scene, frame, halls, signMs, vehicle, line, grade } = site
  const lights = createLightField({ frame, halls: planStations(line).map(({ fromM, toM, scheme: { tint } }) => ({ fromM, toM, tint })) }), headlight = createHeadlight()
  const materials = createTunnelMaterials(renderer, lights.uniforms, grade)
  const stations: StationLook = vehicle ? createStationLook(site, vehicle) : createFlatSegments((quad, range) => {
    for (const hall of halls) drawStation(quad, frame, range, hall)
  })
  scene.environment = materials.environment
  return {
    haze: 0x070a0b, fogFromM: 15, lights,
    setTier(tier) {
      lights.setCount(tier.lamps)
      stations.setTier?.(tier)
    },
    createSegment() {
      const layers = [createTunnelSegment({ frame, halls, signMs, materials }), stations.createSegment()]
      return {
        objects: layers.flatMap(({ objects }) => objects),
        fill(range, origin) { for (const layer of layers) layer.fill(range, origin) },
        dispose() { for (const layer of layers) layer.dispose() },
      }
    },
    objects: [...headlight.objects, ...stations.objects ?? []],
    follow(frontM, moment, origin, reach) {
      scene.environmentRotation.y = -frame.at(frontM + REFLECTION_AHEAD_M).heading
      lights.update(frontM, origin, reach.behindM)
      headlight.place(frame, frontM, origin)
      stations.follow?.(frontM, moment, origin, reach)
    },
    open(lid) { for (const material of [materials.ring, materials.bed, materials.parts]) material.clippingPlanes = lid && [lid] },
    dispose() {
      scene.environment = null
      stations.dispose()
      materials.dispose()
    },
  }
}

const NO_PLANES: Plane[] = []
/** 深度的前面这一份留给驾驶室，其余给世界 */
const CAB_DEPTH = 0.05
const LOOKS = { tunnel: createTunnelLook, graybox: createGraybox }

interface Slot { readonly group: Group; readonly segment: Segment; index: number | null; origin: Section | null }

export function createWorldScene(line: Line, { look: lookName = 'tunnel', vehicle, crowd, quality = 'medium', cab: cabOptions }: WorldOptions = {}): WorldScene {
  const frame = createTrackFrame(line)
  const halls = hallsOf(line)
  const signs = createSigns(line, { hasNames: !vehicle || lookName === 'graybox' }) // 正式车站自己有站名牌
  const segmentCount = Math.ceil((frame.toM - frame.fromM) / SEGMENT_M)

  /** 灰盒是比较用的基准，不分档，也不加后期，直接画在画布上 */
  const isGraded = lookName !== 'graybox'
  // 正式画面先画在离屏上，抗锯齿在合成时做；画布再多重采样只是白费
  const renderer = new WebGLRenderer({ antialias: !isGraded })
  const canvas = renderer.domElement
  const camera = new PerspectiveCamera()
  const scene = new Scene()
  const signMs = signs.list.filter(({ mesh }) => (mesh.userData as { lateral: number }).lateral > 0).map(({ atM }) => atM)
  const grade = createGradeUniforms(), look: Look = LOOKS[lookName]({ renderer, scene, frame, halls, signMs, line, vehicle, crowd, grade }), fog = new Fog(look.haze, look.fogFromM)
  scene.background = new Color(look.haze)
  scene.fog = fog
  const slots = Array.from({ length: SLOTS }, (): Slot => {
    const segment = look.createSegment(), group = new Group()
    group.add(...segment.objects)
    return { group, segment, index: null, origin: null }
  })
  scene.add(...slots.map(({ group }) => group), ...signs.list.map(({ mesh }) => mesh), ...(look.objects ?? []))
  const cab = cabOptions && createCab(renderer, cabOptions.words, look.lights?.cab)
  const post = isGraded ? createPost(renderer) : null
  // 一帧画好几遍，用量要合在一起数
  const countsByHand = cab !== undefined || post !== null
  if (countsByHand) renderer.info.autoReset = false
  let isCabShown = false
  let isDisposed = false

  let choice = quality, tier = tierOf(quality), size = { width: 0, height: 0, devicePixelRatio: 1 }, ratio = 1
  /** 车里和车外要画的东西差得远，各记各的快慢，去车外一趟回来驾驶室不会变糊 */
  const gl = renderer.getContext(), paces = { inside: createPace(gl), outside: createPace(gl) }
  let pace = paces.inside, lastTimeS: number | null = null, lastView: string | null = null
  const ratioNow = (): number => (isGraded ? pixelRatioFor({ ...size, isSmoother: tier.isSmoother, scale: tier.scale * (choice === 'auto' ? pace.scale : 1) }) : size.devicePixelRatio)

  function applySize(): void {
    if (size.width === 0) return
    ratio = ratioNow()
    renderer.setPixelRatio(ratio)
    renderer.setSize(size.width, size.height)
  }
  function applyTier(): void {
    if (isGraded) {
      renderer.toneMapping = tier.hasPost ? AgXToneMapping : NoToneMapping
      renderer.toneMappingExposure = GRADE.exposure
      grade.glowGain.value = tier.hasPost ? GRADE.glowGain : 1
      grade.tintPower.value = tier.hasPost ? GRADE.tintPower : 1
      renderer.shadowMap.enabled = tier.hasShadow
      renderer.shadowMap.type = PCFShadowMap
      post?.setSamples(tier.isSmoother ? 2 : 0)
    }
    fog.far = tier.aheadM
    look.setTier?.(tier)
    paces.inside.reset()
    paces.outside.reset()
  }
  applyTier()

  let wasLost = false
  canvas.addEventListener('webglcontextlost', () => { wasLost = true })
  const giveBack = (): void => { if (!gl.isContextLost()) renderer.forceContextLoss() }

  const eyeAt = new Matrix4(), eyeTurn = new Euler(0, 0, 0, 'YXZ')
  /** 驾驶室跟着车身走，不跟着转头，所以用正前方的眼睛换算 */
  function lightCab(frontM: number, origin: Section): void {
    const { x, y, z, yaw, pitch, roll } = eyeOf(frame, frontM)
    eyeAt.makeRotationFromEuler(eyeTurn.set(pitch, -yaw, -roll)).setPosition(x - origin.x, y - origin.y, z - origin.z).invert()
    // 眼睛的里程：从车头沿线往后退多远
    const front = frame.at(frontM), aheadM = (x - front.x) * Math.sin(front.heading) - (z - front.z) * Math.cos(front.heading)
    look.lights?.toCab(eyeAt, frontM + aheadM)
  }

  function fill(slot: Slot, index: number): void {
    const fromM = frame.fromM + index * SEGMENT_M
    const range = { fromM, toM: Math.min(fromM + SEGMENT_M, frame.toM) }
    const origin = frame.at(fromM)
    slot.segment.fill(range, origin)
    slot.index = index
    slot.origin = origin
  }

  function render(anyM: number, moment: Moment = NO_MOMENT): void {
    if (isDisposed) return
    const frontM = Math.max(frame.fromM, Math.min(frame.toM, anyM))
    if (Number.isNaN(frontM)) throw new RangeError(`里程 ${anyM} 不是数`)
    if (choice !== 'auto' || !isGraded) { paint(frontM, moment); return }
    // 时刻倒回去就是重开了：新的一趟从原尺寸重新量，不接着上一趟的糊
    if (lastTimeS !== null && moment.timeS < lastTimeS) for (const own of [paces.inside, paces.outside]) own.reset()
    const view = moment.outside ? 'outside' : moment.gaze.view
    pace = moment.outside ? paces.outside : paces.inside
    if (view !== lastView) pace.interrupt()
    lastView = view
    // 时刻没走就是暂停着：不量也不调，停住的画面不会自己变清楚或变糊。停下前那几帧刚量出来的，留到再动时才换
    const isStill = moment.timeS === lastTimeS
    lastTimeS = moment.timeS
    if (!isStill && ratioNow() !== ratio) applySize() // 改尺寸会清空画布，所以赶在画之前
    pace.run(() => paint(frontM, moment), isStill)
  }

  function paint(frontM: number, moment: Moment): void {
    const origin = frame.at(originMAt(frame, frontM)), reach = windowOf(sideOf(moment), tier.aheadM), { behindM, aheadM } = reach, { outside } = moment

    const first = Math.floor((frontM - behindM - frame.fromM) / SEGMENT_M), shown = slotsFor(behindM + aheadM)
    for (let index = first; index < first + SLOTS; index++) {
      const slot = slots[(index + SLOTS) % SLOTS]
      if (!slot) continue
      slot.group.visible = index >= 0 && index < segmentCount && index < first + shown
      if (!slot.group.visible) continue
      if (slot.index !== index) fill(slot, index)
      if (slot.origin) slot.group.position.set(slot.origin.x - origin.x, slot.origin.y - origin.y, slot.origin.z - origin.z)
    }
    for (const sign of signs.list) {
      sign.mesh.visible = sign.atM > frontM - behindM && sign.atM < frontM + aheadM
      if (sign.mesh.visible) placeSign(sign, frame, origin)
    }
    look.follow?.(frontM, moment, origin, reach)
    if (countsByHand) renderer.info.reset()
    post?.begin()
    if (!outside) placeCamera(camera, frame, frontM, origin, moment.gaze)
    // 车外要揭开驾驶室，还按先世界后驾驶室的次序
    if (cab && isGraded && !outside && moment.gaze.view === 'front') renderBehindCab(cab, frontM, moment, origin)
    else {
      if (outside) renderOutside(outside, frontM, origin)
      else renderer.render(scene, camera)
      paintCab(frontM, moment, origin)
    }
    // 车外的城市自己有配色，拉出去的路上把光晕和暗角收掉
    post?.finish(!tier.hasPost ? 0 : outside ? 1 - smooth(0, ZOOM.outside, outside.value) : 1)
  }

  function readyCab(cab: Cab, frontM: number, moment: Moment, origin: Section): void {
    lightCab(frontM, origin)
    cab.update(moment.cab ?? IDLE_READING)
    cab.follow(camera, moment.gaze)
  }

  /**
   * 驾驶台盖住四成画面，底下的隧道不用算。先画驾驶室的实体，深度压在最前面的一小段里；
   * 世界用后面那一段，被挡住的像素一碰就退掉；最后叠上字和玻璃。画出来和先世界后驾驶室一样
   */
  function renderBehindCab(cab: Cab, frontM: number, moment: Moment, origin: Section): void {
    const { background } = scene
    isCabShown = true
    readyCab(cab, frontM, moment, origin)
    renderer.setClearColor(look.haze)
    renderer.clear()
    gl.depthRange(0, CAB_DEPTH)
    cab.renderSolid(renderer)
    gl.depthRange(CAB_DEPTH, 1)
    scene.background = null // 有底色时 three 会自己再清一遍
    renderer.autoClear = false
    renderer.render(scene, camera)
    renderer.autoClear = true
    scene.background = background
    gl.depthRange(0, CAB_DEPTH)
    cab.renderGlass(renderer)
    gl.depthRange(0, 1)
    renderer.setClearColor(0x000000)
  }

  function paintCab(frontM: number, moment: Moment, origin: Section): void {
    const { outside } = moment
    // 只有坐在司机位置往外看时才有驾驶台；镜头到了车外就不画
    isCabShown = cab !== undefined && moment.gaze.view === 'front' && (outside?.cut.cab ?? 1) > 0
    if (!cab || !isCabShown) return
    readyCab(cab, frontM, moment, origin)
    renderCab(cab, renderer, outside?.cut.cab ?? 1)
    if (outside && outside.cut.cab < 0.5) isCabShown = false // 台面收下去一半，就不能再点了
  }

  /** 城市在前，隧道剖开叠在后面。用过的开关全部复原，回到车里时画面才和原来一样 */
  function renderOutside({ value, pose, cut, tunnelLidM, hasTunnel, draw }: OutsideView, frontM: number, origin: Section): void {
    camera.position.set(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z)
    camera.rotation.set(pose.pitch, -pose.yaw, -pose.roll, 'YXZ')
    camera.fov = pose.fovDeg
    camera.near = pose.near
    camera.far = pose.far
    camera.updateProjectionMatrix()
    const { toneMapping } = renderer
    renderer.toneMapping = NoToneMapping // 城市的颜色是照屏幕配好的
    draw(renderer, camera, origin)
    renderer.toneMapping = toneMapping
    if (!hasTunnel) return
    const rail = frame.at(frontM), background = scene.background
    // 剖面跟着坡度走，长长的站台两头才切在同一高度
    const normal = new Vector3(Math.sin(rail.heading) * Math.sin(rail.slope), -Math.cos(rail.slope), -Math.cos(rail.heading) * Math.sin(rail.slope))
    const lidAt = (heightM: number) => new Plane().setFromNormalAndCoplanarPoint(normal, new Vector3(rail.x - origin.x, rail.y - origin.y + heightM, rail.z - origin.z))
    const shut = smooth(0, ZOOM.opened, value), clear = smooth(ZOOM.opened, ZOOM.outside, value)
    fog.near = mix(look.fogFromM, 3000, clear)
    fog.far = mix(mix(tier.aheadM, windowOf('left', tier.aheadM).aheadM, shut), 6000, clear)
    scene.background = null
    renderer.autoClear = false
    renderer.localClippingEnabled = true
    renderer.clippingPlanes = [lidAt(cut.lidM)]
    look.open?.(lidAt(tunnelLidM))
    renderer.render(scene, camera)
    look.open?.(null)
    renderer.clippingPlanes = NO_PLANES
    renderer.localClippingEnabled = false
    renderer.autoClear = true
    scene.background = background
    fog.near = look.fogFromM
    fog.far = tier.aheadM
  }

  return {
    canvas, renderer, scene, camera, render,
    // 镜头和端墙之间至少留半米
    hasPlatformAt: (frontM) => halls.some(({ fromM, toM }) => frontM > fromM + 0.5 && frontM < toM - 0.5),
    cabControls: () => (cab && isCabShown ? cab.controls() : new Map()),
    resize(width, height, devicePixelRatio = 1) {
      if (isDisposed || !(width > 0 && height > 0)) return
      size = { width, height, devicePixelRatio }
      pace.interrupt()
      applySize()
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    },
    setQuality(next) {
      if (isDisposed || !isGraded || next === choice) return
      choice = next
      tier = tierOf(next)
      applyTier()
      applySize()
    },
    setSteady(isSteady) { look.lights?.setSteady(isSteady) },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      // 丢过又还回来的上下文是空的，里面的东西早没了，再一件件去删会报错，先整个交还
      if (wasLost) giveBack()
      for (const { segment } of slots) segment.dispose()
      look.dispose()
      cab?.dispose()
      post?.dispose()
      paces.inside.dispose()
      paces.outside.dispose()
      signs.dispose()
      renderer.dispose()
      // 浏览器同时只给十来个上下文，不主动交还，反复进出会把旧的挤掉
      giveBack()
      canvas.remove()
    },
  }
}
