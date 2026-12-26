import { AddEquation, CustomBlending, DoubleSide, DstAlphaFactor, MinEquation, OneFactor, OneMinusDstAlphaFactor, SrcColorFactor, ZeroFactor, type ShaderMaterial } from 'three'
import type { ParcelUse } from './city-layouts.ts'
import { FLAT, make, OPEN_COVER, type CityUniforms } from './city-material.ts'

// 地面各层共用的花纹算法、路面和压暗。地面、地块、江河的样子在 green-ground.ts。
// 每种花纹小到分不清时，都化成它的平均色，远看不闪。

/** 噪声、平均色和「一个花纹还看不看得清」 */
export const GROUND = `
  float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
  }
  // 一个像素在地上有多大
  float footM() { return max(length(dFdx(vAt.xz)), length(dFdy(vAt.xz))); }
  float clear(float sizeM, float foot) { return 1.0 - smoothstep(0.16, 0.5, foot / sizeM); }
  vec3 lawn(vec2 at, float foot) { return mix(vec3(0.55, 0.64, 0.45), vec3(0.65, 0.71, 0.51), mix(0.5, noise(at / 17.0) * 0.65 + noise(at / 3.1) * 0.35, clear(9.0, foot))); }
  // 大片的底色：城里是偏暖的铺装，往外变成一块块田
  vec3 land(vec2 at, float foot) {
    float broad = noise(at / 1700.0) * 0.6 + mix(0.5, noise(at / 420.0), clear(160.0, foot)) * 0.4;
    float urban = 1.0 - smoothstep(6500.0, 21000.0, distance(at, vec2(2500.0, -2900.0)) + (noise(at / 3100.0) - 0.5) * 9000.0);
    vec3 town = mix(vec3(0.735, 0.715, 0.665), vec3(0.69, 0.69, 0.625), broad);
    float turn = floor(hash(floor(at / 2300.0)) * 4.0) * 0.4 - 0.5;
    vec2 f = vec2(at.x * cos(turn) + at.y * sin(turn), at.y * cos(turn) - at.x * sin(turn)) / vec2(230.0, 105.0);
    float plot = mix(0.5, hash(floor(f)), clear(150.0, foot)), hedge = max(smoothstep(0.46, 0.49, abs(fract(f.x) - 0.5)), smoothstep(0.44, 0.48, abs(fract(f.y) - 0.5)));
    vec3 field = mix(vec3(0.735, 0.755, 0.675), vec3(0.8, 0.79, 0.725), plot) * mix(0.98, 1.02, broad);
    field = mix(field, vec3(0.57, 0.63, 0.49), hedge * 0.5 * clear(18.0, foot));
    return mix(field, town, urban);
  }`

/** 只写深度的地面，在所有贴地的层之后画：挡住地下的东西。
 * 地面整张只有两个几百公里的三角形，深度误差比贴地各层让出的还大；先写深度的话，路和影子会一片片不见 */
export const groundDepthMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, 'void main() { put(position); }', 'void main() { openSlot(); gl_FragColor = vec4(1.0); }', { colorWrite: false })
const USES: readonly ParcelUse[] = ['lane', 'slab', 'tower', 'office', 'shed', 'green', 'village']
/** 放进 size.w：整数是用途，小数是色调 */
export const parcelCode = (use: ParcelUse, tone: number): number => USES.indexOf(use) + tone * 0.98
/** 街道的一半，画在地块外圈，正好和对面的接上 */
export const HALF_STREET_M = 12
/** 沿中线的带子：宽度给够像素，side 是左右 -1 至 1 */
const RIBBON = (leastPx: number) => `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec3 color;
  varying vec3 vColor; varying float vSide; varying float vHalfM; varying float vAlongM; varying float vWidePx;
  void main() {
    float pxM = length((modelViewMatrix * vec4(position, 1.0)).xyz) / pxPerRad;
    vSide = float(gl_VertexID & 1) * 2.0 - 1.0; // 每点先左后右各一个顶点
    vColor = color; vAlongM = alongM; vWidePx = halfM * 2.0 / pxM; vHalfM = max(halfM, ${leastPx.toFixed(2)} * 0.5 * pxM);
    put(position + vec3(across.x, 0.0, across.y) * vHalfM);
  }`
