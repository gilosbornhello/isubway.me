import { PerspectiveCamera, WebGLRenderer } from 'three'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { resetCity } from '../../src/line/city-facts.ts'
import { openedCity } from '../../src/line/opened-city.ts'
import { bareGround } from '../../src/line/city-network-load.ts'
import { unpackMoves, type PierPack } from '../../src/line/pier-plan.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { PartStyle, StreetStyle } from '../../src/line/street-style.ts'
import { loadStreetTiles, streetSourceAt } from '../../src/line/street-tiles-load.ts'
import type { CityData } from '../../src/world/city.ts'
import { sightOf } from '../../src/world/city-sight.ts'
import { layBridges } from '../../src/world/bridge-style.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { layGround } from '../../src/world/ground-style.ts'
import { createOutdoors, type Outdoors } from '../../src/world/city-view.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { createExterior, createRoutePath, slotAlong, type Exterior } from '../../src/world/exterior.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { withMate } from '../../src/world/exterior-path.ts'

// 各城街道样子的测试页：不管这座城开没开放，把镜头直接放到街上某一处。上海走正式的读法，用来证明没有变。

export interface StreetLook { readonly from: readonly [x: number, z: number]; readonly to: readonly [x: number, z: number]; readonly highM: number; readonly pitchDeg: number; readonly night?: number; /** 桥上停一列车，连同列车近旁那一份桥一起画 */ readonly train?: { readonly route: string; readonly station: string; readonly byM: number; /** 镜头放在车头里往前看，不看 from、to */ readonly isCab?: true } }
export interface StreetSeen { readonly png: string; readonly calls: number; readonly triangles: number; readonly drawMs: number; readonly each: Readonly<Record<string, number>> }
let outdoors: Outdoors | null = null, data: CityData | null = null, screen: WebGLRenderer | null = null, ridden: Exterior | null = null

