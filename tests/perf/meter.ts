import type { Page } from 'playwright'
import { CLOCK_STEP } from './clock.ts'

// 性能专测共用：在浏览器一侧量每一帧，应用里没有给测试留口子。
// 三种时间分开记，不能互相代替：
//   gap    相邻两次屏幕刷新回调的间隔，受垂直同步限制，60 Hz 屏上最少约 16.7 ms；
//   script 应用这一帧的脚本耗时，不含显卡；
//   work   从这一帧开始，到读回一个像素、显卡确实画完为止。预算按它判。

export interface FrameSample {
  /** 浏览器给这一帧的原始时间戳，没有取整、没有平滑。gapMs 就是相邻两个相减 */
  readonly atMs: number
  readonly gapMs: number
  readonly scriptMs: number
  readonly workMs: number
  readonly draws: number
  readonly triangles: number
}
export interface Memory {
  /** 贴图和离屏画布，含多重采样和各级缩小图 */
  readonly textureBytes: number
  readonly targetBytes: number
  /** 从打开页面到现在，上面两项同时存活最多的时候一共多少。要了马上还的也抓得到；还掉的不重复加 */
  readonly peakBytes: number
  /** 同上，从最近一次 startSampling 起 */
  readonly clipPeakBytes: number
  /** 画布自己的颜色、深度和多重采样，浏览器分配，不算贴图，单独报 */
  readonly canvasBytes: number
  readonly bufferBytes: number
}
export interface About { readonly gpu: string; /** 画布实际的像素 */ readonly width: number; readonly height: number; /** 画布在页面上占多大，CSS 像素 */ readonly shownWidth: number; readonly shownHeight: number; readonly pageWidth: number; readonly pageHeight: number; readonly maxSamples: number; readonly userAgent: string; readonly pixelRatio: number; /** 和别的来源隔离了，时间戳才细 */ readonly isIsolated: boolean; /** 时间戳实测的分辨率 */ readonly clockStepMs: number }

