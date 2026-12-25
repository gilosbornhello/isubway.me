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
import { createAtlasScene, type AtlasScene } from '../../src/world/atlas.ts'
import { createZoomRig, zoomFor } from '../../src/world/zoom.ts'

// 车站的测试页：把一列车放在任意车站前后，从驾驶室或车外看。不经过驾驶。

export interface StationShot {
  readonly route: string; readonly station: string
  /** 离停车点多少米，负的是还没到 */
  readonly byM: number
  /** 0 是驾驶室，其余是镜头离车多远 */
  readonly distanceM: number
  readonly turnRad?: number; readonly riseRad?: number
  /** 驾驶室里往右转头、抬头，弧度 */
  readonly yaw?: number; readonly pitch?: number
  /** 开着哪一侧的门，门全开以后过了多久 */
  readonly door?: { readonly side: 'left' | 'right'; readonly sinceS: number }
}
const CLOCK_S = 40
let scene: AtlasScene | null = null
const styles = createStationStyles(stations), current = (): AtlasScene => { if (!scene) throw new Error('还没打开'); return scene }

export async function open(width: number, height: number): Promise<void> {
  const vehicle = toVehicleData(await loadVehicle(rawVehicle))
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  scene = createAtlasScene({ data: { network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor }, vehicle, boardOf: (_, station) => ({ title: station.split('/')[1] ?? '', toward: '', note: '示意站台' }) })
  scene.resize(width, height, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(scene.canvas)
  while (!scene.build(50));
}
export function shoot({ route: id, station, byM, distanceM, turnRad = 0, riseRad = 0, yaw = 0, pitch = 0, door }: StationShot): string {
  const own = current(), route = own.outdoors.routes.route(id), fleet = fleetOf(id), m = route.stop(station).m + byM, rig = createZoomRig(), gaze = { yaw, pitch }
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined, styles))
  rig.jump(distanceM === 0 ? 0 : zoomFor(distanceM))
  for (let i = 0; i < 300; i++) rig.advance(1 / 30, own.whereAt(m)) // 等露天、地下的角度换好
  rig.orbit(turnRad, riseRad)
  const reading = { speedKmh: 0, limitKmh: 80, handle: 0, lamps: {}, next: '', ready: null, pressed: [], timeS: CLOCK_S, isSteady: true, isVirtual: false, choosesSide: false }
  const visits = door ? [{ frontM: m, side: door.side, alignS: CLOCK_S - door.sinceS - 2.5, openS: CLOCK_S - door.sinceS, closeS: null }] : []
  const drive = { doorProgress: door ? 1 : 0, doorSide: door?.side ?? null, gaze, visits, reading: reading as never } // 没有驾驶台，读数不会用到
  const draw = () => own.render(m, rig.pose(own.whereAt(m, undefined, gaze)), rig.value, drive, CLOCK_S)
  draw()
  // 街分几帧摆；人在地下时街不更新，永远不算摆完，所以有个上限
  for (let i = 0; i < 90 && !own.outdoors.city.streets()?.isSettled; i++) draw()
  draw()
  return own.canvas.toDataURL('image/png')
}
/** 拆掉以后还留着几个画布 */
export function close(): number {
  current().dispose()
  scene = null
  return document.querySelectorAll('canvas').length
}
