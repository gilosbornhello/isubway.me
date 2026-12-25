import { MinEquation, OneFactor, type ShaderMaterial } from 'three'
import type { BlockKind } from './city-layouts.ts'
import { DARKEN, GROUND } from './city-ground.ts'
import { color, FLAT, make, PALETTE, SLOT_POINTS, type CityUniforms } from './city-material.ts'

// 楼和树的材质。每个实例只有八个数，颜色、窗面和屋顶都由种类、高度和色调现算，同一种类也有深浅冷暖。

export type BoxRole = 'near' | 'far' | 'tree' | 'mapped' | 'pier'
const KINDS: readonly BlockKind[] = ['lane', 'slab', 'tower', 'podium', 'office', 'shed', 'mass', 'mapped', 'crown', 'shop', 'house']
/** 放进 size.w：整数是种类，小数是色调 */
export const blockCode = (kind: BlockKind, tone: number): number => KINDS.indexOf(kind) + tone * 0.98

/** 近处的细楼和远处的粗块在这一圈里此消彼长，连续变化，不会突然换一批 */
const GROW: Readonly<Record<BoxRole, string>> = {
  near: '1.0 - smoothstep(reachM * 0.88, reachM, awayM)',
  far: 'reachM <= 1.0 ? 1.0 : smoothstep(reachM * 0.8, reachM * 0.94, awayM)',
  tree: '1.0 - smoothstep(reachM * 0.34, reachM * 0.5, awayM)',
  mapped: '1.0',
  pier: 'nearTrain(at.xy, awayM)',
}
/** 列车前后的桥墩由车外近景自己画，这里让开。剖口的点沿着列车排，高架上半宽为 0 */
const NEAR_TRAIN = `
  float nearTrain(vec2 at, float awayM) {
    if (awayM > 700.0) return 1.0;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec2 a = slot[i - 1].xy, along = slot[i].xy - a, from = at - a;
      if (length(from - along * clamp(dot(from, along) / max(dot(along, along), 0.01), 0.0, 1.0)) < 9.0) return 0.0;
    }
    return 1.0;
  }`
/** 墙脚暗部往外伸多远 */
const CONTACT_M = 5
/** 每个实例：at 是 x、z、底高、转角；size 是东西、高、南北、种类和色调。roof 只有顶面有：1 是屋脊、前后哪一坡 */
const boxVertex = (role: BoxRole, mode: 'body' | 'shadow' | 'contact') => `
  attribute vec4 at; attribute vec4 size; ${role === 'tree' ? '' : 'attribute vec2 roof;'}
  varying vec3 vNormal; varying float vCode; varying vec3 vLocal; varying float vTopM; varying vec3 vFull;
  ${role === 'pier' ? NEAR_TRAIN : ''}
  void main() {
    float awayM = distance(at.xy, focusAt.xz), grown = ${GROW[role]};
    // 地铁从楼下穿过时，剖口上方的楼跟着沉下去
    float radiusM = length(size.xz) * 0.45;
    ${role === 'pier' ? '' : 'grown *= smoothstep(0.0, 9.0, slotGap(at.xy, radiusM + 10.0) - radiusM);'}
    float baseM = at.z * grown, topM = (at.z + size.y) * grown;
    ${role === 'pier' ? '' : `// 挡在镜头和目标之间的楼压低，让出视线；镜头也不会钻进楼里
    vec2 sight = focusAt.xz - eyeAt.xz;
    float t = clamp(dot(at.xy - eyeAt.xz, sight) / max(dot(sight, sight), 1.0), 0.0, 1.0), sideM = distance(at.xy, eyeAt.xz + sight * t) - length(size.xz) * 0.5;
    float clearM = max(2.0, mix(eyeAt.y, focusAt.y, t) - 6.0), blocks = 1.0 - smoothstep(12.0, 60.0, sideM);
    ${role === 'tree' ? `// 树不压扁，整棵缩小，太小就收起来
    grown *= mix(1.0, smoothstep(0.4, 0.9, clearM / size.y), blocks); topM = size.y * grown;` : 'topM = mix(topM, min(topM, clearM), blocks); baseM = min(baseM, topM);'}`}
    float c = cos(at.w), s = sin(at.w);
    vec3 local = vec3(position.x * size.x, mix(baseM, topM, position.y), position.z * size.z), n = normal;
    ${role === 'tree' ? 'local.xz *= grown;' : ''}
    ${role === 'tree' || role === 'pier' ? '' : `// 里弄和低矮的老楼是坡顶，其余平顶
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
const FAR_SEEN = 'smoothstep(2.0, 30.0, pxPerRad * max(vFull.x, vFull.z) / length(vSeen))'
/** 一座楼在画面上有多大，决定还看不看得见 */
const SEEN = 'smoothstep(1.2, 14.0, pxPerRad * max(vFull.x, vFull.z) / length(vSeen))'

