import { BufferAttribute, BufferGeometry, type ShaderMaterial, type Texture, type Vector4 } from 'three'
import type { AreaKind } from '../line/street-tiles.ts'
import { areaGeometry, type Flat, type Ribbon, type Rgb } from './city-geometry.ts'
import { BANK_M, GROUND, HALF_STREET_M } from './city-ground.ts'
import { FLAT, make, type CityUniforms } from './city-material.ts'
import { HERE, SHANGHAI } from './green-species.ts'
import { isShanghai } from '../line/city-facts.ts'
import { LAID, laid } from './ground-style.ts'
import { pale, patchy, snowOn } from './snow.ts'

// 地面和水的材质：草、铺装、沥青、水泥、泥地、田和水面，再按用途拼成小区、公园、操场、停车场。
// 走近了有石子和草叶，远了自动化成平均色。排法是示意；公园、水面、田块的轮廓来自资料。

const rgb = (color: readonly number[]): string => `vec3(${color.map((v) => v.toFixed(4)).join(', ')})`
/** 按份额挑作物的颜色 */
const cropOf = (): string => { let upTo = 0; return HERE.ground.crops.map(([share, color], i, all) => (i < all.length - 1 ? `pick < ${(upTo += share).toFixed(4)} ? ` : '') + rgb(color)).join(' : ') }
/** 下了雪：土和树下铺的木屑盖住大半，别处画成绿色的也变白。没有雪就什么也不加 */
const snowOver = (c: string): string => (HERE.snow === undefined ? c : `mix(${c}, mix(${HERE.ground.turf.map(rgb).join(', ')}, 0.6), smoothstep(${(HERE.snow * 0.8).toFixed(3)}, ${(HERE.snow * 0.8 + 0.22).toFixed(3)}, noise(at / 3.1) * 0.6 + noise(at / 0.7) * 0.4))`)
const chill = (c: string): string => (HERE.snow === undefined ? c : `chilled(${c})`)
const CHILL = (): string => (HERE.snow === undefined ? '' : `vec3 chilled(vec3 c) { return mix(c, mix(${HERE.ground.turf.map(rgb).join(', ')}, 0.6), smoothstep(0.0, 0.05, c.g - max(c.r, c.b))); }`)
/** 楼脚下一圈砖 */
const EDGE = 'paver(at, vec2(0.6, 0.3), vec3(0.755, 0.735, 0.69), foot)'
/** 要先有 GROUND。grain 是 green-leaves.ts 画的细纹理，greenS 是游戏时间 */
const soil = (): string => `
  uniform sampler2D grain; uniform float greenS; uniform vec3 zenith;
  ${CHILL()}
  vec4 grit(vec2 at, float sizeM) { return texture2D(grain, at / sizeM); }
  float keen = 1.0; ${'' /* 缝和色差画几成：大广场调淡 */}
  float rim(float awayM, float halfM, float foot) { return (1.0 - smoothstep(halfM, halfM + foot * 0.8 + 0.01, abs(awayM))) * min(1.0, halfM * 2.6 / foot); }
  float inside(float awayM, float foot) { return smoothstep(-foot * 0.5 - 0.01, foot * 0.5 + 0.01, awayM); }
  vec3 turf(vec2 at, float foot) {
    vec4 near = grit(at, 1.25), broad = grit(at.yx, 9.0); float worn = grit(at, 41.0).b;
    vec3 c = mix(${HERE.ground.turf.map(rgb).join(', ')}, clamp(mix(near.g, texture2D(grain, at.yx * 2.9).g, 0.4) * 0.95 + (broad.b - 0.5) * 0.7 + 0.03, 0.0, 1.0));
    return mix(c, ${pale('vec3(0.65, 0.61, 0.43) * (0.85 + 0.3 * near.r)', 0.6)}, smoothstep(0.55, 0.85, worn) * 0.35);
  }
  vec3 mulch(vec2 at) { vec4 near = grit(at, 0.9); vec3 c = mix(vec3(0.36, 0.3, 0.215), vec3(0.51, 0.45, 0.31), near.r * 0.6 + near.a * 0.4) * (0.8 + 0.4 * grit(at, 5.0).b); return ${snowOver('c')}; }
  vec3 tar(vec2 at, float foot) {
    vec4 near = grit(at, 0.85), broad = grit(at, 13.0);
    vec3 c = vec3(0.585, 0.59, 0.585) * (0.86 + 0.28 * near.r) * (0.93 + 0.14 * broad.b);
    return c * (1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.05, broad.a)) * clear(0.25, foot));
  }
  ${'' /* 水泥地：一块块浇的，缝里发黑，角上有裂纹和水渍 */}
  vec3 slabs(vec2 at, float sizeM, float foot) {
    vec2 q = at / sizeM, f = abs(fract(q) - 0.5) * sizeM; vec4 near = grit(at, 1.1), broad = grit(at, 11.0);
    vec3 c = vec3(0.725, 0.72, 0.695) * (0.985 + 0.13 * keen * (hash(floor(q)) - 0.5)) * (0.93 + 0.14 * near.r) * (1.0 + 0.2 * keen * (broad.b - 0.5));
    c *= 1.0 - 0.3 * keen * rim(sizeM * 0.5 - max(f.x, f.y), 0.02, foot);
    return c * (1.0 - 0.18 * keen * (1.0 - smoothstep(0.0, 0.035, broad.a)) * step(0.62, hash(floor(q) + 3.0)) * clear(0.2, foot));
  }
  ${'' /* 错缝铺的砖 */}
  vec3 paver(vec2 at, vec2 size, vec3 base, float foot) {
    vec2 q = at / size; q.x += 0.5 * mod(floor(q.y), 2.0); vec2 f = (0.5 - abs(fract(q) - 0.5)) * size; float near = grit(at, 0.7).r;
    float each = mix(0.5, hash(floor(q)), clear(size.y * 1.6, foot));
    return base * (0.99 + 0.22 * keen * (each - 0.5)) * (0.95 + 0.1 * near) * (1.0 - 0.3 * keen * max(rim(f.x, 0.011, foot), rim(f.y, 0.011, foot))) * (0.95 + 0.1 * grit(at, 7.0).b);
  }
  ${'' /* 大片硬地：六米一道分仓缝，二十四米一道宽缝；一块块深浅不同，有补过的、压出车辙的、滴了油的 */}
  vec3 aged(vec3 c, vec2 p, float foot) {
    vec2 q = (0.5 - abs(fract(p / 6.0) - 0.5)) * 6.0, w = (0.5 - abs(fract(p / 24.0) - 0.5)) * 24.0, cell = floor(p / 17.0), in_ = abs(fract(p / 17.0) - 0.5) * 17.0; float pick = hash(cell + 41.0);
    c *= 1.0 + 0.07 * (hash(floor(p / 6.0)) - 0.5) * clear(6.0, foot) + 0.06 * (hash(floor(p / 24.0) + 7.0) - 0.5) * clear(24.0, foot) + 0.1 * (noise(p / 37.0) - 0.5);
    c *= 1.0 - 0.2 * max(rim(q.x, 0.02, foot), rim(q.y, 0.02, foot)); c *= 1.0 - 0.34 * max(rim(w.x, 0.055, foot), rim(w.y, 0.055, foot));
    vec2 patch_ = vec2(2.0 + 5.0 * fract(pick * 31.0), 1.2 + 4.0 * fract(pick * 57.0)) - in_; float has = step(pick, 0.16) * clear(5.0, foot);
    c = mix(c, c * mix(0.86, 1.06, step(0.09, pick)), inside(min(patch_.x, patch_.y), foot) * has);
    float rut = abs(abs(fract((p.y + noise(p / 43.0) * 13.0) / 31.0) - 0.5) * 31.0 - 0.95); c *= 1.0 - 0.13 * (1.0 - smoothstep(0.12, 0.5, rut)) * (0.4 + 0.6 * noise(p / 9.0)) * clear(1.6, foot);
    return c * (1.0 - 0.14 * smoothstep(0.62, 0.9, noise(p / 1.7 + 60.0)) * smoothstep(0.5, 0.75, noise(p / 21.0 + 13.0)) * clear(2.0, foot));
  }
  ${'' /* 一公顷以上的大广场：整片一个颜色，按自己的长宽均分成十二米上下的大格，格线和深浅都很淡 */}
  vec3 calm(vec3 c, vec2 p, vec2 halfM, float foot) {
    vec2 each = halfM * 2.0 / max(vec2(1.0), floor(halfM / 6.0 + 0.5)), q = (p + halfM) / each, in_ = (0.5 - abs(fract(q) - 0.5)) * each;
    return c * (1.0 + 0.03 * (hash(floor(q)) - 0.5) * clear(12.0, foot) + 0.03 * (noise(p / 60.0) - 0.5)) * (1.0 - 0.14 * max(rim(in_.x, 0.15, foot), rim(in_.y, 0.15, foot)));
  }
  vec3 earth(vec2 at) { vec4 near = grit(at, 1.6); vec3 c = mix(vec3(0.53, 0.45, 0.335), vec3(0.67, 0.6, 0.465), near.b * 0.6 + near.r * 0.4) * (0.86 + 0.28 * grit(at, 17.0).b); return ${snowOver('c')}; }
  vec3 pebbles(vec2 at, float foot) { vec4 near = grit(at, 0.8); return mix(vec3(0.4, 0.385, 0.365), vec3(0.72, 0.7, 0.665), near.a * 0.55 + near.r * 0.45); }
  ${'' /* 铁路用地：道砟发灰，常走车的地方染了锈和油，两种摆法掺着看不出重复，隔一片是压实的细碎石 */}
  vec3 ballast(vec2 at, float foot) {
    vec2 bend = at + 5.0 * vec2(noise(at / 7.0), noise(at.yx / 7.0));
    vec3 stones = mix(pebbles(at, foot), pebbles(at.yx * 0.73, foot), smoothstep(0.3, 0.7, noise(at / 1.7)));
    vec3 c = mix(stones, vec3(0.6, 0.585, 0.555) * (0.92 + 0.14 * grit(at, 0.8).r), smoothstep(0.3, 0.8, noise(bend / 27.0)) * 0.3);
    return mix(c, vec3(0.5, 0.44, 0.38), smoothstep(0.35, 0.9, noise(bend / 13.0 + 9.0)) * 0.18) * (0.95 + 0.1 * grit(at, 19.0).b);
  }
  ${'' /* 一垄一垄的地：垄背上是菜，沟里是土 */}
  vec3 beds(vec2 p, float pick, float foot) {
    float wide = pick < 0.5 ? 1.3 : 0.62, ridge = abs(fract(p.y / wide) - 0.5) * 2.0; vec4 near = grit(p, 1.3);
    vec3 crop = ${cropOf()};
    crop *= 0.68 + 0.62 * near.g; crop *= 1.0 - 0.3 * step(pick, 0.42) * smoothstep(0.35, 0.5, abs(fract(p.x / 0.55 + floor(p.y / wide) * 0.5) - 0.5)) * clear(0.5, foot);
    float up = mix(0.62, smoothstep(0.86, 0.5, ridge + (near.b - 0.5) * 0.3), clear(wide, foot));
    return mix(earth(p) * 0.8, crop, up);
  }
  vec3 path(vec2 at, float foot) { return ${laid('path', 'paver(at, vec2(0.42, 0.21), vec3(0.79, 0.735, 0.645), foot)', 'at')}; }
  ${'' /* 弯弯绕绕的小路：离路心多远，按噪声的坡度换成米 */}
  float windM(vec2 at, float sizeM) { float n = noise(at / sizeM + 7.0) - 0.5, e = 0.6; vec2 g = vec2(noise((at + vec2(e, 0.0)) / sizeM + 7.0), noise((at + vec2(0.0, e)) / sizeM + 7.0)) - 0.5 - n; return n / max(length(g) / e, 0.35 / sizeM); }
  vec3 lawnPath(vec3 grass, vec2 at, float sizeM, float halfM, float foot) {
    float seen = clear(halfM * 2.0, foot); if (seen <= 0.0) return grass;
    float awayM = abs(windM(at, sizeM)), in_ = inside(halfM - awayM, foot) * seen;
    vec3 c = mix(grass, vec3(0.83, 0.82, 0.785), rim(awayM - halfM - 0.08, 0.08, foot) * seen);
    return in_ > 0.0 ? mix(c, path(at, foot), in_) : c;
  }
  ${'' /* 大片草坪：起伏的明暗、踩出来的小路、草稀的黄斑和落叶 */}
  vec3 meadow(vec2 at, float foot) {
    ${'' /* 看不清或者轮不到的几样先问再算，结果一样 */}
    vec3 c = turf(at, foot); float rough = clear(7.0, foot);
    if (rough > 0.0) c *= 1.0 + 0.34 * (noise(at / 19.0) - noise((at + sun.xz * 5.0) / 19.0) + 0.6 * (noise(at / 7.0) - noise((at + sun.xz * 2.0) / 7.0))) * rough;
    c = mix(c, ${pale('vec3(0.64, 0.61, 0.46) * (0.88 + 0.2 * grit(at, 1.7).r)', 0.6)}, smoothstep(0.55, 0.8, noise(at / 13.0 + 31.0)) * 0.42);
    float trod = 0.72 * clear(1.6, foot);
    if (trod > 0.0 && noise(at / 60.0 + 5.0) >= 0.4) c = mix(c, earth(at), (1.0 - smoothstep(0.18, 0.75, abs(windM(at + 97.0, 39.0)) + (grit(at, 2.2).r - 0.5) * 0.5)) * trod);
    vec2 q = at / 0.42, cell = floor(q); float pick = hash(cell + 5.0);
    if (foot > 0.08 || pick > 0.25) return c;
    float leaf = length((fract(q) - 0.25 - 0.5 * vec2(hash(cell), hash(cell + 9.0))) * vec2(1.0, 1.7));
    c = mix(c, mix(vec3(0.62, 0.47, 0.25), vec3(0.72, 0.63, 0.34), fract(pick * 9.0)), step(pick, 0.05 + 0.2 * smoothstep(0.5, 0.75, noise(at / 8.0))) * (1.0 - smoothstep(0.09, 0.13, leaf)) * clear(0.16, foot));
    return c;
  }
  ${'' /* 一丛一丛的矮草：每丛一把往外披的细叶，丛与丛之间露土 */}
  vec3 tufts(vec3 soil, vec2 at, float sizeM, vec3 dark, vec3 bright, float full, float foot) {
    float best = 9.0, pick = 0.0; vec2 q = at / sizeM, base = floor(q), from = vec2(0.0);
    for (int i = 0; i < 9; i++) { vec2 cell = base + vec2(float(i % 3), float(i / 3)) - 1.0, d = q - cell - 0.2 - 0.6 * vec2(hash(cell), hash(cell + 19.0)); float own = hash(cell + 7.0), awayM = length(d) / (0.42 + 0.3 * own); if (own < full && awayM < best) { best = awayM; pick = own; from = d; } }
    float blade = 0.5 + 0.5 * sin(atan(from.y, from.x) * 13.0 + pick * 40.0), in_ = 1.0 - smoothstep(0.78 + 0.24 * blade, 0.9 + 0.24 * blade, best);
    vec3 leaf = ${chill('mix(dark, bright, mix(0.45, blade * smoothstep(0.0, 0.5, best) * 0.75 + 0.25 * fract(pick * 17.0), clear(sizeM * 0.5, foot)))')};
    return mix(mix(soil, soil * 0.68, 1.0 - smoothstep(0.9, 1.35, best)), leaf, mix(0.72, in_, clear(sizeM, foot)));
  }
  ${'' /* 画好的停车位：along 顺着车位排，deep 从路边往里 */}
  float bays(float along, float deep, float wideM, float longM, float foot) { return max(rim((0.5 - abs(fract(along / wideM) - 0.5)) * wideM, 0.055, foot) * inside(deep, foot) * inside(longM - deep, foot), rim(deep - longM, 0.055, foot)); }
  ${'' /* 水面：两层细波，看得越平越亮，映着天；deep 是水自己的颜色。返回的已经按天色算好，外面用 hazeGlow */}
  vec3 waterAt(vec2 at, float foot, vec3 deep, float rough) {
    vec2 flow = vec2(greenS * 0.021, greenS * 0.013);
    vec2 a = vec2(grit(at + flow * 9.0, 7.0).b, grit(at.yx - flow * 7.0 + 3.0, 6.1).b) - 0.5, b = vec2(grit(at - flow * 11.0, 1.9).b, grit(at.yx + flow * 9.0 + 1.0, 2.3).b) - 0.5, w = vec2(grit(at + flow * 14.0, 46.0).b, grit(at.yx - flow * 12.0, 39.0).b) - 0.5; w *= clear(24.0, foot);
    vec2 slope = (a * 0.2 * clear(3.0, foot) + b * 0.15 * clear(0.8, foot) + w * 0.09) * rough * (1.0 + wet);
    vec3 n = normalize(vec3(slope.x, 1.0, slope.y)), view = normalize(vAt - eyeAt), r = reflect(view, n); r.y = abs(r.y);
    float shine = 0.05 + 0.95 * pow(1.0 - max(dot(-view, n), 0.0), 5.0); vec3 sky = mix(horizon, zenith, 1.0 - exp(-r.y * 3.2));
    vec3 c = deep * daylight * (0.94 + 0.3 * (w.x + a.y * 0.5));
    return mix(c, sky, clamp(shine * 0.92 + 0.13, 0.0, 1.0)) + vec3(0.55, 0.5, 0.4) * sunlight * pow(max(dot(r, sun), 0.0), 140.0) * clear(6.0, foot);
  }
  vec3 soaked(vec3 c) { return c * mix(1.0, 0.76, wet); }`

