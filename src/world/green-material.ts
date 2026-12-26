import { DoubleSide, type IUniform, type ShaderMaterial, type Texture } from 'three'
import { DARKEN } from './city-ground.ts'
import { make, type CityUniforms } from './city-material.ts'
import { COLUMNS, elevations, ROWS, spanOf } from './green-impostor.ts'
import { ATLAS_TILES } from './green-leaves.ts'
import { BARK, PAINT, PAINT_RGB } from './green-shapes.ts'
import { DYES, FORMS, HERE, kindOf, SHAPES, TILE } from './green-species.ts'

// 树、灌木和小件的材质：近处逐片画叶子，远处贴小图，地上压影子。三样用同一套颜色和法线，换的时候看不出跳。

export interface GreenUniforms { readonly [name: string]: IUniform; readonly leaves: { value: Texture | null }; readonly forms: { value: Texture | null }; readonly sheet: { value: Texture | null }; readonly grain: { value: Texture | null }; readonly tints: { value: number[] }; readonly greenS: { value: number } }
export const createGreenUniforms = (tints: number[]): GreenUniforms => ({ leaves: { value: null }, forms: { value: null }, sheet: { value: null }, grain: { value: null }, tints: { value: tints }, greenS: { value: 0 } })

const glsl = (v: number): string => v.toFixed(4)
const vec3 = (v: readonly number[]): string => `vec3(${v.map(glsl).join(', ')})`
const table = (name: string, list: readonly (readonly number[])[]): string => `const vec3 ${name}[${list.length}] = vec3[${list.length}](${list.map(vec3).join(', ')});`

/** 收起来的条件和原来的树一样：剖口上方沉下去，挡在镜头和目标之间的整棵缩小，太小就收掉 */
const GROWN = `
  float grownAt(vec2 at, float radiusM, float highM) {
    float grown = smoothstep(0.0, 9.0, slotGap(at, radiusM + 10.0) - radiusM);
    vec2 sight = focusAt.xz - eyeAt.xz;
    float t = clamp(dot(at - eyeAt.xz, sight) / max(dot(sight, sight), 1.0), 0.0, 1.0), sideM = distance(at, eyeAt.xz + sight * t) - radiusM;
    float clearM = max(2.0, mix(eyeAt.y, focusAt.y, t) - 6.0), blocks = 1.0 - smoothstep(12.0, 60.0, sideM);
    return grown * mix(1.0, smoothstep(0.4, 0.9, clearM / highM), blocks);
  }`
/** 近的一份淡出、远的一份淡入，用同一张网点，正好互补 */
const DOTS = `
  float dotAt() { vec2 p = floor(mod(gl_FragCoord.xy, 4.0)), q = floor(p / 2.0), r = p - 2.0 * q; return (4.0 * mod(2.0 * r.x + 3.0 * r.y, 4.0) + mod(2.0 * q.x + 3.0 * q.y, 4.0) + 0.5) / 16.0; }`
/** 用的时候才拼：季节要等 plantCity 定了才知道 */
const LEAF = (): string => `
  uniform vec4 tints[${DYES * 2}];
  ${'' /* tone 是这一棵自己的深浅，high 是叶片自己的深浅 */}
  vec3 leafAt(int dye, float tone, float high, float shade) {
    vec3 c = mix(tints[dye * 2].rgb, tints[dye * 2 + 1].rgb, clamp(high * 0.75 + (tone - 0.5) * 0.7 + (shade - 0.7) * 0.7, 0.0, 1.0));
    ${'' /* 每棵自己偏黄一点或偏青一点，深浅也不同 */}
    c *= mix(vec3(0.86, 0.92, 0.98), vec3(1.1, 1.04, 0.95), fract(tone * 5.3));
    return c * mix(0.62, 1.06, shade);
  }
  ${'' /* 叶子薄，背着光也透出一点黄绿 */}
  vec3 litLeaf(vec3 c, vec3 n) { ${HERE.snow === undefined ? '' : 'return lit(c, n);'} float through = max(dot(normalize(vAt - eyeAt), sun), 0.0); return lit(c, n) + c * vec3(0.11, 0.12, 0.03) * sunlight * through * through; }`
/** 近看和中看在哪里换 */
export const LOD = { nearM: 40, midM: 90, band: 0.035 } as const