const treeMaterial =(uniforms: CityUniforms): ShaderMaterial => make(uniforms, boxVertex('tree', 'body'), `
  ${PASSED}
  void main() {
    vec3 c = mix(vec3(0.42, 0.53, 0.36), vec3(0.62, 0.67, 0.42), fract(vCode));
    c = mix(c * mix(0.74, 1.08, clamp(vLocal.y / max(vTopM, 0.1), 0.0, 1.0)), vec3(0.47, 0.41, 0.35), step(length(vLocal.xz) / vFull.x, 0.09) * step(vLocal.y / max(vTopM, 0.1), 0.36));
    gl_FragColor = vec4(haze(lit(c, normalize(vNormal))), 1.0);
  }`)

const wallMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'body'), `
  ${PASSED}
  ${GROUND}
  // 一串等距的格子在一个像素里平均盖住多少：直接积分，格子再密也不会出摩尔纹
  float area(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
  float share(float x, float duty, float wide) { float w = clamp(wide, 0.02, 1.0); return mix((area(x + w * 0.5, duty) - area(x - w * 0.5, duty)) / w, duty, smoothstep(0.55, 1.0, wide)); }
  void main() {
    float kind = floor(vCode), tone = fract(vCode), high = vFull.y, other = fract(tone * 7.31);
    // 有资料的楼和远处的粗块，按高低归到相近的一类
    float style = kind > 5.5 && kind < 7.5 ? (high < 13.0 ? 0.0 : high < 31.0 ? 1.0 : high < 62.0 || other < 0.35 ? 2.0 : 4.0) : kind;
    vec3 wall, top;
    if (style < 0.5) { wall = other < 0.34 ? vec3(0.73, 0.55, 0.47) : mix(vec3(0.85, 0.77, 0.67), vec3(0.79, 0.7, 0.6), tone); top = mix(vec3(0.56, 0.41, 0.37), vec3(0.58, 0.55, 0.53), step(0.55, tone)); }
    else if (style < 1.5) { wall = other < 0.2 ? vec3(0.83, 0.71, 0.62) : mix(vec3(0.89, 0.83, 0.74), vec3(0.83, 0.79, 0.735), tone); top = other < 0.4 ? vec3(0.64, 0.49, 0.44) : vec3(0.71, 0.695, 0.665); }
    else if (style < 2.5) { wall = other < 0.3 ? vec3(0.79, 0.7, 0.62) : mix(vec3(0.87, 0.83, 0.77), vec3(0.76, 0.75, 0.74), tone); top = vec3(0.74, 0.725, 0.695); }
    else if (style < 3.5) { wall = mix(vec3(0.86, 0.835, 0.785), vec3(0.76, 0.71, 0.645), tone); top = other < 0.3 ? vec3(0.62, 0.68, 0.51) : vec3(0.735, 0.725, 0.7); }
    else if (style < 4.5) { wall = other < 0.3 ? vec3(0.8, 0.74, 0.655) : mix(vec3(0.6, 0.7, 0.755), vec3(0.74, 0.79, 0.81), tone); top = vec3(0.69, 0.7, 0.695); }
    else if (style < 5.5) { wall = vec3(0.83, 0.82, 0.78); top = tone < 0.5 ? vec3(0.55, 0.64, 0.7) : vec3(0.765, 0.76, 0.735); }
    else if (style > 9.5) { wall = mix(vec3(0.93, 0.92, 0.885), vec3(0.87, 0.83, 0.755), step(0.78, other)); top = mix(vec3(0.37, 0.39, 0.41), vec3(0.52, 0.38, 0.34), step(0.72, tone)); }
    else if (style > 8.5) { wall = other < 0.28 ? vec3(0.75, 0.58, 0.5) : other < 0.5 ? vec3(0.82, 0.8, 0.76) : mix(vec3(0.89, 0.83, 0.72), vec3(0.8, 0.73, 0.64), tone); top = other < 0.3 ? vec3(0.62, 0.48, 0.43) : vec3(0.7, 0.69, 0.665); }
    else { wall = vec3(0.8, 0.785, 0.755); top = vec3(0.7, 0.69, 0.67); }
    vec3 n = normalize(vNormal), c = wall;
    if (n.y > 0.4) {
      // 屋面：四周一圈女儿墙，几处设备
      vec2 plan = vLocal.xz, inner = vFull.xz * 0.5 - abs(plan); float foot = footM(), rim = min(inner.x, inner.y);
      c = top;
      if (n.y > 0.99) {
        c = mix(c, top * 1.09, smoothstep(1.0, 0.6, rim) * clear(1.2, foot));
        c = mix(c, top * 0.88, step(0.86, hash(floor(plan / 3.6) + tone * 90.0)) * step(3.0, rim) * clear(3.6, foot));
        // 板楼顶上一排排太阳能热水器，厂房顶上的瓦楞和采光带
        if (style > 0.5 && style < 1.5) c = mix(c, vec3(0.34, 0.4, 0.47), share(plan.x / 2.6, 0.62, foot / 2.6) * share(plan.y / 4.2 + 0.2, 0.36, foot / 4.2) * step(other, 0.62) * step(1.8, rim));
        if (style > 4.5 && style < 5.5) c = mix(c * (1.0 - 0.1 * share(plan.x / 1.2, 0.3, foot / 1.2)), vec3(0.87, 0.89, 0.88), 0.7 * share(plan.x / 11.0, 0.11, foot / 11.0) * step(2.0, rim));
      } else c *= mix(0.94, 1.03, share(plan.y / 0.9, 0.5, foot / 0.9));
    } else {
      float isEnd = step(vFull.x * 0.5 - 0.02, abs(vLocal.x)), x = mix(vLocal.x, vLocal.z, isEnd);
      // 每类楼的开间、层高，窗占多宽多高，窗有多深
      vec4 bay = style < 0.5 ? vec4(4.2, 3.3, 0.36, 0.44) : style < 1.5 ? vec4(3.9, 3.0, 0.64, 0.5) : style < 2.5 ? vec4(3.4, 3.1, 0.52, 0.5) : style < 3.5 ? vec4(5.6, 4.6, 0.8, 0.52) : style < 4.5 ? vec4(3.0, 4.0, 0.88, 0.7) : style < 8.5 ? vec4(9.0, 7.0, 0.6, 0.3) : style < 9.5 ? vec4(3.6, 3.4, 0.6, 0.5) : vec4(3.3, 2.9, 0.36, 0.44);
      vec2 grid = vec2(x / bay.x, vLocal.y / bay.y), wide = fwidth(grid);
      float glass = share(grid.y - 0.24, bay.w, wide.y) * share(grid.x + 0.5 * bay.z, bay.z, wide.x) * (style > 5.5 && style < 8.5 ? 0.0 : 1.0) * smoothstep(1.0, 4.0, vTopM);
      vec3 pane = style > 3.5 && style < 4.5 ? mix(wall * vec3(0.66, 0.74, 0.8), horizon * 0.95, 0.3 * clamp(vLocal.y / 160.0, 0.0, 1.0)) : wall * vec3(0.55, 0.61, 0.67);
      c = mix(c, pane, glass * (style < 1.5 && isEnd > 0.5 ? 0.25 : 0.8));
      // 住宅隔一间挑出一个阳台，栏板浅、底下一道影子；窗边挂着空调外机
      if (style > 0.5 && style < 2.5) {
        float own = share(grid.x * 0.5 + 0.25, 0.46, wide.x * 0.5) * (1.0 - isEnd);
        c = mix(c, wall * 1.1, own * share(grid.y, 0.3, wide.y) * 0.85);
        c *= 1.0 - 0.3 * own * share(grid.y + 0.1, 0.1, wide.y);
        c = mix(c, vec3(0.86, 0.86, 0.84), 0.8 * share(grid.x + 0.1, 0.15, wide.x) * share(grid.y - 0.05, 0.17, wide.y) * step(0.35, other));
      }
      // 沿街底层：一间一间的橱窗，上面各自颜色的店招，没有字
      if (style > 8.5 && style < 9.5) {
        float unit = floor(x / 5.2 + tone * 9.0), pick = hash(vec2(unit, floor(tone * 77.0))), up = vLocal.y, soft = max(fwidth(up), 0.02), seen = 1.0 - smoothstep(0.2, 0.7, fwidth(x / 5.2));
        vec3 sign = pick < 0.2 ? vec3(0.7, 0.33, 0.28) : pick < 0.4 ? vec3(0.27, 0.48, 0.52) : pick < 0.58 ? vec3(0.83, 0.62, 0.32) : pick < 0.76 ? vec3(0.35, 0.47, 0.36) : vec3(0.88, 0.86, 0.8);
        float low = 1.0 - smoothstep(3.0 - soft, 3.0 + soft, up), board = smoothstep(3.0 - soft, 3.0 + soft, up) * (1.0 - smoothstep(4.1 - soft, 4.1 + soft, up));
        vec3 pane2 = mix(vec3(0.33, 0.37, 0.39), vec3(0.93, 0.82, 0.6), 0.3 + 0.35 * hash(vec2(unit, 5.0)) * smoothstep(0.4, 2.4, up));
        c = mix(c, mix(wall * 0.72, pane2, share(x / 1.3, 0.88, fwidth(x / 1.3)) * smoothstep(0.25, 0.5, up)), low * (1.0 - 0.6 * isEnd));
        c = mix(c, mix(wall * 0.85, sign, share(x / 5.2 + tone * 9.0, 0.93, fwidth(x / 5.2)) * seen), board * (1.0 - 0.7 * isEnd));
      }
      // 厂房：竖棱、高处一条带窗、几扇大门
      if (style > 4.5 && style < 5.5) {
        c *= 1.0 - 0.09 * share(x / 0.9, 0.35, fwidth(x / 0.9));
        c = mix(c, tone < 0.5 ? vec3(0.42, 0.54, 0.62) : vec3(0.6, 0.62, 0.6), share(x / 17.0 + 0.14, 0.28, fwidth(x / 17.0)) * (1.0 - step(4.4, vLocal.y)));
        c = mix(c, tone < 0.5 ? vec3(0.45, 0.58, 0.66) : vec3(0.5, 0.6, 0.53), smoothstep(high - 1.3, high - 1.2, vLocal.y));
      }
      // 高楼的竖向凹槽
      if (style > 1.5 && style < 2.5) c *= 1.0 - 0.13 * share(x / 10.5 + 0.1, 0.2, fwidth(x / 10.5));
      c *= mix(0.8, 1.0, smoothstep(0.0, 9.0, vLocal.y)) * mix(0.97, 1.03, clamp(vLocal.y / max(high, 1.0), 0.0, 1.0));
    }
    c = lit(c, n);
    // 越远越接近地面的底色，小到几个像素时完全化掉，不成排浮在地上
    ${role === 'far' ? 'if (style < 0.5) c = mix(c, land(vAt.xz, 400.0), 0.45); // 一整片里弄并成一块，巷子和院子也算在里面' : ''}
    c = mix(land(vAt.xz, 400.0) * 0.985, c, ${role === 'far' ? FAR_SEEN : SEEN});
    gl_FragColor = vec4(haze(c), 1.0);
  }`)

