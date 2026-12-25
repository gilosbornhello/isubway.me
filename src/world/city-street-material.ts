import type { ShaderMaterial } from 'three'
import { STREET } from '../line/street-scenes.ts'
import { GROUND } from './city-ground.ts'
import { FLAT, make, OPEN_COVER, type CityUniforms } from './city-material.ts'
import { FACE } from './city-street-shapes.ts'

// 沿途街道的材质：路面和标线、街边的地、街上的小东西。和城市其余部分同一套光、雾和剖口。

const RIBBON = `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec3 color;
  varying float vOffM; varying float vAlongM; varying float vWidePx; varying float vHalfM; varying vec3 vColor;
  void main() {
    float side = float(gl_VertexID & 1) * 2.0 - 1.0; // 每点先左后右各一个顶点，右边是人行道靠房子的一侧
    vOffM = side * halfM; vAlongM = alongM; vHalfM = halfM; vColor = color; vWidePx = halfM * 2.0 * pxPerRad / length((modelViewMatrix * vec4(position, 1.0)).xyz);
    put(position + vec3(across.x, 0.0, across.y) * halfM); // across 已带左右号
  }`
const RIBBON_IN = 'varying float vOffM; varying float vAlongM; varying float vWidePx; varying float vHalfM; varying vec3 vColor;'

/** 路面：两条同向车道，中间虚线，两边实线、路缘和人行道，每隔一段一条斑马线，外侧画出非机动车道 */
export const streetMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON, `
  ${RIBBON_IN}
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), awayM = abs(vOffM), lineM = 0.085 + foot * 0.4, roadM = ${STREET.halfM.toFixed(2)};
    // 深浅和 city-ground.ts 的路面一致，桥下的影子才压得住
    vec3 tar = mix(vec3(0.595, 0.6, 0.595), vec3(0.645, 0.645, 0.63), noise(vAt.xz / 5.0) * 0.6 + noise(vAt.xz / 0.7) * 0.4 * clear(0.7, foot));
    // 车轮压得多的两道略深
    tar *= 1.0 - 0.05 * smoothstep(0.75, 0.35, abs(abs(vOffM - 0.4) - 2.0));
    float dash = smoothstep(lineM, 0.0, abs(vOffM - 0.4)) * step(0.55, fract(vAlongM / 10.0)), bike = smoothstep(lineM, 0.0, abs(vOffM - 4.3)), edge = smoothstep(lineM, 0.0, abs(vOffM + 3.6));
    float cross = fract(vAlongM / 260.0) * 260.0, zebra = step(6.0, cross) * step(cross, 10.0) * smoothstep(0.24, 0.3, abs(fract(vOffM / 1.1) - 0.5)), halt = smoothstep(0.35, 0.2, abs(cross - 3.6)) * step(-3.6, vOffM) * step(vOffM, 4.3);
    tar = mix(tar, vec3(0.93, 0.92, 0.88), max(max(max(dash, edge), bike * 0.8), max(zebra, halt)) * 0.88 * clear(0.9, foot));
    vec2 slab = vec2(vAlongM, vOffM) / 0.8;
    vec3 walk = vec3(0.78, 0.755, 0.71) * (0.96 + 0.07 * noise(vAt.xz / 2.2)) * (1.0 - 0.1 * max(step(0.93, fract(slab.x)), step(0.93, fract(slab.y))) * clear(0.8, foot));
    // 盲道
    walk = mix(walk, vec3(0.83, 0.7, 0.42), smoothstep(0.24, 0.16, abs(awayM - roadM - 1.9)) * step(0.0, vOffM) * clear(0.9, foot));
    vec3 c = mix(tar, vec3(0.86, 0.85, 0.82), smoothstep(roadM - 0.12, roadM, awayM));
    c = mix(c, walk, smoothstep(roadM + 0.16, roadM + 0.24, awayM));
    gl_FragColor = vec4(haze(c), smoothstep(1.5, 5.0, vWidePx));
  }`, FLAT)

