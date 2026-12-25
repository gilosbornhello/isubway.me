import { BufferAttribute, BufferGeometry, Euler, FloatType, Fog, GLSL3, InstancedMesh, Matrix4, NearestFilter, NoToneMapping, PerspectiveCamera, Points, RGBAFormat, Scene, ShaderMaterial, SpotLight, Vector3, WebGLRenderer, WebGLRenderTarget, type Material } from 'three'
import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { loadLine, loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { text } from '../../src/ui/text.zh.ts'
import { dustLevel } from '../../src/world/cab.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { createFenceMeter, createPost, type Post, type QualityChoice } from '../../src/world/quality.ts'
import { createWorldScene, type WorldScene } from '../../src/world/scene.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'
import { areaIrradiance, createLightField, LAMP, LAMP_GLSL, lampIrradiance, lampMs, STEADY } from '../../src/world/lights.ts'
import { planStations } from '../../src/world/station.ts'
import { close as closePlain, currentWorld, type Shot } from './drive.view.page.ts'

// 只在测试里用：灯光的算式和着色器互相核对，再从真的画面上取亮度。

export * from './drive.view.page.ts'

const line = await loadLine(rawLine), frame = createTrackFrame(line)
const halls = planStations(line).map(({ fromM, toM, scheme: { tint } }) => ({ fromM, toM, tint }))

export interface Pair { readonly m: number; readonly shader: readonly number[]; readonly formula: readonly number[] }
/** 沿线取点，着色器写进浮点画布再读回来，和算式版一处处对。镜头故意歪着放，镜头空间换算错了就对不上 */
export function compareFormula(frontM: number, spots: readonly { readonly m: number; readonly lateral: number; readonly height: number; readonly normal: readonly [number, number, number] }[], count: 2 | 4, isSteady: boolean): Pair[] {
  const field = createLightField({ frame, halls }), origin = frame.at(originMAt(frame, frontM)), lit = lampMs(frame, halls)
  field.setCount(count)
  field.setSteady(isSteady)
  field.update(frontM, origin, 60)
  const renderer = new WebGLRenderer(), target = new WebGLRenderTarget(spots.length, 1, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false })
  const camera = new PerspectiveCamera(50, 1, 0.1, 10)
  camera.position.set(3, 7, -11)
  camera.rotation.set(0.4, -1.1, 0.2)
  camera.updateMatrixWorld()
  const places = spots.map(({ m, lateral, height }) => {
    const [x, y, z] = frame.at(m).place(lateral, height)
    return new Vector3(x - origin.x, y - origin.y, z - origin.z)
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(places.flatMap(({ x, y, z }) => [x, y, z])), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(spots.flatMap(({ normal }) => normal)), 3))
  geometry.setAttribute('chainM', new BufferAttribute(new Float32Array(spots.map(({ m }) => m)), 1))
  geometry.setAttribute('slot', new BufferAttribute(new Float32Array(spots.map((_, i) => (i + 0.5) / spots.length * 2 - 1)), 1))
  const material = new ShaderMaterial({
    glslVersion: GLSL3, uniforms: { ...field.uniforms },
    vertexShader: `attribute float chainM; attribute float slot; uniform float lampFromM; flat out vec3 at; flat out vec3 n; flat out float s;
      void main() { at = (modelViewMatrix * vec4(position, 1.0)).xyz; n = mat3(viewMatrix) * normal; s = chainM - lampFromM; gl_Position = vec4(slot, 0.0, 0.0, 1.0); gl_PointSize = 1.0; }`,
    fragmentShader: `${LAMP_GLSL}
      flat in vec3 at; flat in vec3 n; flat in float s; out vec4 result;
      void main() {
        float sum = 0.0;
        for (int k = 0; k < lampCount; k++) { vec4 ray = lampRay(k, s, at); sum += max(0.0, dot(n, ray.xyz)) * ray.w; }
        vec2 area = areaLight(at, n);
        result = vec4(mix(sum, lampMean(s, at, n), lampSteady), area, 1.0);
      }`,
  })
  // 每个点画成一个像素
  const points = new Points(geometry, material), scene = new Scene(), pixels = new Float32Array(spots.length * 4)
  scene.add(points)
  points.frustumCulled = false
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
  renderer.readRenderTargetPixels(target, 0, 0, spots.length, 1, pixels)
  renderer.dispose()
  renderer.forceContextLoss()
  return spots.map(({ m, normal }, i) => {
    const at = places[i] ?? new Vector3(NaN), n = new Vector3(...normal)
    // 算式版以本地断面为坐标，把沿线方向转到 z
    const toLocal = new Matrix4().makeRotationY(frame.at(m).heading)
    const samples = lit.map((lampM) => {
      const [x, y, z] = frame.at(lampM).place(LAMP.lateral, LAMP.height)
      return { alongM: lampM - m, at: new Vector3(x - origin.x, y - origin.y, z - origin.z).applyMatrix4(toLocal) }
    }).filter(({ alongM }) => Math.abs(alongM) <= 20)
    return {
      m, shader: [...pixels.slice(i * 4, i * 4 + 2)],
      formula: [lampIrradiance(samples, at.clone().applyMatrix4(toLocal), n.clone().applyMatrix4(toLocal), { count, steady: isSteady ? STEADY : 0 }), areaIrradiance(field.uniforms, at, n)],
    }
  })
}