const RIBBON_IN = 'varying vec3 vColor; varying float vSide; varying float vHalfM; varying float vAlongM; varying float vWidePx;'

/** 滨水带的宽度，比楼让出的少一点 */
export const BANK_M = 38
/** 路面。远看是一条浅线，走近了是沥青和标线。isRaised 是桥面，要被楼和车挡住 */
export const roadMaterial = (uniforms: CityUniforms, { leastPx, isRaised = false }: { readonly leastPx: number; readonly isRaised?: boolean }): ShaderMaterial => make(uniforms, RIBBON(leastPx), `
  ${RIBBON_IN}
  ${GROUND}
  ${isRaised ? OPEN_COVER : ''}
  void main() {
    ${isRaised ? 'openCover();' : 'openSlot();'}
    float foot = footM(), offM = vSide * vHalfM, awayM = abs(offM), lineM = 0.09 + foot * 0.4;
    vec3 near = mix(vec3(0.6, 0.6, 0.59), vec3(0.645, 0.64, 0.62), noise(vAt.xz / 6.0) * 0.6 + noise(vAt.xz / 1.3) * 0.4 * clear(1.3, foot));
    float edge = smoothstep(lineM, 0.0, abs(awayM - vHalfM + 0.7)), centre = smoothstep(lineM, 0.0, abs(awayM - 0.25));
    float lane = abs(fract((awayM - 0.25) / 3.5 + 0.5) - 0.5) * 3.5, dash = step(0.6, fract(vAlongM / 15.0)) * step(2.0, awayM) * step(awayM, vHalfM - 2.2);
    near = mix(near, vec3(0.9, 0.89, 0.85), max(edge, smoothstep(lineM, 0.0, lane) * dash) * 0.75 * clear(0.7, foot));
    near = mix(near, vec3(0.86, 0.75, 0.5), centre * step(5.5, vHalfM) * 0.8 * clear(0.7, foot));
    float isNear = smoothstep(5.0, 22.0, vWidePx);
    gl_FragColor = vec4(haze(mix(vColor, near, isNear)), smoothstep(0.3, 1.2, vWidePx + ${leastPx >= 1 ? '1.0' : '0.0'}));
  }`, { ...FLAT, ...(isRaised ? { polygonOffsetFactor: -2, polygonOffsetUnits: -8 } : {}) })

/** 压暗用的混合：底下的颜色乘上这里给的数，地面的花纹还看得见 */
export const DARKEN = { ...FLAT, blending: CustomBlending, blendSrc: ZeroFactor, blendDst: SrcColorFactor } as const
/**
 * 楼影分两步。先把亮度剩几成记进画面的透明度，取较小的一个，重叠处不会越叠越黑；
 * 再用一张满屏的 shadeLay 一次压暗，并把透明度还成 1。这样影子里的铺装、草和标线都还在，不会抹成一块平灰。
 */
export const SHADED = { ...FLAT, blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: OneFactor, blendEquationAlpha: MinEquation } as const
export const SHADED_IN = `
  vec4 shaded(float seen) { float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0); return vec4(0.0, 0.0, 0.0, 1.0 - 0.38 * seen * shadeK * (1.0 - t * t * (3.0 - 2.0 * t))); }`
/** 影子里还有天光，所以补回一点冷色 */
export const shadeLayMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, 'void main() { vAt = vSeen = vec3(0.0); gl_Position = vec4(position.xz * 2.0, 0.0, 1.0); }',
  'void main() { gl_FragColor = vec4(vec3(0.07, 0.09, 0.13) * daylight, 1.0); }',
  { depthTest: false, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneMinusDstAlphaFactor, blendDst: DstAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: ZeroFactor })
/** 桥的影子：离地越高越散。strength 由顶点颜色的红色给 */
export const bridgeShadeMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON(0), `
  ${RIBBON_IN}
  void main() {
    openSlot();
    float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0), soft = 1.0 - smoothstep(0.45, 1.0, abs(vSide));
    gl_FragColor = vec4(vec3(1.0 - vColor.r * soft * (1.0 - t) * smoothstep(0.5, 3.0, vWidePx)), 1.0);
  }`, DARKEN)
