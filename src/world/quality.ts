import {
  BufferAttribute, BufferGeometry, GLSL3, LinearFilter, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, Scene, SRGBColorSpace, Vector2, WebGLRenderTarget,
  type IUniform, type WebGLRenderer,
} from 'three'
import { CROWD_SIZES } from './crowd.ts'
import type { LampCount } from './lights.ts'

// 画质档、「自动」的规则和后期，见 docs/02 第 11.3、11.6 节。

export const QUALITY_CHOICES = ['auto', 'low', 'medium', 'high'] as const
export type QualityChoice = (typeof QUALITY_CHOICES)[number]

export interface Tier {
  /** 渲染比例，乘在屏幕像素比上 */
  readonly scale: number
  readonly aheadM: number
  readonly lamps: LampCount
  /** 色调映射、泛光和暗角 */
  readonly hasPost: boolean
  readonly hasShadow: boolean
  /** 各档合成时都抹一遍锯齿；高档另外每个像素画两个样点 */
  readonly isSmoother: boolean
  readonly crowd: number
}
export const TIERS: Readonly<Record<Exclude<QualityChoice, 'auto'>, Tier>> = {
  low: { scale: 0.7, aheadM: 240, lamps: 2, hasPost: false, hasShadow: false, isSmoother: false, crowd: CROWD_SIZES.low },
  medium: { scale: 1, aheadM: 360, lamps: 4, hasPost: true, hasShadow: false, isSmoother: false, crowd: CROWD_SIZES.normal },
  high: { scale: 1, aheadM: 360, lamps: 4, hasPost: true, hasShadow: true, isSmoother: true, crowd: CROWD_SIZES.high },
}
/**
 * 中高档的色调映射：曝光补到和低档差不多亮；灯体乘上 glowGain，映射之后仍然是画面里最亮的；
 * 映射会让颜色变淡，站灯的颜色先乘方加浓，三站的冷暖才还分得开
 */
export const GRADE = { exposure: 0.98, glowGain: 10, tintPower: 1.7 } as const
/** 自动只调渲染比例，档位始终是中档，画面才不会突然变样 */
export const tierOf = (choice: QualityChoice): Tier => TIERS[choice === 'auto' ? 'medium' : choice]

// ---- 自动 ----

export const AUTO = {
  slowMs: 18, slowForMs: 3000, fastMs: 12, fastForMs: 10_000, step: 0.1, least: 0.6, most: 1,
  /** 隔了这么久没有新的一帧，说明停过，之前的不算 */
  breakMs: 1000,
  /** 再高看不出差别，只会更慢 */
  mostPixelRatio: 2,
  /** 高密度屏上画布最多这么多像素。慢全慢在显卡填像素上，再多就跟不上 60 Hz；字仍比像素比 1 的屏清楚 */
  mostPixels: 1920 * 1080 * 1.5,
  /** 高档每个像素存两个样点，显存多一倍多，上限低一些才装得进 96 MB。样点总数仍比中档多 */
  mostSmootherPixels: 1920 * 1080,
} as const

export interface AutoScale {
  readonly scale: number
  /** 一帧的耗时，脚本加显卡，不含等屏幕刷新的时间 */
  note(costMs: number, nowMs: number): void
  /** 比例不变，之前的帧不算了 */
  interrupt(): void
  reset(): void
}

export function createAutoScale(): AutoScale {
  let scale: number = AUTO.most, frames: { readonly atMs: number; readonly costMs: number }[] = []
  /** 从什么时候起、连续 3 秒的帧才算一窗 */
  let sinceMs: number | null = null, fastSinceMs: number | null = null
  const restart = (): void => {
    frames = []
    sinceMs = fastSinceMs = null
  }
  const move = (by: number): void => {
    scale = Math.round((scale + by) * 10) / 10
    restart()
  }
  return {
    get scale() { return scale },
    note(costMs, nowMs) {
      const last = frames.at(-1)
      if (last && (nowMs - last.atMs > AUTO.breakMs || nowMs < last.atMs)) restart()
      frames.push({ atMs: nowMs, costMs })
      sinceMs ??= nowMs
      while (frames[0] && nowMs - frames[0].atMs > AUTO.slowForMs) frames.shift()
      const sorted = frames.map((frame) => frame.costMs).sort((a, b) => a - b), p95 = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
      if (p95 < AUTO.fastMs) fastSinceMs ??= nowMs
      else fastSinceMs = null
      if (nowMs - sinceMs >= AUTO.slowForMs && p95 > AUTO.slowMs && scale > AUTO.least) move(-AUTO.step)
      else if (fastSinceMs !== null && nowMs - fastSinceMs >= AUTO.fastForMs && scale < AUTO.most) move(AUTO.step)
    },
    interrupt: restart,
    reset() {
      scale = AUTO.most
      restart()
    },
  }
}