// ---- 带驾驶室的完整画面 ----

const live = { textures: 0, buffers: 0, framebuffers: 0, renderbuffers: 0 }, sheets = new Map<WebGLRenderbuffer, number>()
{
  // renderer.info 不数离屏画布，直接在显卡接口上数
  const gl = WebGL2RenderingContext.prototype
  const { createTexture, deleteTexture, createBuffer, deleteBuffer, createFramebuffer, deleteFramebuffer, createRenderbuffer, deleteRenderbuffer } = gl
  gl.createTexture = function () { live.textures++; return createTexture.call(this) }
  gl.deleteTexture = function (item) { if (item) live.textures--; deleteTexture.call(this, item) }
  gl.createBuffer = function () { live.buffers++; return createBuffer.call(this) }
  gl.deleteBuffer = function (item) { if (item) live.buffers--; deleteBuffer.call(this, item) }
  gl.createFramebuffer = function () { live.framebuffers++; return createFramebuffer.call(this) }
  gl.deleteFramebuffer = function (item) { if (item) live.framebuffers--; deleteFramebuffer.call(this, item) }
  gl.createRenderbuffer = function () { live.renderbuffers++; return createRenderbuffer.call(this) }
  gl.deleteRenderbuffer = function (item) { if (item) { live.renderbuffers--; sheets.delete(item) } deleteRenderbuffer.call(this, item) }
  // 深度和多重采样的颜色都在这里，每个采样 4 字节
  const { renderbufferStorage, renderbufferStorageMultisample } = gl, note = (own: WebGL2RenderingContext, bytes: number) => { const item = own.getParameter(own.RENDERBUFFER_BINDING) as WebGLRenderbuffer | null; if (item) sheets.set(item, bytes) }
  gl.renderbufferStorage = function (target, format, width, height) { renderbufferStorage.call(this, target, format, width, height); note(this, width * height * 4) }
  gl.renderbufferStorageMultisample = function (target, samples, format, width, height) { renderbufferStorageMultisample.call(this, target, samples, format, width, height); note(this, Math.max(1, samples) * width * height * 4) }
}
export type Memory = Readonly<typeof live & { programs: number }>
export const memory = (): Memory => ({ ...live, programs: world().renderer.info.programs?.length ?? 0 })

const vehicle = toVehicleData(await loadVehicle(rawVehicle)), words = text.hud.cab.words((action) => text.hud.keyName(DEFAULT_BINDINGS[action][0] ?? ''))
let cabin: WorldScene | undefined
/** 打开过带驾驶室的就用它，否则是只有隧道和车站的那一个 */
const world = (): WorldScene => cabin ?? currentWorld()
export function openCabin(width: number, height: number): void {
  close()
  cabin = createWorldScene(line, { vehicle, cab: { words } })
  cabin.resize(width, height)
  document.body.append(cabin.canvas)
}
export function close(): void {
  cabin?.dispose()
  cabin = undefined
  closePlain()
}
function draw({ frontM, timeS = 0, doorProgress = 0, events = [], gaze }: Shot): void {
  world().render(frontM, { timeS, doorProgress, events, gaze: { view: 'front', yaw: 0, pitch: 0, ...gaze } })
}
export function picture(shot: Shot): string {
  draw(shot)
  return world().canvas.toDataURL('image/png')
}
export const setQuality = (choice: QualityChoice): void => world().setQuality(choice)
export const setSteady = (isSteady: boolean): void => world().setSteady(isSteady)

