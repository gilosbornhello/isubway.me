import { BufferAttribute, BufferGeometry, GLSL3, Mesh, NormalBlending, OrthographicCamera, RawShaderMaterial, Scene, Vector2, Vector4, type PerspectiveCamera, type WebGLRenderer } from 'three'
import type { WindowHole } from './cab.ts'

// 雨：雨丝、玻璃上的水珠和雨刮，一共画一次，铺满画面。在外面的街画完、驾驶台画上去之前叫，
// 台面和窗框自然把它挡住。只跟游戏时间走，暂停就不动。天色、地面的湿由别处按 cloud、wet 画。
// 都是示意：雨多大、刮多快没有照哪一天的天气，也没有照哪种车的雨刮。

/** 雨滴落下的速度，m/s。中雨的常见量级，推定 */
const FALL_MS = 8
/** 雨刮来回一趟，秒 */
const WIPE_S = 1.7
/** 雨刮：轴在玻璃下沿中间、往下这么多。停的时候横过来，整根藏在窗框下沿后面；刮的时候从那里摆到右上再回来。角度从正上方算起，往右为正，推定 */
export const WIPER = { belowM: 0.06, parkRad: -1.62, farRad: 1.0, longestM: 1.24, ofHeight: 0.96 } as const
const MIDDLE_RAD = (WIPER.parkRad + WIPER.farRad) / 2, SWING_RAD = (WIPER.farRad - WIPER.parkRad) / 2
/** 平均这么久亮一次闪电。亮一下就暗，绝不连着闪 */
const FLASH_EVERY_S = 41
const FLASH_S = 0.5

export interface RainMoment {
  /** 0 没有，1 正下着。进洞、拉到很远时是 0 */
  readonly amount: number
  /** 夜里雨丝和水珠都暗，0 白天，1 夜里 */
  readonly night: number
  readonly timeS: number
  readonly speedMs: number
  /** 坐在驾驶室里才有玻璃：挡风玻璃的洞和它离眼睛多远（往前为负） */
  readonly glass: { readonly hole: WindowHole; readonly frontM: number; readonly yaw: number; readonly pitch: number } | null
}
export interface Rain {
  /** 减少闪烁：不闪电，雨丝淡一半 */
  setSteady(isSteady: boolean): void
  render(renderer: WebGLRenderer, camera: PerspectiveCamera, moment: RainMoment): void
  dispose(): void
}

const VERTEX = `
in vec3 position; out vec2 at;
void main() { at = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const FRAGMENT = `
precision highp float;
in vec2 at; out vec4 paint;
uniform vec2 lens;      // 半个画面的正切，横、竖
uniform vec4 turn;      // 眼睛朝向：左右、上下的余弦和正弦
uniform float amount; uniform float fallM; uniform float speedMs; uniform float steady; uniform float flash;
uniform vec4 hole; uniform float glassZ; uniform float wipe; uniform float water; uniform float timeS; uniform float night;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

// 车往前开，雨迎面来：雨丝都从来的方向散开。停着时来的方向是正上方，就是直着落
float streaks(vec3 ray) {
  vec3 from = normalize(vec3(0.0, ${FALL_MS.toFixed(1)}, -speedMs)), side = vec3(1.0, 0.0, 0.0), up = cross(from, side);
  float along = dot(ray, from), around = atan(dot(ray, side), dot(ray, up)), wide = sqrt(max(1e-4, 1.0 - along * along)), sum = 0.0;
  for (int i = 0; i < 3; i++) {
    float far = 2.6 + 4.2 * float(i), slots = 70.0 + 95.0 * float(i), longM = 2.2 + 0.9 * float(i);
    float slot = floor(around * slots / 6.2832), row = hash(vec2(slot, float(i) + 3.0));
    float place = (far * along / wide + fallM) / longM + row * 7.0, cell = floor(place), odds = hash(vec2(slot, cell + 17.0 * float(i)));
    float across = abs(fract(around * slots / 6.2832) - 0.5 - (odds - 0.5) * 0.6), run = fract(place);
    float thin = smoothstep(0.075, 0.0, across), body = smoothstep(0.0, 0.12, run) * smoothstep(0.42, 0.2, run);
    sum += step(0.45, odds) * thin * body * (0.62 - 0.13 * float(i));
  }
  return sum * smoothstep(0.06, 0.3, wide);
}

