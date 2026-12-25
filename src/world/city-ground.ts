import { CustomBlending, SrcColorFactor, ZeroFactor, type ShaderMaterial, type Texture, type Vector4 } from 'three'
import type { ParcelUse } from './city-layouts.ts'
import { color, FLAT, make, OPEN_COVER, PALETTE, type CityUniforms } from './city-material.ts'

// 地面的材质：城里的铺装、郊外的田块、街区里的草地和路、江面、滨水步道和路面。花纹全部现算，不用图片，都是示意。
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
/** 地面和海，不写深度。extent 是贴图盖住的范围：西、北、宽、高 */
export const groundMaterial = (uniforms: CityUniforms, sea: Texture, extent: Vector4): ShaderMaterial => make(uniforms, 'void main() { put(position); }', `
  uniform sampler2D seaMap; uniform vec4 extent; uniform vec3 water;
  ${GROUND}
  // 远郊的田：一块一种作物，成垄，田埂两边是小沟和草。格子和 land 里的田块对得上，拉远渐渐并回去
  vec3 farm(vec3 c, vec2 at, float foot) {
    float rural = smoothstep(11000.0, 17500.0, distance(at, vec2(2500.0, -2900.0)) + (noise(at / 3100.0) - 0.5) * 6000.0) * (1.0 - smoothstep(4.0, 22.0, foot));
    if (rural < 0.01) return c;
    float turn = floor(hash(floor(at / 2300.0)) * 4.0) * 0.4 - 0.5;
    vec2 p = vec2(at.x * cos(turn) + at.y * sin(turn), at.y * cos(turn) - at.x * sin(turn)), f = p / vec2(230.0, 105.0), cell = floor(f), sub = floor(vec2(f.x * 3.0, f.y));
    float pick = hash(sub + 17.0), row = 0.5 + 0.5 * sin(p.y * 2.1 + noise(at / 9.0));
    vec3 crop = pick < 0.3 ? vec3(0.6, 0.69, 0.4) : pick < 0.52 ? vec3(0.5, 0.62, 0.39) : pick < 0.68 ? vec3(0.72, 0.73, 0.45) : pick < 0.78 ? vec3(0.83, 0.77, 0.42) : pick < 0.9 ? vec3(0.7, 0.62, 0.48) : vec3(0.6, 0.68, 0.66);
    crop *= mix(1.0, mix(0.88, 1.06, row), clear(3.0, foot) * step(pick, 0.9)) * (0.95 + 0.1 * noise(at / 14.0));
    vec2 side = (0.5 - abs(fract(f) - 0.5)) * vec2(230.0, 105.0); float bank = min(side.x, side.y), path = (0.5 - abs(fract(f.x * 3.0) - 0.5)) * 76.0;
    crop = mix(crop, vec3(0.56, 0.63, 0.45), 1.0 - smoothstep(1.0, 1.6 + foot, path));
    crop = mix(crop, vec3(0.53, 0.61, 0.43), 1.0 - smoothstep(5.0, 6.0 + foot, bank));
    crop = mix(crop, vec3(0.47, 0.58, 0.58), 1.0 - smoothstep(1.5, 2.1 + foot, bank));
    return mix(c, crop, rural * 0.88);
  }
  void main() {
    openSlot();
    float foot = footM(), wet = smoothstep(0.42, 0.58, texture2D(seaMap, (vAt.xz - extent.xy) / extent.zw).r);
    vec3 c = land(vAt.xz, foot);
    // 楼间的草皮和铺装的深浅
    float patchy = smoothstep(0.42, 0.7, noise(vAt.xz / 24.0) * 0.55 + noise(vAt.xz / 7.0) * 0.45);
    c = mix(c, lawn(vAt.xz, foot), 0.5 * mix(0.4, patchy, clear(24.0, foot)));
    c *= 1.0 + (noise(vAt.xz / 5.0) - 0.5) * 0.07 * clear(5.0, foot) + (noise(vAt.xz / 0.9) - 0.5) * 0.06 * clear(0.9, foot);
    c = farm(c, vAt.xz, foot);
    gl_FragColor = vec4(haze(mix(c, water, wet)), 1.0);
  }`, { depthWrite: false }, { seaMap: { value: sea }, extent: { value: extent }, water: { value: color(PALETTE.sea) } })

