import {
  AddEquation, CustomBlending, DoubleSide, NotEqualStencilFunc, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, SrcAlphaFactor, Vector2, Vector3, Vector4, ZeroFactor, ZeroStencilOp, type IUniform, type ShaderMaterialParameters,
} from 'three'
import { snowOn } from './snow.ts'

// 城市材质的共用部分：冷的天光加一点暖的斜阳，远处化进天色。颜色直接按屏幕上的数值写，不再换算。
// 所有材质共用一组参数，每帧只改一处。地面在 city-ground.ts，楼在 city-building.ts。

export const SLOT_POINTS = 32
export const rgb = (hex: number): [number, number, number] => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255]
export const PALETTE = {
  sky: 0x86a7bb, horizon: 0xdbe1e0, river: 0x6b98a4, road: 0xe6e3da, street: 0xd9d5cb, deck: 0xcfccc4, cut: 0x686b69,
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
  /** 每道横线旁边的几股离本线多远，见 exterior-path.ts 的 SlotSpot */
  readonly slotTracks: { value: Vector3[] }
  /** 每道横线处的剖口是不是揭开来的：1 是揭开地下看的，0 是本来就敞着的路堑 */
  readonly slotDug: { value: number[] }
  /** 每个取点处的轨面比地面高多少 */
  readonly slotRailM: { value: number[] }
  /** 每道横线处的槽宽的一半，平桥盖着的地方也有 */
  readonly slotWide: { value: number[] }
  readonly slotBox: { value: Vector4 }
  /** 给像素先筛一遍，见 city-slot.ts：剖口的走向（起点 x、z 和单位方向）；横向从多少到多少、纵向从多少起、每米几格；每一格要查哪几段 */
  readonly slotLine: { value: Vector4 }
  readonly slotReach: { value: Vector4 }
  readonly slotSpan: { value: Vector2[] }
  /** 列车前、中、后三点。它上方的高架路面揭开，从车外才看得见车 */
  readonly cover: { value: Vector2[] }
  /** 从多高往上揭、往两边揭多宽。宽 0 是不揭 */
  readonly coverM: { value: Vector2 }
  /** 地标的剖面：从多高往上剖，列车两边各剖多宽，见 city.ts 的 setCover */
  readonly sightM: { value: Vector3 }
  /** 夜里、阴天、地面湿，都是 0 至 1。0 时画面照旧 */
  readonly night: { value: number }
  readonly cloud: { value: number }
  readonly wet: { value: number }
  /** 下面五样由 green-daylight.ts 按 night、cloud 算好，别处只读：不发光的面乘多少、阳光和影子剩几成、天边和头顶的颜色 */
  readonly daylight: { value: Vector3 }
  readonly sunlight: { value: number }
  readonly shadeK: { value: number }
  readonly horizon: { value: Vector3 }
  readonly zenith: { value: Vector3 }
}
export const createCityUniforms = (): CityUniforms => ({
  focusAt: { value: new Vector3() }, eyeAt: { value: new Vector3() }, hazeM: { value: new Vector2(2000, 9000) }, reachM: { value: 0 }, pxPerRad: { value: 1000 },
  slot: { value: Array.from({ length: SLOT_POINTS }, () => new Vector4()) }, slotTracks: { value: Array.from({ length: SLOT_POINTS }, () => new Vector3()) }, slotDug: { value: Array.from({ length: SLOT_POINTS }, () => 1) }, slotWide: { value: Array.from({ length: SLOT_POINTS }, () => 0) }, slotRailM: { value: Array.from({ length: SLOT_POINTS }, () => 0) }, slotBox: { value: new Vector4(1, 1, -1, -1) },
  slotLine: { value: new Vector4(0, 0, 1, 0) }, slotReach: { value: new Vector4(1, -1, 0, 0) }, slotSpan: { value: Array.from({ length: SLOT_POINTS }, () => new Vector2(1, 0)) },
  cover: { value: Array.from({ length: 3 }, () => new Vector2()) }, coverM: { value: new Vector2() }, sightM: { value: new Vector3() },
  night: { value: 0 }, cloud: { value: 0 }, wet: { value: 0 },
  sun: { value: new Vector3(-0.52, 0.74, 0.43).normalize() }, horizon: { value: color(PALETTE.horizon) }, zenith: { value: color(PALETTE.sky) },
  daylight: { value: new Vector3(1, 1, 1) }, sunlight: { value: 1 }, shadeK: { value: 1 },
})

