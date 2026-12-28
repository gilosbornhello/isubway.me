import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three'
import type { CityMask } from '../line/shanghai-mask.ts'

// 城市用的几个基本形：贴地的带子、有厚度的桥面、面、单位盒子和海面贴图。只算顶点，不碰材质。坐标 x 东、y 上、z 南。

export interface Flat { readonly x: number; readonly z: number }
export interface Point extends Flat { readonly y: number; /** 不是 1435 mm 的轨道：钢轨中心离中线多远 */ readonly railAtM?: number; /** 正线高低有资料的城：和旁边的桥一高一低分开时，桥面顺着放开 */ readonly isEased?: true; /** 磁浮的导轨梁，没有桥面 */ readonly isBeam?: true }
export type Rgb = readonly [r: number, g: number, b: number]

/** 折线在每一点的横向，指向行进方向右侧；转角处按夹角放大，最多两倍，急弯才不会甩出尖角 */
function acrossOf(points: readonly Flat[]): [x: number, z: number][] {
  const sides = points.slice(1).map((b, i) => {
    const a = points[i] ?? b, length = Math.hypot(b.x - a.x, b.z - a.z) || 1
    return [-(b.z - a.z) / length, (b.x - a.x) / length] as const
  })
  return points.map((_, i) => {
    const before = sides[i - 1] ?? sides[i] ?? [0, 1], after = sides[i] ?? before
    const x = before[0] + after[0], z = before[1] + after[1], square = x * x + z * z
    if (square < 0.5) return [after[0], after[1]] // 几乎掉头，不斜接
    return [x * 2 / square, z * 2 / square]
  })
}

class Builder {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  readonly index: number[] = []
  add({ x, y, z }: Point, normal: Rgb, color: Rgb): number {
    this.normal.push(...normal)
    this.color.push(...color)
    return this.position.push(x, y, z) / 3 - 1
  }
  quad(a: number, b: number, c: number, d: number): void { this.index.push(a, b, c, a, c, d) }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    for (const name of ['position', 'normal', 'color'] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this[name]), 3))
    return geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
}

export interface Ribbon { readonly points: readonly (Flat & { readonly y?: number })[]; readonly halfM: number; readonly color: Rgb
  /** 往右挪几个线宽：几条线共用轨道时并排画 */
  readonly shift?: number
  /** 给着色器认是哪一条 */
  readonly tag?: number
}
/** 只存中线和横向，宽度由着色器给：近处按实际宽，远处不窄于规定的像素，细线才不闪 */
export function ribbonGeometry(ribbons: readonly Ribbon[]): BufferGeometry {
  const position: number[] = [], across: number[] = [], half: number[] = [], color: number[] = [], along: number[] = [], mark: number[] = [], index: number[] = []
  for (const { points, halfM, color: rgb, shift = 0, tag = 0 } of ribbons) {
    const sides = acrossOf(points)
    let m = 0
    points.forEach((p, i) => {
      const [sx, sz] = sides[i] ?? [0, 1], before = points[i - 1], first = position.length / 3
      if (before) m += Math.hypot(p.x - before.x, p.z - before.z)
      for (const side of [-1, 1]) {
        position.push(p.x, p.y ?? 0, p.z)
        across.push(sx * side, sz * side)
        half.push(halfM)
        along.push(m)
        mark.push(shift * side, tag) // across 已带左右号，乘回去才是同一侧
        color.push(...rgb)
      }
      if (i > 0) index.push(first - 2, first, first - 1, first - 1, first, first + 1)
    })
  }
  const geometry = new BufferGeometry(), set = (name: string, list: number[], size: number) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), size))
  set('position', position, 3); set('across', across, 2); set('halfM', half, 1); set('alongM', along, 1); set('mark', mark, 2); set('color', color, 3)
  return geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1))
}

export interface Area { readonly outer: readonly Flat[]; readonly holes?: readonly (readonly Flat[])[]; readonly color: Rgb; readonly y?: number }
export function areaGeometry(areas: readonly Area[]): BufferGeometry {
  const out = new Builder()
  for (const { outer, holes = [], color, y = 0 } of areas) {
    // 首尾重复的点会让三角化出错；外环和内环的绕向要相反
    const ring = (line: readonly Flat[], isHole: boolean) => {
      const points = line.map((p) => new Vector2(p.x, p.z)), first = points[0], last = points.at(-1)
      if (first && last && points.length > 1 && first.equals(last)) points.pop()
      return ShapeUtils.isClockWise(points) === isHole ? points : points.reverse()
    }
    const contour = ring(outer, false), inner = holes.map((hole) => ring(hole, true))
    const base = out.position.length / 3
    for (const { x, y: z } of [contour, ...inner].flat()) out.add({ x, y, z }, [0, 1, 0], color)
    // 平面坐标 y 朝南，逆时针在三维里朝下，翻过来
    for (const [a = 0, b = 0, c = 0] of ShapeUtils.triangulateShape(contour, inner)) out.index.push(base + a, base + c, base + b)
  }
  return out.build()
}

