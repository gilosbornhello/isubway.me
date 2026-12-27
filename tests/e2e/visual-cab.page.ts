import { BufferGeometry, Mesh, PerspectiveCamera, Texture, Vector3, WebGLRenderer, type Material, type Object3D } from 'three'
import { cabSteps, createCab, IDLE_READING, type Cab, type CabReading, type CabWords } from '../../src/world/cab.ts'
import { needleAngle, SCALE_KMH } from '../../src/world/gauges.ts'

// T11 驾驶台的测试页：只画驾驶台，背景涂成洋红，数得出哪里是开口。

export const words: CabWords = {
  keys: { traction: '牵引 W', neutral: '回零 X', brake: '制动 S', openLeft: '左门 Q', close: '关门 R', openRight: '右门 E', requestOverride: '授权开门', creep: '慢速前行 F', releaseEmergency: '缓解紧急', emergency: '紧急制动 空格' },
  lamps: { overspeed: '超速', aligned: '停准', locked: '门关好', braking: '制动' },
  detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
  unit: 'km/h', limit: '限速', ahead: '前方', aheadLimit: 'm 限速', plate: '早期车载信号风格',
}

const live = { textures: 0, buffers: 0, framebuffers: 0 }
{
  const gl = WebGL2RenderingContext.prototype
  const { createTexture, deleteTexture, createBuffer, deleteBuffer, createFramebuffer, deleteFramebuffer } = gl
  gl.createTexture = function () { live.textures++; return createTexture.call(this) }
  gl.deleteTexture = function (item) { if (item) live.textures--; deleteTexture.call(this, item) }
  gl.createBuffer = function () { live.buffers++; return createBuffer.call(this) }
  gl.deleteBuffer = function (item) { if (item) live.buffers--; deleteBuffer.call(this, item) }
  gl.createFramebuffer = function () { live.framebuffers++; return createFramebuffer.call(this) }
  gl.deleteFramebuffer = function (item) { if (item) live.framebuffers--; deleteFramebuffer.call(this, item) }
}

let renderer: WebGLRenderer | undefined
let cab: Cab | undefined
const world = new PerspectiveCamera(58)

function current(): { readonly renderer: WebGLRenderer; readonly cab: Cab } {
  if (!renderer || !cab) throw new Error('先调用 open')
  return { renderer, cab }
}

export function open(width: number, height: number, backdrop = 0xff00ff): void {
  close()
  renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.domElement.style.cssText = 'position:fixed;left:0;top:0;z-index:9'
  document.body.append(renderer.domElement)
  cab = createCab(renderer, words)
  // 建环境图会改掉显卡里的清屏颜色，所以放在后面设。先设的话，头一次 clear 清成黑的
  renderer.setClearColor(backdrop)
  resize(width, height)
}
export function resize(width: number, height: number): void {
  const { renderer } = current()
  renderer.setSize(width, height)
  world.aspect = width / height
}
export function close(): void {
  cab?.dispose()
  renderer?.dispose()
  renderer?.forceContextLoss()
  renderer?.domElement.remove()
  renderer = cab = undefined
}

export interface Pose { readonly yaw?: number; readonly pitch?: number }
export function draw(changes: Partial<CabReading> = {}, { yaw = 0, pitch = 0 }: Pose = {}): void {
  const { renderer, cab } = current()
  renderer.autoClear = true
  renderer.clear()
  cab.update({ ...IDLE_READING, limitKmh: 80, ...changes })
  cab.follow(world, { yaw, pitch })
  cab.render(renderer)
}

