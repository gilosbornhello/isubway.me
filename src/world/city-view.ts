import { Mesh, Scene, type PerspectiveCamera, type WebGLRenderer } from 'three'
import type { DoorSide } from '../line/metro-doors.ts'
import { interchangesNow } from '../line/metro-transfers.ts'
import { createShanghaiRoutes, type ShanghaiRoutes } from '../line/shanghai-route.ts'
import { createCity, type City, type CityData } from './city.ts'
import type { ScreenBox } from './city-frame.ts'
import { createTrackHeights, type TrackHeights } from './city-heights.ts'
import { solidMaterial } from './city-material.ts'
import { chooseLabels, type LabelSpot, type PlacedLabel, type Spot } from './city-labels.ts'
import { createNetworkLines, type NetworkLines } from './city-lines.ts'
import { sightOf } from './city-sight.ts'
import { MAIN_FROM_M } from './city-spots.ts'
import { createExterior, slotAlong, type BoardText, type Exterior, type ExteriorPath, type ExteriorShape, type OtherTrain, type Passing } from './exterior.ts'
import type { Section } from './frame.ts'
import type { MetroVisit } from './metro-crowd.ts'
import { endsGeometry, railEnds, type RailEnd } from './rail-ends.ts'
import { createRideLight, type RideLight } from './ride-light.ts'
import { distanceAt, mix, smooth, type CameraPose, type ZoomScene } from './zoom.ts'

// 车外的全部画面：城市、线路图、整列车和它周围的线路。驾驶和全网漫游共用。

/** 看全网时大致对准这里，在市区以南。真正的取景按界面占的地方算，见 city-frame.ts */
export const WHOLE = { x: 3500, z: 9000 } as const
/** 远到这里，地面合上，改看线路图 */
const SLOT_M = { fromM: 900, toM: 1800 } as const
const LINES_M = { fromM: 650, toM: 1600 } as const
const TUNNEL_LID = { shutM: 6.2, openM: 1.05 } as const
/** 离本线哪座站都超过这么远的轨道尽头不画 */
const ENDS_SEEN_M = 2000
/** 整列车拉到这么远以后只剩几个像素，不再画 */
const TRAIN_SEEN_M = 4500
/** 没有指定列车时按这么长 */
const TRAIN_M = 188
/** 高架路盖在列车上方时揭开：从车头前方到车尾后一点，轨面以上这么高算上方 */
const coverAtM = (lengthM: number) => [70, -lengthM / 2, -lengthM - 12] as const, TRAIN_CLEAR_M = 4.5
/** 列车前、中、后三点，和它上方从多高揭起 */
export function sectionPoints({ frame, groundY, berth }: ExteriorPath, frontM: number): { readonly points: readonly [Section, Section, Section]; readonly aboveM: number } {
  const [ahead, middle, tail] = coverAtM(berth?.lengthM ?? TRAIN_M), points = [frame.at(frontM + ahead), frame.at(frontM + middle), frame.at(frontM + tail)] as const
  return { points, aboveM: Math.max(...points.map(({ y }) => y)) - groundY + TRAIN_CLEAR_M }
}
/** 看全城时最多标几处，含磁浮线 */
const MOST_MAIN = 13

/** 地面揭开多少，0 至 1 */
export const slotOpenAt = (value: number): number => smooth(0.01, 0.1, value) * (1 - smooth(SLOT_M.fromM, SLOT_M.toM, distanceAt(value)))
/** 隧道从轨面以上多高切开。站厅另有剖口，见 zoom.ts 的 cutOf */
export const tunnelLidAt = (value: number): number => mix(TUNNEL_LID.shutM, TUNNEL_LID.openM, smooth(0.01, 0.14, value))
export const linesAt = (value: number): number => smooth(LINES_M.fromM, LINES_M.toM, distanceAt(value))

/** 缩放镜头要知道的：车在哪里、路面多高 */
export function zoomSceneOf({ frame, groundY, berth, hood }: ExteriorPath, frontM: number, eye: ZoomScene['eye'], whole: ZoomScene['whole'] = WHOLE): ZoomScene {
  const train = frame.at(frontM), middle = frame.at(frontM - (berth?.lengthM ?? TRAIN_M) / 2)
  return { eye, heading: train.heading, train, middle, groundY, whole, isBuried: train.y < groundY - 3, ...(hood && { isHooded: frontM >= hood.fromM && frontM <= hood.toM }) }
}

