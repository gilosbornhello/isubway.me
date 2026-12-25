import type { BufferGeometry } from 'three'
import type { Landmark } from '../line/shanghai-schema.ts'
import { BRICK, GLASS, GOLD, Pen, polygon, rectangle, ROSE, SLATE, STEEL, steps, STONE, WARM, WHITE, type Outline } from './city-landmarks-pen.ts'

// 地标的轮廓。位置和五处高度来自资料；外形全部是照常见印象搭的示意形体，没有高度资料的，高度也是示意。
// 不用外来模型。坐标 x 东、y 上、z 南，单位 m。

export interface LandmarkPlace { readonly id: string; readonly name: string; readonly x: number; readonly z: number; readonly topM: number; readonly isHeightKnown: boolean }

/** 没有高度资料时用的示意高度，m */
const SKETCH_TOP_M: Readonly<Record<string, number>> = {
  'grand-gateway': 225, 'metro-city': 48, 'shanghai-stadium': 62, 'shanghai-indoor-stadium': 33, 'jingan-temple': 42, 'exhibition-center': 104,
  'symphony-hall': 18, 'grand-theatre': 40, 'shanghai-museum': 29, 'science-museum': 38, 'astronomy-museum': 23, 'shanghai-centre': 165, 'railway-station': 26, 'south-railway-station': 42,
  'hongqiao-railway-station': 40, 'hongqiao-airport': 30, 'pudong-airport': 40,
}