const fetched = async (url: string): Promise<unknown> => (await fetch(url)).json()
/** 还没有入口的城：线网和街道直接读，别的资料先不给 */
async function loadDraft(id: string, files: readonly string[]): Promise<CityData> {
  const own = Object.fromEntries(await Promise.all(files.map(async (name) => [name, await fetched(`/data/${id}/${name}.json`)] as const)))
  const network = await fetched(`/data/${id}/network.json`) as MetroNetwork // 格式由数据的用例查
  // 没登记沿途街景的城：分区借深圳的，每一段都当大街。只影响没有资料处的示意街区
  own['street-scenes'] ??= { ...(await fetched('/data/shenzhen/street-scenes.json') as object), lines: Object.fromEntries(network.lines.map((line) => [line.id, network.routes.filter((route) => route.line === line.id).flatMap(({ stops }) => stops.slice(1).map(({ station }, i) => ({ from: stops[i]?.station, to: station, kind: 'avenue' })))])) }
  resetCity({ id, files: own })
  const style = own['street-style'] as StreetStyle | PartStyle | undefined ?? null
  dressCity(style, (await fetched(`/data/${id}/pack.json`) as { readonly roadSide: { readonly value: 'left' | 'right' } }).roadSide.value)
  const bridges = style && 'bridges' in style ? style.bridges : undefined, piers = bridges && await fetched(`/data/${id}/piers.json`) as PierPack // 由 bents.test.ts 查
  layBridges(bridges, network, piers && { far: unpackMoves(piers.far), near: Object.fromEntries(Object.entries(piers.near).map(([key, row]) => [key, unpackMoves(row)])) })
  layGround(style?.ground ?? null)
  return { network, ...bareGround(network), streets: await loadStreetTiles(streetSourceAt(new URL(`/data/${id}/streets/index.json`, location.href).href)), decks: [] }
}
/** 返回搭城时最长的一步和总共多少毫秒 */
export async function open(id: string, files: readonly string[], width: number, height: number, hasMap = false): Promise<{ readonly longestMs: number; readonly totalMs: number }> {
  // 页面先打开了这座城的入口，就走正式的读法，入口里登记的东西才都用上
  data = id === 'shanghai' || openedCity()?.entry.id === id ? await (await import('../../src/app/city-load.ts')).loadCityData() : await loadDraft(id, files)
  screen = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  screen.setSize(width, height)
  document.body.style.margin = '0'
  document.body.replaceChildren(screen.domElement)
  let longestMs = 0
  const fromMs = performance.now()
  outdoors = createOutdoors({ data, vehicle: toVehicleData(await loadVehicle(rawVehicle)) })
  for (let isDone = false; !isDone;) { const at = performance.now(); isDone = outdoors.build(0); longestMs = Math.max(longestMs, performance.now() - at) }
  if (outdoors.lines && !hasMap) outdoors.lines.group.visible = false // 全网线路图只在拉远时看
  return { longestMs, totalMs: performance.now() - fromMs }
}
export async function look({ from, to, highM, pitchDeg, night = 0, train }: StreetLook): Promise<StreetSeen> {
  if (!outdoors || !data || !screen) throw new Error('还没打开')
  let [x, z] = from, yaw = Math.atan2(to[0] - x, z - to[1])
  const { city, scene } = outdoors, own = screen, { width, height } = own.domElement, camera = new PerspectiveCamera(60, width / height, 0.3, 9000)
  camera.position.set(x, highM, z)
  camera.rotation.set(pitchDeg * Math.PI / 180, -yaw, 0, 'YXZ')
  camera.updateMatrixWorld()
  city.uniforms.night.value = night
  city.group.position.set(0, 0, 0)
  city.setSlot([], 0)
  city.setCover(null)
  city.group.updateMatrixWorld()
  if (ridden) { scene.remove(ridden.group); ridden = null }
  if (train) {
    const { routes, heights } = outdoors, route = routes.route(train.route), other = routes.route(route.info.opposite), along = heights.along(train.route), looks = looksFor(route.info, undefined), path = withMate(createRoutePath(route, along, undefined, designStops(route, other, along, looks)), route, other, heights.along(route.info.opposite))
    ridden = createExterior({ path, vehicle: toVehicleData(await loadVehicle(rawVehicle)), uniforms: city.uniforms })
    const frontM = route.stop(train.station).m + train.byM, isCab = train.isCab === true
    ridden.update({ frontM, doorProgress: 0, origin: { ...path.frame.at(0), x: 0, y: 0, z: 0 }, grown: 1, lidM: 99, isCab })
    // 和正式画面一样：引道本来就敞着，别的地方不剖开
    const { fromM, toM } = ridden.rangeOf(frontM, isCab)
    city.setSlot(slotAlong(path, fromM, toM, 0), 1)
    if (isCab) {
      const front = path.frame.at(frontM + 0.5)
      ;[x, yaw, z] = [front.x, front.heading, front.z]
      camera.position.set(x, front.y + 2.4, z)
      camera.rotation.set(pitchDeg * Math.PI / 180, -yaw, 0, 'YXZ')
      camera.updateMatrixWorld()
    }
    scene.add(ridden.group)
  }
  const focus = { x: x + Math.sin(yaw) * 2, z: z - Math.cos(yaw) * 2, y: 1000 }
  const draw = (): void => {
    city.update({ focus, eye: camera.position, distanceM: 60, pxPerRad: height / 2 / Math.tan(Math.PI / 6), sight: sightOf(camera, { x: 0, y: 0, z: 0 }) })
    own.render(scene, camera)
  }
  // 和游戏用同一个中心数格子，不然正好压在 1400 米边上的一格永远等不来
  await data.streets?.want(focus.x, focus.z, 1400)
  for (let i = 0, calm = 0; calm < 5; i++) {
    if (i > 3000) throw new Error('等了 3000 帧还没摆完')
    draw()
    if (i % 5 === 0) await new Promise((done) => { setTimeout(done) })
    calm = city.streets()?.isSettled && city.greens()?.isSettled && city.realTiles() >= (data.streets?.near(focus.x, focus.z, 1400).length ?? 0) ? calm + 1 : 0
  }
  let drawMs = 0
  for (let i = 0; i < 20; i++) { const fromMs = performance.now(); draw(); drawMs += (performance.now() - fromMs) / 20 }
  const { calls, triangles } = own.info.render, each: Record<string, number> = {}
  scene.traverseVisible((mesh) => { const { geometry } = mesh as unknown as { geometry?: { index?: { count: number } | null; instanceCount?: number } }; if (mesh.name && geometry?.index) each[mesh.name] = (each[mesh.name] ?? 0) + geometry.index.count / 3 * (geometry.instanceCount ?? 1) })
  return { png: own.domElement.toDataURL('image/png'), calls, triangles, drawMs, each }
}