export interface Tally {
  readonly width: number; readonly height: number; readonly farM: number; readonly lamps: number; readonly isToneMapped: boolean
  readonly shadowLamps: number; readonly people: number; readonly calls: number; readonly triangles: number
}
/** 画一次，数出这一档实际做了什么 */
export function tally(shot: Shot): Tally {
  draw(shot)
  const { canvas, scene, renderer } = world(), { calls, triangles } = renderer.info.render
  let people = 0, shadowLamps = 0
  scene.traverseVisible((object) => {
    if (object instanceof InstancedMesh && object.name.startsWith('body')) people += object.count
    if (object instanceof SpotLight && object.castShadow) shadowLamps++
  })
  return {
    width: canvas.width, height: canvas.height, farM: scene.fog instanceof Fog ? scene.fog.far : NaN, lamps: lampCountNow(), isToneMapped: renderer.toneMapping !== NoToneMapping,
    shadowLamps, people, calls, triangles,
  }
}
export interface Moves { /** 一帧里整幅画面搬了几次：解析多重采样，或从画布抄出来 */ readonly copies: number; readonly canvasSamples: number; /** 离屏的颜色和深度一共多少 MB */ readonly offscreenMB: number }
/** 画一帧，数整幅的搬运。这是显卡上最贵、又看不出来的一项 */
export function moves(shot: Shot): Moves {
  const gl = world().renderer.getContext() as WebGL2RenderingContext, { width } = world().canvas
  let copies = 0
  const blit = gl.blitFramebuffer.bind(gl), copy = gl.copyTexSubImage2D.bind(gl)
  gl.blitFramebuffer = (...args) => { if (args[2] - args[0] >= width) copies++; blit(...args) }
  gl.copyTexSubImage2D = (...args) => { if (args[6] >= width) copies++; copy(...args) }
  draw(shot)
  gl.blitFramebuffer = blit
  gl.copyTexSubImage2D = copy
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  world().renderer.state.reset()
  return { copies, canvasSamples: gl.getParameter(gl.SAMPLES) as number, offscreenMB: [...sheets.values()].reduce((sum, bytes) => sum + bytes, 0) / 1024 / 1024 }
}
/** 管片材质编译时挂上的那份灯表，就是着色器真的在用的 */
const lampCountNow = (): number => Number(lampUniforms()['lampCount']?.value)
function lampUniforms(): Record<string, { value: unknown }> {
  const uniforms: Record<string, { value: unknown }> = {}
  world().scene.traverse((object) => {
    if (!(object instanceof InstancedMesh) || object.name.startsWith('body') || object.name === 'shadows') return
    const material = (object as InstancedMesh<BufferGeometry, Material>).material
    material.onBeforeCompile({ uniforms, vertexShader: '', fragmentShader: '' } as Parameters<Material['onBeforeCompile']>[0], world().renderer)
  })
  return uniforms
}

function pixelsOf(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const context = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('没有二维画布')
  context.drawImage(canvas, 0, 0)
  return context.getImageData(0, 0, canvas.width, canvas.height).data
}
const lumaAt = (data: Uint8ClampedArray, i: number) => 0.3 * (data[i] ?? 0) + 0.59 * (data[i + 1] ?? 0) + 0.11 * (data[i + 2] ?? 0)