export interface Deck { readonly points: readonly Point[]; readonly halfM: number; readonly depthM: number; readonly color: Rgb; /** 每一点各自多厚，拱桥用 */ readonly depths?: readonly number[] }
/** 桥面：顶、两侧和底 */
/** isFromAbove：只从高处看，桥底一面不要 */
export function deckGeometry(decks: readonly Deck[], isFromAbove = false): BufferGeometry {
  const out = new Builder()
  for (const { points, halfM, depthM, color, depths } of decks) {
    const sides = acrossOf(points), side: Rgb = [color[0] * 0.92, color[1] * 0.92, color[2] * 0.92]
    let last: number[] | null = null
    points.forEach((p, i) => {
      const [sx, sz] = sides[i] ?? [0, 1], at = (k: number, y: number): Point => ({ x: p.x + sx * halfM * k, y, z: p.z + sz * halfM * k }), length = Math.hypot(sx, sz) || 1
      const right: Rgb = [sx / length, 0, sz / length], left: Rgb = [-sx / length, 0, -sz / length], low = p.y - (depths?.[i] ?? depthM)
      const row = [
        out.add(at(-1, p.y), [0, 1, 0], color), out.add(at(1, p.y), [0, 1, 0], color),
        out.add(at(1, p.y), right, side), out.add(at(1, low), right, side),
        out.add(at(0.7, low), [0, -1, 0], side), out.add(at(-0.7, low), [0, -1, 0], side),
        out.add(at(-1, low), left, side), out.add(at(-1, p.y), left, side),
      ]
      for (const k of isFromAbove ? [0, 2, 6] : [0, 2, 4, 6]) if (last) out.quad(last[k] ?? 0, row[k] ?? 0, row[k + 1] ?? 0, last[k + 1] ?? 0)
      last = row
    })
  }
  return out.build()
}

/** 相邻两点不远于 stepM；原来的点都留着 */
export function resample<T extends Flat>(line: readonly T[], stepM: number, between: (a: T, b: T, t: number) => T): T[] {
  return line.flatMap((b, i) => {
    const a = line[i - 1]
    if (!a) return [b]
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / stepM))
    return Array.from({ length: count }, (_, k) => (k + 1 === count ? b : between(a, b, (k + 1) / count)))
  })
}

/** 第 i 行第 j 列的格子合成一个数当键：全网几万处挨个查，拼成文字太慢。正负各容一百万格 */
export const cellKey = (i: number, j: number): number => (i + 2 ** 20) * 2 ** 21 + j + 2 ** 20

const RAMP_M = 170
/** 高架路：端点接着另一段的保持高度，没有接续的一头落到地面 */
export function rampedDecks(lines: readonly (readonly Flat[])[], heightM: number): Point[][] {
  const keyOf = (p: Flat | undefined) => (p ? `${p.x.toFixed(2)},${p.z.toFixed(2)}` : ''), ends = new Map<string, number>()
  for (const line of lines) for (const p of [line[0], line.at(-1)]) ends.set(keyOf(p), (ends.get(keyOf(p)) ?? 0) + 1)
  return lines.map((line) => {
    const fine = resample(line, 25, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }))
    const at = [0]
    fine.forEach((p, i) => { const q = fine[i - 1]; if (q) at.push((at[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z)) })
    const lengthM = at.at(-1) ?? 0, reachM = Math.min(RAMP_M, lengthM / 2)
    const isOpen = [line[0], line.at(-1)].map((p) => (ends.get(keyOf(p)) ?? 0) < 2 && reachM > 60) // 太短的一截多半是桥，不落地
    return fine.map(({ x, z }, i): Point => {
      const m = at[i] ?? 0, near = Math.min(isOpen[0] ? m / reachM : 1, isOpen[1] ? (lengthM - m) / reachM : 1), t = Math.max(0, Math.min(1, near))
      return { x, z, y: 0.4 + (heightM - 0.4) * t * t * (3 - 2 * t) }
    })
  })
}

/** 贴地的单位方块 */
export function quadGeometry(): BufferGeometry {
  const out = new Builder(), [a = 0, b = 0, c = 0, d = 0] = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]].map(([x = 0, z = 0]) => out.add({ x, y: 0, z }, [0, 1, 0], [1, 1, 1]))
  out.quad(a, b, c, d)
  return out.build()
}

