import { InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three'
import network from '../../data/shanghai/network.json'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { loadStreetTiles } from '../../src/line/street-tiles-load.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import { tintsOf, type Season } from '../../src/world/green-species.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 树、地面和水的测试页：真实街道数据读好、东西都摆完再看，并数这一帧画了多少。

export interface GreenLook { readonly route: string; readonly station: string; readonly byM: number; /** 0 是驾驶室 */ readonly distanceM: number; readonly timeS?: number; readonly turnRad?: number; readonly riseRad?: number; readonly night?: number; readonly cloud?: number; readonly wet?: number; /** 人站在地上看：离线路中线多远（右正），眼高，往右转多少，低头多少 */ readonly stand?: { readonly asideM: number; readonly upM: number; readonly yawRad: number; readonly pitchRad: number }; readonly season?: Season }
export interface GreenSeen { readonly png: string; readonly draws: number; readonly triangles: number; readonly ownDraws: number; readonly ownTriangles: number; readonly trees: number; readonly things: number; readonly pieces: number; readonly longestMs: number }
let scene: AtlasScene | null = null
const current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }
const tally = { draws: 0, triangles: 0 }
/** 直接数交给显卡的绘制，不靠各层自己报 */
function countCalls(): void {
  const gl = WebGL2RenderingContext.prototype, { drawElements, drawElementsInstanced } = gl
  gl.drawElements = function (mode, count, type, offset) { tally.draws++; tally.triangles += count / 3; drawElements.call(this, mode, count, type, offset) }
  gl.drawElementsInstanced = function (mode, count, type, offset, many) { tally.draws++; tally.triangles += count / 3 * many; drawElementsInstanced.call(this, mode, count, type, offset, many) }
}

export async function open(width: number, height: number, hasStreets = true): Promise<{ readonly totalMs: number; readonly longestMs: number }> {
  countCalls()
  const vehicle = toVehicleData(await loadVehicle(rawVehicle)), streets = hasStreets ? await loadStreetTiles() : null
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  scene = createAtlasScene({ data: { network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor, streets }, vehicle, boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  const startMs = performance.now()
  let longestMs = 0
  for (let isDone = false; !isDone;) { const fromMs = performance.now(); isDone = scene.build(0); longestMs = Math.max(longestMs, performance.now() - fromMs) }
  return { totalMs: performance.now() - startMs, longestMs }
}
/** 只归树、地面和水的几层：绿化三次、地块、江河、街区、地面 */
function ownLayers(): { ownDraws: number; ownTriangles: number } {
  let ownDraws = 0, ownTriangles = 0
  current().outdoors.city.group.traverse((node) => {
    if (!(node instanceof Mesh) || !(node.material instanceof ShaderMaterial) || !('grain' in node.material.uniforms) || !node.visible || !node.layers.isEnabled(0)) return
    const { geometry } = node, many = geometry instanceof InstancedBufferGeometry ? geometry.instanceCount : 1, count = Math.min(geometry.index?.count ?? 0, geometry.drawRange.count)
    if (many === 0 || count === 0) return
    ownDraws++
    ownTriangles += count / 3 * many
  })
  return { ownDraws, ownTriangles }
}
export async function look({ route: id, station, byM, distanceM, timeS = 40, turnRad = 0, riseRad = 0, night = 0, cloud = 0, wet = 0, stand, season = 'summer' }: GreenLook): Promise<GreenSeen> {
  const own = current(), route = own.outdoors.routes.route(id), fleet = fleetOf(id), m = route.stop(station).m + byM, rig = createZoomRig(), { uniforms } = own.outdoors.city
  for (const [name, value] of Object.entries({ night, cloud, wet })) { const uniform = uniforms[name]; if (uniform) uniform.value = value }
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined))
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  rig.advance(0, own.whereAt(m))
  rig.orbit(turnRad, riseRad)
  // 没有驾驶台，只借用「坐在车里」的画法
  const drive = distanceM === 0 ? { doorProgress: 0, doorSide: null, gaze: { yaw: 0, pitch: 0 }, reading: { speedKmh: 60, limitKmh: 80, handle: 0, lamps: {}, next: '', ready: null, pressed: [], timeS, isSteady: true, isVirtual: false, choosesSide: false } as never } : undefined
  own.outdoors.city.group.traverse((node) => { if (node instanceof Mesh && node.material instanceof ShaderMaterial && node.material.uniforms.tints) node.material.uniforms.tints.value = tintsOf(season) })
  const poseOf = () => {
    const where = own.whereAt(m), pose = rig.pose(where)
    if (!stand) return pose
    const { train: { x, z }, heading, groundY } = where, yaw = heading + stand.yawRad, at = { x: x + Math.cos(heading) * stand.asideM, y: groundY + stand.upM, z: z + Math.sin(heading) * stand.asideM }
    return { ...pose, ...at, yaw, pitch: -stand.pitchRad, roll: 0, near: 0.1, focus: { x: at.x + Math.sin(yaw) * 20, y: groundY, z: at.z - Math.cos(yaw) * 20 } }
  }
  const draw = () => own.render(m, poseOf(), rig.value, drive, timeS), { city: town } = own.outdoors
  let longestMs = 0, calm = 0
  for (let i = 0; i < 4000 && calm < 3; i++) {
    const startMs = performance.now()
    draw()
    if (i > 0) longestMs = Math.max(longestMs, performance.now() - startMs)
    calm = town.streets()?.isSettled && town.greens()?.isSettled ? calm + 1 : 0
    if (i % 4 === 0) await new Promise((done) => { setTimeout(done) })
  }
  tally.draws = tally.triangles = 0
  draw()
  const { trees = 0, things = 0, pieces = 0 } = town.greens()?.count() ?? {}
  return { png: own.canvas.toDataURL('image/png'), ...tally, ...ownLayers(), trees, things, pieces, longestMs }
}
/** 匀速往前走，每步 stepM 米，相邻两帧平均差多少（0 至 255）。换远近时要是跳一下，那一步会突出来。timeS 不动时 stepM 为 0 应当全是 0 */
export async function glide(spot: GreenLook, stepM: number, steps: number, stepS = 0): Promise<number[]> {
  await look(spot)
  const own = current(), small = document.createElement('canvas'), out: number[] = []
  small.width = 480; small.height = 270
  const pen = small.getContext('2d', { willReadFrequently: true })
  if (!pen) throw new Error('没有画布')
  const route = own.outdoors.routes.route(spot.route), m0 = route.stop(spot.station).m + spot.byM, rig = createZoomRig()
  let before: Uint8ClampedArray | null = null
  for (let i = 0; i <= steps; i++) {
    const m = m0 + i * stepM
    rig.jump(zoomFor(spot.distanceM)); rig.advance(0, own.whereAt(m))
    own.render(m, rig.pose(own.whereAt(m)), rig.value, undefined, 40 + i * stepS)
    pen.drawImage(own.canvas, 0, 0, 480, 270)
    const now = pen.getImageData(0, 0, 480, 270).data
    if (before) { let sum = 0; for (let k = 0; k < now.length; k++) sum += Math.abs((now[k] ?? 0) - (before[k] ?? 0)); out.push(sum / now.length) }
    before = now
  }
  return out
}
export function close(): number {
  current().dispose()
  scene = null
  return document.querySelectorAll('canvas').length
}