/** 街边的地：color.r 是草地占几成，g 是硬地偏冷还是偏暖，b 是田 */
export const yardMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, RIBBON, `
  ${RIBBON_IN}
  ${GROUND}
  void main() {
    openSlot();
    float foot = footM(), field = noise(vAt.xz / 19.0) * 0.7 + noise(vAt.xz / 6.0) * 0.3, grass = smoothstep(-0.05, 0.05, vColor.r * 0.7 + 0.15 - field);
    vec3 stone = mix(vec3(0.69, 0.695, 0.69), vec3(0.77, 0.735, 0.675), vColor.g) * (0.97 + 0.06 * noise(vAt.xz / 1.3) * clear(1.3, foot));
    stone *= 1.0 - 0.07 * max(step(0.97, fract(vAlongM / 6.0)), step(0.97, fract(vOffM / 6.0))) * clear(5.0, foot);
    vec3 soil = mix(vec3(0.62, 0.62, 0.47), vec3(0.69, 0.64, 0.5), noise(vAt.xz / 31.0));
    vec3 c = mix(stone, lawn(vAt.xz, foot), mix(vColor.r, grass, clear(14.0, foot)));
    c = mix(c, mix(soil, lawn(vAt.xz, foot), 0.45), vColor.b);
    gl_FragColor = vec4(haze(c), smoothstep(3.0, 14.0, vWidePx) * smoothstep(vHalfM, vHalfM - 5.0, vOffM));
  }`, FLAT)

/** 街上的小东西，每份：at 是 x、z、底高、转角；size 是三边大小和色调；dye 是自己的颜色。seenM 以外收起来 */
export const propMaterial = (uniforms: CityUniforms, seenM: number): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; attribute vec3 dye; attribute vec3 color; attribute float face;
  varying vec3 vColor; varying vec3 vNormal; varying vec3 vLocal; varying float vFace; varying float vTone;
  void main() {
    float awayM = distance(at.xy, focusAt.xz), grown = 1.0 - smoothstep(${(seenM * 0.86).toFixed(1)}, ${seenM.toFixed(1)}, awayM);
    // 剖口揭开时，压在上面的收起来
    if (at.z < 1.0) grown *= smoothstep(0.0, 3.0, slotGap(at.xy, 12.0) - 2.0);
    float c = cos(at.w), s = sin(at.w);
    vec3 local = position * size.xyz * grown;
    vNormal = vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c);
    vColor = face > 0.5 ? mix(dye, dye * color * 1.12, 0.35) : color; vLocal = position * size.xyz; vFace = face; vTone = size.w;
    put(grown < 0.01 ? vec3(at.x, -2.0, at.y) : vec3(at.x + local.x * c - local.z * s, at.z + local.y, at.y + local.x * s + local.z * c));
  }`, `
  varying vec3 vColor; varying vec3 vNormal; varying vec3 vLocal; varying float vFace; varying float vTone;
  ${GROUND}
  ${OPEN_COVER}
  float is(float kind) { return 1.0 - step(0.25, abs(vFace - kind)); }
  void main() {
    openCover();
    vec3 n = normalize(vNormal), c = vColor;
    float foot = footM(), x = abs(n.y) > 0.6 ? vLocal.x : abs(vLocal.x) > abs(vLocal.z) * 2.0 || abs(n.x) < 0.5 ? vLocal.x : vLocal.z;
    // 箱体的竖棱
    c *= 1.0 - is(${FACE.ribs.toFixed(1)}) * 0.14 * step(0.5, fract(x / 0.42)) * clear(0.42, foot);
    // 大棚的拱架，薄膜一道亮一道暗
    c = mix(c, c * mix(0.86, 1.04, smoothstep(0.08, 0.14, abs(fract(vLocal.z / 2.4) - 0.5))), is(${FACE.tunnel.toFixed(1)}) * clear(2.4, foot));
    // 一垄一垄的菜和稻
    float bed = is(${FACE.rows.toFixed(1)}), wave = 0.5 + 0.5 * sin(vLocal.z * (vTone < 0.5 ? 2.6 : 4.2) + noise(vAt.xz / 3.0) * 1.2);
    c = mix(c, mix(vec3(0.56, 0.49, 0.38), c * (0.92 + 0.16 * noise(vAt.xz / 1.4)), mix(0.8, smoothstep(0.12, 0.42, wave), clear(3.0, foot))), bed);
    // 公交一扇扇的窗
    c = mix(c, vec3(0.27, 0.34, 0.39), is(${FACE.windows.toFixed(1)}) * smoothstep(0.03, 0.06, abs(fract(vLocal.x / 1.5) - 0.5) - 0.02 * step(foot, 0.3)));
    gl_FragColor = vec4(haze(mix(lit(c, n), vec3(1.0, 0.92, 0.68), is(${FACE.glow.toFixed(1)}))), 1.0);
  }`, { side: 2 }, {})