/** 指针尖和刻度外沿在画面上的角度，度。都经过真正的镜头，斜着看的偏差算在内 */
export function needlesOnScreen(speedKmh: number, limitKmh: number): { readonly speed: number; readonly limit: number; readonly atSpeed: number; readonly atLimit: number } {
  draw({ speedKmh, limitKmh })
  const { cab, renderer: { domElement: { width, height } } } = current(), gauge = cab.scene.getObjectByName('face')?.parent
  if (!gauge) throw new Error('没有表')
  cab.scene.updateMatrixWorld(true)
  const to = (node: Object3D, x: number, y: number, z: number) => {
    const p = new Vector3(x, y, z).applyMatrix4(node.matrixWorld).project(cab.camera)
    return { x: p.x * width, y: p.y * height }
  }
  const hub = to(gauge, 0, 0, 0)
  const angle = ({ x, y }: { x: number; y: number }) => Math.atan2(x - hub.x, y - hub.y) * 180 / Math.PI
  const tip = (name: string) => {
    const needle = cab.scene.getObjectByName(name)
    if (!(needle instanceof Mesh)) throw new Error(`没有 ${name}`)
    const { position } = (needle as Mesh<BufferGeometry>).geometry.attributes
    if (!position) throw new Error('没有顶点')
    let far = 0, z = 0
    for (let i = 0; i < position.count; i++) if (position.getY(i) > far) [far, z] = [position.getY(i), Math.max(position.getZ(i), z)]
    return angle(to(needle, 0, far, z))
  }
  const tick = (kmh: number) => angle(to(gauge, 0.101 * Math.sin(needleAngle(kmh)), 0.101 * Math.cos(needleAngle(kmh)), 0.0004))
  return { speed: tip('needle-speed'), limit: tip('needle-limit'), atSpeed: tick(speedKmh), atLimit: tick(limitKmh) }
}
export const scaleKmh = SCALE_KMH

export interface Region { readonly r: number; readonly g: number; readonly b: number; readonly brightest: number; readonly darkest: number }
/** 画面上一块的平均颜色和明暗两头，坐标 0..1，左上为原点 */
export function region(left: number, top: number, right: number, bottom: number): Region {
  const { data, width, height } = pixels()
  let r = 0, g = 0, b = 0, count = 0, brightest = 0, darkest = 255
  for (let y = Math.floor(top * height); y < Math.floor(bottom * height); y++) {
    for (let x = Math.floor(left * width); x < Math.floor(right * width); x++) {
      const i = ((height - 1 - y) * width + x) * 4, [red = 0, green = 0, blue = 0] = data.subarray(i, i + 3), luma = 0.3 * red + 0.59 * green + 0.11 * blue
      r += red; g += green; b += blue; count++
      brightest = Math.max(brightest, luma)
      darkest = Math.min(darkest, luma)
    }
  }
  return { r: r / count, g: g / count, b: b / count, brightest, darkest }
}
function pixels(): { readonly data: Uint8Array; readonly width: number; readonly height: number } {
  const { renderer } = current(), gl = renderer.getContext(), { width, height } = renderer.domElement, data = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
  return { data, width, height }
}
/** 看得见背景的像素占多少；band 是左右 0..1 的一段。玻璃上的灰和倒影很淡，不影响判断 */
export function openShare(band: readonly [number, number] = [0, 1]): number {
  const { data, width, height } = pixels()
  let open = 0, all = 0
  for (let y = 0; y < height; y++) {
    for (let x = Math.floor(band[0] * width); x < Math.floor(band[1] * width); x++) {
      const i = (y * width + x) * 4
      all++
      if ((data[i] ?? 0) > 215 && (data[i + 1] ?? 0) < 45 && (data[i + 2] ?? 0) > 215) open++
    }
  }
  return open / all
}
/** 带洋红的像素有几个，细缝只染上一点也算。驾驶室里没有这种颜色 */
export function leakPixels(): number {
  const { data } = pixels()
  let count = 0
  for (let i = 0; i < data.length; i += 4) if (Math.min(data[i] ?? 0, data[i + 2] ?? 0) > (data[i + 1] ?? 0) + 25) count++
  return count
}
/** 玻璃让背景变亮多少，每通道 0..255：平均和最多 */
export function glassEffect(box: readonly [number, number, number, number]): { readonly mean: number; readonly most: number } {
  const { data, width, height } = pixels(), [left, top, right, bottom] = box
  let sum = 0, most = 0, count = 0
  for (let y = Math.floor(top * height); y < Math.floor(bottom * height); y++) {
    for (let x = Math.floor(left * width); x < Math.floor(right * width); x++) {
      const value = data[((height - 1 - y) * width + x) * 4 + 1] ?? 0
      sum += value
      most = Math.max(most, value)
      count++
    }
  }
  return { mean: sum / count, most }
}