/** 单位盒子：底面中心在原点，边长 1、高 1，不要底面。顶面分成前后两坡，roof 是 [是不是屋脊, 朝哪一坡]，着色器可以把屋脊抬起来 */
export function boxGeometry(): BufferGeometry {
  const out = new Builder(), white: Rgb = [1, 1, 1], roof: number[] = []
  const face = (normal: Rgb, corners: readonly Rgb[], slope = 0) => {
    const [a = 0, b = 0, c = 0, d = 0] = corners.map(([x, y, z]) => { roof.push(slope !== 0 && z === 0 ? 1 : 0, slope); return out.add({ x, y, z }, normal, white) })
    out.quad(a, b, c, d)
  }
  const h = 0.5
  face([0, 1, 0], [[-h, 1, h], [h, 1, h], [h, 1, 0], [-h, 1, 0]], 1)
  face([0, 1, 0], [[-h, 1, 0], [h, 1, 0], [h, 1, -h], [-h, 1, -h]], -1)
  // 山墙上的三角，平顶时缩成一条线
  for (const x of [h, -h]) {
    const [a = 0, b = 0, c = 0] = [-h * Math.sign(x), 0, h * Math.sign(x)].map((z) => { roof.push(z === 0 ? 1 : 0, 0); return out.add({ x, y: 1, z }, [Math.sign(x), 0, 0], white) })
    out.index.push(a, b, c)
  }
  face([0, 0, 1], [[-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]])
  face([0, 0, -1], [[h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h]])
  face([1, 0, 0], [[h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]])
  face([-1, 0, 0], [[-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h]])
  return out.build().setAttribute('roof', new BufferAttribute(new Float32Array(roof), 2))
}

/** 楼只画看得见的面：两个墙面、一头山墙，朝哪边由着色器照镜头（影子照太阳）转过去，见 city-building.ts 的 FACING */
export function facingBoxGeometry(): BufferGeometry {
  const out = new Builder(), white: Rgb = [1, 1, 1], roof: number[] = [], h = 0.5
  const put = (normal: Rgb, [x, y, z]: Rgb, ridge = 0, slope = 0) => { roof.push(ridge, slope); return out.add({ x, y, z }, normal, white) }
  const face = (normal: Rgb, corners: readonly Rgb[], slope = 0) => {
    const [a = 0, b = 0, c = 0, d = 0] = corners.map((at) => put(normal, at, slope !== 0 && at[2] === 0 ? 1 : 0, slope))
    out.quad(a, b, c, d)
  }
  face([0, 1, 0], [[-h, 1, h], [h, 1, h], [h, 1, 0], [-h, 1, 0]], 1)
  face([0, 1, 0], [[-h, 1, 0], [h, 1, 0], [h, 1, -h], [-h, 1, -h]], -1)
  const [a = 0, b = 0, c = 0] = [-h, 0, h].map((z) => put([1, 0, 0], [h, 1, z], z === 0 ? 1 : 0))
  out.index.push(a, b, c)
  face([0, 0, 1], [[-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]])
  face([1, 0, 0], [[h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]])
  return out.build().setAttribute('roof', new BufferAttribute(new Float32Array(roof), 2))
}
/** 小得只剩一种颜色的楼只要轮廓对：从斜上方看，方盒子的轮廓是六边形，四个三角形。写的是镜头在东南上方时的六个角 */
export const HULL_MARK = 2
export function hullGeometry(): BufferGeometry {
  const out = new Builder(), h = 0.5, corners: readonly Rgb[] = [[-h, 1, -h], [-h, 1, h], [-h, 0, h], [h, 0, h], [h, 0, -h], [h, 1, -h]]
  for (const [x, y, z] of corners) out.add({ x, y, z }, [0, 1, 0], [1, 1, 1])
  for (let i = 1; i < corners.length - 1; i++) out.index.push(0, i, i + 1)
  return out.build().setAttribute('roof', new BufferAttribute(Float32Array.from(corners.flatMap(() => [0, HULL_MARK])), 2))
}

export interface Extent { readonly westM: number; readonly eastM: number; readonly northM: number; readonly southM: number }
/** 海陆图，白的是水。每行直接填横条，不逐点判断 */
export function seaPixels(mask: Pick<CityMask, 'seaSpans'>, { westM, eastM, northM, southM }: Extent, size: number): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  const data = new Uint8Array(size * size), perM = size / (eastM - westM)
  for (let row = 0; row < size; row++) {
    for (const [from, to] of mask.seaSpans(northM + (row + 0.5) / size * (southM - northM), westM, eastM)) {
      data.fill(255, row * size + Math.max(0, Math.round((from - westM) * perM)), row * size + Math.min(size, Math.round((to - westM) * perM)))
    }
  }
  return { width: size, height: size, data }
}
