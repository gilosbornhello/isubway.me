import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { loadCityData } from '../../src/app/city-load.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { autoText } from '../../src/ui/text.metro-auto.zh.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import { CAB_KEYS, IDLE_READING, type CabWords } from '../../src/world/cab.ts'
import { cabStyleOf } from '../../src/world/cab-styles.ts'
import type { CityData } from '../../src/world/city.ts'
import { berthOf, createRoutePath } from '../../src/world/exterior.ts'
import { lightsAlong } from '../../src/world/ride-light.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 比瘦身前后画面的测试页：真实资料、带驾驶台，街道和草木摆完再拍。装法和正式页面一样，但时间、镜头全由用例给。

export interface SlimShot {
  readonly route: string
  /** 停在这一站；不给就在线路上找一处合适的地方 */
  readonly station?: string
  /** 在地下。不给车站时照这个找一处 */
  readonly isUnder?: boolean
  /** 0 是驾驶室，其余是镜头离车多远 */ readonly distanceM: number
  readonly sky?: 'clear' | 'cloudy' | 'rain'; readonly isNight?: boolean; readonly door?: 'left' | 'right'
}
export interface SlimSeen { readonly png: string; readonly isSteady: boolean; readonly m: number; /** 画面上摆出来的真实街道是哪几格 */ readonly tiles: string; /** 这一处本来就不画街：人在地下，或者拉远看全网 */ readonly isBare: boolean }
const CLOCK_S = 40, SEARCH_M = 50, CLEAR_M = 150, /** 洞里拍的离车站这么远，站厅另有一处 */ AWAY_M = 350, AROUND_M = 1400, MAP_M = 5000
/** 城市这一帧围着哪里摆。跟车时是镜头盯着的地方，不是停车那一点 */
let focus: { readonly x: number; readonly z: number } = { x: 0, z: 0 }
let scene: AtlasScene | null = null, data: CityData | null = null
const current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }
function words(): CabWords {
  const { keys, sideKeys, lamps, limit, ahead, aheadLimit, plate, virtualPlate } = text.metro
  return { keys: Object.fromEntries(CAB_KEYS.map((key) => [key, keys[key]])) as CabWords['keys'], sideKeys, lamps, detents: text.hud.detents, unit: 'km/h', limit, ahead, aheadLimit, plate, virtualPlate, screen: autoText.screen } // 键来自同一张表
}
export async function open(width: number, height: number): Promise<void> {
  data = await loadCityData()
  // 高档：后期、多重采样和台面的灯都开着，用到的着色器最多
  scene = createAtlasScene({ data, vehicle: toVehicleData(await loadVehicle(rawVehicle)), quality: 'high', cab: words(), boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  while (!scene.build(50));
  const { city } = scene.outdoors, prepare = city.prepare.bind(city)
  city.prepare = (view) => { focus = view.focus; return prepare(view) }
}
/** 从线路三分之一处往前找，前后一段都露天或都在地下的头一处 */
function findPlace(id: string, isUnder: boolean): number {
  const { outdoors: { routes, heights } } = current(), route = routes.route(id)
  const { covered } = lightsAlong(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), { fromM: 0, toM: route.lengthM })
  const fits = (m: number) => (isUnder ? route.info.stops.every((stop) => Math.abs(stop.m - m) > AWAY_M) && covered.some(({ fromM, toM }) => fromM < m - CLEAR_M && toM > m + CLEAR_M) : covered.every(({ fromM, toM }) => toM < m - CLEAR_M || fromM > m + CLEAR_M))
  for (let i = 0, last = route.lengthM - 2 * CLEAR_M; i * SEARCH_M < last; i++) { const m = 2 * CLEAR_M + (route.lengthM / 3 + i * SEARCH_M) % (last - 2 * CLEAR_M); if (fits(m)) return m }
  throw new Error(`${id} 没有${isUnder ? '地下' : '露天'}的一段`)
}
export async function look({ route: id, station, isUnder = false, distanceM, sky = 'clear', isNight = false, door }: SlimShot): Promise<SlimSeen> {
  const own = current(), route = own.outdoors.routes.route(id), fleet = fleetOf(id), train = { id: fleet.id, shape: shapeOf(fleet) }, rig = createZoomRig(), gaze = { yaw: 0, pitch: 0 }
  own.setWeather(sky, isNight)
  own.setRoute(id, train, looksFor(route.info, undefined))
  own.setCab(cabStyleOf(lineCabOf(route.info.line).cab.value, fleet.type === 'C'))
  const m = station === undefined ? findPlace(id, isUnder) : route.stop(station).m
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  for (let i = 0; i < 300; i++) rig.advance(1 / 30, own.whereAt(m)) // 等露天、地下的角度换好
  const visits = door ? [{ frontM: m, side: door, alignS: CLOCK_S - 12, openS: CLOCK_S - 9, closeS: null }] : []
  const reading = { ...IDLE_READING, speedKmh: door ? 0 : 60, limitKmh: fleet.topKmh, timeS: CLOCK_S }
  const paint = () => own.render(m, rig.pose(own.whereAt(m, undefined, gaze)), rig.value, { doorProgress: door ? 1 : 0, doorSide: door ?? null, gaze, visits, reading }, CLOCK_S)
  paint()
  await data?.streets?.want(focus.x, focus.z, AROUND_M)
  // 人在地下、拉远看全网时街不更新，永远不算摆完，那时只等固定几帧
  const { city } = own.outdoors, isSettled = () => city.streets()?.isSettled !== false && city.greens()?.isSettled !== false && city.realTiles() >= (data?.streets?.near(focus.x, focus.z, AROUND_M).length ?? 0)
  const isIdle = distanceM > MAP_M || (distanceM === 0 && isUnder)
  for (let i = 0, calm = 0; calm < 8 && i < (isIdle ? 90 : 3000); i++) {
    paint()
    if (i % 5 === 0) await new Promise((done) => { setTimeout(done) }) // 读格子、后台线程回话都要让出去
    calm = isSettled() ? calm + 1 : 0
    if (!isIdle && i === 2999) throw new Error(`${id} 等了 3000 帧还没摆完`)
  }
  paint() // 等的时候让出去过，画布可能已经清空，拍之前当场再画一帧
  const png = own.canvas.toDataURL('image/png')
  paint()
  return { png, isSteady: own.canvas.toDataURL('image/png') === png, m, tiles: own.canvas.dataset.tiles ?? '', isBare: isIdle }
}