/** 离剖口多远。isOpen 是哪几段才算，写成着色器里的条件 */
export const slotGapIn = (name: string, isOpen: string): string => `
  float ${name}(vec2 at, float marginM) {
    if (at.x < slotBox.x - marginM || at.y < slotBox.y - marginM || at.x > slotBox.z + marginM || at.y > slotBox.w + marginM) return 1e5;
    float gap = 1e5; vec4 a = slot[0]; vec2 aside = vec2(cos(a.w), sin(a.w)) * a.z;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec4 b = slot[i]; vec2 bside = vec2(cos(b.w), sin(b.w)) * b.z;
      if (${isOpen}) gap = min(gap, gapOf(a, aside, b, bside, at));
      a = b; aside = bside;
    }
    return gap;
  }`
const HEAD = `
  uniform vec3 focusAt; uniform vec3 eyeAt; uniform vec2 hazeM; uniform float reachM; uniform float pxPerRad; uniform vec3 sun; uniform vec3 horizon;
  uniform float night; uniform float cloud; uniform float wet; uniform vec3 daylight; uniform float sunlight; uniform float shadeK;
  uniform vec4 slot[${SLOT_POINTS}]; uniform vec4 slotBox;
  // 在 p 到 q 这条边左侧多远。宽度收成一点的边不算数
  float outOf(vec2 p, vec2 q, vec2 at) { vec2 d = q - p; float longM = length(d); return longM < 0.01 ? -1e5 : dot(at - p, vec2(d.y, -d.x)) / longM; }
  // 离剖口边还有多远，里面为负。先看外框，绝大多数地方不必逐段算
  // 相邻两道横线围成一块，四条边和土壁上沿是同一组点，切口不会比土壁宽。接头搭一点，不留细缝
  float gapOf(vec4 a, vec2 aside, vec4 b, vec2 bside, vec2 at) {
    return max(max(outOf(a.xy - aside, b.xy - bside, at), outOf(b.xy + bside, a.xy + aside, at)), max(outOf(b.xy - bside, b.xy + bside, at), outOf(a.xy + aside, a.xy - aside, at)) - 0.02);
  }
  ${slotGapIn('slotGap', 'a.z > 0.0 || b.z > 0.0')}`
const VERTEX = `${HEAD}
  varying vec3 vAt; varying vec3 vSeen;
  void put(vec3 at) { vAt = at; vec4 seen = modelViewMatrix * vec4(at, 1.0); vSeen = seen.xyz; gl_Position = projectionMatrix * seen; }`
const FRAGMENT = `${HEAD}
  varying vec3 vAt; varying vec3 vSeen;
  // 逐像素算远近：地面只有两个大三角形，在顶点上算会处处都是雾
  vec3 hazeGlow(vec3 c) { float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0); return mix(c, horizon, t * t * (3.0 - 2.0 * t)); }
  // 不发光的面用 haze，会随天色变暗；灯、亮着的窗自己发光，用 hazeGlow 或加在 haze 的结果上
  vec3 haze(vec3 c) { return hazeGlow(c * daylight); }
  // 背阴面偏冷，向阳面偏暖
  vec3 lit(vec3 c, vec3 n) { return c * (vec3(0.665, 0.685, 0.72) + vec3(0.4, 0.365, 0.3) * sunlight * max(dot(n, sun), 0.0) + 0.08 * n.y); }
  // 揭开的槽里没有地面
  // 贴地的一层叠一层，每个像素都要问，所以先看横向够不够得着，再只查这一格里的一两段。答案与 slotGap(at, 0.0) < 0.0 相同
  uniform vec4 slotLine; uniform vec4 slotReach; uniform vec2 slotSpan[${SLOT_POINTS}];
  bool isInSlot(vec2 at) {
    if (at.x < slotBox.x || at.y < slotBox.y || at.x > slotBox.z || at.y > slotBox.w) return false;
    vec2 from = at - slotLine.xy; float asideM = dot(from, vec2(-slotLine.w, slotLine.z));
    if (asideM < slotReach.x || asideM > slotReach.y) return false;
    vec2 span = slotSpan[int(clamp((dot(from, slotLine.zw) - slotReach.z) * slotReach.w, 0.0, ${(SLOT_POINTS - 1).toFixed(1)}))];
    for (int i = int(span.x); i <= int(span.y); i++) {
      vec4 a = slot[i - 1], b = slot[i];
      if ((a.z > 0.0 || b.z > 0.0) && gapOf(a, vec2(cos(a.w), sin(a.w)) * a.z, b, vec2(cos(b.w), sin(b.w)) * b.z, at) < 0.0) return true;
    }
    return false;
  }
  void openSlot() { if (isInSlot(vAt.xz)) discard; }`

