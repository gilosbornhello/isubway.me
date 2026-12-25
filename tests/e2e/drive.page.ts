import { Vector3, type Mesh } from 'three'
import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine } from '../../src/line/load.ts'
import { createWorldScene, type WorldOptions, type WorldScene } from '../../src/world/scene.ts'

// 只在测试里用：由开发服务器交给本机 Chrome，直接驱动场景，正式页面不加测试入口。

const line = await loadLine(rawLine)
let world: WorldScene | undefined

/** 不写 options 就是 T08 的灰盒专测，明确选灰盒；给 {} 则和正式页面一样用默认画面 */
export function open(width: number, height: number, options: WorldOptions = { look: 'graybox' }): void {
  world = createWorldScene(line, options)
  world.resize(width, height)
  world.canvas.style.cssText += ';position:fixed;inset:0;z-index:9'
  document.body.append(world.canvas)
}

export function current(): WorldScene {
  if (!world) throw new Error('先调用 open')
  return world
}

export function close(): { geometries: number; textures: number; isAttached: boolean } {
  const { renderer, canvas, dispose } = current()
  dispose()
  dispose() // 重复释放不应出错
  return { ...renderer.info.memory, isAttached: canvas.isConnected }
}

export interface Stats { geometries: number; textures: number; calls: number; triangles: number; objects: number }
export function render(frontM: number): Stats {
  const { renderer, scene } = current()
  current().render(frontM)
  let objects = 0
  scene.traverse(() => { objects++ })
  const { memory, render: drawn } = renderer.info
  return { geometries: memory.geometries, textures: memory.textures, calls: drawn.calls, triangles: drawn.triangles, objects }
}

/** 依次画出各处，只留最大和最小的统计，免得来回传几千行 */
export function sweep(places: readonly number[]): { min: Stats; max: Stats } {
  const all = places.map(render)
  const pick = (choose: (...values: number[]) => number): Stats => {
    const of = (key: keyof Stats) => choose(...all.map((stats) => stats[key]))
    return { geometries: of('geometries'), textures: of('textures'), calls: of('calls'), triangles: of('triangles'), objects: of('objects') }
  }
  return { min: pick(Math.min), max: pick(Math.max) }
}

/** 必须和绘制在同一个任务里读，之后绘图缓冲会被清掉 */
function pixelsAt(frontM: number): ImageData {
  const { canvas } = current()
  current().render(frontM)
  const copy = document.createElement('canvas')
  copy.width = canvas.width
  copy.height = canvas.height
  const context = copy.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('没有二维画布')
  context.drawImage(canvas, 0, 0)
  return context.getImageData(0, 0, copy.width, copy.height)
}

export function png(frontM: number): string {
  current().render(frontM)
  return current().canvas.toDataURL('image/png')
}

/** 两处画面每个通道的平均差，0..255 */
export function difference(a: number, b: number): number {
  const first = pixelsAt(a).data, second = pixelsAt(b).data
  return first.reduce((sum, value, i) => sum + Math.abs(value - (second[i] ?? 0)), 0) / first.length
}

export interface Region { r: number; g: number; b: number; darkest: number; brightest: number; yellow: number }
/** 画面一块区域的平均颜色、明暗两端和黄色像素数。范围按画面宽高的比例给 */
export function region(frontM: number, left: number, top: number, right: number, bottom: number): Region {
  const { data, width, height } = pixelsAt(frontM)
  const total = { r: 0, g: 0, b: 0, darkest: 255, brightest: 0, yellow: 0 }
  let count = 0
  for (let y = Math.floor(top * height); y < bottom * height; y++) {
    for (let x = Math.floor(left * width); x < right * width; x++) {
      const [r = 0, g = 0, b = 0] = data.subarray((y * width + x) * 4)
      const luma = 0.3 * r + 0.59 * g + 0.11 * b
      total.r += r; total.g += g; total.b += b
      total.darkest = Math.min(total.darkest, luma)
      total.brightest = Math.max(total.brightest, luma)
      if (r > 110 && g > 80 && b < 0.6 * r) total.yellow++
      count++
    }
  }
  return { ...total, r: total.r / count, g: total.g / count, b: total.b / count }
}

export interface SignView { left: number; right: number; top: number; bottom: number; distanceM: number }
/** 名字为 name 的牌在画面上的位置，0..1；没有显示则为 null。left、right 按牌面自己的左右算，反了说明字是镜像 */
export function signView(frontM: number, name: string): SignView | null {
  const { scene, camera } = current()
  current().render(frontM)
  const sign = scene.getObjectByName(name) as Mesh | undefined
  if (!sign?.visible) return null
  const corner = (x: number, y: number) => sign.localToWorld(new Vector3(x, y, 0)).project(camera)
  const a = corner(-0.5, 0.5), b = corner(0.5, -0.5)
  return {
    left: (a.x + 1) / 2, right: (b.x + 1) / 2, top: (1 - a.y) / 2, bottom: (1 - b.y) / 2,
    distanceM: sign.position.distanceTo(camera.position),
  }
}

export function resize(width: number, height: number, pixelRatio: number): { width: number; height: number; aspect: number } {
  current().resize(width, height, pixelRatio)
  const { canvas, camera } = current()
  return { width: canvas.width, height: canvas.height, aspect: camera.aspect }
}
