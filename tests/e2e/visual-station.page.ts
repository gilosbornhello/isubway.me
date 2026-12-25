import { Color } from 'three'
import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine } from '../../src/line/load.ts'
import { createTrackFrame } from '../../src/world/frame.ts'
import { CENTRE_HEIGHT_M, INNER_RADIUS_M } from '../../src/world/materials.ts'
import { currentWorld, draw, locate, measure, openWorld, type Drawn, type Shot } from './drive.view.page.ts'

// 正式车站画面的测试页。开场景的办法与衔接测试共用，这里只加车站才有的检查。

export { close, locate, measure, openWorld, picture } from './drive.view.page.ts'

const frame = createTrackFrame(await loadLine(rawLine))

/** 必须和绘制在同一个任务里读，之后绘图缓冲会被清掉 */
function read(): { data: Uint8Array; width: number; height: number } {
  const { renderer, canvas: { width, height } } = currentWorld(), gl = renderer.getContext(), data = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
  return { data, width, height }
}

export interface Patch { readonly mean: number; readonly darkest: number; readonly brightest: number; /** 蓝减红，正为偏冷 */ readonly cool: number }
/** 画面一块的明暗和冷暖。范围是画面宽高的比例，左上为原点。without 里的物体先藏起来，用来做反例 */
export function patch(shot: Shot, left: number, top: number, right: number, bottom: number, without: string | null = null): Patch {
  const { scene } = currentWorld()
  if (without) scene.traverse((object) => { if (object.name === without) object.layers.disableAll() })
  draw(shot)
  const { data, width, height } = read()
  if (without) scene.traverse((object) => object.layers.set(0))
  let sum = 0, darkest = 255, brightest = 0, cool = 0, count = 0
  for (let y = Math.floor((1 - bottom) * height); y < (1 - top) * height; y++) for (let x = Math.floor(left * width); x < right * width; x++) {
    const i = (y * width + x) * 4, r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0, luma = 0.3 * r + 0.59 * g + 0.11 * b
    sum += luma
    cool += b - r
    darkest = Math.min(darkest, luma)
    brightest = Math.max(brightest, luma)
    count++
  }
  return { mean: sum / count, cool: cool / count, darkest, brightest }
}

/** 与场景的分段长度和可见窗口相同 */
const SEGMENT_M = 60, SLOTS = 8, BEHIND_M = { front: 60, left: 240 } as const
/** 画到尽头的那两圈管片本来就是开口的，和 T09 的同类检查一样不算洞。返回它们在画面上的范围 */
function endsOf(shot: Shot) {
  const firstM = frame.fromM + Math.floor((shot.frontM - BEHIND_M[shot.gaze?.view ?? 'front'] - frame.fromM) / SEGMENT_M) * SEGMENT_M
  return [Math.max(firstM, frame.fromM), Math.min(firstM + SLOTS * SEGMENT_M, frame.toM)].flatMap((m) => {
    const points = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4).flatMap((angle) => locate(shot, m, 1.05 * INNER_RADIUS_M * Math.sin(angle), CENTRE_HEIGHT_M + 1.05 * INNER_RADIUS_M * Math.cos(angle)) ?? [])
    if (points.length < 8) return []
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y)
    return [{ left: Math.min(...xs) - 0.002, right: Math.max(...xs) + 0.002, top: Math.min(...ys) - 0.003, bottom: Math.max(...ys) + 0.003 }]
  })
}

/** 背景换成洋红再画，数透出来的像素。without 里的物体先藏起来，用来证明这个检查查得出洞 */
/** 一批都查，只送回有洞的 */
export const findHoles = (shots: readonly Shot[]): { shot: Shot; holes: number }[] =>
  shots.map((shot) => ({ shot, holes: countHoles(shot) })).filter(({ holes }) => holes > 0)

/** 依次画，留下各项最大值和最后的资源数 */
export function measureAll(shots: readonly Shot[]): Omit<Drawn, 'names'> {
  const all = shots.map(measure), last = all.at(-1)
  if (!last) throw new Error('没有要画的')
  return { ...last, names: undefined, calls: Math.max(...all.map(({ calls }) => calls)), triangles: Math.max(...all.map(({ triangles }) => triangles)) } as Omit<Drawn, 'names'>
}

export function countHoles(shot: Shot, without: string | null = null): number {
  const { scene } = currentWorld(), haze = scene.background, fog = scene.fog
  scene.background = new Color(1, 0, 1)
  scene.fog = null
  if (without) scene.traverse((object) => { if (object.name === without) object.layers.disableAll() })
  draw(shot)
  const { data, width, height } = read(), openings = endsOf(shot)
  let holes = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    if ((data[i] ?? 0) < 200 || (data[i + 1] ?? 0) > 60 || (data[i + 2] ?? 0) < 200) continue
    const u = x / width, v = 1 - y / height
    if (!openings.some(({ left, right, top, bottom }) => u >= left && u <= right && v >= top && v <= bottom)) holes++
  }
  scene.background = haze
  scene.fog = fog
  scene.traverse((object) => object.layers.set(0))
  return holes
}

/** 藏起名字以 prefix 开头的物体，前后差多少像素：真的看得见，不只是在场景里 */
export function seenPixels(shot: Shot, prefix: string): number {
  draw(shot)
  const before = read().data
  const { scene } = currentWorld()
  scene.traverse((object) => { if (object.name.startsWith(prefix)) object.layers.disableAll() })
  draw(shot)
  const after = read().data
  scene.traverse((object) => object.layers.set(0))
  let changed = 0
  for (let i = 0; i < before.length; i += 4) {
    if (Math.abs((before[i] ?? 0) - (after[i] ?? 0)) + Math.abs((before[i + 1] ?? 0) - (after[i + 1] ?? 0)) + Math.abs((before[i + 2] ?? 0) - (after[i + 2] ?? 0)) > 24) changed++
  }
  return changed
}

const live = { textures: 0, buffers: 0, framebuffers: 0, programs: 0 }
{
  // renderer.info 不数反射环境占的显存，所以在显卡接口上直接数
  const gl = WebGL2RenderingContext.prototype
  const { createTexture, deleteTexture, createBuffer, deleteBuffer, createFramebuffer, deleteFramebuffer, createProgram, deleteProgram } = gl
  gl.createTexture = function () { live.textures++; return createTexture.call(this) }
  gl.deleteTexture = function (item) { if (item) live.textures--; deleteTexture.call(this, item) }
  gl.createBuffer = function () { live.buffers++; return createBuffer.call(this) }
  gl.deleteBuffer = function (item) { if (item) live.buffers--; deleteBuffer.call(this, item) }
  gl.createFramebuffer = function () { live.framebuffers++; return createFramebuffer.call(this) }
  gl.deleteFramebuffer = function (item) { if (item) live.framebuffers--; deleteFramebuffer.call(this, item) }
  gl.createProgram = function () { live.programs++; return createProgram.call(this) }
  gl.deleteProgram = function (item) { if (item) live.programs--; deleteProgram.call(this, item) }
}
/** 开一次场景、画几处、关掉，显卡上多出来多少没删的 */
export function leftover(shots: readonly Shot[], isGraybox = false): typeof live {
  const before = { ...live }
  openWorld(640, 360, isGraybox)
  shots.forEach(draw)
  currentWorld().dispose()
  return { textures: live.textures - before.textures, buffers: live.buffers - before.buffers, framebuffers: live.framebuffers - before.framebuffers, programs: live.programs - before.programs }
}
