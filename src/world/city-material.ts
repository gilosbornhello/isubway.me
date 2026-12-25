import {
  AddEquation, BackSide, CustomBlending, DoubleSide, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, SrcAlphaFactor, Vector2, Vector3, Vector4, ZeroFactor, type IUniform, type ShaderMaterialParameters,
} from 'three'

// 城市材质的共用部分：冷的天光加一点暖的斜阳，远处化进天色。颜色直接按屏幕上的数值写，不再换算。
// 所有材质共用一组参数，每帧只改一处。地面在 city-ground.ts，楼在 city-building.ts。

export const SLOT_POINTS = 32
export const rgb = (hex: number): [number, number, number] => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255]
export const PALETTE = {
  sky: 0x86a7bb, horizon: 0xdbe1e0, sea: 0x739aa8, river: 0x6b98a4, road: 0xe6e3da, street: 0xd9d5cb, deck: 0xcfccc4, shade: 0x8c9290,
} as const

export const color = (hex: number) => new Vector3(...rgb(hex))
export interface CityUniforms {
  readonly [name: string]: IUniform
  readonly focusAt: { value: Vector3 }
  readonly eyeAt: { value: Vector3 }
  readonly hazeM: { value: Vector2 }
  /** 近处细楼画到多远；0 是全用粗体块 */
  readonly reachM: { value: number }
  /** 一弧度多少像素，用来保证细线不窄于规定的像素 */
  readonly pxPerRad: { value: number }
  /** 剖口沿线的横线：x、z、半宽、朝向 */
  readonly slot: { value: Vector4[] }
  readonly slotBox: { value: Vector4 }
  /** 列车前、中、后三点。它上方的高架路面揭开，从车外才看得见车 */
  readonly cover: { value: Vector2[] }
  /** 从多高往上揭、往两边揭多宽。宽 0 是不揭 */
  readonly coverM: { value: Vector2 }
}
export const createCityUniforms = (): CityUniforms => ({
  focusAt: { value: new Vector3() }, eyeAt: { value: new Vector3() }, hazeM: { value: new Vector2(2000, 9000) }, reachM: { value: 0 }, pxPerRad: { value: 1000 },
  slot: { value: Array.from({ length: SLOT_POINTS }, () => new Vector4()) }, slotBox: { value: new Vector4(1, 1, -1, -1) },
  cover: { value: Array.from({ length: 3 }, () => new Vector2()) }, coverM: { value: new Vector2() },
  sun: { value: new Vector3(-0.52, 0.74, 0.43).normalize() }, horizon: { value: color(PALETTE.horizon) },
})

const HEAD = `
  uniform vec3 focusAt; uniform vec3 eyeAt; uniform vec2 hazeM; uniform float reachM; uniform float pxPerRad; uniform vec3 sun; uniform vec3 horizon;
  uniform vec4 slot[${SLOT_POINTS}]; uniform vec4 slotBox;
  // 在 p 到 q 这条边左侧多远。宽度收成一点的边不算数
  float outOf(vec2 p, vec2 q, vec2 at) { vec2 d = q - p; float longM = length(d); return longM < 0.01 ? -1e5 : dot(at - p, vec2(d.y, -d.x)) / longM; }
  // 离剖口边还有多远，里面为负。先看外框，绝大多数地方不必逐段算
  float slotGap(vec2 at, float marginM) {
    if (at.x < slotBox.x - marginM || at.y < slotBox.y - marginM || at.x > slotBox.z + marginM || at.y > slotBox.w + marginM) return 1e5;
    float gap = 1e5; vec4 a = slot[0]; vec2 aside = vec2(cos(a.w), sin(a.w)) * a.z;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec4 b = slot[i]; vec2 bside = vec2(cos(b.w), sin(b.w)) * b.z;
      // 相邻两道横线围成一块，四条边和土壁上沿是同一组点，切口不会比土壁宽。接头搭一点，不留细缝
      if (a.z > 0.0 || b.z > 0.0) gap = min(gap, max(
        max(outOf(a.xy - aside, b.xy - bside, at), outOf(b.xy + bside, a.xy + aside, at)),
        max(outOf(b.xy - bside, b.xy + bside, at), outOf(a.xy + aside, a.xy - aside, at)) - 0.02));
      a = b; aside = bside;
    }
    return gap;
  }`
