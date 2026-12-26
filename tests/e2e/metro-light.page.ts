import { Mesh, Object3D, Vector3, type BufferAttribute, type BufferGeometry, type Camera } from 'three'
import network from '../../data/shanghai/network.json'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import stations from '../../data/shanghai/metro-stations.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import { CAB_KEYS, IDLE_READING, type CabWords } from '../../src/world/cab.ts'
import { berthOf, createRoutePath } from '../../src/world/exterior.ts'
import type { QualityChoice } from '../../src/world/quality.ts'
import { lightsAlong } from '../../src/world/ride-light.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 全网灯光的测试页：带驾驶台的同一幅场景，把车放在任意里程，量画面里几块地方的亮度。不经过驾驶。

export interface LightShot {
  readonly route: string; readonly station: string
  /** 离停车点多少米，负的是还没到 */
  readonly byM: number
  /** 直接给里程，就不看车站 */
  readonly atM?: number
  /** 0 是驾驶室，其余是镜头离车多远 */
  readonly distanceM: number
  readonly turnRad?: number; readonly riseRad?: number; readonly pitch?: number
  readonly kmh?: number
  readonly door?: { readonly side: 'left' | 'right'; readonly sinceS: number }
}
/** 画面里的一块，0 至 1，左上为原点 */
export interface Patch { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface Measured { readonly mean: number; readonly top: number; /** 明显偏红、近乎全白的像素各占几成 */ readonly red: number; readonly white: number; /** 没有完全不透明的占几成 */ readonly clear: number }

const CLOCK_S = 40
let scene: AtlasScene | null = null
const styles = createStationStyles(stations), current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }
function words(): CabWords {
  const { keys, sideKeys, lamps, limit, ahead, aheadLimit, plate, virtualPlate } = text.metro
  return { keys: Object.fromEntries(CAB_KEYS.map((key) => [key, keys[key]])) as CabWords['keys'], sideKeys, lamps, detents: text.hud.detents, unit: 'km/h', limit, ahead, aheadLimit, plate, virtualPlate } // 键来自同一张表
}
export async function open(width: number, height: number, quality: QualityChoice = 'medium'): Promise<void> {
  const vehicle = toVehicleData(await loadVehicle(rawVehicle))
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  scene = createAtlasScene({ data: { network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor }, vehicle, quality, cab: words(), boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  while (!scene.build(50));
}
export const setQuality = (quality: QualityChoice): void => current().setQuality(quality)
export const setSteady = (isSteady: boolean): void => current().setSteady(isSteady)
export const setWeather = (kind: 'clear' | 'cloudy' | 'rain', isNight: boolean): void => current().setWeather(kind, isNight)
export const size = (): readonly [number, number] => [current().canvas.width, current().canvas.height]
/** 显卡收走画面再换新 */
export const renew = (): void => current().renew()

/** 沿这条交路，日光在哪里进洞、出洞，桁架从哪里到哪里 */
export function mouths(id: string): { readonly into: number[]; readonly out: number[]; readonly truss: readonly (readonly [number, number])[] } {
  const { outdoors: { routes, heights, city: { bridge } } } = current(), route = routes.route(id)
  const path = { ...createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), ...(bridge ? { carries: bridge.carries, trussPanelM: bridge.size.lengthM / bridge.size.panels } : {}) }
  const { covered, trusses } = lightsAlong(path, { fromM: 0, toM: route.lengthM }), isInside = (m: number) => Number.isFinite(m) && m > 100 && m < route.lengthM - 100
  return { into: covered.map(({ fromM }) => fromM).filter(isInside), out: covered.map(({ toM }) => toM).filter(isInside), truss: trusses.map(({ fromM, toM }) => [fromM, toM]) }
}

function draw({ route: id, station, byM, atM, distanceM, turnRad = 0, riseRad = 0, pitch = 0, kmh = 0, door }: LightShot): void {
  const own = current(), route = own.outdoors.routes.route(id), fleet = fleetOf(id), m = atM ?? route.stop(station).m + byM, rig = createZoomRig(), gaze = { yaw: 0, pitch }
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined, styles))
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  for (let i = 0; i < 300; i++) rig.advance(1 / 30, own.whereAt(m)) // 等露天、地下的角度换好
  rig.orbit(turnRad, riseRad)
  const visits = door ? [{ frontM: m, side: door.side, alignS: CLOCK_S - door.sinceS - 2.5, openS: CLOCK_S - door.sinceS, closeS: null }] : []
  const reading = { ...IDLE_READING, speedKmh: kmh, limitKmh: fleet.topKmh, timeS: CLOCK_S }
  const paint = () => own.render(m, rig.pose(own.whereAt(m, undefined, gaze)), rig.value, { doorProgress: door ? 1 : 0, doorSide: door?.side ?? null, gaze, visits, reading }, CLOCK_S)
  paint()
  // 街分几帧摆；人在地下时街不更新，永远不算摆完，所以有个上限
  for (let i = 0; i < 90 && !own.outdoors.city.streets()?.isSettled; i++) paint()
  paint()
}
/** 四盏灯在画面里的位置，0 至 1，左上为原点：前两盏是车头白灯，后两盏是车尾红灯。取自正在画的那块光斑自己的顶点和镜头 */
let lampsAt: readonly (readonly [x: number, y: number])[] = [], areLampsOff = false
Object3D.prototype.onBeforeRender = function (this: Object3D, _renderer: unknown, _scene: unknown, camera: Camera) {
  if (this.name !== 'lamp-halos' || !(this instanceof Mesh)) return
  const { geometry } = this as Mesh<BufferGeometry>, at = geometry.getAttribute('position') as BufferAttribute
  lampsAt = [0, 4, 8, 12].map((i) => { const { x, y } = new Vector3().fromBufferAttribute(at, i).applyMatrix4(this.matrixWorld).project(camera); return [(x + 1) / 2, (1 - y) / 2] as const })
  geometry.setDrawRange(0, areLampsOff ? 0 : 24)
}
export interface LampSeen { readonly x: number; readonly y: number; /** 以灯为中心的小方块里有几个白、几个红的像素 */ readonly white: number; readonly red: number }
const LAMP_HALF_PX = 7
/** 每盏灯只量自己那一小块。isLit 为假时不画光斑，别的都不变，用来看这一小块的光是不是真从灯来 */
export function lamps(shot: LightShot, isLit: boolean): LampSeen[] {
  areLampsOff = !isLit
  draw(shot) // 第一遍只是让开关生效、记下位置
  const { canvas: { width, height } } = current(), size = LAMP_HALF_PX * 2 + 1
  const seen = measure(shot, lampsAt.map(([x, y]) => ({ x: x - LAMP_HALF_PX / width, y: y - LAMP_HALF_PX / height, w: size / width, h: size / height })))
  areLampsOff = false
  return seen.map(({ white, red }, i) => ({ x: lampsAt[i]?.[0] ?? NaN, y: lampsAt[i]?.[1] ?? NaN, white: Math.round(white * size * size), red: Math.round(red * size * size) }))
}
export function shoot(shot: LightShot): string {
  draw(shot)
  return current().canvas.toDataURL('image/png')
}
export function measure(shot: LightShot, patches: readonly Patch[]): Measured[] {
  draw(shot)
  const { canvas } = current(), copy = document.createElement('canvas'), context = copy.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('没有二维画布')
  copy.width = canvas.width
  copy.height = canvas.height
  context.drawImage(canvas, 0, 0)
  return patches.map(({ x, y, w, h }) => {
    const { data } = context.getImageData(Math.round(x * copy.width), Math.round(y * copy.height), Math.max(1, Math.round(w * copy.width)), Math.max(1, Math.round(h * copy.height))), count = data.length / 4
    let sum = 0, top = 0, red = 0, white = 0, clear = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r = 0, g = 0, b = 0, a = 0] = data.subarray(i, i + 4), luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255
      if (a < 255) clear++
      sum += luma
      top = Math.max(top, luma)
      if (r > 150 && r > g * 1.7 && r > b * 1.7) red++
      if (r > 242 && g > 232 && b > 205) white++
    }
    return { mean: sum / count, top, red: red / count, white: white / count, clear: clear / count }
  })
}
export function close(): number {
  current().dispose()
  scene = null
  return document.querySelectorAll('canvas').length
}