export interface View { readonly width: number; readonly height: number; readonly devicePixelRatio: number; readonly scale: number; readonly isSmoother?: boolean }
/** 画布每个 CSS 像素画几个点 */
export function pixelRatioFor({ width, height, devicePixelRatio, scale, isSmoother = false }: View): number {
  // 屏幕本来就是一比一的，不因为窗口大而变糊
  const most = Math.max(1, Math.sqrt((isSmoother ? AUTO.mostSmootherPixels : AUTO.mostPixels) / (width * height)))
  return Math.min(devicePixelRatio, AUTO.mostPixelRatio, most) * scale
}

// ---- 量显卡 ----

/** 扩展里的两个常数，类型库里没有 */
const TIME_ELAPSED = 0x88bf, GPU_DISJOINT = 0x8fbb
const MOST_WAITING = 4

export interface Clock {
  now(): number
  /** 过 ms 毫秒做一次，返回值用来取消 */
  later(run: () => void, ms: number): () => void
}
const CLOCK: Clock = {
  now: () => performance.now(),
  later(run, ms) {
    const id = setTimeout(run, ms)
    return () => clearTimeout(id)
  },
}

/** 两种量法都不等显卡：结果出来了再取，不拖慢正在画的帧 */
interface GpuMeter {
  begin(): void
  /** scriptMs 是这一帧的脚本耗时；显卡的结果晚一点才到，到了一起报 */
  end(scriptMs: number): void
  /** 还没出来的都不要了 */
  drop(): void
}
function createTimerMeter(gl: WebGL2RenderingContext, onCost: (costMs: number) => void): GpuMeter {
  let waiting: { readonly query: WebGLQuery; readonly scriptMs: number }[] = [], open: WebGLQuery | null = null
  const collect = (): void => {
    const isDisjoint = gl.getParameter(GPU_DISJOINT) === true // 显卡被别的事打断过，这几次都不准
    waiting = waiting.filter(({ query, scriptMs }) => {
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return true
      const ns: unknown = gl.getQueryParameter(query, gl.QUERY_RESULT)
      gl.deleteQuery(query)
      if (!isDisjoint && typeof ns === 'number') onCost(scriptMs + ns / 1e6)
      return false
    })
  }
  return {
    begin() {
      if (gl.isContextLost()) return
      collect()
      if (waiting.length >= MOST_WAITING) return
      open = gl.createQuery()
      if (open) gl.beginQuery(TIME_ELAPSED, open)
    },
    end(scriptMs) {
      if (!open) return
      gl.endQuery(TIME_ELAPSED)
      waiting.push({ query: open, scriptMs })
      open = null
    },
    drop() {
      for (const { query } of waiting) gl.deleteQuery(query)
      waiting = []
    },
  }
}

/** 隔这么久问一次栅栏。浏览器会把连着的定时拖到 4 毫秒，所以误差在正负 2 毫秒以内 */
const ASK_EVERY_MS = 1
/**
 * 浏览器不给计时扩展时的估法：画完插一道栅栏，隔一会儿问一声到了没有。
 * 显卡一帧接一帧地做，所以从「交出去」和「上一帧做完」里较晚的一刻算起，到这道栅栏做完为止。
 * 做完的那一刻落在前后两次问之间，取正中
 */
export function createFenceMeter(gl: WebGL2RenderingContext, onCost: (costMs: number) => void, { now, later }: Clock = CLOCK): GpuMeter {
  let waiting: { readonly sync: WebGLSync; readonly sentMs: number; readonly scriptMs: number }[] = [], doneMs = -Infinity, askedMs = -Infinity, cancel: (() => void) | null = null
  function drop(): void {
    cancel?.()
    cancel = null
    for (const { sync } of waiting) gl.deleteSync(sync)
    waiting = []
  }
  function ask(): void {
    cancel = null
    if (gl.isContextLost()) { drop(); return }
    const atMs = now()
    for (let first = waiting[0]; first && gl.getSyncParameter(first.sync, gl.SYNC_STATUS) === gl.SIGNALED; first = waiting[0]) {
      const { sync, sentMs, scriptMs } = first, startMs = Math.max(sentMs, doneMs)
      doneMs = Math.max(startMs, (Math.max(startMs, askedMs) + atMs) / 2)
      gl.deleteSync(sync)
      waiting.shift()
      onCost(scriptMs + doneMs - startMs)
    }
    askedMs = atMs
    if (waiting.length > 0) cancel = later(ask, ASK_EVERY_MS)
  }
  return {
    begin() {},
    end(scriptMs) {
      if (gl.isContextLost() || waiting.length >= MOST_WAITING) return
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      if (!sync) return
      gl.flush() // 不推一把，栅栏可能一直留在浏览器手里
      waiting.push({ sync, sentMs: now(), scriptMs })
      cancel ??= later(ask, ASK_EVERY_MS)
    },
    drop,
  }
}