export interface OutdoorShot {
  readonly pose: CameraPose
  readonly value: number
  readonly frontM: number
  readonly doorProgress: number
  /** 见 ExteriorMoment.doorSide */
  readonly doorSide?: DoorSide | null
  /** 0 至 1，整列车从下往上画出多少 */
  readonly trainShown: number
  /** 隧道和站厅由驾驶画面画，这里只留土 */
  readonly hasTunnel: boolean
  /** 全网驾驶坐在驾驶室里：前方画得更远 */
  readonly isCab?: boolean
  readonly heightPx: number
  /** 游戏时间，街上的车和站台上的人跟着它走 */
  readonly timeS?: number
  /** 见 ExteriorMoment.visits */
  readonly visits?: readonly MetroVisit[]
  /** 见 ExteriorMoment.speedMs */
  readonly speedMs?: number
  /** 见 CityView.workMs */
  readonly workMs?: number
  /** 见 ExteriorMoment.others */
  readonly others?: readonly OtherTrain[]
}
/** 驾驶室里眼睛低过路面这么多，就在洞里了，地面的街不画 */
const BURIED_EYE_M = 3.5
export interface Outdoors {
  readonly scene: Scene
  readonly city: City
  readonly routes: ShanghaiRoutes
  readonly heights: TrackHeights
  /** 沿线的灯。驾驶台受光也看它 */
  readonly light: RideLight
  /** 搭好之前为 null */
  readonly lines: NetworkLines | null
  readonly isReady: boolean
  readonly progress: number
  build(budgetMs: number): boolean
  /** 换一条线路或一列车。旧的近景释放掉。不给 train 就用原来那列。keepsOld：旧的先摘下，等新的画过一次再放。两份用同样的着色器，先放掉就得重编 */
  setPath(path: ExteriorPath, boards?: readonly BoardText[], train?: ExteriorShape, keepsOld?: boolean): void
  /** 镜头还远，近景没在画的时候，先照坐在驾驶室里的样子摆好 frontM 处的线路、站牌和车。已经在画就不动它 */
  foresee(frontM: number, origin: Section): Generator<void>
  /** 和 render 一样，只是不画，分成几步。到了要画的那一帧就没有多少要做 */
  prepare(camera: PerspectiveCamera, origin: Section, shot: OutdoorShot): Generator<void>
  /** camera 已按 shot.pose 摆好，坐标相对 origin。给了 paint 就由它决定什么时候画城市，这时灯和景已经摆好 */
  render(renderer: WebGLRenderer, camera: PerspectiveCamera, origin: Section, shot: OutdoorShot, paint?: (city: () => void) => void): void
  /** 最近一次 render 时正在和谁错车 */
  passing(): Passing | null
  /** 城市坐标（路面高 0）的地点，标在画面哪里。在 render 之后调用。blocked 是界面占住的地方 */
  label(spots: readonly LabelSpot[], camera: PerspectiveCamera, widthPx: number, heightPx: number, most: number, blocked: readonly ScreenBox[]): PlacedLabel[]
  dispose(): void
}