/** 空地：底色上按附近真实的林、草、田、裸地调色，见 greenery.ts 的 TONE。边上让噪声推得弯弯曲曲 */
const BLANK = `
  uniform sampler2D toneMap;
  vec3 blank(vec2 at, float foot) {
    vec4 own = texture2D(toneMap, (at + (vec2(noise(at / 900.0), noise(at.yx / 900.0 + 7.0)) - 0.5) * 1500.0) / 256000.0 + 0.5);
    return land(at, foot) * (1.0 - own.a) + own.rgb * mix(vec3(0.8, 0.86, 0.76), vec3(1.24, 1.14, 1.22), smoothstep(0.2, 0.8, noise(at / 370.0) * 0.6 + mix(0.5, noise(at / 80.0), clear(80.0, foot)) * 0.4));
  }`
/** 小区里从外往里：人行道、围墙和绿篱、一圈车行道、车位、草地。和 green-yards.ts 摆的东西对得上 */
export const YARD = { wallM: 3.4, hedgeM: 4.5, roadM: 5.3, roadToM: 9.7, bayToM: 12.1, gateHalfM: 4 } as const
const m = (v: number): string => v.toFixed(2)

export const parcelMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size;
  varying vec2 vPlan; varying vec2 vHalf; varying float vCode;
  void main() {
    float c = cos(at.w), s = sin(at.w);
    vHalf = size.xz * 0.5; vCode = size.w; vPlan = position.xz * (size.xz + ${m(HALF_STREET_M * 2)});
    put(vec3(at.x + vPlan.x * c - vPlan.y * s, 0.0, at.y + vPlan.x * s + vPlan.y * c));
  }`, `
  varying vec2 vPlan; varying vec2 vHalf; varying float vCode;
  ${GROUND} ${soil()}
  ${'' /* 住宅小区 */}
  vec3 estate(vec2 p, float edge, bool isSide, float tone, float foot) {
    vec3 c = lawnPath(meadow(vAt.xz, foot), vAt.xz + tone * 700.0, 46.0, 0.9, foot);
    float roundM = length(p) - 8.5; c = mix(c, paver(vec2(atan(p.y, p.x) * 6.0, length(p)), vec2(0.6, 0.4), vec3(0.8, 0.7, 0.6), foot), inside(-roundM, foot)); c = mix(c, vec3(0.84, 0.83, 0.79), rim(roundM, 0.1, foot));
    c = mix(c, mix(mulch(vAt.xz), turf(vAt.xz, foot), 0.35), inside(${m(YARD.roadM)} - edge, foot));
    float along = isSide ? p.y : p.x, group = step(hash(vec2(floor(along / 24.0), tone * 40.0 + float(isSide))), 0.55), bay = inside(edge - ${m(YARD.roadToM)}, foot) * inside(${m(YARD.bayToM)} - edge, foot) * group;
    ${'' /* 停车位铺植草砖 */}
    vec2 hole = abs(fract(p / vec2(0.4, 0.4)) - 0.5); vec3 grid = mix(vec3(0.71, 0.7, 0.665), turf(vAt.xz, foot), mix(0.4, step(max(hole.x, hole.y), 0.31), clear(0.4, foot)));
    c = mix(c, grid, bay); c = mix(c, vec3(0.92), group * bays(along, edge - ${m(YARD.roadToM)}, 6.0, ${m(YARD.bayToM - YARD.roadToM)}, foot) * inside(edge - ${m(YARD.roadToM)}, foot) * 0.85);
    float road = inside(edge - ${m(YARD.roadM)}, foot) * inside(${m(YARD.roadToM)} - edge, foot), gate = inside(${m(YARD.gateHalfM)} - abs(p.x), foot) * step(0.0, p.y) * inside(${m(YARD.roadM + 0.1)} - edge, foot);
    c = mix(c, tar(vAt.xz, foot), road);
    c = mix(c, vec3(0.85, 0.84, 0.81), max(rim(edge - ${m(YARD.roadM)}, 0.08, foot), rim(edge - ${m(YARD.roadToM)}, 0.08, foot)) * (1.0 - gate));
    ${'' /* 消防通道：黄框加斜线 */}
    vec2 fire = vec2(p.x - 13.0, edge - ${m((YARD.roadM + YARD.roadToM) / 2)}); float in_ = step(abs(fire.x), 7.0) * step(abs(fire.y), 1.9) * step(0.0, p.y) * (isSide ? 0.0 : 1.0);
    c = mix(c, vec3(0.9, 0.74, 0.3), in_ * max(max(rim(abs(fire.x) - 6.9, 0.08, foot), rim(abs(fire.y) - 1.8, 0.08, foot)), rim((abs(fract((fire.x + fire.y) / 1.6) - 0.5)) * 1.6, 0.07, foot)) * 0.85);
    return mix(c, tar(vAt.xz, foot), gate);
  }
  void main() {
    openSlot();
    float foot = footM(), use = floor(vCode), tone = fract(vCode);
    vec2 inner = vHalf - abs(vPlan); float edge = min(inner.x, inner.y), out_ = -edge; bool isSide = inner.x < inner.y;
    vec2 p = vPlan; vec3 c;
    ${'' /* 0 里弄 1 板楼 2 高楼 3 写字楼 4 厂房 5 绿地 6 村子 */}
    if (use < 0.5) {
      c = ${laid('homes', 'paver(p, vec2(0.9, 0.45), vec3(0.735, 0.7, 0.645), foot)', 'p')};
      c = mix(c, slabs(p, 2.4, foot), step(0.62, grit(p, 60.0).b)); c *= 1.0 - 0.3 * rim(abs(fract(p.x / 21.0) - 0.5) * 21.0, 0.09, foot);
    } else if (use < 2.5) c = estate(p, edge, isSide, tone, foot);
    else if (use < 3.5) {
      vec2 band = (0.5 - abs(fract(p / 8.4) - 0.5)) * 8.4;
      c = ${laid('shops', 'mix(paver(p, vec2(1.2, 0.6), vec3(0.8, 0.785, 0.75), foot), paver(p, vec2(0.6, 0.6), vec3(0.62, 0.61, 0.6), foot), inside(0.6 - min(band.x, band.y), foot))', 'p')};
      vec2 bed = abs(fract(p / vec2(33.6, 25.2)) - 0.5) * vec2(33.6, 25.2) - vec2(5.4, 3.0); float bedM = max(bed.x, bed.y), has = step(hash(floor(p / vec2(33.6, 25.2)) + tone), 0.5) * step(6.0, edge);
      c = mix(c, turf(vAt.xz, foot), inside(-bedM, foot) * has); c = mix(c, vec3(0.67, 0.65, 0.62), rim(bedM, 0.2, foot) * has);
    } else if (use < 4.5) {
      c = ${laid('works', 'slabs(p, 5.0, foot)', 'p')}; c *= 1.0 - 0.3 * smoothstep(0.62, 0.78, grit(p, 23.0).b) * grit(p, 3.0).b;
      c = mix(c, vec3(0.88, 0.71, 0.29), rim(edge - 9.0, 0.08, foot) * 0.8); c = mix(c, turf(vAt.xz, foot), inside(5.0 - edge, foot));
      float along = isSide ? p.y : p.x; c = mix(c, vec3(0.91), bays(along, edge - 9.0, 3.2, 7.0, foot) * inside(edge - 9.0, foot) * step(hash(vec2(floor(along / 32.0), tone)), 0.4) * 0.8);
    } else if (use < 5.5) {
      c = mix(meadow(vAt.xz, foot), mulch(vAt.xz), smoothstep(0.56, 0.62, grit(p, 52.0).b) * 0.6);
      c = lawnPath(c, vAt.xz, 62.0, 1.1, foot); float roundM = length(p) - 9.0;
      c = mix(c, paver(vec2(atan(p.y, p.x) * 7.0, length(p)), vec2(0.7, 0.45), vec3(0.78, 0.7, 0.6), foot), inside(-roundM, foot)); c = mix(c, vec3(0.84, 0.83, 0.79), rim(roundM, 0.12, foot));
    } else {
      vec2 lot = floor(p / vec2(19.0, 13.0)), in_ = (0.5 - abs(fract(p / vec2(19.0, 13.0)) - 0.5)) * vec2(19.0, 13.0); float pick = hash(lot + tone * 9.0);
      c = pick < 0.45 ? beds(p, fract(pick * 9.0), foot) : pick < 0.75 ? slabs(p, 3.0, foot) : mix(earth(p), turf(vAt.xz, foot), 0.45 + 0.55 * smoothstep(0.3, 0.62, grit(p, 11.0).b));
      c = mix(c, mix(earth(p), turf(vAt.xz, foot), 0.5), inside(0.7 - min(in_.x, in_.y), foot));
    }
    bool isWalled = use > 0.5 && use < 2.5 || use > 3.5 && use < 4.5; float gate = isWalled ? inside(${m(YARD.gateHalfM)} - abs(p.x), foot) * step(0.0, p.y) : 0.0;
    if (use < 5.5) c = mix(c, mix(paver(isSide ? p.yx : p, vec2(0.4, 0.2), use < 0.5 ? vec3(0.72, 0.65, 0.59) : vec3(0.755, 0.74, 0.705), foot), tar(vAt.xz, foot), gate), inside(${m(YARD.wallM - 0.3)} - edge, foot));
    ${'' /* 街面：路缘一道浅线，路中一段段虚线 */}
    vec3 street = tar(vAt.xz, foot) * vec3(1.06, 1.05, 1.03); float along = isSide ? p.y : p.x;
    street = mix(street, vec3(0.88, 0.87, 0.83), step(0.45, fract(along / 9.0)) * rim(out_ - ${m(HALF_STREET_M)}, 0.08, foot) * step(0.0, max(inner.x, inner.y)));
    street = mix(street, vec3(0.83, 0.82, 0.79), rim(out_ - 0.12, 0.12, foot));
    c = mix(c, street, inside(out_, foot));
    ${'' /* 远看街区只比底色略有深浅 */}
    ${snowOn(`0.55 * ${patchy('vAt.xz')}`)}
    if (foot > 5.0) c = mix(${pale('land(vAt.xz, foot)', 0.86)}, c, mix(0.06, 1.0, 1.0 - smoothstep(5.0, 45.0, foot)));
    gl_FragColor = vec4(haze(soaked(c)), 1.0);
  }`, FLAT)

/** 水自己的颜色。海、江、河、湖都用这一个：海画在地面里，江河湖另有各自的面，各写各的就会在入海口分成两色 */
export const WATER = 'vec3(0.33, 0.43, 0.38)'

/** 地面和海，不写深度。extent 是贴图盖住的范围：西、北、宽、高 */
export const groundMaterial = (uniforms: CityUniforms, sea: Texture, extent: Vector4): ShaderMaterial => make(uniforms, 'void main() { put(position); }', `
  uniform sampler2D seaMap; uniform sampler2D realMap; uniform vec4 extent;
  ${GROUND} ${soil()} ${BLANK}
  ${'' /* 田：一块一种作物，成垄，田埂两边是小沟和草，拉远渐渐并进底色。画不画整块一起定，只看当地资料里有没有成片的田，见 greenery.ts 的 FARM */}
  vec3 farm(vec3 c, vec2 at, float foot) {
    float turn = floor(hash(floor(at / 2300.0)) * 4.0) * 0.4 - 0.5;
    vec2 p = vec2(at.x * cos(turn) + at.y * sin(turn), at.y * cos(turn) - at.x * sin(turn)), f = p / vec2(230.0, 105.0), sub = floor(vec2(f.x * 3.0, f.y)), mid = (floor(f) + 0.5) * vec2(230.0, 105.0);
    if (texture2D(realMap, vec2(mid.x * cos(turn) - mid.y * sin(turn), mid.x * sin(turn) + mid.y * cos(turn)) / 256000.0 + 0.5).g < 0.5) return c;
    float hedge = max(smoothstep(0.46, 0.49, abs(fract(f.x) - 0.5)), smoothstep(0.44, 0.48, abs(fract(f.y) - 0.5)));
    c = mix(c * mix(vec3(0.958, 0.977, 0.964), vec3(1.042, 1.023, 1.036), mix(0.5, hash(floor(f)), clear(150.0, foot))), c * vec3(0.74, 0.82, 0.7), hedge * 0.5 * clear(18.0, foot));
    float pick = hash(sub + 17.0); vec3 crop = beds(p, pick, foot);
    vec2 side = (0.5 - abs(fract(f) - 0.5)) * vec2(230.0, 105.0); float bank = min(side.x, side.y), way = (0.5 - abs(fract(f.x * 3.0) - 0.5)) * 76.0;
    ${'' /* 有的田块蓄着水：水稻和鱼塘 */}
    if (pick > ${(1 - HERE.ground.wetShare).toFixed(4)}) crop = mix(vec3(0.5, 0.6, 0.6), turf(at, foot), 0.12);
    crop = mix(crop, turf(at, foot) * vec3(1.02, 0.97, 0.92), inside(1.1 - way, foot)); crop = mix(crop, earth(at), inside(0.35 - way, foot) * 0.8 * clear(1.0, foot));
    crop = mix(crop, turf(at, foot), inside(5.4 - bank, foot)); crop = mix(crop, slabs(at, 4.0, foot), inside(1.5 - abs(bank - 3.6), foot) * clear(2.0, foot));
    crop = mix(crop, vec3(0.44, 0.55, 0.53), inside(1.4 - bank, foot)); crop *= 1.0 - 0.25 * rim(bank - 1.5, 0.15, foot);
    return mix(c, crop, 0.94 * (1.0 - smoothstep(4.0, 22.0, foot)));
  }
  void main() {
    openSlot();
    float foot = footM(), wetness = smoothstep(0.42, 0.58, texture2D(seaMap, (vAt.xz - extent.xy) / extent.zw).r);
    vec3 c = ${pale('blank(vAt.xz, foot)', 0.86)};
    ${'' /* 没有登记用地的空地只用一种草地，铺装跟着楼走，见 green-real.ts 的 FOOT */}
    if (foot < 6.0) c = mix(meadow(vAt.xz, foot), c, smoothstep(0.35, 2.2, foot) * 0.85);
    c = soaked(farm(c, vAt.xz, foot));
    gl_FragColor = vec4(hazeGlow(mix(c * daylight, wetness > 0.0 ? waterAt(vAt.xz, foot, ${WATER}, 1.3) : c, wetness)), 1.0);
  }`, { depthWrite: false }, { seaMap: { value: sea }, extent: { value: extent } })

// ---- 有轮廓的地块 ----

const KINDS: readonly AreaKind[] = ['park', 'grass', 'wood', 'garden', 'farmland', 'water', 'pitch', 'parking', 'plaza', 'construction', 'railway', 'residential', 'industrial', 'commercial', 'school', 'wetland']
/** 大块空用地自己的画法，编号接在后面 */
const OPEN = KINDS.length
/** 没有地块、四周是楼和路的地方：不知道是什么，画成草地和踩秃的土，编号再往后一个 */
const PAVED = OPEN + 1
/** 用地里面排出来的场地：内部路、土路、装卸区、草坪、活动角，和没有地块的楼脚下一圈铺装。编号接着往后 */
const SKINS = ['drive', 'dirt', 'dock', 'lawn', 'pad', 'apron'] as const
export type Skin = (typeof SKINS)[number]
const skinCode = (skin: Skin): number => PAVED + 1 + SKINS.indexOf(skin)
/** 大广场，见 Plot 的 frame */
const CALM = PAVED + 1 + SKINS.length
/** 一格里哪些没有地块的地方算城里：横竖每 stepM 米一个数，1 是，0 露出底下的地面。many 是一排几个数 */
export interface Paving { readonly west: number; readonly north: number; readonly stepM: number; readonly many: number; readonly shares: readonly number[]; /** 楼挨得多密，硬地跟着它铺；不给就照 shares */ readonly dense?: readonly number[]; /** 离水边和高速路多少米，GRASS_M 以内留着草 */ readonly grassy: readonly number[] }
export const GRASS_M = 40
/**
 * 垫在所有地块下面。isKnown 是街道数据画全了的陆地：那里的田都有地图或卫星写明，没写的只铺草，
 * 不露出底下按离市中心远近补的田，不然楼群里会冒出水田。上海照旧
 */
export function pavingGeometry({ west, north, stepM, many, shares: town, dense = town, grassy }: Paving, isKnown: (x: number, z: number) => boolean = () => false): BufferGeometry {
  const shares = HERE === SHANGHAI ? town : town.map((share, k) => (isKnown(west + (k % many) * stepM, north + Math.floor(k / many) * stepM) ? 1 : share))
  const at = (k: number): number[] => [west + (k % many) * stepM, 0, north + Math.floor(k / many) * stepM], index: number[] = []
  shares.forEach((_, k) => { const own = [k, k + many, k + 1, k + many + 1]; if (k % many < many - 1 && k < many * (many - 1) && own.some((i) => (shares[i] ?? 0) > 0) && (HERE !== SHANGHAI || own.some((i) => (grassy[i] ?? 0) > GRASS_M))) index.push(k, k + many, k + 1, k + 1, k + many, k + many + 1) })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(shares.flatMap((_, k) => at(k))), 3))
  geometry.setAttribute('plan', new BufferAttribute(new Float32Array(grassy.flatMap((m, k) => [m, Math.min(town[k] ?? 0, dense[k] ?? 0), 0, 0])), 4))
  geometry.setAttribute('mark', new BufferAttribute(new Float32Array(shares.flatMap((share) => [PAVED, -1 - share])), 2))
  return geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1))
}
/** 边上镶一道：水边是石砌的驳岸，朝外；铁路用地的道砟也朝外铺出去一点，盖住轨道边的草；别处是路缘，朝里 */
const RIM_M: Readonly<Partial<Record<AreaKind, number>>> = { water: 2.6, railway: 5, park: -0.24, garden: -0.24, pitch: -0.3, parking: -0.24, plaza: -0.35, grass: -0.18 }
export interface Plot { readonly kind: AreaKind; /** 用地里面的场地，画法照它，不照 kind */ readonly skin?: Skin; /** 地大楼少的：多数是草地，只有几片停车场和小院 */ readonly isOpen?: boolean; /** 空着的大广场，里面什么也不排 */ readonly isBare?: boolean; /** 大广场：整片调淡，按这个外框分格。切成几块的共用一个，格线才接得上 */ readonly frame?: Frame; /** 和铁路用地叠着的，要跟它一起后画 */ readonly isLate?: boolean; readonly ring: readonly Flat[]; readonly holes?: readonly (readonly Flat[])[]; /** 外圈每条边镶不镶边，不给就全镶 */ readonly rims?: readonly boolean[] }
export interface Frame extends Flat { readonly turnRad: number; readonly halfX: number; readonly halfZ: number }

/** 顺着最长一条边摆正的外框：球场、车位和田垄都顺着它画 */
export function frameOf(ring: readonly Flat[]): Frame {
  let longest = 0, turnRad = 0
  ring.forEach((b, i) => { const a = ring[(i + ring.length - 1) % ring.length] ?? b, long = Math.hypot(b.x - a.x, b.z - a.z); if (long > longest) { longest = long; turnRad = Math.atan2(b.z - a.z, b.x - a.x) } })
  const boxAt = (turn: number) => { const c = Math.cos(turn), s = Math.sin(turn), us = ring.map((p) => p.x * c + p.z * s), vs = ring.map((p) => p.z * c - p.x * s); return { c, s, u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) } }
  let box = boxAt(turnRad)
  if (box.v1 - box.v0 > box.u1 - box.u0) { turnRad += Math.PI / 2; box = boxAt(turnRad) }
  const { c, s, u0, u1, v0, v1 } = box, u = (u0 + u1) / 2, v = (v0 + v1) / 2
  return { x: u * c - v * s, z: u * s + v * c, turnRad, halfX: (u1 - u0) / 2, halfZ: (v1 - v0) / 2 }
}
/** 先后就是叠放的次序。only 只要水边的石岸，或者只要石岸以外的 */
export function plotGeometry(plots: readonly Plot[], only?: 'banks' | 'rest'): BufferGeometry {
  const position: number[] = [], plan: number[] = [], mark: number[] = [], index: number[] = []
  // 水边的石岸先画、水面后画：切成几块的水面之间就不会露出石头
  const parts = plots.flatMap((plot) => (plot.kind === 'water' || only === 'banks' ? [] : [{ ...plot, hasBody: true, hasRim: true }])), wet = plots.filter(({ kind }) => kind === 'water')
  if (only !== 'rest') parts.push(...wet.map((plot) => ({ ...plot, hasBody: false, hasRim: true })))
  if (only !== 'banks') parts.push(...wet.map((plot) => ({ ...plot, hasBody: true, hasRim: false })))
  for (const { kind, skin, isOpen = false, frame: own, ring, holes = [], rims, hasBody, hasRim } of parts) {
    if (ring.length < 3) continue
    const frame = own ?? frameOf(ring), c = Math.cos(frame.turnRad), s = Math.sin(frame.turnRad), code = skin ? skinCode(skin) : own ? CALM : isOpen ? OPEN : KINDS.indexOf(kind), wide = skin ? undefined : RIM_M[kind]
    const put = ({ x, z }: Flat, rimM: number): number => { const dx = x - frame.x, dz = z - frame.z; plan.push(dx * c + dz * s, dz * c - dx * s, frame.halfX, frame.halfZ); mark.push(code, rimM); return position.push(x, 0, z) / 3 - 1 }
    if (hasBody && skin && ring.length === 4) {
      // 场地都是顺着用地摆正的长方形，不必再三角化
      const first = position.length / 3
      for (const p of ring) put(p, -1)
      index.push(first, first + 2, first + 1, first, first + 3, first + 2)
    } else if (hasBody) {
      const body = areaGeometry([{ outer: ring, holes, color: [1, 1, 1] }]), at = body.getAttribute('position'), first = position.length / 3
      for (let i = 0; i < at.count; i++) put({ x: at.getX(i), z: at.getZ(i) }, -1)
      for (const i of body.index?.array ?? []) index.push(first + i)
      body.dispose()
    }
    if (hasRim && wide !== undefined) for (const line of [ring, ...holes]) {
      const [outer, isHole] = [signedArea(line), line !== ring], push = wide * (outer > 0 ? 1 : -1) * (isHole ? -1 : 1), moved = offset(line, push)
      const rows = line.map((p, i) => [put(p, 0), put(moved[i] ?? p, Math.abs(wide))] as const)
      rows.forEach(([a, b], i) => { if (line === ring && rims?.[i] === false) return; const [d = a, e = b] = rows[(i + 1) % rows.length] ?? []; index.push(a, b, e, a, e, d) })
    }
  }
  const geometry = new BufferGeometry(), set = (name: string, list: number[], size: number) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), size))
  set('position', position, 3); set('plan', plan, 4); set('mark', mark, 2)
  return geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1))
}
const signedArea = (ring: readonly Flat[]): number => ring.reduce((sum, b, i) => { const a = ring[(i + ring.length - 1) % ring.length] ?? b; return sum + a.x * b.z - b.x * a.z }, 0)
/** 每一点沿两边的角平分线挪开，正数朝外（面积为正的环） */
function offset(ring: readonly Flat[], byM: number): Flat[] {
  const n = ring.length, normal = (a: Flat, b: Flat): Flat => { const long = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: (b.z - a.z) / long, z: -(b.x - a.x) / long } }
  return ring.map((p, i) => {
    const a = normal(ring[(i + n - 1) % n] ?? p, p), b = normal(p, ring[(i + 1) % n] ?? p), x = a.x + b.x, z = a.z + b.z, square = Math.max(0.7, x * x + z * z)
    return { x: p.x + x * 2 / square * byM, z: p.z + z * 2 / square * byM }
  })
}

export const plotMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 plan; attribute vec2 mark; varying vec4 vPlan; varying float vRim; flat varying int vKind;
  void main() { vPlan = plan; vRim = mark.y; vKind = int(mark.x + 0.5); put(position); }`, `
  varying vec4 vPlan; varying float vRim; flat varying int vKind;
  ${GROUND} ${soil()} ${BLANK}
  const vec3 CHALK = vec3(0.93, 0.925, 0.9);
  ${'' /* 田径场：外圈红跑道八条，里面是足球场 */}
  vec3 stadium(vec2 p, vec2 halfM, float foot) {
    float straight = max(halfM.x - halfM.y, 0.0), awayM = halfM.y - length(vec2(max(abs(p.x) - straight, 0.0), p.y)), lane = awayM / 1.22;
    vec3 grass = turf(vAt.xz, foot) * mix(1.0, 0.92 + 0.14 * step(0.5, fract(p.x / 11.0)), clear(11.0, foot)), track = vec3(0.68, 0.36, 0.29) * (0.92 + 0.16 * grit(p, 0.6).r);
    track = mix(track, CHALK, rim(abs(fract(lane) - 0.5) * 1.22 - 0.61, 0.035, foot) * step(lane, 8.05)); track = mix(track, CHALK, rim(p.x - straight * 0.8, 0.05, foot) * step(p.y, 0.0));
    vec2 field = vec2(min(straight + halfM.y * 0.28, 52.5), min(halfM.y - 11.5, 34.0)), q = field - abs(p); float line = max(rim(q.x, 0.06, foot) * step(0.0, q.y), rim(q.y, 0.06, foot) * step(0.0, q.x)), in_ = step(0.0, min(q.x, q.y));
    line = max(line, in_ * max(rim(p.x, 0.06, foot), rim(length(p) - 9.15 * field.y / 34.0, 0.06, foot))); vec2 box = vec2(16.5, 20.16) * field.y / 34.0;
    line = max(line, in_ * max(rim(q.x - box.x, 0.06, foot) * step(abs(p.y), box.y), rim(abs(p.y) - box.y, 0.06, foot) * step(q.x, box.x)));
    return mix(mix(grass, CHALK, line * 0.9), track, inside(8.0 * 1.22 - awayM, foot));
  }
  ${'' /* 篮球场，大的一块里排好几片 */}
  vec3 court(vec2 p, vec2 halfM, float foot) {
    vec2 size = vec2(32.0, 19.0), many = max(vec2(1.0), floor(halfM * 2.0 / size)), each = halfM * 2.0 / many, q = (fract((p + halfM) / each) - 0.5) * each, field = min(vec2(14.0, 7.5), each * 0.5 - 1.0), k = field - abs(q); float in_ = step(0.0, min(k.x, k.y));
    vec3 c = mix(vec3(0.42, 0.56, 0.47), vec3(0.4, 0.52, 0.62), in_) * (0.93 + 0.14 * grit(p, 0.7).r) * (0.94 + 0.12 * grit(p, 14.0).b);
    float paint = step(abs(q.y), 2.45) * step(k.x, 5.8) * in_; c = mix(c, vec3(0.66, 0.42, 0.35), paint * 0.85);
    float line = max(rim(k.x, 0.04, foot) * step(0.0, k.y), rim(k.y, 0.04, foot) * step(0.0, k.x)); line = max(line, in_ * max(rim(q.x, 0.04, foot), rim(length(q) - 1.8, 0.04, foot)));
    line = max(line, in_ * max(rim(length(vec2(k.x - 1.575, q.y)) - 6.75, 0.04, foot) * step(1.575, k.x), rim(k.x - 5.8, 0.04, foot) * step(abs(q.y), 2.45)));
    return mix(c, CHALK, line * 0.9);
  }
  ${'' /* 停车场：两排车位夹一条车道，每 17.2 米一组 */}
  vec3 carPark(vec3 c, vec2 q, vec2 lot, float foot) {
    vec2 k = lot - abs(q); float edge = min(k.x, k.y), row = mod(q.y + lot.y, 17.2);
    vec3 own = mix(tar(vAt.xz, foot), vec3(0.92), bays(q.x, min(row, 17.2 - row), 2.6, 5.3, foot) * 0.88); own = mix(own, vec3(0.86, 0.72, 0.34), rim(row - 8.6, 0.06, foot) * step(0.45, fract(q.x / 5.0)) * 0.6);
    return mix(mix(c, own, inside(edge, foot)), vec3(0.85, 0.84, 0.8), rim(edge, 0.11, foot));
  }
  ${'' /* 商场、写字楼门前：分格的铺装，两种颜色掺着 */}
  vec3 forecourt(vec2 p, vec2 halfM, float foot) {
    vec2 band = (0.5 - abs(fract(p / 7.2) - 0.5)) * 7.2; vec3 stone = mix(vec3(0.77, 0.745, 0.695), vec3(0.715, 0.715, 0.7), step(0.5, hash(floor(p / 14.4) + 2.0)));
    ${'' /* 一公顷以上的照大广场调淡。照外框量。只对上海，下面的铺地也是 */}
    ${isShanghai() ? `if (halfM.x * halfM.y > 2500.0) { keen = 0.3; return calm(${laid('shops', 'paver(p, vec2(0.9, 0.45), vec3(0.75, 0.735, 0.695), foot)', 'p', false)}, p, halfM, foot); }` : ''}
    return aged(${laid('shops', 'mix(paver(p, vec2(0.9, 0.45), stone, foot), paver(p, vec2(0.45, 0.45), vec3(0.62, 0.575, 0.535), foot), inside(0.3 - min(band.x, band.y), foot))', 'p')}, p, foot);
  }
  ${'' /* 大块用地里没有楼的地方：草地打底，隔很远一片停车场或铺了砖的小院，小路连着 */}
  vec3 openLand(vec2 p, float foot) {
    vec3 c = lawnPath(meadow(vAt.xz, foot), vAt.xz + 53.0, 83.0, 1.4, foot);
    vec2 size = vec2(118.0, 92.0), cell = floor(p / size); float pick = hash(cell + 4.0); vec2 q = p - (cell + 0.5) * size - (vec2(hash(cell + 11.0), hash(cell + 23.0)) - 0.5) * vec2(44.0, 40.0);
    if (pick < 0.2) {
      c = carPark(c, q, vec2(26.0, 17.2), foot);
    } else if (pick < 0.42) {
      float edge = 13.0 + 5.0 * noise(q / 9.0 + pick * 50.0) - length(q * vec2(0.8, 1.0)); c = mix(c, ${laid('edge', 'paver(q, vec2(0.6, 0.3), vec3(0.75, 0.705, 0.64), foot)', 'q')}, inside(edge, foot)); c = mix(c, vec3(0.83, 0.82, 0.78), rim(edge, 0.1, foot));
    }
    return c;
  }
  ${'' /* 湿地：一片片深浅不同的草滩，低处是水洼和弯弯曲曲的小水沟，水边一圈湿泥。不成垄。返回的 a 是水占几成 */}
  vec4 marsh(vec2 at, float foot) {
    float low = noise(at / 21.0 + 4.0) * 0.66 + noise(at / 6.7 + 9.0) * 0.34, ditchM = abs(windM(at + 61.0, 71.0)) - 0.5 - 0.9 * noise(at / 15.0), soft = 0.012 + 0.02 * min(foot, 4.0);
    float pool = max(smoothstep(0.665 - soft, 0.665 + soft, low), inside(-ditchM, foot) * clear(1.6, foot)), mud = max(smoothstep(0.6, 0.66, low), 1.0 - smoothstep(0.0, 1.1, ditchM));
    vec3 c = mix(turf(at, foot), mix(vec3(0.5, 0.53, 0.31), vec3(0.68, 0.61, 0.4), noise(at / 33.0 + 17.0)) * (0.8 + 0.4 * grit(at, 1.5).g), 0.45 + 0.35 * noise(at / 12.0 + 2.0));
    c *= 0.9 + 0.2 * noise(at / 3.4); return vec4(mix(c, vec3(0.42, 0.39, 0.3) * (0.85 + 0.3 * grit(at, 2.1).r), mud * 0.7), pool);
  }
  void main() {
    openSlot();
    vec2 p = vPlan.xy, halfM = vPlan.zw, at = vAt.xz; float foot = footM(); vec3 c; bool isWater = vKind == 5;
    if (vRim >= 0.0 && vKind != 10) {
      ${'' /* 驳岸：水线、条石压顶、岸边一溜砖；别处是路缘石 */}
      c = isWater ? mix(mix(vec3(0.33, 0.36, 0.33), paver(at, vec2(1.1, 0.7), vec3(0.72, 0.705, 0.67), foot), inside(vRim - 0.28, foot)), path(at, foot), inside(vRim - 1.05, foot)) : vec3(0.82, 0.81, 0.77);
      if (isWater) c *= 1.0 - 0.35 * rim(vRim - 0.3, 0.05, foot);
    } else if (vKind == 0 || vKind == 3) {
      c = mix(meadow(at, foot), mulch(at), smoothstep(0.56, 0.62, grit(at, 58.0).b) * 0.55); c = lawnPath(c, at, 74.0, 1.5, foot); c = lawnPath(c, at + 311.0, 53.0, 0.7, foot);
      if (foot > 3.0) c = mix(c, ${pale('lawn(at, foot)', 0.94)}, smoothstep(3.0, 20.0, foot) * 0.6);
    } else if (vKind == 1) c = meadow(at, foot);
    else if (vKind == 2) {
      ${'' /* 林地：脚边是落叶，远了只看得见树冠。树只种到几百米外，再远全靠这层绿，不然像烧过的荒地 */}
      vec3 tops = turf(at, foot) * mix(vec3(0.6, 0.67, 0.56), vec3(0.84, 0.89, 0.76), noise(at / 5.0) * 0.6 * clear(5.0, foot) + noise(at / 27.0) * 0.4 + 0.3 * (1.0 - clear(5.0, foot)));
      c = mix(mix(turf(at, foot) * 0.86, mulch(at), 0.35 + 0.5 * smoothstep(0.42, 0.58, grit(at, 19.0).b)), tops, smoothstep(0.2, 1.2, foot));
    }
    else if (vKind == 4) {
      float plot = floor(p.x / 34.0), way = (0.5 - abs(fract(p.x / 34.0) - 0.5)) * 34.0, edge = min(halfM.y - abs(p.y), halfM.x - abs(p.x)); c = beds(p, hash(vec2(plot, floor(halfM.x))), foot);
      c = mix(c, turf(at, foot), inside(0.75 - min(way, edge), foot)); c = mix(c, earth(at), inside(0.25 - min(way, edge), foot) * clear(0.8, foot));
    } else if (isWater) { gl_FragColor = vec4(hazeGlow(${pale(`waterAt(at, foot, ${WATER}, 0.8)`, 0.8)}), 1.0); return; }
    else if (vKind == 6) c = halfM.x > 66.0 && halfM.y > 32.0 ? stadium(p, halfM, foot) : court(p, halfM, foot);
    else if (vKind == 7) c = carPark(tar(at, foot), p, halfM, foot);
    else if (vKind == 8) {
      vec2 band = (0.5 - abs(fract(p / 9.6) - 0.5)) * 9.6; c = ${laid('plaza', 'mix(paver(p, vec2(0.8, 0.4), vec3(0.795, 0.765, 0.71), foot), paver(p, vec2(0.4, 0.4), vec3(0.64, 0.57, 0.525), foot), inside(0.4 - min(band.x, band.y), foot))', 'p')}; c = aged(c, p, foot);
    } else if (vKind == ${CALM}) {
      keen = 0.3; c = calm(${laid('plaza', 'paver(p, vec2(0.8, 0.4), vec3(0.78, 0.75, 0.7), foot)', 'p', false)}, p, halfM, foot);
    } else if (vKind == 9) {
      ${'' /* 工地：压实的泥、车辙、积水和碎石 */}
      float rut = abs(abs(fract((p.y + noise(p / 30.0) * 9.0) / 14.0) - 0.5) * 14.0 - 1.0), pool = grit(at, 26.0).b; c = earth(at); c = mix(c, pebbles(at, foot) * 0.96, smoothstep(0.5, 0.58, grit(at, 33.0).b));
      c *= 1.0 - 0.22 * (1.0 - smoothstep(0.1, 0.45, rut)) * (0.6 + 0.4 * step(0.4, fract(p.x / 0.35))); c = mix(c, vec3(0.55, 0.57, 0.56), smoothstep(0.7, 0.72, pool));
    } else if (vKind == 10) { gl_FragColor = vec4(haze(soaked(ballast(at, foot))), 1.0); return; }
    ${'' /* 上面这一种远看也不掺草色，所以自己先出结果。湿地也是：掺了底下的颜色会露出田块 */}
    else if (vKind == ${KINDS.indexOf('wetland')}) {
      vec4 own = marsh(at, foot); c = own.rgb; ${snowOn(`0.62 * ${patchy('at')}`)}
      gl_FragColor = vec4(hazeGlow(mix(soaked(c) * daylight, ${pale(`waterAt(at, foot, ${WATER}, 0.4)`, 0.8)}, own.a)), 1.0); return;
    }
    else if (vKind == 12) { c = aged(${laid('works', 'slabs(p, 6.0, foot)', 'p')}, p, foot); c *= 1.0 - 0.28 * smoothstep(0.62, 0.78, grit(p, 23.0).b) * grit(p, 3.0).b; }
    else if (vKind == ${PAVED}) {
      ${'' /* 边上让噪声咬得弯一点，露出来的是底下的草地 */}
      float bite = noise(at / 19.0), edge = min((-1.75 - vRim + bite * 0.5) * 40.0, ${HERE === SHANGHAI ? `vPlan.x - ${GRASS_M.toFixed(1)} - bite * 8.0` : '99.0'}); if (edge < 0.0) discard;
      c = meadow(at, foot);
      ${'' /* 写了铺面的城：楼密到这个数就整片铺装，不到就整片草地，中间一道路缘，不混着铺。硬地占得越多的城，楼稀一点也铺 */}
      ${LAID ? `float hard = (vPlan.y - ${(1 - LAID.openPaved).toFixed(3)}) * 60.0; c = mix(c, aged(${laid('edge', EDGE, 'at')}, at, foot), inside(hard, foot)); c = mix(c, vec3(0.83, 0.82, 0.78), rim(hard, 0.11, foot));` : 'c = mix(c, earth(at), smoothstep(0.56, 0.74, noise(at / 23.0 + 3.0) * 0.8 + noise(at / 5.0) * 0.2) * 0.75);'}
    } else if (vKind == ${OPEN}) c = openLand(p, foot);
    else if (vKind == ${skinCode('drive')}) {
      float awayM = halfM.y - abs(p.y); c = tar(at, foot); c *= 1.0 - 0.12 * (1.0 - smoothstep(0.2, 0.6, abs(abs(abs(p.y) - halfM.y * 0.45) - 0.85))) * clear(1.6, foot);
      c = mix(c, vec3(0.8, 0.79, 0.76), rim(awayM - 0.1, 0.1, foot)); c = mix(c, vec3(0.9, 0.89, 0.85), rim(p.y, 0.06, foot) * step(0.55, fract(p.x / 7.0)) * step(2.6, halfM.y) * 0.8);
    } else if (vKind == ${skinCode('dirt')}) {
      ${'' /* 土路：两道车辙，当中长草，边上咬得弯弯曲曲 */}
      float sway = (noise(at / 11.0) - 0.5) * 2.2, awayM = halfM.y - 0.3 - abs(p.y + sway * 0.4) - noise(at / 2.6) * 1.1; if (awayM < 0.0) discard;
      float rut = abs(abs(p.y + sway * 0.4) - 0.8); c = mix(earth(at), turf(at, foot), smoothstep(0.35, 0.75, rut + (grit(at, 2.0).r - 0.5) * 0.5) * 0.6); c *= 1.0 - 0.16 * (1.0 - smoothstep(0.05, 0.4, rut));
    } else if (vKind == ${skinCode('dock')}) {
      ${'' /* 装卸区：八个车位，黄线，靠里一条斜纹 */}
      c = aged(${laid('works', 'slabs(p, 6.0, foot)', 'p')}, p, foot) * 0.95; vec3 mark = vec3(0.88, 0.7, 0.27); c = mix(c, mark, bays(p.x + 2.0, p.y + halfM.y, 4.0, 12.0, foot) * step(abs(p.x), 16.1) * 0.85);
      c = mix(c, mark, max(rim(halfM.x - abs(p.x) - 0.3, 0.08, foot), rim(halfM.y - abs(p.y) - 0.3, 0.08, foot)) * 0.7); c = mix(c, mark, step(abs(p.y - 2.6), 0.7) * rim((abs(fract((p.x + p.y) / 1.4) - 0.5)) * 1.4, 0.16, foot) * step(abs(p.x), 16.0) * 0.75);
    } else if (vKind == ${skinCode('lawn')}) { float awayM = min(halfM.x - abs(p.x), halfM.y - abs(p.y)); c = mix(tufts(mulch(at), at, 0.6, vec3(0.25, 0.35, 0.2), vec3(0.5, 0.58, 0.32), 0.92, foot), meadow(at, foot), inside(awayM - 1.3, foot)); c = mix(c, vec3(0.83, 0.82, 0.785), rim(awayM - 0.12, 0.13, foot)); }
    else if (vKind == ${skinCode('pad')}) {
      ${'' /* 儿童活动角：塑胶地面，几个圆 */}
      float edge = min(halfM.x - abs(p.x), halfM.y - abs(p.y)); c = mix(vec3(0.69, 0.42, 0.34), vec3(0.42, 0.56, 0.62), inside(3.6 - length(p - vec2(-3.6, 0.4)), foot)); c = mix(c, vec3(0.8, 0.68, 0.38), inside(2.4 - length(p - vec2(4.4, -2.4)), foot));
      c *= 0.92 + 0.16 * grit(p, 0.6).r; c = mix(c, vec3(0.82, 0.81, 0.77), rim(edge - 0.12, 0.13, foot));
    } else if (vKind == ${skinCode('apron')}) { ${isShanghai() ? `if (halfM.x * halfM.y > 2500.0) { keen = 0.3; c = calm(${laid('edge', EDGE, 'at', false)}, p, halfM, foot); } else` : ''} c = aged(${laid('edge', EDGE, 'at')}, at, foot); }
    else if (vKind == 13) c = forecourt(p, halfM, foot);
    else if (vKind == 14) c = mix(${laid('school', 'paver(p, vec2(0.6, 0.3), vec3(0.75, 0.7, 0.64), foot)', 'p')}, meadow(at, foot), inside((noise(at / 41.0) * 0.8 + noise(at / 15.0) * 0.2 - 0.42) * 28.0, foot));
    else { float field = (noise(at / 41.0) * 0.8 + noise(at / 15.0) * 0.2 - 0.36) * 28.0; c = mix(${laid('homes', 'slabs(p, 3.6, foot)', 'p')}, meadow(at, foot), inside(field, foot)); c = mix(c, vec3(0.83, 0.82, 0.78), rim(field, 0.09, foot)); }
    ${snowOn(`vKind == 6 ? 0.88 + 0.1 * ${patchy('at')} : 0.62 * ${patchy('at')}`)}
    if (foot > 5.0) c = mix(${pale('blank(at, foot)', 0.86)}, c, mix(0.25, 1.0, 1.0 - smoothstep(5.0, 45.0, foot)));
    gl_FragColor = vec4(haze(soaked(c)), 1.0);
  }`, FLAT)