// ---- 自动：量和调合在一起，驾驶和全网漫游共用 ----

export interface Pace {
  /** 现在该乘多少 */
  readonly scale: number
  /**
   * 画一帧并量它。scale 可能因此变了，调用方在下一帧之前改尺寸：改尺寸会清空画布。
   * isIdle 是画面没在动：暂停着，或者有意隔很久才画一次。这时只画不量，显卡闲着会降频，量了也不准
   */
  run(paint: () => void, isIdle?: boolean): void
  /** 换了视角、线路或窗口大小：比例不变，前后两段不连着算 */
  interrupt(): void
  reset(): void
  dispose(): void
}
/** 停这么久才算停过。快屏上偶尔有一帧和上一帧相同，不算 */
const IDLE_MS = 100

/** 显卡把前面交给它的活干完了没有，问一次走一步，不停下来等。最多问这么多毫秒 */
export function* gpuIdle(renderer: WebGLRenderer, mostMs: number): Generator<void> {
  const gl = renderer.getContext()
  if (!('fenceSync' in gl)) return
  const own = gl as WebGL2RenderingContext, fence = own.fenceSync(own.SYNC_GPU_COMMANDS_COMPLETE, 0), untilMs = performance.now() + mostMs
  own.flush()
  while (fence && performance.now() < untilMs && own.clientWaitSync(fence, 0, 0) === own.TIMEOUT_EXPIRED) yield
  own.deleteSync(fence)
}

export function createPace(gl: WebGLRenderingContext | WebGL2RenderingContext, clock: Clock = CLOCK): Pace {
  const auto = createAutoScale(), note = (costMs: number): void => auto.note(costMs, clock.now())
  // three 早已只用 WebGL 2，这里的判断是给类型看的
  const own = 'fenceSync' in gl ? gl : null
  const meter = own && (own.getExtension('EXT_disjoint_timer_query_webgl2') ? createTimerMeter(own, note) : createFenceMeter(own, note, clock))
  let movedMs = -Infinity
  const interrupt = (): void => {
    meter?.drop()
    auto.interrupt()
  }
  return {
    get scale() { return auto.scale },
    run(paint, isIdle = false) {
      const fromMs = clock.now()
      if (isIdle) {
        paint()
        if (fromMs - movedMs >= IDLE_MS) interrupt()
        return
      }
      movedMs = fromMs
      meter?.begin()
      paint()
      meter?.end(clock.now() - fromMs)
    },
    interrupt,
    reset() {
      meter?.drop()
      auto.reset()
    },
    dispose() { meter?.drop() },
  }
}

// ---- 后期 ----
// 场景画在一张离屏的画面上，色调映射和屏幕编码仍在各材质里做，城市和文字才能照自己的颜色画，也不必用浮点格式。
// 然后从缩小的图上算光晕，光晕、暗角和抗锯齿合在一遍里画到画布上。
// 画布自己不多重采样：那样每帧要把四倍的画面解析、搬出来再叠回去，比画隧道本身还贵。

/** 泛光画布是画面的几分之一 */
const BLOOM_SHRINK = 4
export const POST = { bloom: 0.2, vignette: 0.26 } as const

const VERTEX = `precision highp float; in vec3 position; out vec2 at; void main() { at = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`
const HEAD = `precision highp float; in vec2 at; out vec4 result; uniform sampler2D source; uniform vec2 texel;
  float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }`
/** 取亮处。十六个像素一平均，远处的小灯才不会一帧亮一帧灭 */
const BRIGHT = `${HEAD}
  void main() {
    vec3 sum = vec3(0.0);
    for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++) {
      vec3 c = texture(source, at + (vec2(x, y) * 2.0 - 1.0) * texel).rgb;
      sum += c * smoothstep(0.72, 0.95, lumaOf(c));
    }
    result = vec4(sum * 0.25, 1.0);
  }`