/** 桥墩：素混凝土，顶上被桥面遮着，暗一点 */
const pierMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, boxVertex('pier', 'body'), `
  ${PASSED}
  void main() { gl_FragColor = vec4(haze(lit(vec3(0.76, 0.75, 0.72) * mix(1.0, 0.72, smoothstep(0.55, 1.0, vLocal.y / vFull.y)) * mix(0.8, 1.0, smoothstep(0.0, 2.0, vLocal.y)), normalize(vNormal))), 1.0); }`)

export const boxMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => (role === 'tree' ? treeMaterial(uniforms) : role === 'pier' ? pierMaterial(uniforms) : wallMaterial(uniforms, role))

/** 楼影压平到地上。取较暗的一个，重叠处不会越叠越黑 */
export const shadowMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'shadow'), `
  uniform vec3 shade; ${PASSED}
  void main() {
    openSlot();
    float seen = smoothstep(0.0, 4.0, vTopM)${role === 'tree' ? '' : ` * ${role === 'far' ? FAR_SEEN : SEEN}`};
    gl_FragColor = vec4(haze(mix(vec3(1.0), shade, seen)), 1.0);
  }`,
{ ...FLAT, blendEquation: MinEquation, blendSrc: OneFactor, blendDst: OneFactor }, { shade: { value: color(PALETTE.shade) } })

/** 墙脚一圈暗部：楼和墩子才像是站在地上 */
export const contactMaterial = (uniforms: CityUniforms, role: BoxRole): ShaderMaterial => make(uniforms, boxVertex(role, 'contact'), `
  ${PASSED}
  void main() {
    openSlot();
    float outM = length(max(abs(vLocal.xz) - vFull.xz * 0.5, 0.0)), k = max(0.0, 1.0 - outM / ${CONTACT_M.toFixed(1)});
    float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0);
    gl_FragColor = vec4(vec3(1.0 - 0.34 * k * k * smoothstep(0.0, 4.0, vTopM) * (1.0 - t)), 1.0);
  }`, DARKEN)
