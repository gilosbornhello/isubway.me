import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { loadCityData } from '../../src/app/city-load.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { autoText } from '../../src/ui/text.metro-auto.zh.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createAtlasScene } from '../../src/world/atlas.ts'
import { CAB_KEYS, IDLE_READING, type CabWords } from '../../src/world/cab.ts'
import { cabStyleOf } from '../../src/world/cab-styles.ts'
import { createZoomRig } from '../../src/world/zoom.ts'

// 量从进驾驶室到附近补齐要多久的测试页。先照正式页面在等待页后面备料，再一幅一幅画，记下街道、国铁、真楼最后一次变是什么时候。
// 同一份页面也拿去配旧源码构建，所以只用两边都有的东西。

export interface SlowPlace { readonly route: string; readonly station: string }
/** 从进去算起的毫秒数。没有国铁的地方 rail 是 0 */
export interface SlowSeen { readonly streets: number; readonly rail: number; readonly homes: number; /** 等待页揭开的时刻 */ readonly shown: number; /** 摆出来几格 */ readonly tiles: number; /** 该有几格 */ readonly wanted: number; readonly frames: number; readonly railPoints: number }
/** 这么久没再变就算齐了；再久也不等 */
const CALM_MS = 3000, MOST_MS = 60_000, AROUND_M = 1400
const nextFrame = (): Promise<number> => new Promise((go) => { requestAnimationFrame(go) })

async function enter({ route: id, station }: SlowPlace): Promise<SlowSeen> {
  const data = await loadCityData(), { keys, sideKeys, lamps, limit, ahead, aheadLimit, plate, virtualPlate } = text.metro
  const cab: CabWords = { keys: Object.fromEntries(CAB_KEYS.map((key) => [key, keys[key]])) as CabWords['keys'], sideKeys, lamps, detents: text.hud.detents, unit: 'km/h', limit, ahead, aheadLimit, plate, virtualPlate, screen: autoText.screen } // 键来自同一张表
  const own = createAtlasScene({ data, vehicle: toVehicleData(await loadVehicle(rawVehicle)), quality: 'low', cab, boardOf: () => ({ title: '', toward: '', note: '示意站台' }) }), { city, routes } = own.outdoors
  own.resize(innerWidth, innerHeight, 1)
  document.body.style.margin = '0'
  document.body.replaceChildren(own.canvas)
  while (!own.build(50)) await nextFrame()
  const route = routes.route(id), fleet = fleetOf(id), { m } = route.stop(station), rig = createZoomRig(), gaze = { yaw: 0, pitch: 0 }
  own.setRoute(id, { id: fleet.id, shape: shapeOf(fleet) }, looksFor(route.info, undefined))
  own.setCab(cabStyleOf(lineCabOf(route.info.line).cab.value, fleet.type === 'C'))
  rig.jump(0)
  for (let i = 0; i < 300; i++) rig.advance(1 / 30, own.whereAt(m))
  const railPoints = (): number => { let most = 0; city.group.traverse((one) => { const { geometry } = one as { geometry?: { getAttribute(name: string): { count: number } | undefined } }; if (geometry?.getAttribute('track') && geometry.getAttribute('part')) most = geometry.getAttribute('position')?.count ?? 0 }); return most }
  const placed = (): readonly number[] => { const { props, blocks, trees } = city.streets()?.count() ?? { props: 0, blocks: 0, trees: 0 }; return [props * 1e6 + blocks * 1e3 + trees, railPoints(), city.realTiles()] }
  let was = placed(), frames = 0, shown = 0
  const fromMs = performance.now(), at = [0, 0, 0]
  const note = (): void => { const now = placed(), ms = performance.now() - fromMs; now.forEach((value, i) => { if (value !== was[i]) at[i] = ms }); was = now }
  const pose = () => rig.pose(own.whereAt(m, undefined, gaze))
  while (!own.prepare(m, pose(), rig.value)) { note(); await nextFrame() }
  shown = performance.now() - fromMs
  const wanted = (): number => { const { x: eastM, z: southM } = pose().focus; return data.streets?.near(eastM, southM, AROUND_M).length ?? 0 }
  for (let nowMs = shown; nowMs < MOST_MS && (city.realTiles() < Math.max(1, wanted()) || nowMs - Math.max(...at, shown) < CALM_MS); nowMs = performance.now() - fromMs) {
    own.render(m, pose(), rig.value, { doorProgress: 0, doorSide: null, gaze, reading: { ...IDLE_READING, timeS: nowMs / 1000 } }, nowMs / 1000)
    frames++
    note()
    await nextFrame()
  }
  const [streets = 0, rail = 0, homes = 0] = at
  return { streets, rail, homes, shown, tiles: city.realTiles(), wanted: wanted(), frames, railPoints: railPoints() }
}
Object.assign(globalThis, { enterSlow: enter })