/** 九点高斯，借线性插值只取五次 */
const BLUR = `${HEAD} uniform vec2 along;
  void main() {
    vec3 sum = texture(source, at).rgb * 0.227027;
    vec2 one = along * texel;
    sum += (texture(source, at + one * 1.384615).rgb + texture(source, at - one * 1.384615).rgb) * 0.316216;
    sum += (texture(source, at + one * 3.230769).rgb + texture(source, at - one * 3.230769).rgb) * 0.070270;
    result = vec4(sum, 1.0);
  }`
/** 沿着边的方向抹一下，斜线和细亮线上的锯齿变软。画面的 alpha 不满 1 的地方是台面上的字，不抹；再加光晕、乘暗角 */
const FINISH = `${HEAD} uniform sampler2D halo; uniform float bloom; uniform float vignette;
  vec3 smoothed() {
    vec4 here = texture(source, at);
    vec3 middle = here.rgb;
    if (here.a < 0.99) return middle;
    float nw = lumaOf(texture(source, at + vec2(-1.0, 1.0) * texel).rgb), ne = lumaOf(texture(source, at + texel).rgb);
    float sw = lumaOf(texture(source, at - texel).rgb), se = lumaOf(texture(source, at + vec2(1.0, -1.0) * texel).rgb), m = lumaOf(middle);
    float low = min(m, min(min(nw, ne), min(sw, se))), high = max(m, max(max(nw, ne), max(sw, se)));
    if (high - low < max(0.03, high * 0.12)) return middle;
    vec2 dir = vec2((sw + se) - (nw + ne), (nw + sw) - (ne + se));
    dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078)), -8.0, 8.0) * texel;
    vec3 narrow = 0.5 * (texture(source, at - dir / 6.0).rgb + texture(source, at + dir / 6.0).rgb);
    vec3 wide = narrow * 0.5 + 0.25 * (texture(source, at - dir * 0.5).rgb + texture(source, at + dir * 0.5).rgb);
    float wideLuma = lumaOf(wide);
    return wideLuma < low || wideLuma > high ? narrow : wide;
  }
  void main() {
    vec2 off = at - 0.5;
    vec3 color = smoothed() * (1.0 - vignette * smoothstep(0.12, 0.52, dot(off, off)));
    if (bloom > 0.0) color += texture(halo, at).rgb * bloom;
    result = vec4(color, 1.0);
  }`

export type Samples = 0 | 2 | 4
export interface Post {
  /** 每个像素画几个样点，一帧解析一次。0 是一个；2 是三站的高档；全网满是细楼和栏杆，中档就用 2，高档用 4 */
  setSamples(samples: Samples): void
  /** 着色器先交出去编 */
  warm(): void
  /** 这一帧从这里开始，之后画的都进离屏画面。大小跟着画布 */
  begin(): void
  /** 全部画完以后调用，画到画布上。amount 是光晕和暗角的轻重，0 至 1，低档和车外是 0 */
  finish(amount: number): void
  dispose(): void
}

const SHEET = { minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false } as const
/** 画在这里和画在画布上一模一样：材质照常做色调映射、照屏幕编码。three 只对标成 XR 的目标这样做 */
function asScreen(target: WebGLRenderTarget): WebGLRenderTarget {
  target.texture.colorSpace = SRGBColorSpace
  target.texture.internalFormat = 'RGBA8' // 材质已经编码过，贴图不能再编码一次
  return Object.assign(target, { isXRRenderTarget: true })
}
/** 多重采样的帧缓冲。three 自己的那种每画一遍就解析一次，一帧要画三四遍，所以自己管，只解析一次 */
function createSampled({ state }: WebGLRenderer, gl: WebGL2RenderingContext, width: number, height: number, samples: number) {
  const framebuffer = gl.createFramebuffer(), color = gl.createRenderbuffer(), depth = gl.createRenderbuffer()
  state.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  for (const [item, format, at] of [[color, gl.RGBA8, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]] as const) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, item)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, item)
  }
  gl.bindRenderbuffer(gl.RENDERBUFFER, null)
  return {
    framebuffer,
    dispose() {
      state.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteFramebuffer(framebuffer)
      gl.deleteRenderbuffer(color)
      gl.deleteRenderbuffer(depth)
    },
  }
}

