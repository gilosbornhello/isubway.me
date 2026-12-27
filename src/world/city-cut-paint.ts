import { AlwaysStencilFunc, DoubleSide, ReplaceStencilOp, type ShaderMaterial } from 'three'
import { FACE } from './city-cut.ts'
import { GROUND } from './city-ground.ts'
import { HOLE_REF, make, SLOT_POINTS, type CityUniforms } from './city-material.ts'

/** 离列车跟前那条槽的中线够近没有，照槽本来的宽窄，平桥盖着的地方也算。only 是另外要合的条件 */
const byTrain = (name: string, only: string): string => `
  uniform float slotWide[${SLOT_POINTS}];
  bool NAME(vec2 at) {
    if (slotBox.x > slotBox.z || distance(at, focusAt.xz) > 900.0) return false;
    for (int i = 1; i < ${SLOT_POINTS}; i++) {
      vec2 a = slot[i - 1].xy, along = slot[i].xy - a, from = at - a; float long2 = dot(along, along), t = dot(from, along) / max(long2, 1e-4);
      if (long2 > 1e-4 && t > -0.02 && t < 1.02${only} && abs(dot(from, vec2(-along.y, along.x))) / sqrt(long2) < max(slotWide[i - 1], slotWide[i]) + 0.4) return true;
    }
    return false;
  }`.replace('NAME', name)

/** 敞着的槽在路面高的那一层：最先画，记下哪些像素是洞，贴地的各层在洞里都不画（FLAT）。坐在槽里往上看也照样是洞，露出天。
 * 斜着过的平桥，两股盖住的一截前后错开；近景只照正在开的那一股画桥，列车跟前就照它合上 */
export const holeMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, 'void main() { put(position); }', `
  uniform float slotDug[${SLOT_POINTS}];
  ${byTrain('isLidded', ' && slot[i - 1].z + slot[i].z + slotDug[i - 1] + slotDug[i] <= 0.0')}
  void main() { if (isLidded(vAt.xz)) discard; gl_FragColor = vec4(1.0); }`,
  { side: DoubleSide, colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: HOLE_REF, stencilFunc: AlwaysStencilFunc, stencilZPass: ReplaceStencilOp })

/** 槽壁、道床、轨道。钢轨和枕木画在道床上，远了化成一片深色。列车附近一段有细的一份，这里让开 */
export const trenchMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec3 trim; varying vec3 vTrim; varying vec3 vNormal;
  void main() { vTrim = trim; vNormal = normal; put(position); }`, `
  varying vec3 vTrim; varying vec3 vNormal;
  ${GROUND}
  ${byTrain('isUnderTrain', '')}
  void main() {
    float kind = floor(vTrim.z + 0.5), foot = footM();
    bool isUnder = kind > ${(FACE.lidded - 0.5).toFixed(1)};
    if (isInSlot(vAt.xz) || (isUnder && isUnderTrain(vAt.xz))) discard;
    if (isUnder) kind -= ${FACE.lidded.toFixed(1)};
    vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal), c;
    if (kind < 0.5) {
      float offM = abs(vTrim.x), fine = clear(0.35, foot), rail = 1.0 - smoothstep(0.045, 0.06 + foot, abs(offM - 0.7525)), tie = step(0.42, abs(fract(vTrim.y / 0.6) - 0.5) * 2.0); // 枕木
      // 和车外近景的道床一个颜色，两份接着看不出缝
      c = vec3(0.485, 0.505, 0.495) * (0.96 + 0.08 * noise(vAt.xz / 0.7) * fine);
      float bed = 1.0 - smoothstep(1.28, 1.32 + foot, offM);
      c = mix(c, mix(vec3(0.35, 0.36, 0.35), vec3(0.64, 0.65, 0.63), tie * fine + 0.35 * (1.0 - fine)), bed * 0.85);
      c = mix(c, vec3(0.45, 0.36, 0.31), rail * clamp(0.09 / max(foot, 0.09), 0.25, 1.0));
    } else if (kind < 1.5) {
      // 石砌挡墙，越往下越暗，六米一道扶壁
      float bay = 1.0 - smoothstep(0.35, 0.35 + foot + 0.05, abs(fract(vTrim.y / 6.0) - 0.5) * 6.0);
      c = lit(vec3(0.7, 0.655, 0.575) * (1.0 - 0.1 * bay * clear(1.0, foot)), n) * mix(0.72, 1.0, smoothstep(-5.0, 0.5, vAt.y));
    } else if (kind < 2.5) c = lit(vec3(0.81, 0.78, 0.71), n);
    else if (kind < 3.5) c = vec3(0.13, 0.13, 0.135);
    else if (kind > 4.5) c = lit(vec3(0.7, 0.72, 0.715), n) * mix(0.8, 1.0, smoothstep(-5.0, 0.5, vAt.y));
    else {
      c = lit(vec3(0.72, 0.715, 0.69), n);
      c = mix(c, vec3(0.88, 0.74, 0.3), (1.0 - smoothstep(0.1, 0.13 + foot * 0.2, vTrim.x)) * 0.8);
    }
    if (isUnder && (kind < 1.5 || kind > 4.5)) c *= 0.55;
    gl_FragColor = vec4(haze(c), 1.0);
  }`, { side: DoubleSide })