const USES: readonly ParcelUse[] = ['lane', 'slab', 'tower', 'office', 'shed', 'green', 'village']
/** 放进 size.w：整数是用途，小数是色调 */
export const parcelCode = (use: ParcelUse, tone: number): number => USES.indexOf(use) + tone * 0.98
/** 街道的一半，画在地块外圈，正好和对面的接上 */
export const HALF_STREET_M = 12
/** 地块：外圈是半条街，里面一圈人行道，再里面按用途铺草地和铺装 */
export const parcelMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size;
  varying vec2 vPlan; varying vec2 vHalf; varying float vCode;
  void main() {
    float c = cos(at.w), s = sin(at.w);
    vHalf = size.xz * 0.5; vCode = size.w; vPlan = position.xz * (size.xz + ${(HALF_STREET_M * 2).toFixed(1)});
    put(vec3(at.x + vPlan.x * c - vPlan.y * s, 0.0, at.y + vPlan.x * s + vPlan.y * c));
  }`, `
  varying vec2 vPlan; varying vec2 vHalf; varying float vCode;
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), use = floor(vCode), tone = fract(vCode);
    vec2 inner = vHalf - abs(vPlan); float edge = min(inner.x, inner.y), out_ = -edge;
    // 0 里弄 1 板楼 2 高楼 3 写字楼 4 厂房 5 绿地
    vec3 stone = use < 0.5 ? vec3(0.735, 0.67, 0.595) : use < 1.5 ? vec3(0.73, 0.705, 0.65) : use < 2.5 ? vec3(0.76, 0.735, 0.68) : use < 3.5 ? vec3(0.8, 0.785, 0.745) : use < 4.5 ? vec3(0.725, 0.725, 0.7) : vec3(0.79, 0.755, 0.67);
    float share = use < 0.5 ? 0.1 : use < 1.5 ? 0.46 : use < 2.5 ? 0.56 : use < 3.5 ? 0.24 : use < 4.5 ? 0.08 : 0.88;
    stone *= 0.96 + 0.08 * tone;
    vec2 at = vPlan + tone * 900.0;
    float field = noise(at / 26.0) * 0.72 + noise(at / 9.0) * 0.28, grass = smoothstep(-0.04, 0.04, share * 0.62 + 0.19 - field);
    // 草地里绕着走的小路
    grass *= 1.0 - 0.9 * smoothstep(0.045, 0.025, abs(noise(at / 48.0 + 7.0) - 0.5)) * clear(5.0, foot);
    vec3 c = mix(stone, lawn(vAt.xz, foot), mix(share, grass, clear(16.0, foot)));
    c *= 1.0 + (noise(vAt.xz / 1.1) - 0.5) * 0.06 * clear(1.1, foot);
    c = mix(c, vec3(0.79, 0.775, 0.735), smoothstep(5.0, 4.4, edge) * clear(4.0, foot));
    // 街面：路缘一道浅线，路中一段段虚线
    vec3 street = mix(vec3(0.655, 0.65, 0.635), vec3(0.68, 0.67, 0.65), noise(vAt.xz / 7.0));
    float along = inner.x < inner.y ? vPlan.y : vPlan.x, dash = step(0.45, fract(along / 9.0));
    street = mix(street, vec3(0.87, 0.86, 0.82), dash * smoothstep(${(HALF_STREET_M - 0.3).toFixed(1)}, ${(HALF_STREET_M - 0.1).toFixed(1)}, out_) * clear(0.8, foot) * step(0.0, max(inner.x, inner.y)));
    street = mix(street, vec3(0.83, 0.82, 0.79), smoothstep(0.7, 0.2, abs(out_ - 0.3)) * clear(1.0, foot));
    c = mix(c, street, smoothstep(-foot * 0.5, foot * 0.5, out_));
    // 远看街区只比底色略有深浅
    c = mix(land(vAt.xz, foot), c, mix(0.06, 1.0, 1.0 - smoothstep(5.0, 45.0, foot)));
    gl_FragColor = vec4(haze(c), 1.0);
  }`, FLAT)

/** 公园：深浅不一的草地和小路。轮廓来自资料，里面是示意 */
export const parkMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, 'void main() { put(position); }', `
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM();
    vec3 c = lawn(vAt.xz, foot) * mix(0.95, mix(0.86, 1.03, noise(vAt.xz / 60.0)), clear(60.0, foot));
    c = mix(c, vec3(0.8, 0.76, 0.67), smoothstep(0.032, 0.02, abs(noise(vAt.xz / 85.0) - 0.5)) * clear(6.0, foot));
    gl_FragColor = vec4(haze(c), 1.0);
  }`, FLAT)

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

/** 江面：中间深、岸边浅，一层顺风的细纹 */
export const waterMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON(1.2), `
  ${RIBBON_IN}
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), deep = 1.0 - smoothstep(0.55, 1.0, abs(vSide));
    vec3 c = mix(vec3(0.5, 0.63, 0.655), vec3(0.4, 0.555, 0.62), deep);
    c += (noise(vAt.xz / vec2(70.0, 230.0)) - 0.5) * 0.045 * clear(90.0, foot);
    c += (noise(vAt.xz / vec2(3.5, 13.0)) - 0.5) * 0.06 * clear(5.0, foot);
    gl_FragColor = vec4(haze(c), 1.0);
  }`, FLAT)

/** 滨水带的宽度，比楼让出的少一点 */
export const BANK_M = 38
/** 滨水带：外侧草地，近水一条浅色步道，岸墙一道深线。位置沿真实江岸，样子是示意 */
export const bankMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON(0), `
  ${RIBBON_IN}
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), dryM = abs(vSide) * vHalfM - (vHalfM - ${BANK_M.toFixed(1)});
    vec3 c = lawn(vAt.xz, foot), walk = vec3(0.83, 0.79, 0.715) * (0.97 + 0.05 * noise(vAt.xz / 2.0) * clear(2.0, foot));
    c = mix(c, walk, smoothstep(14.0, 13.0, dryM));
    c = mix(c, vec3(0.74, 0.7, 0.62), smoothstep(1.4, 1.0, abs(dryM - 25.0)) * clear(3.0, foot));
    c = mix(c, vec3(0.42, 0.45, 0.44), smoothstep(1.8, 1.2, dryM));
    gl_FragColor = vec4(haze(c), smoothstep(0.6, 2.5, ${(BANK_M).toFixed(1)} / foot * 0.25) * smoothstep(${BANK_M.toFixed(1)}, ${(BANK_M - 2).toFixed(1)}, dryM));
  }`, FLAT)

/** 高架下的绿化带和地面轨道的路基 */
export const vergeMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON(0), `
  ${RIBBON_IN}
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), awayM = abs(vSide) * vHalfM;
    vec3 shrub = mix(vec3(0.43, 0.52, 0.36), vec3(0.6, 0.66, 0.46), noise(vAt.xz / 2.6) * 0.6 + noise(vAt.xz / 9.0) * 0.4);
    vec3 under = mix(shrub, lawn(vAt.xz, foot), smoothstep(4.5, 7.0, awayM));
    vec3 bed = mix(vec3(0.6, 0.57, 0.53), vec3(0.68, 0.65, 0.6), noise(vAt.xz / 0.8) * clear(0.8, foot) + 0.5 * (1.0 - clear(0.8, foot)));
    bed = mix(bed, vec3(0.44, 0.42, 0.4), smoothstep(0.12 + foot, 0.04, abs(awayM - 0.75)) * clear(0.6, foot));
    vec3 level = mix(bed, lawn(vAt.xz, foot), smoothstep(3.4, 4.2, awayM));
    gl_FragColor = vec4(haze(mix(level, under, vColor.g)), smoothstep(2.0, 6.0, vWidePx) * smoothstep(1.0, 0.8, abs(vSide)));
  }`, FLAT)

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
/** 桥的影子：离地越高越散。strength 由顶点颜色的红色给 */
export const bridgeShadeMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON(0), `
  ${RIBBON_IN}
  void main() {
    openSlot();
    float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0), soft = 1.0 - smoothstep(0.45, 1.0, abs(vSide));
    gl_FragColor = vec4(vec3(1.0 - vColor.r * soft * (1.0 - t) * smoothstep(0.5, 3.0, vWidePx)), 1.0);
  }`, DARKEN)
