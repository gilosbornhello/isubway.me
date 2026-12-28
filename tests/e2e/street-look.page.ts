import { InstancedBufferGeometry, Mesh, type BufferGeometry } from 'three'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor } from '../../src/line/shanghai-schema.ts'
import { withAdded } from '../../src/line/added-lines.ts'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { loadTrackRise } from '../../src/line/track-rise.ts'
import { loadPierPlan } from '../../src/line/pier-plan.ts'
import { loadRoadDecks } from '../../src/line/road-decks.ts'
import { loadStreetTiles } from '../../src/line/street-tiles-load.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import type { OtherTrain } from '../../src/world/exterior.ts'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { besideRoute } from '../../src/line/metro-traffic.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 真实街道的测试页：把一列车放在任意里程，从任意方向看街。白天、夜里、雨后都能看，另数每帧画了多少。

export interface Look { readonly route: string; readonly station: string; readonly byM: number; /** 0 是驾驶室 */ readonly distanceM: number; readonly timeS: number; readonly turnRad?: number; readonly riseRad?: number; readonly night?: number; readonly wet?: number; /** 不跟车，站在街边看：离车头往前、往右各多远，多高，比车头朝向多转多少 */ readonly stand?: { readonly aheadM: number; readonly asideM: number; readonly heightM: number; readonly turnRad: number; readonly pitchRad: number }; /** 路上别的车：车头在自己前面多远，照本线的里程数 */ readonly others?: readonly { readonly way: OtherTrain['way']; readonly aheadM: number; readonly door?: number }[] }
export interface Load { readonly draws: number; readonly triangles: number }
export interface Seen { readonly png: string; readonly count: Record<string, number>; readonly frame: Load; readonly street: Load; readonly frameMs: number; readonly longestMs: number; /** 街景一层自己最慢的一帧 */ readonly streetMs: number }
let scene: AtlasScene | null = null
const current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }
const tally = { draws: 0, triangles: 0 }
const proto = WebGL2RenderingContext.prototype, { drawElements, drawElementsInstanced, drawArrays, drawArraysInstanced } = proto
proto.drawElements = function (mode, count, ...rest) { tally.draws++; tally.triangles += count / 3; drawElements.call(this, mode, count, ...rest) }
proto.drawElementsInstanced = function (mode, count, type, offset, many) { tally.draws++; tally.triangles += count / 3 * many; drawElementsInstanced.call(this, mode, count, type, offset, many) }
proto.drawArrays = function (...args) { tally.draws++; tally.triangles += args[2] / 3; drawArrays.apply(this, args) }
proto.drawArraysInstanced = function (...args) { tally.draws++; tally.triangles += args[2] / 3 * args[3]; drawArraysInstanced.apply(this, args) }

