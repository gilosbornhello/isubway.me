import { PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import network from '../../data/shanghai/network.json'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCity, type City } from '../../src/world/city.ts'
import { createExterior, createRoutePath, slotAlong, type Exterior, type ExteriorPath } from '../../src/world/exterior.ts'

// 城市静态部分的测试页：不经过驾驶，直接从指定的地方看。

const DEG = Math.PI / 180, FOV_DEG = 40
export interface Look { readonly x: number; readonly z: number; readonly distanceM: number; readonly yawDeg: number; readonly pitchDeg: number }
export interface Usage { readonly calls: number; readonly triangles: number; readonly geometries: number; readonly textures: number; readonly programs: number }
let stage: { readonly renderer: WebGLRenderer; readonly scene: Scene; readonly camera: PerspectiveCamera; readonly model: City } | null = null
const current = () => { if (!stage) throw new Error('还没打开'); return stage }

/** 返回搭建总耗时和最长的一步，毫秒 */
export function open(width: number, height: number): { readonly totalMs: number; readonly longestMs: number } {
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }), scene = new Scene(), camera = new PerspectiveCamera(FOV_DEG, width / height)
  renderer.setSize(width, height)
  document.body.replaceChildren(renderer.domElement)
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  const model = createCity({ network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor })
  scene.add(model.group)
  let longestMs = 0
  const startMs = performance.now()
  for (let isDone = false; !isDone;) {
    const fromMs = performance.now()
    isDone = model.build(0)
    longestMs = Math.max(longestMs, performance.now() - fromMs)
  }
  stage = { renderer, scene, camera, model }
  return { totalMs: performance.now() - startMs, longestMs }
}