const VERTEX = `${HEAD}
  varying vec3 vAt; varying vec3 vSeen;
  void put(vec3 at) { vAt = at; vec4 seen = modelViewMatrix * vec4(at, 1.0); vSeen = seen.xyz; gl_Position = projectionMatrix * seen; }`
const FRAGMENT = `${HEAD}
  varying vec3 vAt; varying vec3 vSeen;
  // 逐像素算远近：地面只有两个大三角形，在顶点上算会处处都是雾
  vec3 haze(vec3 c) { float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0); return mix(c, horizon, t * t * (3.0 - 2.0 * t)); }
  // 背阴面偏冷，向阳面偏暖
  vec3 lit(vec3 c, vec3 n) { return c * (vec3(0.665, 0.685, 0.72) + vec3(0.4, 0.365, 0.3) * max(dot(n, sun), 0.0) + 0.08 * n.y); }
  // 揭开的槽里没有地面
  void openSlot() { if (slotGap(vAt.xz, 0.0) < 0.0) discard; }`

export const make = (uniforms: CityUniforms, vertex: string, fragment: string, options: ShaderMaterialParameters = {}, own: Record<string, IUniform> = {}): ShaderMaterial =>
  new ShaderMaterial({ vertexShader: VERTEX + vertex, fragmentShader: FRAGMENT + fragment, ...options, uniforms: { ...uniforms, ...own } })
/** 贴在地上的一层：不写深度，靠次序叠放，免得和地面抢。画布自己的透明度不动，否则半透明的边会透出网页的白底 */
export const FLAT: ShaderMaterialParameters = {
  depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, side: DoubleSide,
  blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
}

/** 天空：整屏一张，按视线高低过渡 */
export const skyMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  varying vec3 vRay;
  void main() { vRay = position; vAt = position; vSeen = vec3(0.0); vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }`, `
  uniform vec3 zenith; varying vec3 vRay;
  void main() { float up = max(normalize(vRay).y, 0.0); gl_FragColor = vec4(mix(horizon, zenith, 1.0 - exp(-up * 3.2)), 1.0); }`,
{ side: BackSide, depthWrite: false, depthTest: false }, { zenith: { value: color(PALETTE.sky) } })
/** 池塘一类的小水面，一种颜色 */
export const areaMaterial =(uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec3 color; varying vec3 vColor;
  void main() { vColor = color; put(position); }`, `
  varying vec3 vColor;
  void main() { openSlot(); gl_FragColor = vec4(haze(vColor), 1.0); }`, FLAT)

/** 高架桥面用：正好盖在列车上方的一段不画 */
export const OPEN_COVER = `
  uniform vec2 cover[3]; uniform vec2 coverM;
  float awayFrom(vec2 p, vec2 q) { vec2 d = q - p; return length(vAt.xz - p - d * clamp(dot(vAt.xz - p, d) / max(dot(d, d), 1e-4), 0.0, 1.0)); }
  void openCover() { if (coverM.y > 0.0 && vAt.y > coverM.x && min(awayFrom(cover[0], cover[1]), awayFrom(cover[1], cover[2])) < coverM.y) discard; }`
/** 地标、桥面：每个顶点自带颜色 */
export const solidMaterial = (uniforms: CityUniforms, isDeck = false): ShaderMaterial => make(uniforms, `
  attribute vec3 color; varying vec3 vColor; varying vec3 vNormal;
  void main() { vColor = color; vNormal = normal; put(position); }`, `
  varying vec3 vColor; varying vec3 vNormal;
  ${isDeck ? OPEN_COVER : ''}
  void main() {
    ${isDeck ? 'openCover();' : ''}
    vec3 n = normalize(vNormal), c = lit(vColor, n);
    float storeys = vAt.y / 4.2, fine = 1.0 - smoothstep(0.15, 0.5, fwidth(storeys));
    c *= 1.0 - 0.1 * fine * (1.0 - abs(n.y)) * smoothstep(0.55, 0.7, abs(fract(storeys) - 0.5) * 2.0);
    gl_FragColor = vec4(haze(c), 1.0);
  }`, { side: DoubleSide })