/** 只比后期：同一幅，做和不做各取一次。bloom 是变亮最多的地方加了多少，corner 是四角剩几成 */
export function postOnly({ frontM }: Shot): { readonly bloom: number; readonly corner: number } {
  const own = createWorldScene(line, { vehicle }), size = [960, 540] as const
  own.resize(...size)
  own.render(frontM)
  const done = pixelsOf(own.canvas)
  // 同一条路再走一遍，只把光晕和暗角减到 0；抗锯齿两边都有，才不会算进来
  const post = createPost(own.renderer)
  post.begin()
  own.renderer.render(own.scene, own.camera)
  post.finish(0)
  const raw = pixelsOf(own.canvas)
  post.dispose()
  own.dispose()
  let bloom = 0, before = 0, after = 0
  for (let y = 0; y < size[1]; y++) for (let x = 0; x < size[0]; x++) {
    const i = (y * size[0] + x) * 4
    bloom = Math.max(bloom, lumaAt(done, i) - lumaAt(raw, i))
    if (Math.min(x, size[0] - 1 - x) > 24 || Math.min(y, size[1] - 1 - y) > 24) continue
    before += lumaAt(raw, i)
    after += lumaAt(done, i)
  }
  return { bloom, corner: after / before }
}

/** 关掉站台灯的投影再画，有多少像素变了 */
export function shadowPixels(shot: Shot): number {
  const lamp = world().scene.getObjectByName('platform-lamp')
  if (!(lamp instanceof SpotLight)) throw new Error('没有站台灯')
  draw(shot)
  const shaded = pixelsOf(world().canvas)
  lamp.castShadow = false
  draw(shot)
  const plain = pixelsOf(world().canvas)
  lamp.castShadow = true
  let count = 0
  for (let i = 0; i < plain.length; i += 4) if (lumaAt(plain, i) - lumaAt(shaded, i) > 5) count++
  return count
}

const dustField = createLightField({ frame, halls })
/** 玻璃灰尘在这个里程有多亮。灯表照场景的办法换到驾驶室里 */
export function dustNow({ frontM }: Shot): number {
  const origin = frame.at(originMAt(frame, frontM)), { x, y, z, yaw, pitch, roll } = eyeOf(frame, frontM), { steady } = steadyNow()
  dustField.setSteady(steady)
  dustField.update(frontM, origin, 60)
  dustField.toCab(new Matrix4().makeRotationFromEuler(new Euler(pitch, -yaw, -roll, 'YXZ')).setPosition(x - origin.x, y - origin.y, z - origin.z).invert(), frontM - 1.6)
  return dustLevel(dustField.cab)
}
function steadyNow(): { readonly steady: boolean } {
  const uniforms: Record<string, { value: unknown }> = {}
  world().scene.traverse((object) => {
    if (object instanceof InstancedMesh && !object.name) (object as InstancedMesh<BufferGeometry, Material>).material.onBeforeCompile({ uniforms, vertexShader: '', fragmentShader: '' } as Parameters<Material['onBeforeCompile']>[0], world().renderer)
  })
  return { steady: Number(uniforms['lampSteady']?.value) > 0 }
}

/** 左轨面上、车头前方 16 m 那一小块 */
export function railGlance(shot: Shot): Glance {
  draw(shot)
  const { camera } = world(), origin = frame.at(originMAt(frame, shot.frontM)), [x, y, z] = frame.at(shot.frontM + 16).placeOnTrack(-0.7525, 0)
  camera.updateMatrixWorld()
  const at = new Vector3(x - origin.x, y - origin.y, z - origin.z).project(camera), u = (at.x + 1) / 2, v = (1 - at.y) / 2
  return glance(shot, [u - 0.0015, v - 0.004, u + 0.0015, v + 0.004])
}

export interface Glance { readonly mean: number; readonly darkest: number; readonly brightest: number; /** 三个通道都顶到头的像素占多少 */ readonly blown: number }
/** 画一次，取画面一块的亮度，0..255。坐标 0..1，左上为原点。画和读必须在同一个任务里，过后画布就清空了 */
export function glance(shot: Shot, [left, top, right, bottom]: readonly [number, number, number, number]): Glance {
  draw(shot)
  const { canvas } = world(), copy = new OffscreenCanvas(canvas.width, canvas.height), context = copy.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('没有二维画布')
  context.drawImage(canvas, 0, 0)
  const x = Math.floor(left * canvas.width), y = Math.floor(top * canvas.height), width = Math.max(1, Math.floor((right - left) * canvas.width)), height = Math.max(1, Math.floor((bottom - top) * canvas.height))
  const { data } = context.getImageData(x, y, width, height)
  let sum = 0, darkest = 255, brightest = 0, blown = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0, luma = 0.3 * r + 0.59 * g + 0.11 * b
    sum += luma
    darkest = Math.min(darkest, luma)
    brightest = Math.max(brightest, luma)
    if (Math.min(r, g, b) >= 254) blown++
  }
  const count = data.length / 4
  return { mean: sum / count, darkest, brightest, blown: blown / count }
}