/** 赶在页面脚本之前装上。写成字符串：tsx 会给具名函数加上页面里没有的辅助函数 */
export const METER = `(() => {
  const proto = WebGL2RenderingContext.prototype, G = WebGL2RenderingContext
  const meter = window.meterByTest = { gl: null, isOn: false, last: 0, samples: [], draws: 0, triangles: 0, live: 0, peak: 0, clipPeak: 0, textures: new Map(), targets: new Map(), buffers: new Map(), clickedAt: 0, firstDrawnAt: 0, crowd: 0, tellCrowd: null }
  // 每张存着属于哪个上下文、各部分多大。每次变化当场更新存活总数，峰值才不会漏
  const put = (group, item, gl, key, bytes, isWhole) => {
    const held = group.get(item) ?? { gl, parts: new Map() }
    if (isWhole) { for (const old of held.parts.values()) meter.live -= old; held.parts.clear() }
    meter.live += bytes - (held.parts.get(key) ?? 0)
    held.parts.set(key, bytes)
    group.set(item, held)
    meter.peak = Math.max(meter.peak, meter.live)
    meter.clipPeak = Math.max(meter.clipPeak, meter.live)
  }
  const drop = (group, item) => { for (const bytes of group.get(item)?.parts.values() ?? []) meter.live -= bytes; group.delete(item) }
  // 上下文丢了，里面的东西就都不在了
  const forget = (gl) => { for (const group of [meter.textures, meter.targets]) for (const [item, held] of [...group]) if (held.gl === gl) drop(group, item) }
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && kind.startsWith('webgl')) {
      meter.gl = context
      if (!this.meteredByTest) { this.meteredByTest = true; this.addEventListener('webglcontextlost', () => forget(context)) }
    }
    return context
  }
  const trianglesOf = (mode, count) => mode === G.TRIANGLES ? count / 3 : mode === G.TRIANGLE_STRIP || mode === G.TRIANGLE_FAN ? Math.max(0, count - 2) : 0
  const wrap = (name, note) => { const real = proto[name]; proto[name] = function (...args) { const result = real.apply(this, args); note.call(this, args); return result } }
  const drew = (mode, count, times) => { meter.draws++; meter.triangles += trianglesOf(mode, count) * times }
  wrap('drawElements', ([mode, count]) => drew(mode, count, 1))
  wrap('drawArrays', ([mode, , count]) => drew(mode, count, 1))
  // 只在被问到的那一帧数乘客，采样时不数：查绑定也要花时间。只有乘客逐实例带步态（stance）
  const countCrowd = (gl, times) => {
    const at = gl.getAttribLocation(gl.getParameter(G.CURRENT_PROGRAM), 'stance')
    if (at >= 0 && gl.getVertexAttrib(at, G.VERTEX_ATTRIB_ARRAY_DIVISOR) === 1) meter.crowd += times
  }
  wrap('drawElementsInstanced', function ([mode, count, , , times]) { drew(mode, count, times); if (meter.tellCrowd) countCrowd(this, times) })
  wrap('drawArraysInstanced', ([mode, , count, times]) => drew(mode, count, times))

  const BYTES = new Map([[G.R8, 1], [G.RG8, 2], [G.RGB8, 4], [G.SRGB8, 4], [G.RGBA8, 4], [G.SRGB8_ALPHA8, 4], [G.R11F_G11F_B10F, 4], [G.RGB10_A2, 4], [G.R16F, 2], [G.RG16F, 4], [G.RGBA16F, 8], [G.R32F, 4], [G.RG32F, 8], [G.RGBA32F, 16],
    [G.DEPTH_COMPONENT16, 2], [G.DEPTH_COMPONENT24, 4], [G.DEPTH_COMPONENT32F, 4], [G.DEPTH24_STENCIL8, 4], [G.DEPTH32F_STENCIL8, 8], [G.RGBA, 4], [G.RGB, 4], [G.RED, 1], [G.RG, 2], [G.LUMINANCE, 1], [G.ALPHA, 1]])
  const bytesOf = (format) => BYTES.get(format) ?? 16 // 不认识的按最大算
  const BINDING = new Map([[G.TEXTURE_2D, G.TEXTURE_BINDING_2D], [G.TEXTURE_CUBE_MAP, G.TEXTURE_BINDING_CUBE_MAP], [G.TEXTURE_3D, G.TEXTURE_BINDING_3D], [G.TEXTURE_2D_ARRAY, G.TEXTURE_BINDING_2D_ARRAY]])
  const isFace = (target) => target >= G.TEXTURE_CUBE_MAP_POSITIVE_X && target <= G.TEXTURE_CUBE_MAP_NEGATIVE_Z
  const bound = (gl, target) => gl.getParameter(BINDING.get(isFace(target) ? G.TEXTURE_CUBE_MAP : target))
  const store = (gl, target, levels, format, width, height, depth = 1) => {
    let bytes = 0
    for (let i = 0; i < levels; i++) bytes += Math.max(1, width >> i) * Math.max(1, height >> i) * depth * bytesOf(format)
    const texture = bound(gl, target)
    if (texture) put(meter.textures, texture, gl, 'all', bytes * (target === G.TEXTURE_CUBE_MAP ? 6 : 1), true)
  }
  const image = (gl, target, level, bytes) => { const texture = bound(gl, target); if (texture) put(meter.textures, texture, gl, target + ':' + level, bytes) }
  wrap('texStorage2D', function (a) { store(this, ...a) })
  wrap('texStorage3D', function (a) { store(this, ...a) })
  wrap('texImage2D', function (a) {
    const [target, level, format] = a, source = a[a.length - 1], isSized = a.length >= 8
    const width = isSized ? a[3] : source.width ?? 0, height = isSized ? a[4] : source.height ?? 0
    image(this, target, level, width * height * bytesOf(format))
  })
  wrap('texImage3D', function ([target, level, format, width, height, depth]) { image(this, target, level, width * height * depth * bytesOf(format)) })
  wrap('copyTexImage2D', function ([target, level, format, , , width, height]) { image(this, target, level, width * height * bytesOf(format)) })
  wrap('compressedTexImage2D', function (a) { image(this, a[0], a[1], typeof a[6] === 'number' ? a[6] : a[6]?.byteLength ?? 0) })
  wrap('compressedTexImage3D', function (a) { image(this, a[0], a[1], typeof a[7] === 'number' ? a[7] : a[7]?.byteLength ?? 0) })
  // 一次要齐的已经按级数算过；没要齐的，从最大那级一路缩到 1
  wrap('generateMipmap', function ([target]) {
    const texture = bound(this, target), held = texture && meter.textures.get(texture)
    if (!held || held.parts.has('all')) return
    for (const [key, bytes] of [...held.parts]) {
      const [face, level] = key.split(':').map(Number), last = Math.ceil(Math.log2(Math.max(2, bytes)) / 2)
      if (level !== 0) continue
      for (let i = 1, left = bytes / 4; i <= last && left >= 1; i++, left /= 4) put(meter.textures, texture, this, face + ':' + i, left)
    }
  })
  wrap('deleteTexture', ([texture]) => drop(meter.textures, texture))
  const storeTarget = (gl, samples, format, width, height) => { const target = gl.getParameter(G.RENDERBUFFER_BINDING); if (target) put(meter.targets, target, gl, 'all', Math.max(1, samples) * width * height * bytesOf(format), true) }
  wrap('renderbufferStorage', function ([, format, width, height]) { storeTarget(this, 1, format, width, height) })
  wrap('renderbufferStorageMultisample', function ([, samples, format, width, height]) { storeTarget(this, samples, format, width, height) })
  wrap('deleteRenderbuffer', ([target]) => drop(meter.targets, target))
  wrap('bufferData', function ([target, data]) {
    const buffer = this.getParameter(target === G.ELEMENT_ARRAY_BUFFER ? G.ELEMENT_ARRAY_BUFFER_BINDING : target === G.UNIFORM_BUFFER ? G.UNIFORM_BUFFER_BINDING : G.ARRAY_BUFFER_BINDING)
    if (buffer) meter.buffers.set(buffer, typeof data === 'number' ? data : data?.byteLength ?? 0)
  })
  wrap('deleteBuffer', ([buffer]) => meter.buffers.delete(buffer))
  meter.memory = () => {
    const sum = (values) => [...values].reduce((total, value) => total + value, 0), { gl } = meter, samples = gl.getParameter(gl.SAMPLES)
    const pixels = gl.drawingBufferWidth * gl.drawingBufferHeight
    const heldIn = (group) => sum([...group.values()].map(({ parts }) => sum(parts.values())))
    return { textureBytes: heldIn(meter.textures), targetBytes: heldIn(meter.targets), peakBytes: meter.peak, clipPeakBytes: meter.clipPeak, canvasBytes: pixels * 4 * (2 + 2 * Math.max(1, samples)), bufferBytes: sum(meter.buffers.values()) }
  }

  const real = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4)
  window.requestAnimationFrame = (callback) => real((at) => {
    const from = performance.now()
    meter.draws = meter.triangles = meter.crowd = 0
    callback(at)
    const { gl, draws, triangles } = meter
    if (!gl || draws === 0) return // 没重画的空转不算工作帧
    if (meter.tellCrowd) { meter.tellCrowd(meter.crowd); meter.tellCrowd = null }
    const scriptMs = performance.now() - from
    if (meter.clickedAt && !meter.firstDrawnAt) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); meter.firstDrawnAt = performance.now() }
    if (!meter.isOn) return
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel) // 等显卡真的做完
    const workMs = performance.now() - from
    if (meter.last) meter.samples.push([at, at - meter.last, scriptMs, workMs, draws, triangles])
    meter.last = at
  })
})()`