/** 画 first、画 between、再画 first，前后两张差几个通道、最多差多少、在哪一带（左、下、右、上，像素） */
export function repeatDifference(first: Partial<CabReading>, between: Partial<CabReading>): { readonly channels: number; readonly most: number; readonly box: readonly number[] } {
  draw(first)
  const { data: before, width } = pixels()
  draw(between)
  draw(first)
  const { data: after } = pixels(), box = [Infinity, Infinity, 0, 0]
  let channels = 0, most = 0
  before.forEach((value, i) => {
    const gap = Math.abs(value - (after[i] ?? 0)), x = (i >> 2) % width, y = Math.floor((i >> 2) / width)
    if (gap === 0) return
    channels++
    most = Math.max(most, gap)
    box.splice(0, 4, Math.min(box[0] ?? x, x), Math.min(box[1] ?? y, y), Math.max(box[2] ?? x, x), Math.max(box[3] ?? y, y))
  })
  return { channels, most, box }
}

export const controls = (): Record<string, { left: number; top: number; width: number; height: number }> => Object.fromEntries(current().cab.controls())
export const picture = (): string => current().renderer.domElement.toDataURL('image/png')

export interface Usage { readonly calls: number; readonly triangles: number; readonly geometries: number; readonly textures: number; readonly largestTexturePx: number; readonly textureMB: number; readonly materials: number }
export function usage(): Usage {
  const { renderer, cab } = current(), { render, memory } = renderer.info, textures = new Set<Texture>(), materials = new Set<Material>()
  cab.scene.traverse((item) => {
    if (!(item instanceof Mesh)) return
    const material = (item as Mesh<BufferGeometry, Material>).material
    materials.add(material)
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value)
  })
  let largest = 0, bytes = 0
  for (const { image } of textures) {
    const { width = 0, height = 0 } = (image ?? {}) as { width?: number; height?: number }
    largest = Math.max(largest, width, height)
    bytes += width * height * 4 * 4 / 3
  }
  return { calls: render.calls, triangles: render.triangles, geometries: memory.geometries, textures: memory.textures, largestTexturePx: largest, textureMB: bytes / 1e6, materials: materials.size }
}

/** 渲染器一直开着，只把驾驶台建了又拆，显存里多出来多少 */
export function leftover(times: number): typeof live {
  const { renderer } = current()
  const once = () => {
    const extra = createCab(renderer, words)
    extra.update({ ...IDLE_READING, limitKmh: 80 })
    extra.follow(world, { yaw: 0, pitch: 0 })
    extra.render(renderer)
    extra.dispose()
  }
  once() // 头一次 three 会建自己的公用件
  const before = { ...live }
  for (let i = 0; i < times; i++) once()
  return { textures: live.textures - before.textures, buffers: live.buffers - before.buffers, framebuffers: live.framebuffers - before.framebuffers }
}

/** 搭到第几步就不要了，一步一种，各丢 times 次。kept 是丢之前显存里多了几张贴图，left 是丢完还剩多少 */
export function abandoned(times: number): { readonly kept: number; readonly left: typeof live }[] {
  const { renderer } = current(), out: { kept: number; left: typeof live }[] = []
  for (let most = 0, isWhole = false; !isWhole; most++) {
    const once = (): number => {
      const work = cabSteps(renderer, words) as Generator<void, Cab | null>, before = live.textures
      for (let i = 0; i < most; i++) { const step = work.next(); if (step.done) { step.value?.dispose(); isWhole = true } }
      const kept = live.textures - before
      work.return(null)
      return kept
    }
    if (most > 9) throw new Error('步数不对')
    once()
    if (isWhole) break
    const before = { ...live }
    let kept = 0
    for (let i = 0; i < times; i++) kept = once()
    out.push({ kept, left: { textures: live.textures - before.textures, buffers: live.buffers - before.buffers, framebuffers: live.framebuffers - before.framebuffers } })
  }
  return out
}
