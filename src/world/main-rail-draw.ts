import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, type ShaderMaterial } from 'three'
import type { Flat } from './city-geometry.ts'
import { make, type CityUniforms } from './city-material.ts'
import { createPace, type Pace } from './pace.ts'
import { mainRailSteps, PART, type Box, type MainRailParts, type MainRailPlan, type Quad } from './main-rail.ts'

// 国铁股道上屏：床面、钢轨、站台、导线、支柱合成一张网格，一次绘制。
// 道砟、轨枕、地砖用算式画，不加贴图；远了钢轨也只剩算式里的两条亮线。

/** 着色器里认是哪一种面 */
const is = (part: number): string => `k == ${part}`

const bedMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec2 track; attribute float part; varying vec2 vTrack; varying float vPart; varying vec3 vNormal;
  void main() {
    vTrack = track; vPart = part; vNormal = normal; vec3 at = position;
    ${'' /* 导线真实只有一两厘米粗，撑到不窄于大半个像素 */}
    if (part == ${PART.wire}.0) at += normal * track.x * max(0.012, 0.4 * length((modelViewMatrix * vec4(position, 1.0)).xyz) / pxPerRad);
    put(at);
  }`, `
  varying vec2 vTrack; varying float vPart; varying vec3 vNormal;
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.31); }
  float bar(float at, float everyM, float halfM) {
    float soft = max(fwidth(at), 1e-4), off = (0.5 - abs(fract(at / everyM) - 0.5)) * everyM, sharp = 1.0 - smoothstep(halfM - soft * 0.5, halfM + soft * 0.5, off);
    return mix(2.0 * halfM / everyM, sharp, clamp(1.5 - 2.0 * soft / everyM, 0.0, 1.0));
  }
  void main() {
    openSlot();
    float x = vTrack.x, y = vTrack.y, pixelM = max(fwidth(x), fwidth(y)); vec3 c, n = normalize(vNormal); int k = int(vPart + 0.5);
    float stone = mix(1.0, 0.8 + 0.4 * hash(floor(vec2(x, y) / 0.07)), clamp(1.6 - pixelM * 14.0, 0.0, 1.0));
    if (${is(PART.ballast)} || ${is(PART.level)}) {
      float off = abs(abs(x) - 0.7525), soft = max(fwidth(x), 1e-4);
      ${'' /* 轨枕、轨旁的锈色、两条轨面。钢轨画窄于一个像素时按盖住的份额变淡 */}
      bool isLevel = ${is(PART.level)}; ${'' /* 平交道口：轨枕间铺平，车轮压得过去 */}
      c = isLevel ? vec3(0.5, 0.5, 0.49) : vec3(0.5, 0.475, 0.44) * stone;
      if (!isLevel) c = mix(c, vec3(0.69, 0.68, 0.65), bar(y, 0.6, 0.13) * step(abs(x), 1.3));
      c = mix(c, vec3(0.36, 0.27, 0.22), 0.55 * (1.0 - smoothstep(0.05, 0.16, off)));
      c = mix(c, vec3(0.8, 0.82, 0.83), (1.0 - smoothstep(0.036 - soft * 0.5, 0.036 + soft * 0.5, off)) * min(1.0, 0.072 / soft + 0.25));
    } else if (${is(PART.wall)}) {
      ${'' /* 混凝土挡墙：墙顶一道压顶，每 6 m 一道竖缝，离地半米一排泄水孔，孔下有水渍。示意 */}
      float along = abs(fract(y / 2.0) - 0.5) * 2.0, cap = 1.0 - smoothstep(0.4, 0.4 + pixelM, x);
      c = vec3(0.66, 0.66, 0.63) * mix(1.0, 0.94 + 0.12 * hash(floor(vec2(x, y) / vec2(1.2, 6.0))), 0.8) * (0.96 + 0.04 * stone);
      c *= 1.0 - 0.45 * bar(y, 6.0, 0.03) * (1.0 - cap) - 0.35 * (1.0 - smoothstep(0.0, 0.12, x - 0.4)) * (1.0 - cap);
      c *= 1.0 - 0.75 * (1.0 - smoothstep(0.05, 0.05 + pixelM, length(vec2(along, vAt.y - 0.5)))) - 0.18 * (1.0 - smoothstep(0.03, 0.16, along)) * step(vAt.y, 0.5);
      c = mix(c, vec3(0.76, 0.76, 0.73), cap);
    } else if (${is(PART.bank)}) c = vec3(0.48, 0.46, 0.42) * stone;
    else if (${is(PART.tile)}) {
      c = vec3(0.74) * (1.0 - 0.25 * max(bar(x, 0.6, 0.006), bar(y, 0.6, 0.006)));
    } else if (${is(PART.edge)}) c = mix(vec3(0.58, 0.58, 0.56), vec3(0.93, 0.92, 0.87), smoothstep(0.9, 0.93, x));
    else if (${is(PART.roof)}) c = vec3(0.7, 0.73, 0.75);
    else if (${is(PART.concrete)}) c = vec3(0.7, 0.71, 0.69);
    else if (${is(PART.girder)}) {
      ${'' /* 护栏顶一道亮边，护栏每 6 m 一道缝，挑檐下的梁身背光，越往下越亮一点 */}
      float cap = 1.0 - smoothstep(0.1, 0.1 + pixelM, x), under = smoothstep(0.75 - pixelM * 0.5, 0.75 + pixelM * 0.5, x);
      c = mix(vec3(0.72, 0.73, 0.71) * (1.0 - 0.4 * bar(y, 6.0, 0.03)), vec3(0.8, 0.81, 0.79), cap);
      c = mix(c, vec3(0.7, 0.71, 0.69) * (0.5 + 0.16 * clamp(x - 0.75, 0.0, 1.0)), under);
    }
    else if (${is(PART.steel)}) c = abs(x) < 0.5 ? vec3(0.86, 0.88, 0.89) : vec3(0.4, 0.3, 0.24);
    else if (${is(PART.car)}) {
      ${'' /* 停着的列车：灰白车身、一条深色窗带、门缝；车头只有一块窗。中性样子，不照哪条线 */}
      float glass = smoothstep(1.7, 1.7 + pixelM, x) * (1.0 - smoothstep(2.7, 2.7 + pixelM, x));
      if (y > 0.0) glass *= 1.0 - bar(y - 1.1, 4.4, 0.75) * 0.7;
      c = mix(vec3(0.76, 0.78, 0.79), vec3(0.14, 0.17, 0.2), glass) * (x > 0.0 && x < 0.75 ? 0.5 : 1.0);
    }
    else c = ${is(PART.post)} ? vec3(0.6) : ${is(PART.red)} ? vec3(0.72, 0.2, 0.16) : vec3(0.22);
    if (n.y > 0.8) c *= vAt.y > eyeAt.y ? 0.72 : 1.0 - 0.28 * wet; ${'' /* 梁底、棚底背光，也淋不着 */}
    gl_FragColor = vec4(haze(lit(c, n)), 1.0);
  }`, { side: DoubleSide })

function fillBed(geometry: BufferGeometry, quads: readonly Quad[]): void {
  const count = quads.length * 4, position = new Float32Array(count * 3), normal = new Float32Array(count * 3), track = new Float32Array(count * 2), part = new Float32Array(count), index = new Uint32Array(quads.length * 6)
  quads.forEach((quad, i) => {
    quad.corners.forEach(({ x, y, z }, j) => { const k = i * 4 + j; position.set([x, y, z], k * 3); normal.set(quad.normal, k * 3); track.set(quad.at[j] ?? [0, 0], k * 2); part[k] = quad.part })
    const a = i * 4
    index.set([a, a + 1, a + 2, a, a + 2, a + 3], i * 6)
  })
  for (const [name, list, size] of [['position', position, 3], ['normal', normal, 3], ['track', track, 2], ['part', part, 1]] as const) geometry.setAttribute(name, new BufferAttribute(list, size))
  geometry.setIndex(new BufferAttribute(index, 1))
}

const INK = { red: PART.red, pale: PART.concrete, dark: PART.wire } as const, ROUND = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
/** 一只方块的四面和顶。底面看不见，不画 */
function facesOf({ x, y, z, wide, high, long, heading, ink }: Box): Quad[] {
  const sin = Math.sin(heading), cos = Math.cos(heading), part = ink ? INK[ink] : PART.post, at = [[0, 0], [0, 0], [0, 0], [0, 0]] as const
  const put = ([c, m]: readonly [number, number], up: number) => ({ x: x + (cos * c * wide + sin * m * long) / 2, y: y + up, z: z + (sin * c * wide - cos * m * long) / 2 }), [a, b, c, d] = ROUND
  return [
    ...ROUND.map((p, i): Quad => { const q = ROUND[(i + 1) % 4] ?? p, u = (p[0] + q[0]) / 2, v = (p[1] + q[1]) / 2; return { corners: [put(p, 0), put(q, 0), put(q, high), put(p, high)], normal: [cos * u + sin * v, 0, sin * u - cos * v], at, part } }),
    { corners: [put(a, high), put(b, high), put(c, high), put(d, high)], normal: [0, 1, 0], at, part },
  ]
}

export interface MainRailLayer {
  readonly mesh: Mesh
  /** 画出这一处四周的股道，每次只做一点，备好之前旧的先留着。数据没变、挪得不远就什么也不做 */
  /** isHurried：换了布局就这一帧画完，不分步 */
  show(plan: MainRailPlan, focus: Flat, isHurried?: boolean, pace?: Pace): void
  dispose(): void
}
/** 挪出这么远才重排 */
const MOVED_M = 90, WORK_MS = 1.5, DUE_MS = 1000
export function createMainRail(uniforms: CityUniforms): MainRailLayer {
  const mesh = new Mesh(new BufferGeometry(), bedMaterial(uniforms)), own = createPace()
  let last: { readonly plan: MainRailPlan; readonly focus: Flat; readonly sinceMs: number } | null = null, work: Generator<void, MainRailParts> | null = null
  // 顶点是城市坐标，外框不逐次算；东西都在镜头四周，不裁
  mesh.frustumCulled = false
  return {
    mesh,
    show(plan, focus, isHurried = false, pace = own) {
      const isWhole = isHurried && last?.plan !== plan
      // 排到一半又换了布局：手上这份先画出来，再排新的，不从头来
      if ((!work || isHurried) && (last?.plan !== plan || Math.hypot(last.focus.x - focus.x, last.focus.z - focus.z) >= MOVED_M)) {
        last = { plan, focus: { x: focus.x, z: focus.z }, sinceMs: performance.now() }
        work = mainRailSteps(plan, last.focus)
      }
      if (!work || !last) return
      const fromMs = performance.now(), mostMs = isWhole ? Infinity : pace.give(WORK_MS, DUE_MS, last.sinceMs)
      do {
        const step = work.next()
        if (!step.done) continue
        work = null
        const { quads, boxes } = step.value
        // 换数量要整份换掉，旧缓冲先还给显卡
        mesh.geometry.dispose()
        mesh.geometry = new BufferGeometry()
        fillBed(mesh.geometry, [...quads, ...boxes.flatMap(facesOf)])
        break
      } while (performance.now() - fromMs < mostMs)
      pace.took(fromMs)
    },
    dispose() { mesh.geometry.dispose(); mesh.material.dispose(); mesh.removeFromParent() },
  }
}