type Draw = (pen: Pen, topM: number) => void
const DRAWINGS: Readonly<Record<string, Draw>> = {
  'shanghai-tower'(pen, topM) {
    // 圆角三角形，一路收小、转过 120°，顶上斜切
    const outline = (t: number): Outline => Array.from({ length: 18 }, (_, i) => {
      const angle = i / 18 * 2 * Math.PI, r = (41 * (1 - 0.46 * t)) * (1 + 0.13 * Math.cos(3 * angle)), turned = angle + t * 2.1
      return [r * Math.cos(turned), r * Math.sin(turned)]
    })
    pen.loft(steps(22).map((t) => ({ y: topM * 0.965 * t, outline: outline(t) })), STEEL)
    pen.loft([{ y: topM * 0.93, outline: polygon(10, 14) }, { y: topM, outline: polygon(10, 5) }], WHITE)
    pen.box(0, 0, 118, 92, 0, 26, GLASS)
  },
  swfc(pen, topM) {
    // 方柱往上收成一道边，近顶处有梯形的洞
    const outline = (t: number): Outline => { const deep = 58 * (1 - 0.86 * t ** 1.5), wide = 58 * (1 - 0.1 * t); return rectangle(wide, deep) }
    pen.loft(steps(9).map((i) => i * 0.89).map((t) => ({ y: topM * t, outline: outline(t) })), GLASS)
    for (const side of [-1, 1]) pen.box(side * 21.5, 0, 9, 9.6, topM * 0.89, topM * 0.975, GLASS)
    pen.box(0, 0, 52, 8.4, topM * 0.972, topM, GLASS)
    pen.box(0, 0, 96, 84, 0, 20, STEEL)
  },
  'jin-mao'(pen, topM) {
    // 一节一节往里收，越往上节越短，最后是尖
    let y = 0
    const bodyM = topM * 0.88, sections = 13, unit = bodyM / steps(sections - 1).reduce((sum, t) => sum + 1.7 - t, 0)
    steps(sections - 1).forEach((t) => {
      const next = y + unit * (1.7 - t), r = 34 - 17 * t ** 1.6
      pen.loft([{ y, outline: polygon(8, r, Math.PI / 8) }, { y: next - 1.6, outline: polygon(8, r * 1.02, Math.PI / 8) }, { y: next, outline: polygon(8, r * 1.09, Math.PI / 8) }], STONE)
      y = next
    })
    pen.loft([{ y, outline: polygon(8, 12) }, { y: topM * 0.94, outline: polygon(8, 5) }, { y: topM, outline: polygon(8, 0.6) }], STEEL)
  },
  'oriental-pearl'(pen, topM) {
    const k = topM / 468
    // 三根斜撑、三根主柱、上下两个大球、中间五个小球、太空舱和天线
    for (const i of [0, 1, 2]) {
      const a = i / 3 * 2 * Math.PI + 0.5, c = Math.cos(a), s = Math.sin(a)
      pen.strut([c * 60, 0, s * 60], [c * 9, 96 * k, s * 9], 3.6, WHITE)
      pen.strut([c * 11, 0, s * 11], [c * 10, 285 * k, s * 10], 4.5, WHITE)
      for (const y of [142, 164, 186, 208, 230]) if (i === 0) pen.ball(6.4, y * k, ROSE)
      pen.ball(7.5, 9, ROSE, c * 60, s * 60)
    }
    pen.turn([[34, 0], [34, 7], [28, 12]], WHITE, 28)
    pen.ball(25, 93 * k, ROSE)
    pen.ball(22.5, 272 * k, ROSE)
    pen.turn([[5.5, 285 * k], [5, 334 * k]], WHITE, 10)
    pen.ball(8, 342 * k, ROSE)
    pen.turn([[3.6, 348 * k], [2.4, 400 * k], [1.4, 430 * k], [0.4, topM]], WHITE, 8)
  },
  'xujiahui-cathedral'(pen, topM) {
    // 中殿东西向，西端一对尖塔
    pen.box(10, 0, 62, 17, 0, 18, BRICK)
    pen.loft([{ y: 18, outline: rectangle(62, 18).map(([x, z]) => [x + 10, z] as const) }, { y: 27, outline: rectangle(62, 0.6).map(([x, z]) => [x + 10, z] as const) }], SLATE)
    pen.box(18, 0, 14, 34, 0, 17, BRICK)
    for (const z of [-9.5, 9.5]) {
      pen.box(-25, z, 8.6, 8.6, 0, topM * 0.55, BRICK)
      const spire = (r: number) => polygon(8, r, Math.PI / 8).map(([a, b]) => [a - 25, b + z] as const)
      pen.loft([{ y: topM * 0.55, outline: spire(4.5) }, { y: topM, outline: spire(0.2) }], SLATE)
    }
  },
  'grand-gateway'(pen, topM) {
    pen.box(0, 18, 150, 96, 0, 32, STONE)
    for (const x of [-34, 34]) {
      pen.loft([{ y: 0, outline: polygon(12, 20).map(([a, b]) => [a + x, b] as const) }, { y: topM * 0.9, outline: polygon(12, 19).map(([a, b]) => [a + x, b] as const) }, { y: topM, outline: polygon(12, 9).map(([a, b]) => [a + x, b] as const) }], GLASS)
    }
  },
  'metro-city'(pen, topM) {
    pen.box(16, 0, 62, 54, 0, 34, STONE)
    pen.ball(topM / 2 - 2, topM / 2 + 1, GLASS, -22, 0)
  },
  'shanghai-stadium'(pen, topM) {
    // 马鞍形屋顶：东西高、南北低，中间露天
    const ring = (r: number, lift: (a: number) => number, thickM: number) => {
      const count = 40
      for (let i = 0; i < count; i++) {
        const [a, b] = [i, i + 1].map((k) => k / count * 2 * Math.PI) as [number, number]
        const at = (angle: number, radius: number) => [radius * Math.cos(angle), radius * Math.sin(angle) * 0.92] as const
        const outline: Outline = [at(a, r), at(b, r), at(b, r + thickM), at(a, r + thickM)], top = lift((a + b) / 2)
        const mx = (outline[0]?.[0] ?? 0) / 2 + (outline[2]?.[0] ?? 0) / 2, mz = (outline[0]?.[1] ?? 0) / 2 + (outline[2]?.[1] ?? 0) / 2
        const { x, z } = pen
        pen.x += mx; pen.z += mz
        const own = outline.map(([px, pz]) => [px - mx, pz - mz] as const)
        pen.loft([{ y: Math.max(0, top - (r < 100 ? 5 : top)), outline: own }, { y: top, outline: own }], r < 100 ? WHITE : STONE)
        pen.x = x; pen.z = z
      }
    }
    ring(108, () => 24, 22)
    ring(78, (a) => topM * (0.72 + 0.28 * Math.cos(a) ** 2), 48)
  },
  'shanghai-indoor-stadium'(pen, topM) { pen.turn([[52, 0], [52, topM * 0.55], [60, topM * 0.68], [58, topM * 0.8], [30, topM * 0.97], [0.1, topM]], WHITE, 36) },
  'jingan-temple'(pen, topM) {
    const roof = (x: number, z: number, wide: number, deep: number, y: number, high: number) => pen.loft([{ y, outline: rectangle(wide * 1.25, deep * 1.25) }, { y: y + high * 0.35, outline: rectangle(wide * 0.8, deep * 0.8) }, { y: y + high, outline: rectangle(wide * 0.6, 0.6) }].map((l) => ({ ...l, outline: l.outline.map(([a, b]) => [a + x, b + z] as const) })), GOLD)
    pen.box(0, 0, 60, 74, 0, 8, STONE)
    for (const z of [-22, 8]) { pen.box(0, z, 34, 18, 8, 19, WARM); roof(0, z, 34, 18, 19, 10) }
    pen.box(-20, 28, 11, 11, 8, topM * 0.72, WARM); roof(-20, 28, 11, 11, topM * 0.72, topM * 0.28)
  },
  'exhibition-center'(pen, topM) {
    pen.box(0, 0, 150, 34, 0, 20, STONE); pen.box(-62, 34, 26, 76, 0, 16, STONE); pen.box(62, 34, 26, 76, 0, 16, STONE)
    pen.box(0, 0, 30, 30, 20, 40, STONE); pen.box(0, 0, 18, 18, 40, 58, STONE)
    pen.loft([{ y: 58, outline: polygon(8, 8) }, { y: topM * 0.7, outline: polygon(8, 4) }, { y: topM, outline: polygon(8, 0.2) }], GOLD)
  },
  'grand-theatre'(pen, topM) {
    pen.box(0, 0, 88, 72, 0, 26, GLASS)
    pen.loft([[28, 104, 88], [32, 116, 60], [topM, 122, 26]].map(([y = 0, w = 0, d = 0]) => ({ y, outline: rectangle(w, d) })), WHITE)
  },
  'shanghai-museum'(pen, topM) { pen.box(0, 0, 86, 86, 0, topM * 0.55, WARM); pen.turn([[40, topM * 0.55], [41, topM * 0.9], [36, topM], [0.1, topM]], WARM, 36) },
  'science-museum'(pen, topM) {
    const arc = (r: number, half: number) => Array.from({ length: 13 }, (_, i) => (i / 12 - 0.5) * 2 * half).map((a) => [r * Math.sin(a), 70 - r * Math.cos(a)] as const)
    arc(120, 0.9).slice(1).forEach(([x, z], i) => { pen.box(x, z, 24, 34, 0, topM * (0.4 + i / 20), GLASS) })
    pen.ball(17, 17, STEEL, 0, -40)
  },
  'astronomy-museum'(pen, topM) { pen.turn([[62, 0], [58, 9], [40, 16], [0.1, 18]], WHITE, 36); pen.ball(topM / 2, topM / 2, STEEL, 30, 14) },
  'shanghai-centre'(pen, topM) { pen.box(0, 10, 100, 60, 0, 28, STONE); pen.box(0, -8, 34, 30, 0, topM, STONE); for (const x of [-42, 42]) pen.box(x, 0, 24, 30, 0, topM * 0.68, STONE) },
  'south-railway-station'(pen, topM) { pen.turn([[118, 0], [118, 14], [138, 19], [132, 23], [60, topM * 0.88], [0.1, topM]], WHITE, 48) },
  'hongqiao-railway-station'(pen, topM) { pen.box(0, 0, 190, 330, 0, topM * 0.6, STONE); pen.box(0, 0, 130, 240, topM * 0.6, topM, GLASS) },
  'hongqiao-airport'(pen, topM) { pen.box(0, 0, 90, 320, 0, topM * 0.7, STONE); pen.box(0, 0, 60, 180, topM * 0.7, topM, GLASS) },
  'pudong-airport'(pen, topM) {
    // 两座航站楼，屋面像翅膀
    for (const side of [-1, 1]) {
      const at = (y: number, west: number, east: number) => ({ y, outline: ([[west, -190], [east, -190], [east, 190], [west, 190]] as const).map(([a, b]) => [a * side, b] as const) })
      const { x } = pen
      pen.x += side * 210
      pen.loft([at(0, -45, 45), at(topM * 0.55, -52, 52), at(topM, -14, 8)], WHITE)
      pen.x = x
    }
  },
}
const plain: Draw = (pen, topM) => { pen.box(0, 0, 84, 56, 0, topM * 0.72, STONE); pen.box(0, 0, 60, 38, topM * 0.72, topM, GLASS) }

/** more 接着用同一支笔画别的地标，并进同一个形体，不多一次绘制 */
export function buildLandmarks(landmarks: readonly Landmark[], more?: (pen: Pen) => readonly LandmarkPlace[]): { geometry: BufferGeometry; places: LandmarkPlace[] } {
  const pen = new Pen()
  const places = landmarks.flatMap(({ id, name, at, heightM }): LandmarkPlace[] => {
    if (!at) return []
    pen.x = at[0] / 100
    pen.z = -at[1] / 100
    const place = { x: pen.x, z: pen.z }, topM = heightM.value ?? SKETCH_TOP_M[id] ?? 24
    ;(DRAWINGS[id] ?? plain)(pen, topM)
    return [{ id, name: name.zh, ...place, topM, isHeightKnown: heightM.value !== null }]
  })
  pen.x = pen.z = 0
  if (more) places.push(...more(pen))
  return { geometry: pen.build(), places }
}