export const startSampling = (page: Page): Promise<void> => page.evaluate('Object.assign(window.meterByTest, { isOn: true, last: 0, samples: [], clipPeak: window.meterByTest.live }) && undefined')
/** peakBytes 是这一段里贴图和离屏同时存活最多的时候 */
export async function stopSampling(page: Page): Promise<{ readonly frames: FrameSample[]; readonly peakBytes: number }> {
  const { rows, peakBytes } = await page.evaluate('(() => { const meter = window.meterByTest; meter.isOn = false; return { rows: meter.samples, peakBytes: meter.clipPeak } })()') as { rows: [number, number, number, number, number, number][]; peakBytes: number }
  return { frames: rows.map(([atMs, gapMs, scriptMs, workMs, draws, triangles]) => ({ atMs, gapMs, scriptMs, workMs, draws, triangles })), peakBytes }
}
/** 下一帧画了几个乘客。不要在采样当中问 */
export const crowdNow = (page: Page): Promise<number> => page.evaluate('new Promise((resolve) => { window.meterByTest.tellCrowd = resolve })')
export const readMemory = (page: Page): Promise<Memory> => page.evaluate('window.meterByTest.memory()')
export const readAbout = (page: Page): Promise<About> => page.evaluate(`(() => {
  const { gl } = window.meterByTest, own = gl.getExtension('WEBGL_debug_renderer_info')
  return { gpu: own ? gl.getParameter(own.UNMASKED_RENDERER_WEBGL) : '未知', width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, shownWidth: gl.canvas.clientWidth, shownHeight: gl.canvas.clientHeight, pageWidth: innerWidth, pageHeight: innerHeight, maxSamples: gl.getParameter(gl.MAX_SAMPLES), userAgent: navigator.userAgent, pixelRatio: devicePixelRatio, isIsolated: crossOriginIsolated, clockStepMs: ${CLOCK_STEP} }
})()`)

export interface Spread { readonly p50: number; readonly p95: number; readonly p99: number; readonly max: number; readonly mean: number }
/** 百分位取「至少这么多样本不超过它」的那一个，不插值，也不剔除任何样本 */
export function spreadOf(values: readonly number[]): Spread {
  if (values.length === 0) throw new RangeError('没有样本')
  const sorted = [...values].sort((a, b) => a - b), at = (share: number) => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? NaN
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), mean: values.reduce((sum, value) => sum + value, 0) / values.length }
}
export const megabytes = (bytes: number): number => bytes / 1024 / 1024