// ---- 江河、滨水带和高架下的绿化，合成一次画 ----

type Strip = Pick<Ribbon, 'points' | 'halfM'>
/** 颜色的三个数当记号用：红是哪一种，绿是不是在桥下，蓝是哪一条江；轨道边的，蓝是负的钢轨中心离中线多远，0 是普通的 1435 mm */
const KIND = { verge: 0, bank: 0.5, river: 1 } as const
export const edgeRibbons = ({ verges, rivers }: { readonly verges: readonly Ribbon[]; readonly rivers: readonly (Strip & { readonly id: string })[] }): Ribbon[] => {
  const tag = (kind: number, under: number, which: number): Rgb => [kind, under, which], whichOf = (id: string) => (id === 'huangpu' ? 1 : 0)
  return [
    ...verges.map((strip) => ({ ...strip, color: tag(KIND.verge, strip.color[1], strip.color[2]) })), ...rivers.map(({ id, points, halfM }) => ({ points, halfM: halfM + BANK_M, color: tag(KIND.bank, 0, whichOf(id)) })),
    ...rivers.map(({ id, points, halfM }) => ({ points, halfM, color: tag(KIND.river, 0, whichOf(id)) })),
  ]
}
/** 看全城时河比一个像素还窄，照实画会断成虚线，和地铁线碰上就没了。沿两岸各描一条最少 px 个像素宽的边，河就连着；一个像素不到 fromM 米时收成零，近看不变 */
export const SHORE_LINE = { px: 1.6, fromM: 9, fullM: 30 } as const
export const shoreMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec2 across;
  void main() {
    float pxM = length((modelViewMatrix * vec4(position, 1.0)).xyz) / pxPerRad;
    put(position + vec3(across.x, 0.0, across.y) * ${(SHORE_LINE.px / 2).toFixed(2)} * pxM * smoothstep(${SHORE_LINE.fromM.toFixed(1)}, ${SHORE_LINE.fullM.toFixed(1)}, pxM));
  }`, `
  ${GROUND} ${soil()}
  void main() { openSlot(); vec2 at = vAt.xz; gl_FragColor = vec4(hazeGlow(${pale(`waterAt(at, footM(), ${WATER}, 0.8)`, 0.8)}), 1.0); }`, FLAT)
export const edgeMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec3 color;
  varying vec3 vMark; varying float vSide; varying float vHalfM; varying float vAlongM; varying float vWidePx;
  void main() {
    float pxM = length((modelViewMatrix * vec4(position, 1.0)).xyz) / pxPerRad;
    ${'' /* 每点先左后右各一个顶点 */}
    vSide = float(gl_VertexID & 1) * 2.0 - 1.0;
    vMark = color; vAlongM = alongM; vWidePx = halfM * 2.0 / pxM; vHalfM = color.r > 0.75 ? max(halfM, 0.6 * pxM) : halfM;
    put(position + vec3(across.x, 0.0, across.y) * vHalfM);
  }`, `
  varying vec3 vMark; varying float vSide; varying float vHalfM; varying float vAlongM; varying float vWidePx;
  uniform sampler2D realMap;
  ${GROUND} ${soil()}
  void main() {
    openSlot();
    ${'' /* 真实的江面已经画在这一格里，示意宽度的江和岸就不画 */}
    if (vMark.r > 0.25 && texture2D(realMap, vAt.xz / 256000.0 + 0.5).r > 0.5) discard;
    float foot = footM(), awayM = abs(vSide) * vHalfM; vec2 at = vAt.xz, on = vec2(vAlongM, vSide * vHalfM);
    if (vMark.r > 0.75) {
      float shore = vHalfM - awayM, deep = smoothstep(0.0, vHalfM * 0.45, shore);
      vec3 c = waterAt(at, foot, ${WATER} * mix(0.8, 1.0, deep), mix(0.8, 1.25, vMark.b));
      ${'' /* 岸墙映在水里，近岸暗一条，边上晃动 */}
      c *= 1.0 - 0.34 * smoothstep(5.0 + 2.0 * (grit(at + vec2(greenS * 0.2, 0.0), 5.0).b - 0.5), 0.5, shore) * clear(4.0, foot);
      gl_FragColor = vec4(hazeGlow(c), 1.0); return;
    }
    if (vMark.r > 0.25) {
      ${'' /* 滨水带由水往外：岸墙、条石压顶、木栈道、铺装步道、草地、塑胶跑道、草地 */}
      float dryM = awayM - (vHalfM - ${BANK_M.toFixed(1)}); vec3 c = meadow(at, foot);
      c = mix(c, vec3(0.67, 0.38, 0.31) * (0.92 + 0.16 * grit(at, 0.6).r), inside(1.6 - abs(dryM - 24.6), foot)); c = mix(c, vec3(0.92), max(rim(dryM - 24.6, 0.05, foot) * step(0.45, fract(vAlongM / 4.0)), rim(abs(dryM - 24.6) - 1.5, 0.05, foot)) * 0.85);
      vec2 band = vec2((0.5 - abs(fract(on.x / 12.0) - 0.5)) * 12.0, dryM); vec3 walk = mix(paver(on, vec2(0.8, 0.4), vec3(0.8, 0.765, 0.7), foot), paver(on, vec2(0.4, 0.4), vec3(0.64, 0.6, 0.56), foot), inside(0.4 - band.x, foot));
      c = mix(c, walk, inside(13.0 - dryM, foot)); c = mix(c, vec3(0.66, 0.65, 0.62), rim(dryM - 13.1, 0.14, foot));
      float plank = (0.5 - abs(fract(vAlongM / 0.15) - 0.5)) * 0.15; vec3 deck = vec3(0.62, 0.49, 0.37) * (0.84 + 0.3 * mix(0.5, hash(vec2(floor(vAlongM / 0.15), floor(dryM / 2.0))), clear(0.3, foot))) * (1.0 - 0.45 * rim(plank, 0.006, foot));
      c = mix(c, deck, inside(1.5 - abs(dryM - 3.1), foot)); c = mix(c, paver(on, vec2(1.2, 0.8), vec3(0.72, 0.705, 0.67), foot), inside(1.5 - dryM, foot)); c = mix(c, vec3(0.34, 0.36, 0.34), inside(0.35 - dryM, foot));
      gl_FragColor = vec4(haze(soaked(c)), smoothstep(0.6, 2.5, ${BANK_M.toFixed(1)} / foot * 0.25) * smoothstep(${BANK_M.toFixed(1)}, ${(BANK_M - 0.4).toFixed(1)} - foot, dryM)); return;
    }
    ${'' /* 桥下种的是耐阴的：当中一条留土给墩柱，隔一段一个井盖；两边八角金盘的地被，靠外一溜麦冬，最外是路缘 */}
    vec3 soil = mix(earth(at) * 0.95, mulch(at) * 1.1, 0.35), under = tufts(soil, at, 1.15, vec3(0.2, 0.28, 0.19), vec3(0.44, 0.52, 0.33), 0.86, foot);
    under = mix(under, tufts(soil, on, 0.5, vec3(0.2, 0.27, 0.2), vec3(0.4, 0.46, 0.33), 0.95, foot), inside(awayM - 4.5, foot));
    float bareM = 1.35 + (grit(at, 5.0).b - 0.5) * 0.7; under = mix(under, mix(soil, pebbles(at, foot), 0.3 * grit(at, 3.0).b), inside(bareM - awayM, foot));
    vec2 lid = vec2((fract(on.x / 27.0) - 0.5) * 27.0, on.y - 0.6); float lidM = length(lid); under = mix(under, vec3(0.6, 0.595, 0.57), inside(0.52 - lidM, foot));
    under = mix(under, vec3(0.36, 0.365, 0.37) * (0.85 + 0.3 * step(0.5, fract((lid.x + lid.y) / 0.09)) * clear(0.09, foot)), inside(0.38 - lidM, foot));
    under = mix(under, turf(at, foot), inside(awayM - 5.6, foot)); under = mix(under, vec3(0.8, 0.79, 0.76), rim(awayM - 5.6, 0.12, foot)); under *= 1.0 - 0.35 * rim(awayM - 5.42, 0.06, foot);
    vec3 stones = ballast(at, foot), level = mix(stones, slabs(on, 2.0, foot), inside(awayM - 3.2, foot)); level = mix(level, stones, inside(awayM - 4.0, foot));
    level = mix(level, vec3(0.44, 0.42, 0.4), rim(awayM - (vMark.b < 0.0 ? -vMark.b : 0.75), 0.05, foot));
    vec3 c = mix(level, under, vMark.g); ${snowOn(`0.8 + 0.15 * ${patchy('at')}`)}
    gl_FragColor = vec4(haze(soaked(c)), smoothstep(2.0, 6.0, vWidePx) * smoothstep(vHalfM, vHalfM - 0.3 - foot, awayM));
  }`, FLAT)
