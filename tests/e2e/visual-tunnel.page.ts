import { Color, InstancedMesh, Vector3 } from 'three'
import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine } from '../../src/line/load.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'
import { CENTRE_HEIGHT_M, createTunnelMaterials, INNER_RADIUS_M, LAMP } from '../../src/world/materials.ts'
import type { WorldOptions } from '../../src/world/scene.ts'
import { current, open } from './drive.page.ts'

// 正式隧道的测试页。量画面的工具与灰盒专测共用，这里只加正式画面才有的检查。

export { close, difference, open, png, region, render, resize, signView, sweep } from './drive.page.ts'

const frame = createTrackFrame(await loadLine(rawLine))
/** 与场景的可见距离相同 */
const AHEAD_M = 360

export interface LiveObjects { readonly textures: number; readonly buffers: number; readonly framebuffers: number }
const live = { textures: 0, buffers: 0, framebuffers: 0 }
{
  // renderer.info 不数反射环境占的显存，少释放了它也归零，所以在显卡接口上直接数
  const gl = WebGL2RenderingContext.prototype
  const { createTexture, deleteTexture, createBuffer, deleteBuffer, createFramebuffer, deleteFramebuffer } = gl
  gl.createTexture = function () { live.textures++; return createTexture.call(this) }
  gl.deleteTexture = function (item) { if (item) live.textures--; deleteTexture.call(this, item) }
  gl.createBuffer = function () { live.buffers++; return createBuffer.call(this) }
  gl.deleteBuffer = function (item) { if (item) live.buffers--; deleteBuffer.call(this, item) }
  gl.createFramebuffer = function () { live.framebuffers++; return createFramebuffer.call(this) }
  gl.deleteFramebuffer = function (item) { if (item) live.framebuffers--; deleteFramebuffer.call(this, item) }
}
/** 用一种外观打开、画几处、关掉，还剩多少没删 */
export function leftoverOf(options: WorldOptions, places: readonly number[]): LiveObjects {
  const before = { ...live }
  open(640, 360, options)
  for (const m of places) current().render(m)
  current().dispose()
  return { textures: live.textures - before.textures, buffers: live.buffers - before.buffers, framebuffers: live.framebuffers - before.framebuffers }
}

/** 渲染器一直开着，只把材质包建了又拆，多出来多少。整个场景关掉时 three 会兜底清空，那样看不出这里漏没漏 */
export function leftoverOfMaterials(times: number): LiveObjects {
  const { renderer } = current()
  createTunnelMaterials(renderer).dispose() // 头一次 three 会建自己的公用件
  const before = { ...live }
  for (let i = 0; i < times; i++) createTunnelMaterials(renderer).dispose()
  return { textures: live.textures - before.textures, buffers: live.buffers - before.buffers, framebuffers: live.framebuffers - before.framebuffers }
}

/** 不指定外观，与正式页面用的是同一个默认值 */
export const openDefault = (width: number, height: number): void => open(width, height, {})

export interface Leak { readonly m: number; readonly pixels: number; readonly at: readonly [number, number] }
/** 把背景换成洋红再画：几何有洞就会透出来。只有前方可见范围的尽头是开口的，那里不算 */
export function findLeaks(places: readonly number[], withoutRings = false): Leak[] {
  const { scene, camera, renderer, canvas } = current()
  // 只用来证明这个检查真的查得出洞
  if (withoutRings) scene.traverse((object) => { if (object instanceof InstancedMesh) object.layers.disableAll() })
  const haze = scene.background, fog = scene.fog
  scene.background = new Color(1, 0, 1)
  scene.fog = null
  const gl = renderer.getContext()
  const { width, height } = canvas
  const data = new Uint8Array(width * height * 4)
  const leaks: Leak[] = []
  for (const m of places) {
    current().render(m)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
    const mouth = mouthAt(m)
    let pixels = 0, at: [number, number] = [0, 0]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if ((data[i] ?? 0) < 200 || (data[i + 1] ?? 0) > 60 || (data[i + 2] ?? 0) < 200) continue
        if (x >= mouth.left && x <= mouth.right && y >= mouth.bottom && y <= mouth.top) continue
        pixels++
        at = [x, height - 1 - y]
      }
    }
    if (pixels > 0) leaks.push({ m, pixels, at })
  }
  scene.background = haze
  scene.fog = fog
  scene.traverse((object) => object.layers.set(0))
  return leaks

  /** 最远一段的开口在画面上的范围，y 从下往上，和 readPixels 相同 */
  function mouthAt(m: number) {
    const origin = frame.at(originMAt(frame, m))
    const points = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [AHEAD_M, AHEAD_M + 60].map((aheadM) => {
      const angle = i * Math.PI / 4
      const [x, y, z] = frame.at(m + aheadM).place(1.2 * INNER_RADIUS_M * Math.sin(angle), CENTRE_HEIGHT_M + 1.2 * INNER_RADIUS_M * Math.cos(angle))
      const p = new Vector3(x - origin.x, y - origin.y, z - origin.z).project(camera)
      return [(p.x + 1) / 2 * width, (p.y + 1) / 2 * height] as const
    }))
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
    return { left: Math.min(...xs) - 2, right: Math.max(...xs) + 2, bottom: Math.min(...ys) - 2, top: Math.max(...ys) + 2 }
  }
}

export interface LampView { readonly aheadM: number; readonly x: number; readonly y: number; readonly luma: number }
/** 前方各盏灯在画面上的位置（0..1）和那里的亮度 */
export function lampViews(m: number, count: number): LampView[] {
  const { camera, renderer, canvas } = current()
  current().render(m)
  const gl = renderer.getContext(), pixel = new Uint8Array(4), origin = frame.at(originMAt(frame, m))
  const first = Math.floor(m / LAMP.everyM) + 1
  return Array.from({ length: count }, (_, i) => {
    const lampM = (first + i) * LAMP.everyM
    const [x, y, z] = frame.at(lampM).place(LAMP.lateral, LAMP.height)
    const p = new Vector3(x - origin.x, y - origin.y, z - origin.z).project(camera)
    const u = (p.x + 1) / 2, v = (p.y + 1) / 2
    gl.readPixels(Math.floor(u * canvas.width), Math.floor(v * canvas.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return { aheadM: lampM - m, x: u, y: 1 - v, luma: 0.3 * (pixel[0] ?? 0) + 0.59 * (pixel[1] ?? 0) + 0.11 * (pixel[2] ?? 0) }
  })
}

/** 正式页面的截图和这里在 m 处画的画面差多少，每个通道 0..255 */
export async function differenceFrom(base64: string, m: number): Promise<number> {
  const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
  const shot = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const { canvas } = current()
  const read = (source: CanvasImageSource) => {
    const copy = new OffscreenCanvas(canvas.width, canvas.height), context = copy.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('没有二维画布')
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    return context.getImageData(0, 0, canvas.width, canvas.height).data
  }
  const theirs = read(shot)
  current().render(m)
  const ours = read(canvas)
  return ours.reduce((sum, value, i) => sum + Math.abs(value - (theirs[i] ?? 0)), 0) / ours.length
}

/** 实际耗时，毫秒。每次都等显卡做完 */
export function timeRender(places: readonly number[]): number[] {
  const gl = current().renderer.getContext()
  return places.map((m) => {
    const fromMs = performance.now()
    current().render(m)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    return performance.now() - fromMs
  })
}