/** 全网线路图共用：谁被突出、整体多明显 */
export interface LineUniforms { readonly [name: string]: IUniform; readonly chosen: { value: number }; readonly presence: { value: number } }
const ON_TOP: ShaderMaterialParameters = { ...FLAT, depthTest: false, polygonOffset: false }
/** 一条线路：至少几个像素宽，不被楼挡住。虚线是地下段在地面的投影，不是画在路上的轨道 */
export const metroMaterial = (uniforms: CityUniforms, lines: LineUniforms, isDashed: boolean): ShaderMaterial => make(uniforms, `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec2 mark; attribute vec3 color; uniform float chosen;
  varying vec3 vColor; varying float vAlongM; varying float vHalfM; varying float vLoud;
  void main() {
    float pxM = length((modelViewMatrix * vec4(position, 1.0)).xyz) / pxPerRad;
    vLoud = chosen < 0.0 ? 0.75 : abs(mark.y - chosen) < 0.5 ? 1.0 : 0.0;
    vColor = color; vAlongM = alongM; vHalfM = max(halfM, mix(1.1, 2.3, vLoud) * pxM);
    put(position + vec3(across.x, 0.0, across.y) * vHalfM * (1.0 + mark.x * 2.0));
  }`, `
  uniform float chosen; uniform float presence;
  varying vec3 vColor; varying float vAlongM; varying float vHalfM; varying float vLoud;
  void main() {
    float alpha = presence * mix(0.34, 1.0, vLoud);
    ${isDashed ? `// 节距只取 2 的整数次方，缩放时虚线不滑动
    float beat = exp2(ceil(log2(vHalfM * 9.0))), wave = abs(fract(vAlongM / beat) - 0.5) * 2.0, soft = fwidth(vAlongM / beat) * 2.0;
    alpha *= mix(0.4, 1.0, smoothstep(0.3 - soft, 0.3 + soft, wave));` : ''}
    gl_FragColor = vec4(mix(vColor, vec3(0.7, 0.75, 0.77), (1.0 - vLoud) * 0.45), alpha);
  }`, { ...ON_TOP }, lines)
/** 车站圆点，始终正对镜头 */
export const stopMaterial = (uniforms: CityUniforms, lines: LineUniforms): ShaderMaterial => make(uniforms, `
  attribute vec3 at; attribute float tag; attribute vec3 color; uniform float chosen;
  varying vec2 vSpot; varying vec3 vColor; varying float vLoud;
  void main() {
    vec4 seen = modelViewMatrix * vec4(at, 1.0);
    float pxM = length(seen.xyz) / pxPerRad;
    vLoud = chosen < 0.0 ? 0.45 : abs(tag - chosen) < 0.5 ? 1.0 : 0.0;
    vSpot = position.xy * 2.0; vColor = color; vAt = at; vSeen = seen.xyz;
    seen.xy += position.xy * 2.0 * max(9.0, mix(1.4, 5.0, vLoud) * pxM);
    gl_Position = projectionMatrix * seen;
  }`, `
  uniform float chosen; uniform float presence;
  varying vec2 vSpot; varying vec3 vColor; varying float vLoud;
  void main() {
    float r = length(vSpot), soft = fwidth(r);
    float alpha = (1.0 - smoothstep(1.0 - soft, 1.0, r)) * presence * mix(0.3, 1.0, vLoud);
    gl_FragColor = vec4(mix(vec3(1.0), vColor * 0.7, smoothstep(0.58 - soft, 0.58 + soft, r)), alpha);
  }`, { ...ON_TOP }, lines)
