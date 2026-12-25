import { BufferAttribute, BufferGeometry } from 'three'
import type { Rgb } from './city-geometry.ts'
import type { PropKind } from './city-street-fronts.ts'
import type { CarKind } from './city-street-plan.ts'

// 街上的小东西各是什么形状：车、灯、公交站、集装箱、龙门吊、大棚、田和泊船。都由几块面拼成，原创，没有标志。
// 车和船头朝 x，y 向上，z 朝行进方向的右手边。单位米；会按每份大小拉伸的是单位方块。

export type ShapeKind = PropKind | CarKind | 'barge'
/** 每块面怎么画：plain 照给的颜色，dye 用这一份自己的颜色，glow 自己发光、不看太阳，其余是带花纹的 */
export const FACE = { plain: 0, dye: 1, ribs: 2, tunnel: 3, rows: 4, windows: 5, glow: 6 } as const
type Face = (typeof FACE)[keyof typeof FACE]
type Vec = readonly [number, number, number]

const INK = { tyre: 0x3a3d3f, glass: 0x4d5e69, lamp: 0xf4f0e2, tail: 0xa8453a, under: 0x5b5c5a, steel: 0x8d9698, dark: 0x596268, roof: 0xdfe3e1, wood: 0xa08a6c, white: 0xe9e8e2, hull: 0x55606a, hatch: 0x98806a } as const
const rgbOf = (hex: number): Rgb => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255]

class Shape {
  private readonly position: number[] = []
  private readonly normal: number[] = []
  private readonly color: number[] = []
  private readonly face: number[] = []
  private readonly index: number[] = []
  /** 四角从正面看逆时针 */
  quad(corners: readonly [Vec, Vec, Vec, Vec], ink: number, face: Face = FACE.plain): this {
    const [a, b, , d] = corners, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const, size = Math.hypot(...n) || 1, first = this.position.length / 3
    for (const corner of corners) { this.position.push(...corner); this.normal.push(n[0] / size, n[1] / size, n[2] / size); this.color.push(...rgbOf(ink)); this.face.push(face) }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
    return this
  }
  /** 长方块。topIn 是顶面四边各收进多少，车窗才是斜的 */
  box([x0, x1]: readonly [number, number], [y0, y1]: readonly [number, number], [z0, z1]: readonly [number, number], ink: number, face: Face = FACE.plain, { front = 0, back = 0, side = 0 } = {}): this {
    const a: Vec = [x0, y0, z1], b: Vec = [x1, y0, z1], c: Vec = [x1, y0, z0], d: Vec = [x0, y0, z0], e: Vec = [x0 + back, y1, z1 - side], f: Vec = [x1 - front, y1, z1 - side], g: Vec = [x1 - front, y1, z0 + side], h: Vec = [x0 + back, y1, z0 + side]
    return this.quad([a, b, f, e], ink, face).quad([b, c, g, f], ink, face).quad([c, d, h, g], ink, face).quad([d, a, e, h], ink, face).quad([e, f, g, h], ink, face === FACE.windows ? FACE.dye : face)
  }
  /** 车底的暗部和轮子 */
  chassis(lengthM: number, wideM: number, wheels: readonly number[]): this {
    const x = lengthM / 2 + 0.12, z = wideM / 2 + 0.12
    this.quad([[-x, 0.02, z], [x, 0.02, z], [x, 0.02, -z], [-x, 0.02, -z]], INK.under)
    for (const at of wheels) this.box([at - 0.34, at + 0.34], [0.02, 0.66], [-wideM / 2 - 0.02, wideM / 2 + 0.02], INK.tyre)
    return this
  }
  /** 车头两盏灯、车尾两盏灯 */
  lights(lengthM: number, wideM: number, y: number): this {
    for (const z of [-wideM / 2 + 0.3, wideM / 2 - 0.3]) this.box([lengthM / 2 - 0.02, lengthM / 2 + 0.03], [y, y + 0.18], [z - 0.2, z + 0.2], INK.lamp).box([-lengthM / 2 - 0.03, -lengthM / 2 + 0.02], [y, y + 0.18], [z - 0.2, z + 0.2], INK.tail)
    return this
  }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    for (const [name, list, size] of [['position', this.position, 3], ['normal', this.normal, 3], ['color', this.color, 3], ['face', this.face, 1]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), size))
    return geometry.setIndex(this.index)
  }
}

