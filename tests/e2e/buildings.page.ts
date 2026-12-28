import { PerspectiveCamera, type WebGLRenderer } from 'three'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { loadCityData } from '../../src/app/city-load.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import type { CityData } from '../../src/world/city.ts'
import type { BuildingCount } from '../../src/world/building-herd.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 楼的测试页：带真实街道数据，把车放在任意里程，或者把镜头直接放到街上某一处。

export interface HomeLook {
  readonly route: string; readonly station: string; readonly byM: number
  /** 0 是驾驶室，其余是镜头离车多远 */ readonly distanceM: number; readonly turnRad?: number; readonly riseRad?: number; readonly night?: number
  /** 不跟车：从车旁边多少米、多高，往哪边看。右为正 */ readonly free?: { readonly asideM: number; readonly highM: number; readonly aheadM: number; readonly yawDeg: number; readonly pitchDeg: number }
  /** 站在街上某一点往另一点看，网络坐标 */ readonly spot?: { readonly from: readonly [x: number, z: number]; readonly to: readonly [x: number, z: number]; readonly highM: number; readonly pitchDeg: number }
}
let scene: AtlasScene | null = null, data: CityData | null = null, screen: WebGLRenderer | null = null
/** 城市这一帧围着哪里摆。跟车时是镜头盯着的地方，不是站台那一点 */
let focus: { readonly x: number; readonly z: number } = { x: 0, z: 0 }
const current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }

