import { Frustum, Matrix4, PerspectiveCamera, Sphere, type InstancedBufferGeometry, type InstancedMesh, type Mesh, type Object3D, type Scene } from 'three'
import { trainOf } from '../../src/line/metro-fleet.ts'
import { roamLooks } from '../../src/app/atlas-stops.ts'
import { eyeOf } from '../../src/world/camera.ts'
import type { Outdoors, OutdoorShot } from '../../src/world/city-view.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { berthOf, createRoutePath } from '../../src/world/exterior-path.ts'
import type { Section } from '../../src/world/frame.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { CHASE_AT, createZoomRig, cutOf, zoomFor } from '../../src/world/zoom.ts'

// 几个固定的看点：同一套镜头，单元测试里数三角形，浏览器里逐像素对画面。

export const WIDTH = 1920, HEIGHT = 981
export interface SightView { readonly route: string; readonly station: string; readonly byM: number; readonly value: number; readonly isCab: boolean }
const LINE_1 = '1-xinzhuang-to-fujin-road', LINE_2 = '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', LINE_3 = '3-shanghai-south-railway-station-to-north-jiangyang-road'
export const VIEWS: Readonly<Record<string, SightView>> = {
  '跟车，徐家汇': { route: LINE_1, station: '1/xujiahui', byM: 0, value: CHASE_AT, isCab: false },
  '跟车，出站 300 米': { route: LINE_1, station: '1/xujiahui', byM: 300, value: CHASE_AT, isCab: false },
  '驾驶室，3 号线高架': { route: LINE_3, station: '3/zhongshan-park', byM: 800, value: 0, isCab: true },
  '驾驶室，5 号线过江': { route: '5-xinzhuang-to-fengxian-xincheng', station: '5/jiangchuan-road', byM: 800, value: 0, isCab: true },
  '驾驶室，14 号线地下': { route: '14-fengbang-to-guiqiao-road', station: '14/jingan-temple', byM: 1200, value: 0, isCab: true },
  '跟车，弯道': { route: LINE_1, station: '1/hengshan-road', byM: 700, value: CHASE_AT, isCab: false },
  '跟车，4 号线拐弯': { route: '4-inner', station: '4/nanpu-bridge', byM: 200, value: CHASE_AT, isCab: false },
  '跟车，人民广场': { route: LINE_2, station: '2/peoples-square', byM: 0, value: CHASE_AT, isCab: true },
  '街区，3 号线': { route: LINE_3, station: '3/zhongshan-park', byM: 800, value: zoomFor(900), isCab: true },
  '片区，5 公里高': { route: LINE_3, station: '3/zhongshan-park', byM: 800, value: zoomFor(5000), isCab: false },
  全城: { route: LINE_1, station: '1/xujiahui', byM: 0, value: 1, isCab: false },
}

export interface Placed { readonly camera: PerspectiveCamera; readonly origin: Section; readonly shot: OutdoorShot }
/** 把车放好、镜头摆好。moreM 是再往前开多少米 */
export function place(outdoors: Outdoors, { route: id, station, byM, value, isCab }: SightView, moreM = 0, yawRad = 0): Placed {
  const { routes, heights } = outdoors, route = routes.route(id), along = heights.along(id), berth = berthOf(trainOf(id).shape), m = route.stop(station).m + byM + moreM
  const path = createRoutePath(route, along, berth), rig = createZoomRig(), where = zoomSceneOf(path, m, eyeOf(path.frame, m))
  rig.jump(value)
  rig.advance(0, where)
  const pose = rig.pose(where), origin = path.frame.at(m), camera = new PerspectiveCamera(pose.fovDeg, WIDTH / HEIGHT, pose.near, pose.far)
  camera.position.set(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z)
  camera.rotation.set(pose.pitch, -pose.yaw - yawRad, -pose.roll, 'YXZ')
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return { camera, origin, shot: { pose, value, frontM: m, doorProgress: 0, trainShown: cutOf(value).train, hasTunnel: false, isCab: isCab && value === 0, heightPx: HEIGHT, timeS: 12 + moreM / 20 } }
}
/** 换到这条交路 */
export function takeRoute(outdoors: Outdoors, { route: id }: SightView): void {
  const { routes, heights } = outdoors, route = routes.route(id), along = heights.along(id), { shape } = trainOf(id)
  outdoors.setPath({ ...createRoutePath(route, along, berthOf(shape), designStops(route, routes.route(route.info.opposite), along, roamLooks(route.info))), carries: outdoors.city.bridge.carries }, undefined, shape)
}

/** 照 three 的规矩数这一帧要画几次、几个三角形 */
export function countDraws(scene: Scene, camera: PerspectiveCamera): { calls: number; triangles: number } {
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)), ball = new Sphere(), sum = { calls: 0, triangles: 0 }
  scene.updateMatrixWorld()
  const visit = (node: Object3D): void => {
    if (!node.visible) return
    for (const child of node.children) visit(child)
    const mesh = node as Mesh
    if (!mesh.isMesh || !mesh.layers.test(camera.layers)) return
    const { geometry } = mesh, many = mesh as InstancedMesh
    if (mesh.frustumCulled) {
      if (many.isInstancedMesh ? !many.boundingSphere : !geometry.boundingSphere) (many.isInstancedMesh ? many : geometry).computeBoundingSphere()
      const own = many.isInstancedMesh ? many.boundingSphere : geometry.boundingSphere
      if (own && !frustum.intersectsSphere(ball.copy(own).applyMatrix4(mesh.matrixWorld))) return
    }
    const corners = Math.min(geometry.drawRange.count, geometry.index?.count ?? geometry.getAttribute('position').count), copies = many.isInstancedMesh ? many.count : 'instanceCount' in geometry ? (geometry as InstancedBufferGeometry).instanceCount : 1
    if (corners * copies === 0) return
    sum.calls++
    sum.triangles += corners / 3 * copies
  }
  visit(scene)
  return sum
}