export const make = (uniforms: CityUniforms, vertex: string, fragment: string, options: ShaderMaterialParameters = {}, own: Record<string, IUniform> = {}): ShaderMaterial =>
  new ShaderMaterial({ vertexShader: VERTEX + vertex, fragmentShader: FRAGMENT + fragment, ...options, uniforms: { ...uniforms, ...own } })
/** 常开的路堑在画面上占哪些像素，记在模板缓冲里，见 city-cut-paint.ts。没有这种槽的城里全是 0 */
export const HOLE_REF = 1
/** 洞里不画。贴地的层和地面补深度那一层用 */
export const NOT_IN_HOLE = { stencilWrite: true, stencilRef: HOLE_REF, stencilFunc: NotEqualStencilFunc } as const
/** 桥面压在槽上方：把这里的洞记号擦掉，后面画的桥上标线才不会缺 */
export const OVER_HOLE = { stencilWrite: true, stencilZPass: ZeroStencilOp } as const
/** 贴在地上的一层：不写深度，靠次序叠放，免得和地面抢。画布自己的透明度不动，否则半透明的边会透出网页的白底 */
export const FLAT: ShaderMaterialParameters = {
  ...NOT_IN_HOLE,
  depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, side: DoubleSide,
  blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
}

/** 池塘一类的小水面，一种颜色 */
export const areaMaterial =(uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec3 color; varying vec3 vColor;
  void main() { vColor = color; put(position); }`, `
  varying vec3 vColor;
  void main() { openSlot(); gl_FragColor = vec4(haze(vColor), 1.0); }`, FLAT)

/**
 * 挡在镜头和目标之间的楼压低，让出视线，镜头也不会钻进楼里。返回楼顶压到多高。
 * 视线越往目标越低，所以按这栋楼靠目标的那一头算；只按中心算，占地大的楼屋面正好铺在镜头底下，把画面占满。
 * 目标在列车上时，车身中部也要让出来。坐在驾驶室里镜头就是目标，far 是 0，只有贴着镜头的楼压低
 */
export const MAKE_WAY = `
  uniform vec2 cover[3];
  float lowFor(vec2 aim, float aimM, vec2 at, float radiusM, float topM) {
    vec2 sight = aim - eyeAt.xz; float longM = max(length(sight), 1.0), far = smoothstep(4.0, 12.0, longM);
    float t = clamp(dot(at - eyeAt.xz, sight) / (longM * longM), 0.0, 1.0), sideM = distance(at, eyeAt.xz + sight * t) - radiusM;
    float clearM = max(mix(2.0, 0.3, far), mix(eyeAt.y, aimM, min(1.0, t + radiusM / longM * far)) - 6.0);
    return topM - max(0.0, topM - clearM) * (1.0 - smoothstep(12.0, 60.0, sideM));
  }
  float makeWay(vec2 at, float radiusM, float topM) {
    float lowM = lowFor(focusAt.xz, focusAt.y, at, radiusM, topM), isTrain = smoothstep(4.0, 12.0, distance(focusAt.xz, eyeAt.xz)) * (1.0 - smoothstep(150.0, 250.0, distance(focusAt.xz, cover[1])));
    return isTrain > 0.0 ? mix(lowM, min(lowM, lowFor(cover[1], focusAt.y, at, radiusM, topM)), isTrain) : lowM;
  }`
/** 高架桥面用：正好盖在列车上方的一段不画 */
export const OPEN_COVER = `
  uniform vec2 cover[3]; uniform vec2 coverM;
  float awayFrom(vec2 p, vec2 q) { vec2 d = q - p; return length(vAt.xz - p - d * clamp(dot(vAt.xz - p, d) / max(dot(d, d), 1e-4), 0.0, 1.0)); }
  void openCover(float y) { if (coverM.y > 0.0 && y > coverM.x && min(awayFrom(cover[0], cover[1]), awayFrom(cover[1], cover[2])) < coverM.y) discard; }
  void openCover() { openCover(vAt.y); }`
/** 地标用：站房罩着列车时，镜头这一侧的剖掉，另一侧留着，像建筑剖面图 */
export const OPEN_SIGHT = `${OPEN_COVER}
  uniform vec3 sightM;
  void openSight() {
    float a = awayFrom(cover[0], cover[1]), b = awayFrom(cover[1], cover[2]); vec2 d = a < b ? cover[1] - cover[0] : cover[2] - cover[1], o = vAt.xz - cover[1];
    if (vAt.y > sightM.x && min(a, b) < (d.x * o.y > d.y * o.x ? sightM.y : sightM.z)) discard;
  }`
/** 剖口上露出的实心混凝土：桥面、护栏、桥墩同一种画法。rimM 是离切口边多远，边上一道深线 */
export const CUT_FACE = `
  vec3 cutFace(float rimM) {
    float foot = max(length(dFdx(vAt)), length(dFdy(vAt))), cut = abs(fract((vAt.x + vAt.z + vAt.y) / 0.8) - 0.5) * 2.0;
    vec3 c = vec3(0.83, 0.78, 0.69) * (1.0 - 0.2 * smoothstep(0.7, 0.86, cut) * (1.0 - smoothstep(0.1, 0.4, foot)));
    return mix(vec3(0.3, 0.28, 0.26), c, smoothstep(0.1, 0.14 + foot, rimM));
  }`
/** 地标、桥面：每个顶点自带颜色 */
/** 列车跟前几股轨道的桥由近景自己画：全城那一份的桥高是另算的，两座桥并拢、分开处会高出来盖住钢轨，这里让开。上下交叉的别的桥不动 */
const BY_TRAIN = `
  uniform vec3 slotTracks[${SLOT_POINTS}]; uniform float slotRailM[${SLOT_POINTS}];
  bool isByTrain() {
    if (distance(vAt.xz, focusAt.xz) > 700.0) return false;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec2 a = slot[i - 1].xy, along = slot[i].xy - a, from = vAt.xz - a; float long2 = dot(along, along), t = dot(from, along) / max(long2, 0.01);
      if (long2 < 0.01 || t < 0.0 || t > 1.0 || abs(vAt.y - mix(slotRailM[i - 1], slotRailM[i], t)) > 4.0) continue; // 高低照这一处的轨面比，高架和坡道都对得上
      vec3 gap = abs(mix(slotTracks[i - 1], slotTracks[i], t) - dot(from, vec2(-along.y, along.x)) / sqrt(long2));
      if (min(gap.x, min(gap.y, gap.z)) < 4.6) return true; // 纽约高架两股隔 9 m，再窄中间会剩一条
    }
    return false;
  }`
export const solidMaterial = (uniforms: CityUniforms, isDeck = false): ShaderMaterial => make(uniforms, `
  attribute vec3 color; varying vec3 vColor; varying vec3 vNormal;${isDeck ? ' attribute vec2 lane; varying vec2 vLane;' : ''}
  void main() { vColor = color; vNormal = normal; ${isDeck ? 'vLane = lane; ' : ''}put(position); }`, `
  varying vec3 vColor; varying vec3 vNormal;${isDeck ? ' varying vec2 vLane;' : ''}
  ${isDeck ? OPEN_COVER + BY_TRAIN : ''}
  void main() {
    ${isDeck ? 'openCover(); if (vLane.y > 0.5 && isByTrain()) discard;' : ''}
    vec3 n = normalize(vNormal), c = lit(vColor, n);
    ${snowOn(isDeck ? 'step(0.7, n.y) * mix(0.9, 0.45, vLane.y * (1.0 - smoothstep(1.2, 1.5, abs(vLane.x))))' : 'step(0.6, n.y) * 0.9')}
    ${isDeck ? `// 轨道桥：中间一条深色道床，栏板里侧一道阴影
    float offM = abs(vLane.x), soft = fwidth(offM) + 0.02;
    c *= 1.0 - vLane.y * (0.42 * (1.0 - smoothstep(1.3 - soft, 1.3 + soft, offM)) + 0.22 * smoothstep(2.1 - soft, 2.1 + soft, offM) * (1.0 - smoothstep(2.45 - soft, 2.45 + soft, offM)));` : ''}
    float storeys = vAt.y / 4.2, fine = 1.0 - smoothstep(0.15, 0.5, fwidth(storeys));
    c *= 1.0 - 0.1 * fine * (1.0 - abs(n.y)) * smoothstep(0.55, 0.7, abs(fract(storeys) - 0.5) * 2.0);
    gl_FragColor = vec4(haze(c), 1.0);
  }`, { side: DoubleSide })

/** 全网线路图共用：谁被突出、整体多明显 */
export interface LineUniforms { readonly [name: string]: IUniform; readonly chosen: { value: number }; readonly presence: { value: number } }
const ON_TOP: ShaderMaterialParameters = { ...FLAT, stencilWrite: false, depthTest: false, polygonOffset: false }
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