export async function open(width: number, height: number, isReal = true): Promise<number> {
  const own = await loadCityData()
  data = isReal ? own : { ...own, streets: null }
  scene = createAtlasScene({ data, vehicle: toVehicleData(await loadVehicle(rawVehicle)), boardOf: (_, station) => ({ title: own.network.stations.find(({ id }) => id === station)?.name.zh ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  const { outdoors } = scene, draw = outdoors.render.bind(outdoors)
  outdoors.render = (renderer, ...rest) => { screen = renderer; draw(renderer, ...rest) } // 记下画布，自己摆镜头时用
  // 正常画走 prepare，自己摆镜头时走 update
  const { city } = outdoors, update = city.update.bind(city), prepare = city.prepare.bind(city)
  city.update = (view) => { focus = view.focus; update(view) }
  city.prepare = (view) => { focus = view.focus; return prepare(view) }
  let longestMs = 0
  for (let isDone = false; !isDone;) { const fromMs = performance.now(); isDone = scene.build(0); longestMs = Math.max(longestMs, performance.now() - fromMs) }
  return longestMs
}
export interface HomeSeen { readonly png: string; /** 连画两帧一模一样 */ readonly isSteady: boolean; readonly calls: number; readonly triangles: number; readonly own: { readonly calls: number; readonly triangles: number; /** 各层各多少 */ readonly each: Readonly<Record<string, number>> }; readonly near: BuildingCount; readonly partScale: number; readonly tiles: number; readonly drawMs: number }
/** 街、绿化和真楼各自分帧摆，连着几帧都没事做才算摆完。读格子要让出去才读得完 */
async function settle(draw: () => void): Promise<void> {
  const { city } = current().outdoors
  draw()
  await data?.streets?.want(focus.x, focus.z, 1400) // 城市要的就是这一圈，先读齐再数
  for (let i = 0, calm = 0; calm < 5; i++) {
    if (i > 3000) throw new Error('等了 3000 帧还没摆完')
    draw()
    if (i % 5 === 0) await new Promise((done) => { setTimeout(done) })
    calm = city.streets()?.isSettled && city.greens()?.isSettled && city.realTiles() >= (data?.streets?.near(focus.x, focus.z, 1400).length ?? 0) ? calm + 1 : 0
  }
}
export async function look({ route: id, station, byM, distanceM, turnRad = 0, riseRad = 0, night = 0, free, spot }: HomeLook): Promise<HomeSeen> {
  const own = current(), { outdoors } = own, route = outdoors.routes.route(id), fleet = fleetOf(id), m = route.stop(station).m + byM, rig = createZoomRig(), at = route.poseAt(m), { city } = outdoors
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined))
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  rig.advance(0, own.whereAt(m))
  rig.orbit(turnRad, riseRad)
  city.uniforms.night.value = night
  await data?.streets?.want(at.x, at.z, 1400)
  const reading = { speedKmh: 60, limitKmh: 80, handle: 0, lamps: {}, next: '', ready: null, pressed: [], timeS: 0, isSteady: true, isVirtual: false, choosesSide: false }
  // 没有驾驶台，只借用「坐在车里」的画法
  const drive = distanceM === 0 ? { doorProgress: 0, doorSide: null, gaze: { yaw: 0, pitch: 0 }, reading: reading as never } : undefined
  const draw = () => own.render(m, rig.pose(own.whereAt(m)), rig.value, drive, 0)
  await settle(draw)
  let longest = 0
  for (let i = 0; i < 20; i++) { const fromMs = performance.now(); draw(); longest += (performance.now() - fromMs) / 20 }
  let eye = { x: at.x, z: at.z }, again = draw
  if (free || spot) {
    // 直接用城市那一层，看清楼本身
    const { heading } = own.whereAt(m), c = Math.cos(heading), s = Math.sin(heading), yaw = free ? heading + free.yawDeg * Math.PI / 180 : spot ? Math.atan2(spot.to[0] - spot.from[0], spot.from[1] - spot.to[1]) : 0, { highM, pitchDeg } = free ?? spot ?? { highM: 0, pitchDeg: 0 }, camera = new PerspectiveCamera(50, own.canvas.width / own.canvas.height, 0.3, 9000)
    if (spot) eye = { x: spot.from[0], z: spot.from[1] }
    if (free) eye = { x: at.x + c * free.asideM + s * free.aheadM, z: at.z + s * free.asideM - c * free.aheadM }
    city.group.position.set(0, 0, 0)
    city.setSlot([], 0)
    city.setCover(null)
    camera.position.set(eye.x, highM, eye.z)
    camera.rotation.set(pitchDeg * Math.PI / 180, -yaw, 0, 'YXZ')
    city.group.updateMatrixWorld()
    const { sightOf } = await import('../../src/world/city-sight.ts')
    again = () => { city.update({ focus: { x: eye.x + Math.sin(yaw) * 2, z: eye.z - Math.cos(yaw) * 2, y: 1000 }, /* 视线往天上去，楼不必为它压低 */ eye: camera.position, distanceM: 60, pxPerRad: own.canvas.height / 2 / Math.tan(Math.PI * 25 / 180), sight: sightOf(camera, { x: 0, y: 0, z: 0 }) }); screen?.setRenderTarget(null); screen?.render(outdoors.scene, camera) }
    // 焦点换了，要按新的位置再读一遍、再备一遍
    await data?.streets?.want(eye.x, eye.z, 1400)
    await settle(again)
  }
  again() // 等的时候让出去过，画布可能已经清空，拍之前当场再画一帧
  const png = own.canvas.toDataURL('image/png')
  again()
  const isSteady = own.canvas.toDataURL('image/png') === png, { calls = 0, triangles = 0 } = screen?.info.render ?? {}
  let ownCalls = 0, ownTriangles = 0
  const each: Record<string, number> = {}
  city.buildings.meshes.forEach((mesh) => { if (!mesh.visible) return; const own = (mesh.geometry.index?.count ?? 0) / 3 * (mesh.geometry as unknown as { instanceCount: number }).instanceCount; ownCalls++; ownTriangles += own; each[mesh.name] = own })
  return { png, isSteady, calls, triangles, own: { calls: ownCalls, triangles: ownTriangles, each }, near: city.buildings.count(eye, 100), partScale: city.buildings.partScale, tiles: data?.streets?.near(at.x, at.z, 1200).length ?? 0, drawMs: longest }
}
export function close(): void { current().dispose(); scene = null }