export function createPost(renderer: WebGLRenderer): Post {
  const size = new Vector2(), camera = new OrthographicCamera(), scene = new Scene(), triangle = new BufferGeometry()
  triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const pass = (fragmentShader: string, uniforms: Record<string, IUniform> = {}): RawShaderMaterial =>
    new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, blending: NoBlending, uniforms: { source: { value: null }, texel: { value: new Vector2() }, ...uniforms } })
  const small = [0, 1].map(() => new WebGLRenderTarget(1, 1, { depthBuffer: false, ...SHEET })) as [WebGLRenderTarget, WebGLRenderTarget]
  const along = { value: new Vector2() }, strength = { bloom: { value: 0 }, vignette: { value: 0 }, halo: { value: small[0].texture } }
  const bright = pass(BRIGHT), blur = pass(BLUR, { along }), over = pass(FINISH, strength)
  const sheet = new Mesh(triangle, bright)
  sheet.frustumCulled = false
  scene.add(sheet)
  /** 画好的一整幅，合成时读它。不多重采样时直接画在它上面 */
  const frame = asScreen(new WebGLRenderTarget(1, 1, { ...SHEET, stencilBuffer: true }))
  const context = renderer.getContext(), gl = context instanceof WebGL2RenderingContext ? context : null // three 早已只用 WebGL 2，这里的判断是给类型看的
  let samples: Samples = 0, sampled: { readonly target: WebGLRenderTarget; readonly store: ReturnType<typeof createSampled> } | null = null
  const drop = (): void => {
    sampled?.store.dispose()
    sampled = null
  }

  function fit(): void {
    renderer.getDrawingBufferSize(size)
    if (frame.width !== size.x || frame.height !== size.y) {
      drop()
      frame.setSize(size.x, size.y)
      const width = Math.max(1, Math.ceil(size.x / BLOOM_SHRINK)), height = Math.max(1, Math.ceil(size.y / BLOOM_SHRINK))
      for (const target of small) target.setSize(width, height)
    }
    if (samples === 0 || sampled || !gl) return
    const store = createSampled(renderer, gl, size.x, size.y, samples), target = asScreen(new WebGLRenderTarget(size.x, size.y, { stencilBuffer: true }))
    // three 的公开接口，类型库漏了
    ;(renderer as WebGLRenderer & { setRenderTargetFramebuffer(target: WebGLRenderTarget, framebuffer: WebGLFramebuffer): void }).setRenderTargetFramebuffer(target, store.framebuffer)
    sampled = { target, store }
  }
  /** 画完了：深度用不到了，先说明不要，显卡就不必存；多重采样的解析进 frame */
  function settle(): void {
    if (!gl) return
    if (!sampled) {
      renderer.setRenderTarget(frame)
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_STENCIL_ATTACHMENT])
      return
    }
    renderer.initRenderTarget(frame)
    // three 没有「解析到这张贴图」的接口，只能取它建好的帧缓冲
    const { __webglFramebuffer: own } = renderer.properties.get(frame) as { readonly __webglFramebuffer: WebGLFramebuffer }, { framebuffer } = sampled.store
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer)
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, own)
    gl.blitFramebuffer(0, 0, size.x, size.y, 0, 0, size.x, size.y, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT])
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
  function draw(material: RawShaderMaterial, source: WebGLRenderTarget, to: WebGLRenderTarget | null): void {
    const { width, height } = source, { source: input, texel } = material.uniforms
    if (input) input.value = source.texture
    if (texel) (texel.value as Vector2).set(1 / width, 1 / height)
    sheet.material = material
    const { autoClear } = renderer
    renderer.autoClear = false
    renderer.setRenderTarget(to)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.autoClear = autoClear
  }

  return {
    setSamples(next) {
      if (next === samples) return
      samples = next
      drop()
      // 多重采样时深度在另一处，这张就不必再带
      frame.dispose()
      frame.depthBuffer = samples === 0
    },
    warm() { for (const material of [bright, blur, over]) { sheet.material = material; renderer.compile(scene, camera) } },
    begin() {
      fit()
      renderer.setRenderTarget(sampled?.target ?? frame)
    },
    finish(amount) {
      const [a, b] = small
      settle()
      if (amount > 0) {
        draw(bright, frame, a)
        along.value.set(1, 0)
        draw(blur, a, b)
        along.value.set(0, 1)
        draw(blur, b, a)
      }
      strength.bloom.value = POST.bloom * amount
      strength.vignette.value = POST.vignette * amount
      draw(over, frame, null)
    },
    dispose() {
      drop()
      for (const item of [triangle, bright, blur, over, frame, ...small]) item.dispose()
    },
  }
}
