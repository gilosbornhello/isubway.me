import type { ShaderMaterial } from 'three'
import { pierInk } from './bridge-style.ts'
import { HULL_MARK } from './city-geometry.ts'
import type { BlockKind } from './city-layouts.ts'
import { DARKEN, GROUND, SHADED, SHADED_IN } from './city-ground.ts'
import { CUT_FACE, make, MAKE_WAY, SLOT_POINTS, type CityUniforms } from './city-material.ts'
import { TINY } from './city-sight.ts'
import { pale, snowOn } from './snow.ts'

// 远处粗块和桥墩的材质。每个实例只有八个数，颜色、窗面和屋顶都由高度和色调现算。近处的楼见 building-herd.ts，树见 green-*.ts。

export type BoxRole = 'far' | 'pier'
const KINDS: readonly BlockKind[] = ['lane', 'slab', 'tower', 'podium', 'office', 'shed', 'mass', 'mapped', 'crown', 'shop', 'house']
/** 放进 size.w：整数是种类，小数是色调 */
export const blockCode = (kind: BlockKind, tone: number): number => KINDS.indexOf(kind) + tone * 0.98

/** 近处的细楼和远处的粗块在这一圈里此消彼长，连续变化，不会突然换一批 */
const GROW: Readonly<Record<BoxRole, string>> = {
  far: 'reachM <= 1.0 ? 1.0 : smoothstep(reachM * 0.8, reachM * 0.94, awayM)',
  pier: 'nearTrain(trackSpot(), awayM, at.z + size.y)',
}
/** 本线的墩顶在轨面下面。墩顶高出轨面这么多的，托的是上面那座桥 */
const OTHER_UP_M = 1.5
/** 列车前后的桥墩由车外近景自己画，这里让开，对向和站里其余几股的也一样；头顶上别的桥的墩子照画。剖口的点沿着列车排，高架上半宽为 0 */
const NEAR_TRAIN = `
  uniform vec3 slotTracks[${SLOT_POINTS}]; uniform float slotRailM[${SLOT_POINTS}];
  float nearTrain(vec2 at, float awayM, float topM) {
    if (awayM > 700.0) return 1.0;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec2 a = slot[i - 1].xy, along = slot[i].xy - a, from = at - a;
      if (dot(along, along) < 0.01) continue;
      float t = dot(from, along) / max(dot(along, along), 0.01), aside = dot(from - along * t, vec2(-along.y, along.x)) / max(length(along), 0.1);
      float on = clamp(t, 0.0, 1.0);
      if (topM > mix(slotRailM[i - 1], slotRailM[i], on) + ${OTHER_UP_M.toFixed(1)}) continue;
      if (length(from - along * on) < 9.0) return 0.0;
      if (t < -0.1 || t > 1.1) continue;
      vec3 off = mix(slotTracks[i - 1], slotTracks[i], t), gap = abs(off - aside);
      if (min(gap.x, min(gap.y, gap.z)) < 5.5) return 0.0;
    }
    return 1.0;
  }`
/** 列车上方的公路桥面揭开时，托着它的桥墩截到轨面以下，不挡列车；横梁整根收掉。桥面揭不揭看它的面，墩子也看同一个高度，免得桥没了墩还立着。vCut 是截过的 */
const CUT_PIER = `
  uniform vec2 cover[3]; uniform vec2 coverM; varying float vCut;
  float awayFrom(vec2 at, vec2 p, vec2 q) { vec2 d = q - p; return length(at - p - d * clamp(dot(at - p, d) / max(dot(d, d), 1e-4), 0.0, 1.0)); }
bool isCut(vec2 at, float deckM) { return coverM.y > 0.0 && deckM > coverM.x && min(awayFrom(at, cover[0], cover[1]), awayFrom(at, cover[1], cover[2])) < coverM.y; }`
/** 揭开的高度（轨面上 4.5 m）往下多少是截断的桥墩顶 */
const CUT_DOWN_M = 5.9
/** 截完剩不到这么高就整根收掉：列车贴着地面走，旁边留半截墩子不像桥 */
const LEAST_STUB_M = 4
/** 墙脚暗部往外伸多远 */
const CONTACT_M = 5
/** 桥墩的 size.w 里，桥面高（分米）占到这么多，再往上是腿离轨道中线几米；往左的从 ASIDE_LEFT 数起 */
const DECK_SPAN = 2048, ASIDE_LEFT = 32
export const pierCode = (deckM: number, asideM: number, tone: number): number => {
  const aside = Math.round(Math.abs(asideM))
  return Math.ceil(deckM * 10) + DECK_SPAN * (asideM < 0 && aside > 0 ? ASIDE_LEFT + aside : aside) + tone * 0.98
}
/** 每个实例：at 是 x、z、底高、转角；size 是东西、高、南北、种类和色调（桥墩见 pierCode）。roof 只有顶面有：1 是屋脊、前后哪一坡 */
const TRACK_SPOT = `
  vec2 trackSpot() { float k = floor(size.w / ${DECK_SPAN}.0); return at.xy - vec2(-sin(at.w), cos(at.w)) * (k > ${ASIDE_LEFT}.0 ? ${ASIDE_LEFT}.0 - k : k); }`