const half = (wideM: number) => [-wideM / 2, wideM / 2] as const
const BUILD: Readonly<Record<ShapeKind, () => Shape>> = {
  car: () => new Shape().chassis(4.6, 1.8, [-1.35, 1.4]).box([-2.3, 2.3], [0.32, 0.86], half(1.8), INK.white, FACE.dye, { side: 0.06 }).box([-1.75, 1.05], [0.86, 1.42], half(1.66), INK.glass, FACE.plain, { front: 0.75, back: 0.55, side: 0.16 })
    .quad([[-1.18, 1.44, 0.66], [0.28, 1.44, 0.66], [0.28, 1.44, -0.66], [-1.18, 1.44, -0.66]], INK.white, FACE.dye).lights(4.6, 1.8, 0.55),
  van: () => new Shape().chassis(5.2, 1.9, [-1.6, 1.6]).box([-2.6, 2.6], [0.34, 1.05], half(1.9), INK.white, FACE.dye).box([-2.55, 1.9], [1.05, 1.95], half(1.86), INK.glass, FACE.plain, { front: 0.85, back: 0.12, side: 0.1 })
    .quad([[-2.4, 1.98, 0.8], [1.0, 1.98, 0.8], [1.0, 1.98, -0.8], [-2.4, 1.98, -0.8]], INK.white, FACE.dye).lights(5.2, 1.9, 0.62),
  bus: () => new Shape().chassis(10.5, 2.5, [-3.1, 3.3]).box([-5.25, 5.25], [0.34, 1.12], half(2.5), INK.white, FACE.dye).box([-5.25, 5.25], [1.12, 2.45], half(2.5), INK.glass, FACE.windows).box([-5.25, 5.25], [2.45, 2.95], half(2.5), INK.white, FACE.dye)
    .box([-3.6, -0.6], [2.95, 3.2], half(1.7), INK.roof).box([1.2, 3], [2.95, 3.1], half(1.5), INK.roof).lights(10.5, 2.5, 0.6),
  truck: () => new Shape().chassis(9.6, 2.45, [-3.4, -2.3, 3.2]).box([-4.8, 2.5], [1.0, 3.45], half(2.45), INK.white, FACE.ribs).box([2.75, 4.8], [0.55, 1.6], half(2.35), INK.white, FACE.plain).box([2.75, 4.8], [1.6, 2.6], half(2.3), INK.glass, FACE.plain, { front: 0.35, side: 0.08 })
    .quad([[2.75, 2.62, 1.05], [4.4, 2.62, 1.05], [4.4, 2.62, -1.05], [2.75, 2.62, -1.05]], INK.white).lights(9.6, 2.35, 0.75),
  lamp: () => new Shape().box(half(0.42), [0, 0.7], half(0.42), INK.dark, FACE.plain, { front: 0.1, back: 0.1, side: 0.1 }).box(half(0.17), [0.7, 8.6], half(0.17), INK.steel).box(half(0.12), [8.45, 8.62], [-2.7, 0.9], INK.steel).box(half(0.42), [8.36, 8.52], [-3.3, -2.1], INK.lamp, FACE.glow).box(half(0.34), [8.36, 8.5], [0.7, 1.4], INK.lamp, FACE.glow),
  busStop: () => new Shape().box(half(9), [2.5, 2.68], [-0.95, 0.75], INK.roof).box(half(8.6), [0.5, 2.3], [0.55, 0.65], INK.glass).box(half(5), [0.42, 0.52], [0, 0.42], INK.wood).box([-4.35, -4.15], [0, 2.5], [0.5, 0.7], INK.dark).box([4.15, 4.35], [0, 2.5], [0.5, 0.7], INK.dark).box([4.7, 4.82], [0, 2.9], half(0.1), INK.dark).box([4.36, 5.16], [2.1, 2.9], [-0.05, 0.05], INK.white, FACE.dye),
  // 单位方块：每份给出长、高、宽
  container: () => new Shape().box(half(1), [0, 1], half(1), INK.white, FACE.ribs),
  crop: () => new Shape().quad([[-0.5, 0.06, 0.5], [0.5, 0.06, 0.5], [0.5, 0.06, -0.5], [-0.5, 0.06, -0.5]], INK.wood).box(half(0.97), [0, 1], half(0.97), INK.white, FACE.rows),
  greenhouse: () => {
    const shape = new Shape(), arc = Array.from({ length: 7 }, (_, i) => { const a = i / 6 * Math.PI; return [-Math.cos(a) / 2, Math.sin(a) ** 0.8] as const })
    arc.forEach(([x, y], i) => {
      const [px, py] = arc[i - 1] ?? [0, 0]
      if (i === 0) return
      shape.quad([[px, py, 0.5], [x, y, 0.5], [x, y, -0.5], [px, py, -0.5]], INK.white, FACE.tunnel).quad([[px, 0, 0.5], [x, 0, 0.5], [x, y, 0.5], [px, py, 0.5]], INK.roof).quad([[x, 0, -0.5], [px, 0, -0.5], [px, py, -0.5], [x, y, -0.5]], INK.roof)
    })
    return shape
  },
  // 四条腿跨着箱堆，上面两根梁，梁下吊着小车
  crane: () => {
    const shape = new Shape()
    for (const x of [-0.46, 0.46]) for (const z of [-0.5, 0.5]) shape.box([x - 0.035, x + 0.035], [0, 0.9], [z - 0.03, z + 0.03], INK.white, FACE.dye)
    for (const x of [-0.46, 0.46]) shape.box([x - 0.05, x + 0.05], [0.88, 1], [-0.68, 0.68], INK.white, FACE.dye)
    for (const z of [-0.5, 0.5]) shape.box([-0.46, 0.46], [0.02, 0.07], [z - 0.03, z + 0.03], INK.dark).box([-0.46, 0.46], [0.8, 0.86], [z - 0.02, z + 0.02], INK.white, FACE.dye)
    return shape.box([-0.4, 0.4], [0.93, 1.06], [-0.12, 0.1], INK.dark).box([0.1, 0.36], [0.74, 0.87], [0.12, 0.24], INK.glass)
  },
  barge: () => new Shape().box([-27, 24], [0, 2.1], half(10), INK.hull, FACE.plain, { front: -2.5, side: -0.4 }).box([-15, 21], [2.1, 3.3], half(7.6), INK.hatch, FACE.dye, { side: 0.6 }).box([-26, -18], [2.1, 6.4], half(8), INK.white).box([-25.6, -18.4], [6.4, 8.8], half(6.4), INK.glass, FACE.plain, { front: 0.4 }).box([-26, -18], [8.8, 9.1], half(7), INK.white).box([22, 22.3], [2.1, 7], half(0.3), INK.steel),
}
export const shapeGeometry = (kind: ShapeKind): BufferGeometry => BUILD[kind]().build()

