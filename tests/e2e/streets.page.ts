import { Mesh, ShaderMaterial } from 'three'
import network from '../../data/shanghai/network.json'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 沿途街景的测试页：把一列车放在任意交路的任意里程，从驾驶室、车外或街区高度看。不经过驾驶。

export interface StreetLook { readonly route: string; /** 站在哪一站，再往前多少米 */ readonly station: string; readonly byM: number; /** 0 是驾驶室，其余是镜头离车多远 */ readonly distanceM: number; readonly timeS: number; readonly turnRad?: number; readonly riseRad?: number }
let scene: AtlasScene | null = null
const current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }

export async function open(width: number, height: number): Promise<{ readonly totalMs: number; readonly longestMs: number }> {
  const vehicle = toVehicleData(await loadVehicle(rawVehicle))
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  scene = createAtlasScene({ data: { network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor }, vehicle, boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  const startMs = performance.now()
  let longestMs = 0
  for (let isDone = false; !isDone;) { const fromMs = performance.now(); isDone = scene.build(0); longestMs = Math.max(longestMs, performance.now() - fromMs) }
  return { totalMs: performance.now() - startMs, longestMs }
}
export interface Seen { readonly png: string; readonly cars: number; readonly props: number; readonly blocks: number; readonly trees: number; readonly structure: string; readonly drawMs: number }
export function look({ route: id, station, byM, distanceM, timeS, turnRad = 0, riseRad = 0 }: StreetLook): Seen {
  const own = current(), route = own.outdoors.routes.route(id), fleet = fleetOf(id), m = route.stop(station).m + byM, rig = createZoomRig()
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined))
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  rig.advance(0, own.whereAt(m))
  rig.orbit(turnRad, riseRad)
  const isCab = distanceM === 0, reading = { speedKmh: 60, limitKmh: 80, handle: 0, lamps: {}, next: '', ready: null, pressed: [], timeS, isSteady: true, isVirtual: false, choosesSide: false }
  // 没有驾驶台，只借用「坐在车里」的画法
  const drive = isCab ? { doorProgress: 0, doorSide: null, gaze: { yaw: 0, pitch: 0 }, reading: reading as never } : undefined
  const draw = () => own.render(m, rig.pose(own.whereAt(m)), rig.value, drive, timeS), startMs = performance.now()
  draw()
  const drawMs = performance.now() - startMs
  // 远处的街分几帧摆，等摆完再看
  for (let i = 0; i < 3000 && !own.outdoors.city.streets()?.isSettled; i++) draw()
  draw()
  const count = own.outdoors.city.streets()?.count() ?? { cars: 0, props: 0, blocks: 0, trees: 0 }
  return { png: own.canvas.toDataURL('image/png'), ...count, structure: route.poseAt(route.loop ? m : Math.min(route.lengthM, m)).structure, drawMs }
}
/** 贴地的各层里，最后画的是第几；写深度的东西里，最先画的是第几。前者要小，路才不会被地面盖住 */
export function layers(): { readonly lastFlat: number; readonly firstSolid: number } {
  let lastFlat = -Infinity, firstSolid = Infinity
  current().outdoors.city.group.traverse((node) => {
    if (!(node instanceof Mesh) || !(node.material instanceof ShaderMaterial)) return
    if (node.material.depthWrite) firstSolid = Math.min(firstSolid, node.renderOrder)
    else if (node.renderOrder < 0) lastFlat = Math.max(lastFlat, node.renderOrder)
  })
  return { lastFlat, firstSolid }
}
/** 拆掉以后还留着几个画布 */
export function close(): number {
  current().dispose()
  scene = null
  return document.querySelectorAll('canvas').length
}