/** 只交看得见的面，朝哪边在这里定：楼身照镜头，影子照太阳（受光的几面压到地上，正好是整块影子）。转半圈，面的正反不变；六边形是左右翻，翻一边时两个方向对调，正反才不变 */
const FACING = (toward: string) => `
  vec2 toward = ${toward}, side = vec2(dot(toward, vec2(c, s)) < 0.0 ? -1.0 : 1.0, dot(toward, vec2(-s, c)) < 0.0 ? -1.0 : 1.0);
  if (roof.y > ${(HULL_MARK - 0.5).toFixed(1)}) corner.xz = side * (side.x * side.y < 0.0 ? corner.zx : corner.xz);
  else if (abs(n.y) < 0.5) { float turn = abs(n.x) > 0.5 ? side.x : side.y; corner.xz *= turn; n.xz *= turn; }`
const boxVertex = (role: BoxRole, mode: 'body' | 'shadow' | 'contact') => `
  attribute vec4 at; attribute vec4 size; attribute vec2 roof;
  varying vec3 vNormal; varying float vCode; varying vec3 vLocal; varying float vTopM; varying vec3 vFull;
  ${role === 'pier' ? NEAR_TRAIN + CUT_PIER + TRACK_SPOT : MAKE_WAY}
  void main() {
    float awayM = distance(at.xy, focusAt.xz), grown = ${GROW[role]};
    ${/* 地铁从楼下穿过时，剖口上方的楼跟着沉下去 */ ''}
    float radiusM = length(size.xz) * 0.45;
    ${role === 'pier' ? '' : 'grown *= smoothstep(0.0, 9.0, slotGap(at.xy, radiusM + 10.0) - radiusM);'}
    float baseM = at.z * grown, topM = (at.z + size.y) * grown;
    ${role === 'pier' ? `vCut = isCut(at.xy, mod(floor(size.w), ${DECK_SPAN}.0) / 10.0) ? 1.0 : 0.0; if (vCut > 0.5) topM = coverM.x > ${(CUT_DOWN_M + LEAST_STUB_M).toFixed(1)} ? coverM.x - ${CUT_DOWN_M.toFixed(1)} : 0.0;` : `topM = makeWay(at.xy, length(size.xz) * 0.5, topM); baseM = min(baseM, topM);`}
    float c = cos(at.w), s = sin(at.w);
    vec3 corner = position, n = normal;
    ${role === 'far' && mode !== 'contact' ? FACING(mode === 'shadow' ? 'sun.xz' : 'eyeAt.xz - at.xy') : ''}
    vec3 local = vec3(corner.x * size.x, mix(baseM, topM, corner.y), corner.z * size.z);
    ${role === 'pier' ? '' : `${/* 里弄和低矮的老楼是坡顶，其余平顶 */ ''}
    float kind = floor(size.w), riseM = (kind < 0.5 || kind > 9.5 || (kind > 6.5 && kind < 7.5 && size.y < 14.0 && fract(size.w) < 0.6)) && size.x > size.z * 0.9 ? min(3.6, size.z * 0.26) * grown : 0.0;
    local.y += roof.x * riseM;
    if (normal.y > 0.5 && riseM > 0.0) n = normalize(vec3(0.0, size.z * 0.5, roof.y * riseM));`}
    ${mode === 'contact' ? `local = vec3(position.x * (size.x + ${(CONTACT_M * 2).toFixed(1)}), 0.0, position.z * (size.z + ${(CONTACT_M * 2).toFixed(1)}));` : ''}
    vec3 place = vec3(at.x + local.x * c - local.z * s, local.y, at.y + local.x * s + local.z * c);
    vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
    vCode = size.w; vTopM = topM; vLocal = local; vFull = vec3(size.x, size.y + at.z, size.z);
    if (grown < 0.004 || topM - baseM < 0.02${mode === 'contact' ? ' || at.z > 0.5' : ''}) { place = vec3(at.x, -1.0, at.y); }
    ${mode === 'shadow' ? 'place = vec3(place.x - sun.x / sun.y * place.y, 0.0, place.z - sun.z / sun.y * place.y);' : ''}
    put(place);
  }`