// 一格一颗水珠。雨刮扫得到的地方是干净的，只在快要再刮的时候零星落上几颗
vec2 drops(vec2 p, float cellM, float since, float seed) {
  vec2 id = floor(p / cellM), inCell = fract(p / cellM) - 0.5;
  float turnS = 3.5 + 4.0 * hash(id + seed), born = hash(id + seed + 4.7), life = floor(timeS / turnS + born);
  vec2 off = (vec2(hash(id + life + seed), hash(id.yx + life * 1.7 + seed)) - 0.5) * 0.5;
  float size = 0.12 + 0.2 * hash(id + life * 0.37 + seed), here = step(hash(id - life + seed), (since > 5.0 ? 0.6 : 0.09 * smoothstep(0.9, 1.6, since)) * water);
  vec2 d = (inCell - off) * vec2(1.0, 0.86);
  return vec2(here * smoothstep(size, size * 0.72, length(d)), clamp(0.5 - d.y / size * 0.5, 0.0, 1.0));
}

void main() {
  vec3 look = vec3(at * lens, -1.0);
  look = vec3(look.x, look.y * turn.z - look.z * turn.w, look.y * turn.w + look.z * turn.z);
  look = vec3(look.x * turn.x - look.z * turn.y, look.y, look.x * turn.y + look.z * turn.x);
  float veil = amount * 0.1, line = streaks(normalize(look)) * amount * mix(0.62, 0.3, steady);
  vec3 tint = vec3(0.80, 0.86, 0.89);
  float cover = clamp(veil + line, 0.0, 0.75);
  if (glassZ < 0.0 && look.z < -0.05) {
    vec2 p = look.xy * (glassZ / look.z);
    if (p.x > hole.x && p.x < hole.y && p.y > hole.z && p.y < hole.w) {
      // 雨刮的轴在玻璃下沿中间，左右各摆这么多
      vec2 arm = p - vec2((hole.x + hole.y) * 0.5, hole.z - ${WIPER.belowM.toFixed(3)});
      float reach = length(arm), swing = ${SWING_RAD.toFixed(4)}, angle = (atan(arm.x, arm.y) - (${MIDDLE_RAD.toFixed(4)})) / swing, longest = min(${WIPER.longestM.toFixed(3)}, (hole.w - hole.z) * ${WIPER.ofHeight.toFixed(3)});
      float now = wipe < 0.5 ? -1.0 + 4.0 * wipe : 3.0 - 4.0 * wipe;
      bool isSwept = abs(angle) < 1.0 && reach > 0.2 && reach < longest;
      float since = isSwept ? min(fract(wipe - (angle + 1.0) * 0.25), fract(wipe - (3.0 - angle) * 0.25)) * ${WIPE_S.toFixed(1)} : 9.0;
      vec2 big = drops(p, 0.062, since, 1.0), fine = drops(p + 0.013, 0.027, since, 9.0);
      float bead = max(big.x, fine.x * 0.75), shade = big.x > fine.x ? big.y : fine.y;
      tint = mix(tint, mix(vec3(0.17, 0.21, 0.23), vec3(0.88, 0.93, 0.95), shade), bead);
      cover = mix(cover, 0.5, bead);
      float off = abs((angle - now) * swing) * reach, edge = max(fwidth(p.x), 0.0015);
      float blade = smoothstep(edge, 0.0, off - 0.007) * step(0.2, reach) * step(reach, longest), rod = smoothstep(edge, 0.0, off - 0.0035) * step(reach, longest * 0.72);
      float metal = max(blade, rod);
      tint = mix(tint, vec3(0.05, 0.06, 0.065), metal);
      cover = mix(cover, 0.96, metal);
    }
  }
  tint *= mix(vec3(1.0), vec3(0.3, 0.34, 0.42), night);
  tint = mix(tint, vec3(0.93, 0.95, 1.0), flash);
  paint = vec4(tint, clamp(cover + flash * 0.16, 0.0, 1.0));
}`

/** 这一刻闪电多亮，0..1。每隔几十秒最多一下，慢慢暗下去 */
export function flashAt(timeS: number): number {
  const round = Math.floor(timeS / FLASH_EVERY_S), startS = (round + 0.2 + 0.6 * Math.abs(Math.sin(round * 12.9898))) * FLASH_EVERY_S, past = timeS - startS
  return round === 0 || past < 0 || past > FLASH_S ? 0 : (1 - past / FLASH_S) ** 2
}
const inRange = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value))

export function createRain(): Rain {
  const uniforms = {
    lens: { value: new Vector2(1, 1) }, turn: { value: new Vector4(1, 0, 1, 0) }, amount: { value: 0 }, fallM: { value: 0 }, speedMs: { value: 0 }, steady: { value: 0 }, flash: { value: 0 },
    hole: { value: new Vector4() }, glassZ: { value: 0 }, wipe: { value: 0 }, water: { value: 0 }, timeS: { value: 0 }, night: { value: 0 },
  }
  const triangle = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const material = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader: FRAGMENT, depthTest: false, depthWrite: false, transparent: true, blending: NormalBlending, uniforms })
  const sheet = new Mesh(triangle, material), scene = new Scene(), flat = new OrthographicCamera()
  sheet.frustumCulled = false
  scene.add(sheet)
  let lastS: number | null = null

  return {
    setSteady(isSteady) { uniforms.steady.value = isSteady ? 1 : 0 },
    render(renderer, { fov, aspect, rotation }, { amount, night, timeS, speedMs, glass }) {
      const seconds = lastS === null ? 0 : inRange(timeS - lastS, 0, 0.5), isRaining = amount > 0.02, { water, wipe } = uniforms
      lastS = timeS
      // 玻璃湿得快，进洞后两三个来回刮干净。雨刮刮完这一趟才停
      water.value = inRange(water.value + seconds * (isRaining ? 0.8 : -0.35), 0, 1)
      const next = wipe.value + seconds / WIPE_S
      wipe.value = water.value > 0 ? next % 1 : wipe.value === 0 || next >= 1 ? 0 : next
      // 水干了也要等雨刮收回去，不然它会在半路上不见
      if (!isRaining && (!glass || (water.value === 0 && wipe.value === 0))) return
      const half = Math.tan(fov * Math.PI / 360), { yaw, pitch } = glass ?? { yaw: -rotation.y, pitch: rotation.x }
      // 一直加下去会丢小数，到一圈就绕回来。各层的格子不是整数倍，绕的那一下只是换了一批雨丝
      uniforms.fallM.value = (uniforms.fallM.value + seconds * Math.hypot(FALL_MS, glass ? speedMs : 0)) % 5000
      uniforms.lens.value.set(half * aspect, half)
      uniforms.turn.value.set(Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch))
      uniforms.amount.value = amount
      uniforms.speedMs.value = glass ? speedMs : 0
      uniforms.flash.value = uniforms.steady.value === 1 || amount < 0.5 ? 0 : flashAt(timeS)
      uniforms.timeS.value = timeS
      uniforms.night.value = night
      uniforms.glassZ.value = glass ? glass.frontM : 0
      if (glass) uniforms.hole.value.set(glass.hole.left, glass.hole.right, glass.hole.bottom, glass.hole.top)
      const { autoClear } = renderer
      renderer.autoClear = false
      renderer.render(scene, flat)
      renderer.autoClear = autoClear
    },
    dispose() {
      triangle.dispose()
      material.dispose()
    },
  }
}