/** 一份东西自己的颜色。车多是白、银、灰、黑，没有任何公司的涂装 */
const DYES = {
  car: [0xe8e8e4, 0xe3e4e2, 0xb9bfc2, 0x5a6166, 0x34393d, 0x3e556f, 0x8d3f38, 0xc9c3b4], van: [0xe6e6e1, 0xbfc4c4, 0x7d8a8f], bus: [0x5f8f8a, 0xc98a4e, 0x6f8db0, 0xd8d5c8], truck: [0x7f9aa8, 0xb98a5a, 0x9aa08f, 0xc9c6bb],
  container: [0x9c4f3e, 0x3f6d86, 0x4d7a5e, 0xc08a3c, 0x7d868b, 0x7a4a55, 0xcfcac0], crane: [0xc99a3c, 0x5c87a0], greenhouse: [0xe6ebe8], crop: [0x8fa858, 0x6f9350, 0xa9b464, 0xd3bf57, 0xb59f74, 0x5f8a56], busStop: [0x4f8a8f, 0xb8743f], lamp: [0xffffff], barge: [0x8a6f57, 0x6f7f86, 0x9b5a45],
} as const satisfies Record<ShapeKind, readonly number[]>
export function dyeOf(kind: ShapeKind, tone: number): Rgb {
  const list: readonly number[] = DYES[kind]
  return rgbOf(list[Math.min(list.length - 1, Math.floor(tone * list.length))] ?? 0xffffff)
}