export async function open(width: number, height: number): Promise<void> {
  const vehicle = toVehicleData(await loadVehicle(rawVehicle)), streets = await loadStreetTiles(), decks = await loadRoadDecks(), piers = await loadPierPlan(), network = await loadNetwork(), rise = withAdded(await loadTrackRise()) // 桥墩的次序照加开以后的线网排
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  scene = createAtlasScene({ data: { network, rise, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor, streets, decks, piers }, vehicle, boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  while (!scene.build(8)) await new Promise((done) => { setTimeout(done, 0) })
}
const trianglesOf = (geometry: BufferGeometry): number => { const most = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3, own = Math.min(most, geometry.drawRange.count / 3); return own * (geometry instanceof InstancedBufferGeometry ? geometry.instanceCount : 1) }
type Pose = ReturnType<ReturnType<typeof createZoomRig>['pose']>
function standing(own: AtlasScene, m: number, pose: Pose, { aheadM, asideM, heightM, turnRad, pitchRad }: NonNullable<Look['stand']>): Pose {
  const { eye } = own.whereAt(m), c = Math.cos(eye.yaw), s = Math.sin(eye.yaw), x = eye.x + s * aheadM + c * asideM, z = eye.z - c * aheadM + s * asideM
  return { ...pose, x, y: heightM, z, yaw: eye.yaw + turnRad, pitch: pitchRad, roll: 0, fovDeg: 45, near: 0.3, focus: { x, z } }
}
function othersOf({ outdoors: { routes } }: AtlasScene, id: string, m: number, list: NonNullable<Look['others']>): OtherTrain[] {
  const route = routes.route(id)
  return list.map(({ way, aheadM, door = 0 }) => {
    const own = way === 'ahead' ? route : way === 'opposite' ? routes.route(route.info.opposite) : besideRoute(routes, route) ?? route, { x, z } = route.poseAt(m + aheadM), train = trainOf(own.id, null)
    return { fleet: train.fleet.id, shape: shapeOfTrain(train, own.info.line), way, frontM: way === 'ahead' ? m + aheadM : own.project(x, z).m, speedMs: 15, door, doorSide: null, shown: 1 }
  })
}
export async function look({ route: id, station, byM, distanceM, timeS, turnRad = 0, riseRad = 0, night = 0, wet = 0, stand, others = [] }: Look): Promise<Seen> {
  const own = current(), { outdoors } = own, route = outdoors.routes.route(id), fleet = fleetOf(id), m = route.stop(station).m + byM, rig = createZoomRig(), isCab = distanceM === 0
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined, undefined, besideRoute(outdoors.routes, route)?.id))
  rig.jump(isCab ? 0 : zoomFor(distanceM))
  rig.advance(0, own.whereAt(m))
  rig.orbit(turnRad, riseRad)
  Object.assign(outdoors.city.uniforms.night, { value: night })
  Object.assign(outdoors.city.uniforms.wet, { value: wet })
  const reading = { speedKmh: 60, limitKmh: 80, handle: 0, lamps: {}, next: '', ready: null, pressed: [], timeS, isSteady: true, isVirtual: false, choosesSide: false }
  // 没有驾驶台，只借用「坐在车里」的画法
  const drive = isCab || others.length > 0 ? { doorProgress: 0, doorSide: null, gaze: { yaw: 0, pitch: 0 }, reading: reading as never, others: othersOf(own, id, m, others) } : undefined
  const draw = (byS = 0) => { const at = m + byS * 16; own.render(at, stand ? standing(own, m, rig.pose(own.whereAt(m)), stand) : rig.pose(own.whereAt(at)), rig.value, drive, timeS + byS) }
  draw()
  // 读格子要过几个画面，读完、摆好再看
  for (let i = 0; i < 40 || (i < 900 && !outdoors.city.streets()?.isSettled); i++) { draw(); if (i % 6 === 0) await new Promise((done) => { setTimeout(done, 16) }) }
  // 往前开三秒，量每一帧要主线程多少毫秒
  const times: number[] = [], layer = outdoors.city.streets()
  let streetMs = 0
  // 城市对外给的是包了一层的街道层，量要量里面那一个
  const inner = layer && (Object.getPrototypeOf(layer) as typeof layer)
  if (inner?.update) { const update = inner.update.bind(inner); inner.update = (view) => { const fromMs = performance.now(); update(view); streetMs = Math.max(streetMs, performance.now() - fromMs) } }
  for (let i = 0; i < 180; i++) { const fromMs = performance.now(); draw(i / 60); times.push(performance.now() - fromMs) }
  times.sort((a, b) => a - b)
  draw()
  Object.assign(tally, { draws: 0, triangles: 0 })
  draw()
  const frame = { ...tally }, street = { draws: 0, triangles: 0 }
  layer?.group.traverse((node) => { if (node instanceof Mesh && node.visible) { street.draws++; street.triangles += trianglesOf(node.geometry as BufferGeometry) } })
  return { png: own.canvas.toDataURL('image/png'), count: { ...outdoors.city.streets()?.count() }, frame, street, frameMs: times[171] ?? 0, longestMs: times.at(-1) ?? 0, streetMs }
}
/** 一帧主线程花在哪里，毫秒：streets 街道层，greens 草木和小件，city 是城市整个更新（含前两样），gl 往显卡送数据，all 整帧 */
export interface Spent { readonly m: number; readonly streets: number; readonly greens: number; readonly city: number; readonly gl: number; readonly all: number }
/** 按每帧 stepM 米往前开，逐帧记账。返回最慢的几帧，和帧外超过 50 毫秒的长任务 */
export async function drive({ route: id, station, byM, distanceM, timeS }: Look, frames = 420, stepM = 1.5): Promise<{ /** 刚到时最慢的几帧 */ readonly arrive: readonly Spent[]; readonly slow: readonly Spent[]; readonly over50: number; readonly tasks: readonly number[] }> {
  const own = current(), { outdoors } = own, route = outdoors.routes.route(id), fleet = fleetOf(id), fromM = route.stop(station).m + byM, rig = createZoomRig(), now = { streets: 0, greens: 0, city: 0, gl: 0 }, undo: (() => void)[] = []
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined))
  rig.jump(zoomFor(distanceM))
  rig.advance(0, own.whereAt(fromM))
  const draw = (m: number, s: number) => { own.render(m, rig.pose(own.whereAt(m)), rig.value, undefined, s) }
  const clocked = (on: object, name: string, key: keyof typeof now): void => {
    const kept = Object.getOwnPropertyDescriptor(on, name), run: unknown = kept?.value
    if (typeof run !== 'function') throw new Error(`没有 ${name}`)
    Object.defineProperty(on, name, { ...kept, value(this: unknown, ...args: unknown[]): unknown { const startMs = performance.now(); try { return Reflect.apply(run, this, args) } finally { now[key] += performance.now() - startMs } } })
    undo.push(() => { Object.defineProperty(on, name, kept ?? {}) })
  }
  const streets = outdoors.city.streets(), greens = outdoors.city.greens(), raw: unknown = streets && Object.getPrototypeOf(streets)
  if (raw && typeof raw === 'object' && 'update' in raw) clocked(raw, 'update', 'streets')
  if (greens) clocked(greens, 'update', 'greens')
  clocked(outdoors.city, 'update', 'city')
  for (const name of ['bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D', 'linkProgram', 'getProgramParameter']) clocked(proto, name, 'gl')
  const spent: Spent[] = [], arrive: Spent[] = [], tasks: number[] = [], watch = new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) tasks.push(Math.round(duration)) })
  const frame = async (list: Spent[], m: number, s: number): Promise<void> => {
    await new Promise((done) => { requestAnimationFrame(done) })
    Object.assign(now, { streets: 0, greens: 0, city: 0, gl: 0 })
    const startMs = performance.now()
    draw(m, s)
    list.push({ m: Math.round(m - fromM), streets: Math.round(now.streets), greens: Math.round(now.greens), city: Math.round(now.city), gl: Math.round(now.gl), all: Math.round(performance.now() - startMs) })
  }
  // 刚跳到这里：从第一帧记到摆好
  for (let i = 0; i < 40 || (i < 900 && !outdoors.city.streets()?.isSettled); i++) await frame(arrive, fromM, timeS)
  watch.observe({ entryTypes: ['longtask'] })
  for (let i = 0; i < frames; i++) await frame(spent, fromM + i * stepM, timeS + i / 60)
  watch.disconnect()
  for (const put of undo) put()
  return { arrive: [...arrive].sort((a, b) => b.all - a.all).slice(0, 5), slow: [...spent].sort((a, b) => b.all - a.all).slice(0, 10), over50: spent.filter(({ all }) => all > 50).length, tasks: tasks.sort((a, b) => b - a).slice(0, 12) }
}
export function close(): number {
  current().dispose()
  scene = null
  return document.querySelectorAll('canvas').length
}
