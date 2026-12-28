import { BackSide, type ShaderMaterial } from 'three'
import { make, type CityUniforms } from './city-material.ts'

/** 天空：整屏一张。高低过渡之上加两层淡云和地平线的灰雾。云是示意，跟游戏时间慢慢飘，暂停就停。uniforms 里要有 greenS */
export const skyMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  varying vec3 vRay;
  void main() { vRay = position; vAt = position; vSeen = vec3(0.0); vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }`, `
  uniform vec3 zenith; uniform float greenS; varying vec3 vRay;
  float dot_(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(dot_(i), dot_(i + vec2(1.0, 0.0)), f.x), mix(dot_(i + vec2(0.0, 1.0)), dot_(i + 1.0), f.x), f.y); }
  float pile(vec2 p) { float sum = 0.0, part = 0.5; for (int i = 0; i < 5; i++) { sum += puff(p) * part; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.0; part *= 0.5; } return sum; }
  void main() {
    vec3 ray = normalize(vRay); float up = max(ray.y, 0.0); vec3 c = mix(horizon, zenith, 1.0 - exp(-up * 3.2));
    vec3 low = horizon * vec3(0.965, 0.96, 0.95);
    if (up <= 0.015) { gl_FragColor = vec4(mix(c, low, exp(-up * 11.0) * 0.7), 1.0); return; } ${'' /* 这么低没有云，下半边又多半被地面盖住，不用算 */}
    ${'' /* 云在一张平顶上，越近地平线越挤；太低的地方混进雾里，免得花 */}
    vec2 at = ray.xz / (up + 0.16) * vec2(1.1, 1.7) + greenS * vec2(0.0016, 0.0007);
    float thick = pile(at), veil = pile(at * vec2(0.45, 1.3) + 31.0), cover = mix(0.0, 0.2, cloud);
    float in_ = smoothstep(0.5 - cover, 0.78 - cover, thick) * 0.62 + smoothstep(0.45, 0.8, veil) * 0.26; in_ *= smoothstep(0.015, 0.2, up);
    ${'' /* 朝太阳的一边亮，云底偏灰；夜里被灯火从下面映亮 */}
    float side = clamp((thick - pile(at + sun.xz * 0.16)) * 3.0 + 0.55, 0.0, 1.0);
    vec3 day = mix(horizon * vec3(0.86, 0.885, 0.92), vec3(0.965, 0.965, 0.95) * mix(1.0, 0.87, cloud), side), dark = mix(zenith, horizon, 0.55) * 1.06;
    c = mix(c, mix(day, dark, night), clamp(in_, 0.0, 1.0) * mix(0.85, 0.6, night));
    ${'' /* 城市上空总有一层灰，贴着楼顶最浓 */}
    c = mix(c, low, exp(-up * 11.0) * 0.7);
    gl_FragColor = vec4(c, 1.0);
  }`, { side: BackSide, depthWrite: false }) // 正好落在最远处：先画了驾驶室时，被台面盖住的不用算