export function render({ x, z, distanceM, yawDeg, pitchDeg }: Look): Usage {
  const { renderer, scene, camera, model } = current(), yaw = yawDeg * DEG, pitch = pitchDeg * DEG, flatM = Math.cos(pitch) * distanceM
  camera.position.set(x - Math.sin(yaw) * flatM, Math.sin(pitch) * distanceM, z + Math.cos(yaw) * flatM)
  camera.rotation.set(-pitch, -yaw, 0, 'YXZ')
  camera.near = Math.max(0.3, Math.min(400, distanceM * 0.02))
  camera.far = 6000 + distanceM * 7
  camera.updateProjectionMatrix()
  model.update({ focus: { x, y: 0, z }, eye: camera.position, distanceM, pxPerRad: renderer.domElement.height / 2 / Math.tan(FOV_DEG * DEG / 2) })
  renderer.render(scene, camera)
  const { info } = renderer
  return { calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 }
}
export function png(look: Look): string {
  render(look)
  return current().renderer.domElement.toDataURL('image/png')
}
/** 某个地点在画面上的颜色 */
export function colorAt(look: Look, x: number, z: number): [number, number, number] {
  render(look)
  const { renderer, camera } = current(), p = camera.position.clone().set(x, 0, z).project(camera), gl = renderer.getContext(), pixel = new Uint8Array(4)
  gl.readPixels(Math.floor((p.x + 1) / 2 * renderer.domElement.width), Math.floor((p.y + 1) / 2 * renderer.domElement.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0]
}
function pixels(): { readonly data: Uint8Array; readonly width: number; readonly height: number } {
  const gl = current().renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, data = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
  return { data, width, height }
}
export interface PictureStats { /** 偏绿、偏暖的像素各占多少 */ readonly green: number; readonly warm: number; /** 相邻像素平均差多少级 */ readonly speckle: number; /** 镜头转不到半个像素，画面平均变多少级 */ readonly shimmer: number }
/** 每一万个像素里有几个孤立的亮点：比周围八个都亮出 5 级以上。线路、道路和岸线都连成线，不算 */
export function dotsIn({ data, width, height }: { readonly data: ArrayLike<number>; readonly width: number; readonly height: number }): number {
  const row = width * 4, around = [-row - 4, -row, -row + 4, -4, 4, row - 4, row, row + 4]
  let dots = 0
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * row + x * 4 + 1, own = (data[i] ?? 0) - 5
    if (around.every((step) => own > (data[i + step] ?? 0))) dots++
  }
  return dots / width / height * 10_000
}
export function dotsAt(look: Look): number {
  render(look)
  return dotsIn(pixels())
}
/** 只量画面下面三分之二，不算天空 */
export function pictureStats(look: Look): PictureStats {
  render({ ...look, yawDeg: look.yawDeg + 0.008 })
  const moved = pixels().data
  render(look)
  const { data, width, height } = pixels()
  let green = 0, warm = 0, speckle = 0, shimmer = 0, count = 0
  for (let y = 0; y < height * 0.66; y += 2) for (let x = 0; x < width - 1; x += 2) {
    const i = (y * width + x) * 4, [r = 0, g = 0, b = 0] = [data[i], data[i + 1], data[i + 2]]
    if (g > r + 5 && g > b + 12) green++
    if (r > b + 10) warm++
    speckle += Math.abs(g - (data[i + 5] ?? g))
    shimmer += Math.abs(g - (moved[i + 1] ?? g))
    count++
  }
  return { green: green / count, warm: warm / count, speckle: speckle / count, shimmer: shimmer / count }
}
/** 高架旁地面的亮度：沿线每隔几米，离中线 offsetM（右为正）处各取一点，从正上方往下看 */
export function groundBeside({ route, m, offsetsM }: { readonly route: string; readonly m: number; readonly offsetsM: readonly number[] }): number[][] {
  trainPng({ route, m, distanceM: 100, yawDeg: 0, pitchDeg: 30 })
  const { path } = near ?? (() => { throw new Error('没有线路') })()
  return offsetsM.map((offsetM) => Array.from({ length: 24 }, (_, i) => {
    const at = path.frame.at(m - 100 + i * 4.3), x = at.x + Math.cos(at.heading) * offsetM, z = at.z + Math.sin(at.heading) * offsetM
    const [r, g, b] = colorAt({ x, z, distanceM: 150, yawDeg: at.heading / DEG, pitchDeg: 84 }, x, z)
    return r * 0.3 + g * 0.6 + b * 0.1
  }))
}
const vehicle = toVehicleData(await loadVehicle(rawVehicle))
let near: { readonly exterior: Exterior; readonly path: ExteriorPath } | null = null
export interface TrainLook { readonly route: string; readonly m: number; readonly distanceM: number; readonly yawDeg: number; readonly pitchDeg: number }
/** 把整列车放到一条交路上，从车身侧面看过去；yawDeg 相对列车朝向 */
export function trainPng({ route, m, distanceM, yawDeg, pitchDeg }: TrainLook): string {
  const { renderer, scene, model } = current(), pack = network as unknown as ShanghaiNetwork
  near?.exterior.dispose()
  const path = createRoutePath(createShanghaiRoutes(pack).route(route), createTrackHeights(pack).along(route)), exterior = createExterior({ path, vehicle, uniforms: model.uniforms })
  near = { exterior, path }
  scene.add(exterior.group)
  const origin = { ...path.frame.at(m), x: 0, y: 0, z: 0 }, middle = path.frame.at(m - 60), { fromM, toM } = exterior.rangeOf(m)
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 1 })
  model.setSlot(slotAlong(path, fromM, toM), 1)
  render({ x: middle.x, z: middle.z, distanceM, yawDeg: middle.heading / DEG + yawDeg, pitchDeg })
  // 镜头改看列车，不看路面
  const { camera } = current()
  camera.position.y += middle.y
  renderer.render(scene, camera)
  return renderer.domElement.toDataURL('image/png')
}
/** 真画出来的列车各处是什么颜色：看得见的那一侧，沿第三、四节车取一排点，各取中位数；车窗取较深的那一头 */
export function trainColours(look: TrainLook): Record<'body' | 'pier' | 'line' | 'glass' | 'roof' | 'deck', readonly [number, number, number]> {
  trainPng(look)
  const { renderer, scene, camera } = current(), gl = renderer.getContext(), pixel = new Uint8Array(4), cars = near?.exterior.cars().slice(2, 4) ?? []
  renderer.render(scene, camera)
  const { width, height } = renderer.domElement
  const row = (x: number, y: number, at = 0.5): readonly [number, number, number] => {
    const seen = cars.flatMap(({ matrix }) => Array.from({ length: 40 }, (_, i) => camera.position.clone().set(x, y, -9 + i * 0.45).applyMatrix4(matrix).project(camera))).filter((p) => Math.abs(p.x) < 1 && Math.abs(p.y) < 1).map((p): [number, number, number] => {
      gl.readPixels(Math.floor((p.x + 1) / 2 * width), Math.floor((p.y + 1) / 2 * height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0]
    }).sort((a, b) => a[1] - b[1])
    return seen[Math.floor(seen.length * at)] ?? [0, 0, 0]
  }
  // 细线只有 5.5 cm 宽，在它上下一小段里找最绿的一行
  const line = Array.from({ length: 13 }, (_, i) => row(1.52, 1.44 + i * 0.015)).reduce((best, one) => (one[1] - one[0] > best[1] - best[0] ? one : best))
  // 裙板是和站台边共用的，窗间墙是车外自己补的，两处都要看
  return { body: row(1.52, 1.1), pier: row(1.52, 2.4, 0.9), line, glass: row(1.52, 2.4, 0.15), roof: row(0, 3.8), deck: row(3.4, -0.42) }
}
/** 拆掉城市，显存里还剩几份 */
export function closeCity(): { readonly geometries: number; readonly textures: number } {
  const { renderer, model } = current()
  near?.exterior.dispose()
  near = null
  model.dispose()
  const { geometries, textures } = renderer.info.memory
  renderer.dispose()
  renderer.forceContextLoss()
  stage = null
  return { geometries, textures }
}