/** 一份 24 片。at 是 x、z、底高、转角；size 是三边放大几倍和深浅；look 是第几行、颜色、从多远到多远；bulk 是多高、占地半径 */
export const solidGreen = (uniforms: CityUniforms, own: GreenUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; attribute vec4 look; attribute vec2 bulk;
  uniform highp sampler2D forms; uniform float greenS;
  varying vec3 vNormal; varying vec2 vUv; varying vec3 vLocal; varying float vShade; varying float vShown; flat varying ivec2 vMat; flat varying float vTone;
  ${GROWN}
  void main() {
    int row = int(look.x + 0.5); vec4 spot = texelFetch(forms, ivec2(gl_VertexID * 2, row), 0), turn = texelFetch(forms, ivec2(gl_VertexID * 2 + 1, row), 0);
    float grown = grownAt(at.xy, bulk.y, bulk.x) * (reachM > 1.0 ? 1.0 : 0.0), awayM = distance(eyeAt, vec3(at.x, at.z, at.y));
    int mat = int(spot.w + 0.5), own = mat / 16; bool isLeaf = mat < 1000;
    vMat = isLeaf ? ivec2(mat % 16, own == 31 ? int(look.y + 0.5) : own) : ivec2(100 + mat - 1000, int(look.y + 0.5));
    vShown = (look.z > 0.0 ? smoothstep(look.z * ${glsl(1 - LOD.band)}, look.z, awayM) : 1.0) * (1.0 - smoothstep(look.w * ${glsl(1 - LOD.band)}, look.w, awayM));
    vec3 p = spot.xyz * size.xyz; vLocal = p;
    ${'' /* 风从东南来，一阵一阵；越高晃得越多，叶子自己再抖一点 */}
    if (isLeaf && bulk.x > 2.4 || mat == ${BARK}) {
      float high = p.y / bulk.x, gust = 0.5 + 0.5 * sin(greenS * 0.31 - (at.x + at.y) * 0.012), sway = high * high * bulk.x * (0.005 + 0.008 * gust) * sin(greenS * 1.25 + at.x * 0.21 + at.y * 0.17);
      vec2 aside = vec2(sway, sway * 0.6); if (isLeaf) aside += 0.028 * (0.4 + gust) * sin(greenS * vec2(3.1, 2.6) + spot.xz * 2.3 + spot.y);
      if (isLeaf && mat % 16 == 7) aside *= 2.6;
      float c0 = cos(at.w), s0 = sin(at.w); p.xz += vec2(aside.x * c0 + aside.y * s0, aside.y * c0 - aside.x * s0);
    }
    float c = cos(at.w), s = sin(at.w); vec3 n = normalize(turn.xyz / max(size.xyz, vec3(0.01)));
    p *= grown; vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c); vShade = turn.w; vTone = size.w;
    vUv = vec2(float((gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2), float((gl_VertexID & 3) > 1));
    put(grown < 0.02 || vShown <= 0.0 ? vec3(at.x, -3.0, at.y) : vec3(at.x + p.x * c - p.z * s, at.z + p.y, at.y + p.x * s + p.z * c));
  }`, `
  uniform sampler2D leaves; uniform sampler2D grain;
  varying vec3 vNormal; varying vec2 vUv; varying vec3 vLocal; varying float vShade; varying float vShown; flat varying ivec2 vMat; flat varying float vTone;
  ${table('PAINTS', PAINT.map((name) => PAINT_RGB[name]))}
  ${table('BARKS', HERE.kinds.map(({ bark }) => bark))}
  ${DOTS} ${LEAF()}
  void main() {
    if (vShown < 1.0 && dotAt() >= vShown) discard;
    vec3 n = normalize(vNormal), c;
    if (vMat.x < 100) {
      vec2 cell = vec2(vMat.x % ${ATLAS_TILES}, vMat.x / ${ATLAS_TILES}); vec2 uv = (cell + clamp(vUv, 0.004, 0.996)) / ${ATLAS_TILES.toFixed(1)};
      vec2 px = vec2(length(dFdx(uv)), length(dFdy(uv))) * 512.0; float lod = clamp(log2(max(max(px.x, px.y), 1.0)), 0.0, 4.0);
      vec2 leaf = textureLod(leaves, uv, lod).rg;
      ${'' /* 缩小以后叶缘被抹平，门槛跟着放低，远处的树冠才不会变稀。落叶的季节门槛抬高 */}
      ${HERE.snow === undefined ? 'if (leaf.r < mix(0.5, 0.3, lod / 4.0) + (1.0 - tints[vMat.y * 2].a) * 0.9 * step(float(vMat.y), 7.5)) discard;' : `if (leaf.r < (vMat.x == ${TILE.mass} ? mix(0.5, 0.4, lod / 4.0) : mix(0.5, 0.3, lod / 4.0))) discard;`}
      ${'' /* 树上的叶片侧着对镜头时会拉成长条，不画 */}
      if (vMat.x < 9 && abs(dot(normalize(cross(dFdx(vAt), dFdy(vAt))), normalize(vAt - eyeAt))) < 0.2) discard;
      if (vMat.x == 13 && leaf.g < 0.24) c = leafAt(8, vTone, leaf.g * 2.0, vShade);
      else c = leafAt(vMat.y, vTone, leaf.g, vShade);
      c = vMat.x > 13 ? lit(tints[vMat.y * 2 + 1].rgb * mix(0.4, 1.0, step(0.25, leaf.g)), n) : litLeaf(c, n);
    } else if (vMat.x == 200) {
      c = BARKS[min(vMat.y, 7)]; vec2 on = vec2(atan(vLocal.z, vLocal.x) * 0.35, vLocal.y * 0.5);
      vec4 rough = texture2D(grain, on * vec2(1.0, 0.6));
      ${'' /* 悬铃木一块块脱皮：灰绿、米白和浅褐；别的树是竖着的细裂纹 */}
      if (vMat.y == ${HERE.kinds.findIndex(({ id }) => id === 'plane')}) c = mix(mix(c, vec3(0.53, 0.55, 0.43), smoothstep(0.5, 0.53, rough.b)), vec3(0.8, 0.77, 0.66), smoothstep(0.47, 0.44, texture2D(grain, on * 0.7 + 0.37).b));
      else c *= 0.8 + 0.4 * texture2D(grain, on * vec2(3.0, 0.4)).b;
      c = lit(c * mix(0.7, 1.0, vShade) * mix(0.78, 1.0, smoothstep(0.0, 0.8, vLocal.y)), n);
    } else {
      c = PAINTS[vMat.x - 100] * vShade * (0.95 + 0.1 * vTone);
      c *= 0.94 + 0.12 * texture2D(grain, (abs(n.y) > 0.6 ? vLocal.xz : vec2(vLocal.x + vLocal.z, vLocal.y)) * 0.6).b;
      c = lit(c * mix(0.8, 1.0, smoothstep(-0.1, 0.5, vLocal.y)), n);
    }
    gl_FragColor = vec4(haze(c * mix(1.0, 0.84, wet)), 1.0);
  }`, { side: DoubleSide }, own)

/** 落了叶的树远看：小图里细枝糊成一片，只留从树心往外放射的一道道，越往外分得越密。枝干全留 */
const BOUGHS = `if (seen.a < mix(0.42, 0.24, lod / 3.0)) discard;
    if (full < 0.5 && seen.b > 0.125) { vec2 out_ = vUv - vec2(0.5, 0.36); float r = length(out_) * 6.0, fan = atan(out_.x, out_.y) * 5.0 * exp2(floor(r) - floor(lod)) + sin(r * 4.0 + out_.x * 30.0 + vTone * 40.0) * 0.16; if (abs(fract(fan) - 0.5) > 0.2 + 0.14 * fract(sin(floor(fan) * 12.9) * 437.5) + 0.04 * lod) discard; }`
const formTable = (): string => `const vec2 SPANS[${FORMS}] = vec2[${FORMS}](${Array.from({ length: FORMS }, (_, i) => `vec2(${glsl(spanOf(i))}, ${glsl(kindOf(i).heightM)})`).join(', ')});`
/** 贴图的四个高度角；第三个跟着太阳 */
const anglesOf = (uniforms: CityUniforms): string => { const sun = uniforms['sun']?.value as { readonly y: number }; return `const float RISE[4] = float[4](${elevations(Math.asin(sun.y)).map(glsl).join(', ')});` }
/** 密林里多出来的树只画到这么远。它们的转角加了 SPARE_TURN，着色器照这个认 */
export const SPARE_M = 205, SPARE_TURN = 64
const SPARED = `float spared(float focusM) { return at.w > ${glsl(SPARE_TURN - 1)} ? 1.0 - smoothstep(${glsl(SPARE_M * 0.72)}, ${glsl(SPARE_M)}, focusM) : 1.0; }`
/** 只有四个角的一片，编号大于 24 的是小件，没有小图，只有影子。size 是冠幅、高、冠幅、体形和深浅 */
const CARD_IN = 'attribute vec4 at; attribute vec4 size;'
export const cardGreen = (uniforms: CityUniforms, own: GreenUniforms): ShaderMaterial => make(uniforms, `
  ${CARD_IN} ${SPARED}
  varying vec2 vUv; varying vec3 vRight; varying vec3 vUp; varying vec3 vToward; varying float vShown; flat varying vec3 vWhich; flat varying float vTone;
  ${formTable()} ${anglesOf(uniforms)}
  ${GROWN}
  void main() {
    int form = int(size.w); float awayM = distance(eyeAt, vec3(at.x, at.z, at.y)), focusM = distance(at.xy, focusAt.xz);
    vShown = smoothstep(${glsl(LOD.midM * (1 - LOD.band))}, ${glsl(LOD.midM)}, awayM); vTone = fract(size.w);
    float grown = form < ${FORMS} && vShown > 0.0 ? grownAt(at.xy, size.x * 0.64, size.y) * (1.0 - smoothstep(reachM * 0.29, reachM * 0.42, focusM)) * spared(focusM) : 0.0;
    if (grown < 0.02) { put(vec3(at.x, -3.0, at.y)); return; }
    float scale = size.y / SPANS[form].y * grown, span = SPANS[form].x * scale;
    vec3 middle = vec3(at.x, at.z + SPANS[form].y * scale * 0.5, at.y), away = eyeAt - middle;
    vec2 flat_ = normalize(away.xz + vec2(1e-4, 0.0)); float rise = clamp(atan(away.y, length(away.xz)), RISE[0], RISE[3]);
    int low = rise < RISE[1] ? 0 : rise < RISE[2] ? 1 : 2; vWhich = vec3(float(form), float(low), clamp((rise - RISE[low]) / (RISE[low + 1] - RISE[low]), 0.0, 1.0));
    float mirror = fract(vTone * 7.0) < 0.5 ? -1.0 : 1.0;
    vRight = vec3(flat_.y, 0.0, -flat_.x); vToward = vec3(flat_.x * cos(rise), sin(rise), flat_.y * cos(rise)); vUp = vec3(-flat_.x * sin(rise), cos(rise), -flat_.y * sin(rise));
    vUv = position.xz + 0.5; vec3 place = middle + (vRight * position.x + vUp * position.z) * span; vRight *= mirror; vUv.x = (vUv.x - 0.5) * mirror + 0.5;
    put(place);
  }`, `
  uniform sampler2D sheet;
  varying vec2 vUv; varying vec3 vRight; varying vec3 vUp; varying vec3 vToward; varying float vShown; flat varying vec3 vWhich; flat varying float vTone;
  ${DOTS} ${LEAF()} ${table('BARKS', HERE.kinds.map(({ bark }) => bark))}
  vec4 cellOf(float k, float lod) { float cell = vWhich.x * 4.0 + k; return textureLod(sheet, (vec2(mod(cell, ${COLUMNS}.0), floor(cell / ${COLUMNS}.0)) + clamp(vUv, 0.02, 0.98)) / vec2(${COLUMNS}.0, ${ROWS}.0), lod); }
  void main() {
    if (vShown < 1.0 && dotAt() < 1.0 - vShown) discard;
    vec2 grad = vec2(length(dFdx(vUv)), length(dFdy(vUv))) * 80.0; float lod = clamp(log2(max(max(grad.x, grad.y), 1.0)), 0.0, 3.0);
    vec4 seen = mix(cellOf(vWhich.y, lod), cellOf(vWhich.y + 1.0, lod), smoothstep(0.3, 0.7, vWhich.z));
    int species = int(vWhich.x) / ${SHAPES}; float full = tints[species * 2].a;
    ${HERE.snow === undefined ? 'if (seen.a < mix(0.42, 0.24, lod / 3.0) + (1.0 - full) * 0.55 * step(0.14, seen.b)) discard;' : BOUGHS}
    vec2 side = seen.rg * 2.0 - 1.0; vec3 n = normalize(vRight * side.x + vUp * side.y + vToward * sqrt(max(0.05, 1.0 - dot(side, side)))), c;
    if (seen.b < 0.125) c = lit(BARKS[species] * 0.86, n);
    else { float shade = clamp((seen.b - 0.16) / 0.84, 0.0, 1.0); c = litLeaf(leafAt(species, vTone, 0.62, shade), n); }
    gl_FragColor = vec4(haze(c * mix(1.0, 0.84, wet)), 1.0);
  }`, { side: DoubleSide }, own)

/** 小件的影子编号从这里起，往后每加一是多看见十米。小数是影子几成深 */
export const BOX_FORM = FORMS
export const boxCode = (seenM: number, shadow: number): number => BOX_FORM + Math.round(seenM / 10) + Math.min(0.98, shadow * 0.98)
/** 影子画到离目标这么远，再远只剩一两个像素 */
export const SHADE_M = 420
/** 地上的影子：树照太阳那个高度的小图压平，小件按外形压平；根部另有一圈暗的，东西才像站在地上 */
export const shadeGreen = (uniforms: CityUniforms, own: GreenUniforms): ShaderMaterial => make(uniforms, `
  ${CARD_IN} ${SPARED}
  varying vec2 vUv; varying vec2 vFrom; varying vec3 vHalf; varying float vDeep; flat varying float vForm; flat varying vec2 vLean;
  ${formTable()} ${anglesOf(uniforms)}
  ${GROWN}
  void main() {
    int form = int(size.w); float focusM = distance(at.xy, focusAt.xz), grown = grownAt(at.xy, length(size.xz) * 0.45, size.y) * (1.0 - smoothstep(0.6, 0.98, focusM / min(reachM * 0.5, ${glsl(SHADE_M)} + 0.001))) * spared(focusM);
    ${'' /* 小件自己多远不画，影子就在那之前淡完 */}
    if (form >= ${FORMS}) { float seenM = float(form - ${FORMS}) * 10.0; grown *= 1.0 - smoothstep(seenM * 0.8, seenM * 0.95, distance(eyeAt, vec3(at.x, 0.0, at.y))); }
    vForm = float(form); vUv = position.xz + 0.5; vHalf = vec3(0.0); vLean = vec2(0.0); vDeep = grown;
    if (grown < 0.02 || at.z > 0.6) { put(vec3(at.x, -3.0, at.y)); return; }
    vec3 place; vec2 lean = -sun.xz / sun.y;
    if (form < ${FORMS}) {
      float scale = size.y / SPANS[form].y * grown, span = SPANS[form].x * scale, rise = RISE[2]; vec2 flat_ = normalize(sun.xz);
      if (fract(fract(size.w) * 7.0) < 0.5) vUv.x = 1.0 - vUv.x;
      vec3 right = vec3(flat_.y, 0.0, -flat_.x), up = vec3(-flat_.x * sin(rise), cos(rise), -flat_.y * sin(rise)), p = vec3(0.0, SPANS[form].y * scale * 0.5, 0.0) + (right * position.x + up * position.z) * span;
      p -= sun * p.y / sun.y; vFrom = p.xz; vHalf = vec3(0.045 * size.y, 0.0, 0.0); place = vec3(at.x + p.x, 0.0, at.y + p.z);
    } else {
      ${'' /* 外形往影子的方向拖一段：取盖得住的方框，逐点再算 */}
      float c = cos(at.w), s = sin(at.w); vLean = vec2(lean.x * c + lean.y * s, lean.y * c - lean.x * s) * size.y * grown; vHalf = vec3(size.xz * 0.5, 1.0);
      vec2 low = min(vec2(0.0), vLean) - vHalf.xy - 0.7, high = max(vec2(0.0), vLean) + vHalf.xy + 0.7, p = mix(low, high, vUv);
      vFrom = p; place = vec3(at.x + p.x * c - p.y * s, 0.0, at.y + p.x * s + p.y * c); vDeep *= fract(size.w) / 0.98;
    }
    put(place);
  }`, `
  uniform sampler2D sheet; uniform vec4 tints[${DYES * 2}];
  varying vec2 vUv; varying vec2 vFrom; varying vec3 vHalf; varying float vDeep; flat varying float vForm; flat varying vec2 vLean;
  float boxM(vec2 p) { vec2 d = abs(p) - vHalf.xy; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
  void main() {
    openSlot();
    float dark, foot, t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0);
    if (vForm < ${FORMS}.0) {
      float cell = vForm * 4.0 + 2.0; vec2 uv = (vec2(mod(cell, ${COLUMNS}.0), floor(cell / ${COLUMNS}.0)) + clamp(vUv, 0.02, 0.98)) / vec2(${COLUMNS}.0, ${ROWS}.0);
      float full = tints[int(vForm) / ${SHAPES} * 2].a; dark = smoothstep(0.12, 0.62, texture2D(sheet, uv, 0.6).a) * mix(0.3, 1.0, full);
      foot = max(0.0, 1.0 - length(vFrom) / (vHalf.x + 1.1));
    } else {
      float away = 1e3; for (int i = 0; i < 6; i++) away = min(away, boxM(vFrom - vLean * float(i) / 5.0));
      dark = 1.0 - smoothstep(-0.12, 0.35, away); foot = max(0.0, 1.0 - max(boxM(vFrom), 0.0) / 0.7) * 0.8;
    }
    vec3 c = mix(vec3(1.0), vec3(0.57, 0.62, 0.7), dark * vDeep * shadeK) * (1.0 - 0.34 * foot * foot * vDeep);
    gl_FragColor = vec4(mix(c, vec3(1.0), t), 1.0);
  }`, DARKEN, own)