const PASSED = 'varying vec3 vNormal; varying float vCode; varying vec3 vLocal; varying float vTopM; varying vec3 vFull;'

/** 粗块并了好几座楼，要更大才算看得清 */
const FAR_SEEN = `smoothstep(${TINY.fadePx.toFixed(1)}, 30.0, pxPerRad * max(vFull.x, vFull.z) / length(vSeen))`
/** 一座楼在画面上有多大，决定还看不看得见 */
const SEEN = 'smoothstep(1.2, 14.0, pxPerRad * max(vFull.x, vFull.z) / length(vSeen))'

/** 远处的粗块，按高低归到相近的一类：里弄、板楼、高楼、写字楼 */
const wallMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'body'), `
  ${PASSED}
  ${GROUND}
  ${/* 一串等距的格子在一个像素里平均盖住多少：直接积分，格子再密也不会出摩尔纹 */ ''}
  float area(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
  float share(float x, float duty, float wide) { float w = clamp(wide, 0.02, 1.0); return mix((area(x + w * 0.5, duty) - area(x - w * 0.5, duty)) / w, duty, smoothstep(0.55, 1.0, wide)); }
  void main() {
    float tone = fract(vCode), high = vFull.y, other = fract(tone * 7.31), style = high < 13.0 ? 0.0 : high < 31.0 ? 1.0 : high < 62.0 || other < 0.35 ? 2.0 : 4.0;
    vec3 wall, top;
    if (style < 0.5) { wall = other < 0.34 ? vec3(0.73, 0.55, 0.47) : mix(vec3(0.85, 0.77, 0.67), vec3(0.79, 0.7, 0.6), tone); top = mix(vec3(0.56, 0.41, 0.37), vec3(0.58, 0.55, 0.53), step(0.55, tone)); }
    else if (style < 1.5) { wall = other < 0.2 ? vec3(0.83, 0.71, 0.62) : mix(vec3(0.89, 0.83, 0.74), vec3(0.83, 0.79, 0.735), tone); top = other < 0.4 ? vec3(0.64, 0.49, 0.44) : vec3(0.71, 0.695, 0.665); }
    else if (style < 2.5) { wall = other < 0.3 ? vec3(0.79, 0.7, 0.62) : mix(vec3(0.87, 0.83, 0.77), vec3(0.76, 0.75, 0.74), tone); top = vec3(0.74, 0.725, 0.695); }
    else { wall = other < 0.3 ? vec3(0.8, 0.74, 0.655) : mix(vec3(0.6, 0.7, 0.755), vec3(0.74, 0.79, 0.81), tone); top = vec3(0.69, 0.7, 0.695); }
    vec3 n = normalize(vNormal), c = wall;
    if (n.y > 0.4) {
      ${/* 屋面：四周一圈女儿墙，几处设备 */ ''}
      vec2 plan = vLocal.xz, inner = vFull.xz * 0.5 - abs(plan); float foot = footM(), rim = min(inner.x, inner.y);
      c = top;
      if (n.y > 0.99) {
        c = mix(c, top * 1.09, smoothstep(1.0, 0.6, rim) * clear(1.2, foot));
        c = mix(c, top * 0.88, step(0.86, hash(floor(plan / 3.6) + tone * 90.0)) * step(3.0, rim) * clear(3.6, foot));
        ${/* 板楼顶上一排排太阳能热水器 */ ''}
        if (style > 0.5 && style < 1.5) c = mix(c, vec3(0.34, 0.4, 0.47), share(plan.x / 2.6, 0.62, foot / 2.6) * share(plan.y / 4.2 + 0.2, 0.36, foot / 4.2) * step(other, 0.62) * step(1.8, rim));
      } else c *= mix(0.94, 1.03, share(plan.y / 0.9, 0.5, foot / 0.9));
    } else {
      float isEnd = step(vFull.x * 0.5 - 0.02, abs(vLocal.x)), x = mix(vLocal.x, vLocal.z, isEnd);
      ${/* 每类楼的开间、层高，窗占多宽多高，窗有多深 */ ''}
      vec4 bay = style < 0.5 ? vec4(4.2, 3.3, 0.36, 0.44) : style < 1.5 ? vec4(3.9, 3.0, 0.64, 0.5) : style < 2.5 ? vec4(3.4, 3.1, 0.52, 0.5) : vec4(3.0, 4.0, 0.88, 0.7);
      vec2 grid = vec2(x / bay.x, vLocal.y / bay.y), wide = fwidth(grid);
      float glass = share(grid.y - 0.24, bay.w, wide.y) * share(grid.x + 0.5 * bay.z, bay.z, wide.x) * smoothstep(1.0, 4.0, vTopM);
      vec3 pane = style > 3.5 ? mix(wall * vec3(0.66, 0.74, 0.8), horizon * 0.95, 0.3 * clamp(vLocal.y / 160.0, 0.0, 1.0)) : wall * vec3(0.55, 0.61, 0.67);
      c = mix(c, pane, glass * (style < 1.5 && isEnd > 0.5 ? 0.25 : 0.8));
      ${/* 住宅隔一间挑出一个阳台，栏板浅、底下一道影子；窗边挂着空调外机 */ ''}
      if (style > 0.5 && style < 2.5) {
        float own = share(grid.x * 0.5 + 0.25, 0.46, wide.x * 0.5) * (1.0 - isEnd);
        c = mix(c, wall * 1.1, own * share(grid.y, 0.3, wide.y) * 0.85);
        c *= 1.0 - 0.3 * own * share(grid.y + 0.1, 0.1, wide.y);
        c = mix(c, vec3(0.86, 0.86, 0.84), 0.8 * share(grid.x + 0.1, 0.15, wide.x) * share(grid.y - 0.05, 0.17, wide.y) * step(0.35, other));
      }
      ${/* 高楼的竖向凹槽 */ ''}
      if (style > 1.5 && style < 2.5) c *= 1.0 - 0.13 * share(x / 10.5 + 0.1, 0.2, fwidth(x / 10.5));
      c *= mix(0.8, 1.0, smoothstep(0.0, 9.0, vLocal.y)) * mix(0.97, 1.03, clamp(vLocal.y / max(high, 1.0), 0.0, 1.0));
    }
    ${snowOn('step(0.4, n.y) * 0.92')}
    c = lit(c, n);
    ${/* 越远越接近地面的底色，小到几个像素时完全化掉，不成排浮在地上 */ ''}
    ${role === 'far' ? 'if (style < 0.5) c = mix(c, ' + pale('land(vAt.xz, 400.0)') + ', 0.45); // 一整片里弄并成一块，巷子和院子也算在里面' : ''}
    c = mix(${pale('land(vAt.xz, 400.0) * 0.985')}, c, ${role === 'far' ? FAR_SEEN : SEEN});
    gl_FragColor = vec4(haze(c), 1.0);
  }`)

