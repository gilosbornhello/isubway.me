import type { ShaderMaterial } from 'three'
import { isShanghai } from '../line/city-facts.ts'
import { GROUND } from './city-ground.ts'
import type { Hole } from './street-paint.ts'
import { pale, patchy, snowOn } from './snow.ts'
import { FLAT, make, type CityUniforms } from './city-material.ts'

// 沿途街道的材质：街边的地。路面在 street-paint.ts，立着的东西在 street-kit.ts。和城市其余部分同一套光、雾和剖口。

const RIBBON = `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec3 color;
  varying float vOffM; varying float vAlongM; varying float vWidePx; varying float vHalfM; varying vec3 vColor;
  void main() {
    float side = float(gl_VertexID & 1) * 2.0 - 1.0; // 每点先左后右各一个顶点，右边是人行道靠房子的一侧
    vOffM = side * halfM; vAlongM = alongM; vHalfM = halfM; vColor = color; vWidePx = halfM * 2.0 * pxPerRad / length((modelViewMatrix * vec4(position, 1.0)).xyz);
    put(position + vec3(across.x, 0.0, across.y) * halfM); // across 已带左右号
  }`
const RIBBON_IN = 'varying float vOffM; varying float vAlongM; varying float vWidePx; varying float vHalfM; varying vec3 vColor;'

/** 街边的地：color.r 是草地占几成，加 2 的是资料已画全的地方，走近了让给真实的地面；g 是硬地偏冷还是偏暖，b 是田。上海走近了整条让给底下的草地，两样绿放在一起接不上；让的远近和 green-ground.ts 的地面换画法一致 */
export const yardMaterial = (uniforms: CityUniforms, hole: Hole): ShaderMaterial => make(uniforms, RIBBON, `
  ${RIBBON_IN}
  uniform vec4 hole;
  ${GROUND}
  void main() {
    float isReal = step(1.5, vColor.r), green = vColor.r - 2.0 * isReal, open = 1.0 - isReal * hole.w * smoothstep(hole.z, hole.z * 0.86, distance(vAt.xz, hole.xy)); if (open < 0.01) discard;
    openSlot();
    float foot = footM(), field = noise(vAt.xz / 19.0) * 0.7 + noise(vAt.xz / 6.0) * 0.3, grass = smoothstep(-0.05, 0.05, green * 0.7 + 0.15 - field);
    vec3 stone = mix(vec3(0.69, 0.695, 0.69), vec3(0.77, 0.735, 0.675), vColor.g) * (0.97 + 0.06 * noise(vAt.xz / 1.3) * clear(1.3, foot));
    stone *= 1.0 - 0.07 * max(step(0.97, fract(vAlongM / 6.0)), step(0.97, fract(vOffM / 6.0))) * clear(5.0, foot);
    vec3 soil = mix(vec3(0.62, 0.62, 0.47), vec3(0.69, 0.64, 0.5), noise(vAt.xz / 31.0));
    vec3 c = mix(stone, ${pale('lawn(vAt.xz, foot)')}, mix(green, grass, clear(14.0, foot)));
    c = mix(c, mix(soil, ${pale('lawn(vAt.xz, foot)')}, 0.45), vColor.b);
    ${snowOn(`0.35 + 0.58 * ${patchy('vAt.xz')}`)}
    gl_FragColor = vec4(haze(c), smoothstep(3.0, 14.0, vWidePx) * smoothstep(vHalfM, vHalfM - 5.0, vOffM) * open${isShanghai() ? ' * smoothstep(0.35, 2.2, foot)' : ''});
  }`, FLAT, { hole })