/** 画一次，把 top 以下的画面分成 cols × rows 格，各格的平均亮度，一行一行排 */
export function deskCells(shot: Shot, top: number, cols: number, rows: number): number[] {
  draw(shot)
  const { canvas } = world(), small = new OffscreenCanvas(cols * 16, rows * 16), context = small.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('没有二维画布')
  context.imageSmoothingQuality = 'high'
  context.drawImage(canvas, 0, top * canvas.height, canvas.width, (1 - top) * canvas.height, 0, 0, small.width, small.height)
  return Array.from({ length: cols * rows }, (_, i) => {
    const { data } = context.getImageData((i % cols) * 16, Math.floor(i / cols) * 16, 16, 16)
    let sum = 0
    for (let p = 0; p < data.length; p += 4) sum += lumaAt(data, p)
    return sum / (data.length / 4)
  })
}

/**
 * 同一处连画多次，每次等显卡真做完，得到整帧耗时。lamps 改成每处算几盏，hasHeadlight 关前照灯，用来看钱花在哪一项上。
 * 几种画法要轮流量，免得机器忙闲不同算到某一种头上
 */
export function cost(shot: Shot, frames: number, { lamps, hasHeadlight = true, isWorldOnly = false }: { readonly lamps?: number; readonly hasHeadlight?: boolean; /** 不画驾驶室，不做后期 */ readonly isWorldOnly?: boolean } = {}): number[] {
  const { renderer } = world(), gl = renderer.getContext(), pixel = new Uint8Array(4), count = lampUniforms()['lampCount'], usual = count?.value
  if (count && lamps !== undefined) count.value = lamps
  setHeadlight(hasHeadlight)
  const spent: number[] = []
  for (let i = -3; i < frames; i++) {
    const fromMs = performance.now()
    if (isWorldOnly && i > -3) renderer.render(world().scene, world().camera)
    else draw({ ...shot, frontM: shot.frontM + i * 0.1 })
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    if (i >= 0) spent.push(performance.now() - fromMs) // 头几帧可能在编译
  }
  if (count) count.value = usual
  setHeadlight(true)
  return spent
}
/** 没有计时扩展时「自动」用的估法，照正常的刷新节奏画，不读回。和 cost 比，看估得准不准 */
export async function fenceCost(shot: Shot, frames: number): Promise<number[]> {
  const seen: number[] = [], meter = createFenceMeter(world().renderer.getContext() as WebGL2RenderingContext, (costMs) => { seen.push(costMs) })
  for (let i = 0; seen.length < frames && i < frames * 10; i++) {
    await new Promise(requestAnimationFrame)
    const fromMs = performance.now()
    draw({ ...shot, frontM: shot.frontM + i * 0.1 })
    meter.end(performance.now() - fromMs)
  }
  meter.drop()
  return seen
}
let postAlone: Post | undefined
/** 对照：只清屏也等显卡做完。它变慢就是机器上别的程序在用显卡，不是场景的事 */
export function costOfNothing(frames: number, step: 'none' | 'smooth' | 'finish' | 'sampled' = 'none'): number[] {
  const { renderer } = world(), gl = renderer.getContext(), pixel = new Uint8Array(4)
  postAlone ??= createPost(renderer)
  const post = postAlone
  return Array.from({ length: frames }, () => {
    const fromMs = performance.now()
    if (step !== 'none') {
      post.setSamples(step === 'sampled' ? 2 : 0)
      post.begin()
    }
    renderer.clear()
    if (step !== 'none') post.finish(step === 'smooth' ? 0 : 1)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return performance.now() - fromMs
  })
}
/** 「自动」要靠它量显卡 */
export const hasGpuTimer = (): boolean => world().renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2') !== null
export const resize = (width: number, height: number): void => world().resize(width, height)

/** 关掉或打开前照灯，用来证明它真的照到了东西 */
export function setHeadlight(isOn: boolean): void {
  const light = world().scene.getObjectByName('headlight')
  if (!(light instanceof SpotLight)) throw new Error('没有前照灯')
  light.visible = isOn
}