/** 桥墩：素混凝土，顶上被桥面遮着，暗一点 */
const pierMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, boxVertex('pier', 'body'), `
  ${PASSED} varying float vCut; ${CUT_FACE}
  void main() {
    vec3 n = normalize(vNormal), c = lit(${pierInk('vec3(0.76, 0.75, 0.72)')} * mix(1.0, 0.72, smoothstep(0.55, 1.0, vLocal.y / vFull.y)) * mix(0.8, 1.0, smoothstep(0.0, 2.0, vLocal.y)), n);
    ${/* 截断的顶面和桥面的切口同一种画法，四周一道深边 */ ''}
    if (vCut > 0.5 && n.y > 0.5) { vec2 rim = vFull.xz * 0.5 - abs(vLocal.xz); c = cutFace(min(rim.x, rim.y)); }
    gl_FragColor = vec4(haze(c), 1.0);
  }`)

export const boxMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => (role === 'pier' ? pierMaterial(uniforms) : wallMaterial(uniforms, role))

/** 楼影压平到地上，先记在画面的透明度里，见 city-ground.ts 的 SHADED */
export const shadowMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'shadow'), `
  ${PASSED} ${SHADED_IN}
  void main() {
    openSlot();
    float seen = smoothstep(0.0, 4.0, vTopM) * ${role === 'far' ? FAR_SEEN : SEEN};
    gl_FragColor = shaded(seen);
  }`,
SHADED)

/** 墙脚一圈暗部：楼和墩子才像是站在地上 */
export const contactMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'contact'), `
  ${PASSED}
  void main() {
    openSlot();
    float outM = length(max(abs(vLocal.xz) - vFull.xz * 0.5, 0.0)), k = max(0.0, 1.0 - outM / ${CONTACT_M.toFixed(1)});
    float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0);
    gl_FragColor = vec4(vec3(1.0 - 0.34 * k * k * smoothstep(0.0, 4.0, vTopM) * (1.0 - t)), 1.0);
  }`, DARKEN)