export function createOutdoors({ data, vehicle }: { readonly data: CityData; readonly vehicle: ExteriorShape }): Outdoors {
  const { network } = data, scene = new Scene(), city = createCity(data), routes = createShanghaiRoutes(network, interchangesNow()), light = createRideLight()
  let heights: TrackHeights | null = null, lines: NetworkLines | null = null, near: { readonly path: ExteriorPath; readonly exterior: Exterior } | null = null, leaving: Exterior | null = null
  let isDisposed = false, shownFromM = 0, at: Pick<Section, 'x' | 'y' | 'z'> = { x: 0, y: 0, z: 0 }
  const heightsNow = () => (heights ??= city.heights ?? createTrackHeights(network, data.rise))
  scene.add(city.group)
  /** 轨道的尽头。正在开的那条线自己画到头，它的不画 */
  let ends: readonly RailEnd[] | null = null, endMesh: Mesh | null = null
  const endPaint = solidMaterial(city.uniforms)
  function showEnds({ frame, lapM, stopsM }: ExteriorPath): void {
    ends ??= railEnds(network, heightsNow())
    const start = lapM === undefined ? frame.at(0) : null, near = start && network.routes.find(({ id }) => { const { x, z } = routes.route(id).poseAt(0); return Math.hypot(x - start.x, z - start.z) < 1 })
    const stops = stopsM.map((m) => frame.at(m))
    if (!endMesh) { endMesh = new Mesh(endsGeometry([]), endPaint); city.group.add(endMesh) }
    endMesh.geometry.dispose()
    endMesh.geometry = endsGeometry(ends.filter(({ x, z, line }) => line !== near?.line && stops.some((stop) => Math.hypot(stop.x - x, stop.z - z) < ENDS_SEEN_M)))
  }

  /** 画之前要摆的，一样一停 */
  function* parts(camera: PerspectiveCamera, origin: Section, { pose, value, frontM, doorProgress, doorSide = null, trainShown, hasTunnel, isCab = false, heightPx, timeS = 0, visits = [], speedMs = 0, others = [], workMs }: OutdoorShot): Generator<void> {
    const groundY = near?.path.groundY ?? 0, distanceM = distanceAt(value), open = slotOpenAt(value)
    shownFromM = distanceM
    at = { x: -origin.x, y: groundY - origin.y, z: -origin.z }
    for (const group of [city.group, lines?.group]) {
      group?.position.set(at.x, at.y, at.z)
      group?.updateMatrixWorld()
    }
    // 剖开哪一截要先定：街上的车和人照它收掉，晚设就总差一帧，停下以后还会再变一次
    if (near) {
      const { points, aboveM } = sectionPoints(near.path, frontM)
      city.setCover(open > 0 ? points : null, aboveM, open, distanceM)
    }
    yield* city.prepare({ focus: { ...pose.focus, y: 0 }, eye: { x: pose.x, y: pose.y - groundY, z: pose.z }, distanceM, pxPerRad: heightPx / 2 / Math.tan(pose.fovDeg * Math.PI / 360), timeS, isBuried: isCab && pose.y < groundY - BURIED_EYE_M, sight: sightOf(camera, at), ...(workMs !== undefined && { workMs }) })
    yield
    if (endMesh) endMesh.visible = distanceM < TRAIN_SEEN_M
    lines?.setPresence(linesAt(value), pose.y - groundY)
    if (near) {
      const { path, exterior } = near, { fromM, toM } = exterior.rangeOf(frontM, isCab)
      exterior.group.visible = distanceM < TRAIN_SEEN_M
      if (exterior.group.visible) exterior.update({ frontM, doorProgress, doorSide, origin, grown: trainShown, lidM: tunnelLidAt(value), isAlone: !hasTunnel, isCab, timeS, visits, awayM: distanceM, speedMs, others })
      // 驾驶室里剖面合着，只有引道上的路面让开
      // 路堑常开的城，不揭剖面时近景那一段槽也照样让出地面，全城那一份在这里让给它
      city.setSlot(open > 0 || isCab || (city.keepsCutsOpen && exterior.group.visible) ? slotAlong(path, fromM, toM, open) : [], 1)
    }
  }

  return {
    scene, city, routes, light,
    get heights() { return heightsNow() },
    get lines() { return lines },
    get isReady() { return lines !== null },
    get progress() { return lines ? 1 : city.progress * 0.95 },
    build(budgetMs) {
      if (lines || isDisposed) return true
      if (!city.build(budgetMs)) return false
      // 线路图和轨道高低各占一步
      if (!heights) { heightsNow(); return false }
      lines = createNetworkLines({ network, routes, heights, uniforms: city.uniforms })
      scene.add(lines.group)
      return true
    },
    setPath(path, boards, train = vehicle, keepsOld = false) {
      if (isDisposed || near?.path === path) return
      leaving?.dispose()
      near?.exterior.group.removeFromParent()
      if (!keepsOld) near?.exterior.dispose()
      leaving = keepsOld ? near?.exterior ?? null : null
      near = { path, exterior: createExterior({ path, vehicle: train, uniforms: city.uniforms, light, ...(boards && { boards }) }) }
      near.exterior.group.visible = false // 画之前由 parts 决定
      scene.add(near.exterior.group)
      showEnds(path)
    },
    * foresee(frontM, origin) {
      if (near && !near.exterior.group.visible) yield* near.exterior.prepare({ frontM, doorProgress: 0, origin, grown: 1, lidM: tunnelLidAt(0), isAlone: true, isCab: true })
    },
    prepare: parts,
    render(renderer, camera, origin, shot, paint = (city) => city()) {
      if (isDisposed) return
      for (const _ of parts(camera, origin, shot));
      paint(() => renderer.render(scene, camera))
      leaving?.dispose()
      leaving = null
    },
    passing: () => near?.exterior.passing() ?? null,
    label(spots, camera, widthPx, heightPx, most, blocked) {
      const shift = <T extends Spot>(spot: T): T => ({ ...spot, x: spot.x + at.x, y: spot.y + at.y, z: spot.z + at.z })
      const isWhole = shownFromM > MAIN_FROM_M
      return chooseLabels(spots.map(shift), camera, widthPx, heightPx, isWhole ? Math.min(most, MOST_MAIN) : most, isWhole ? lines?.samples.map(shift) : [], blocked)
    },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      leaving?.dispose()
      near?.exterior.dispose()
      endMesh?.geometry.dispose()
      endPaint.dispose()
      lines?.dispose()
      city.dispose()
      scene.clear()
    },
  }
}
