import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2, Vector3 } from 'three'
import type { Rgb } from './city-geometry.ts'

// 搭地标用的笔：柱体、转体、杆、任意外框的楼。坐标 x 东、y 上、z 南，单位 m。

export const STEEL: Rgb = [0.62, 0.71, 0.76], GLASS: Rgb = [0.5, 0.62, 0.69], STONE: Rgb = [0.8, 0.79, 0.75], WARM: Rgb = [0.72, 0.6, 0.47], ROSE: Rgb = [0.72, 0.42, 0.44], BRICK: Rgb = [0.66, 0.43, 0.36], SLATE: Rgb = [0.38, 0.42, 0.45], WHITE: Rgb = [0.9, 0.92, 0.92], GOLD: Rgb = [0.79, 0.65, 0.36]

export type Outline = readonly (readonly [x: number, z: number])[]
export interface Level { readonly y: number; readonly outline: Outline }

/** 坐标以当前地标的中心为原点；yaw 是由东向南转多少 */
export class Pen {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  readonly index: number[] = []
  x = 0
  z = 0
  yaw = 0
  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: Rgb): number {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    this.normal.push(nx * c - nz * s, ny, nx * s + nz * c)
    this.color.push(...color)
    return this.position.push(this.x + x * c - z * s, y, this.z + x * s + z * c) / 3 - 1
  }
  /** 换到另一个原点和朝向画，画完换回来 */
  within(x: number, z: number, yaw: number, draw: () => void): void {
    const old = [this.x, this.z, this.yaw] as const, c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    this.x += x * c - z * s; this.z += x * s + z * c; this.yaw += yaw
    draw()
    ;[this.x, this.z, this.yaw] = old
  }
  /** 几层轮廓连成的柱体，每个面平着受光；最上面封顶。各层点数相同，从上往下看顺时针 */
  loft(levels: readonly Level[], color: Rgb): void {
    levels.slice(1).forEach((top, i) => {
      const low = levels[i] ?? top
      top.outline.forEach((_, k) => {
        const n = (k + 1) % top.outline.length, a = low.outline[k] ?? [0, 0], b = low.outline[n] ?? [0, 0], c = top.outline[n] ?? [0, 0], d = top.outline[k] ?? [0, 0]
        const ux = b[0] - a[0], uz = b[1] - a[1], vx = d[0] - a[0], vy = top.y - low.y, vz = d[1] - a[1]
        // 竖边 × 横边，朝外
        let nx = vy * uz, ny = vz * ux - vx * uz, nz = -vy * ux
        const length = Math.hypot(nx, ny, nz) || 1
        nx /= length; ny /= length; nz /= length
        const outward = nx * (a[0] + b[0]) + nz * (a[1] + b[1]) < 0 ? -1 : 1
        const [p, q, r, s] = [[a, low.y], [b, low.y], [c, top.y], [d, top.y]].map(([at, y]) => { const [x, z] = at as readonly [number, number]; return this.vertex(x, y as number, z, nx * outward, ny * outward, nz * outward, color) })
        this.index.push(p ?? 0, q ?? 0, r ?? 0, p ?? 0, r ?? 0, s ?? 0)
      })
    })
    const roof = levels.at(-1)
    if (!roof) return
    const ring = roof.outline.map(([x, z]) => this.vertex(x, roof.y, z, 0, 1, 0, color))
    for (let k = 2; k < ring.length; k++) this.index.push(ring[0] ?? 0, ring[k - 1] ?? 0, ring[k] ?? 0)
  }
  box(x: number, z: number, wideM: number, deepM: number, fromM: number, toM: number, color: Rgb): void {
    // 朝外的判断以柱体自己的中心为准
    this.within(x, z, 0, () => this.loft([fromM, toM].map((y) => ({ y, outline: rectangle(wideM, deepM) })), color))
  }
  /** 绕竖轴转一圈，profile 从下往上写 [半径, 高度] */
  turn(profile: readonly (readonly [r: number, y: number])[], color: Rgb, segments = 20, x = 0, z = 0): void {
    const rows = profile.map(([r, y], i) => {
      const [r0, y0] = profile[i - 1] ?? [r, y], [r1, y1] = profile[i + 1] ?? [r, y], length = Math.hypot(y1 - y0, r1 - r0) || 1
      return Array.from({ length: segments + 1 }, (_, k) => {
        const angle = k / segments * 2 * Math.PI, c = Math.cos(angle), s = Math.sin(angle)
        return this.vertex(x + r * c, y, z + r * s, c * (y1 - y0) / length, -(r1 - r0) / length, s * (y1 - y0) / length, color)
      })
    })
    rows.slice(1).forEach((top, i) => {
      const low = rows[i] ?? top
      for (let k = 0; k < segments; k++) this.index.push(low[k] ?? 0, top[k] ?? 0, low[k + 1] ?? 0, low[k + 1] ?? 0, top[k] ?? 0, top[k + 1] ?? 0)
    })
  }
  ball(r: number, y: number, color: Rgb, x = 0, z = 0): void {
    this.turn(Array.from({ length: 11 }, (_, i) => { const a = (i / 10 - 0.5) * Math.PI; return [Math.max(0.01, r * Math.cos(a)), y + r * Math.sin(a)] as const }), color, 20, x, z)
  }
  /** 从一点到另一点的圆杆 */
  strut([ax, ay, az]: Rgb, [bx, by, bz]: Rgb, r: number, color: Rgb): void {
    const levels = [[ax, ay, az], [bx, by, bz]].map(([x = 0, y = 0, z = 0]) => ({ y, outline: polygon(8, r).map(([a, b]) => [a + x, b + z] as const) }))
    this.loft(levels, color)
  }
  /** away 是形体里面的一点，面朝外；不给就照顶点次序 */
  private face(corners: readonly Vector3[], color: Rgb, up?: 1, away?: Vector3): void {
    const [a, b, c] = corners
    if (!a || !b || !c) return
    const n = new Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize()
    if ((up && n.y < 0) || (away && a.clone().sub(away).dot(n) < 0)) n.negate()
    const first = corners.map((p) => this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, color))
    for (let k = 2; k < first.length; k++) this.index.push(first[0] ?? 0, first[k - 1] ?? 0, first[k] ?? 0)
  }
  /** 任意外框的楼，凹进去的也行。顶可以是平的，也可以每个角给一个高度 */
  prism(outline: Outline, fromM: number, top: number | ((x: number, z: number) => number), color: Rgb, roof: Rgb = color): void {
    const ring = outline.map(([x, z]) => new Vector2(x, z)), first = ring[0], last = ring.at(-1)
    if (first && last && ring.length > 1 && first.distanceTo(last) < 0.05) ring.pop()
    if (ShapeUtils.isClockWise(ring)) ring.reverse()
    const topAt = (p: Vector2) => (typeof top === 'number' ? top : top(p.x, p.y)), high = ring.map((p) => new Vector3(p.x, topAt(p), p.y)), low = ring.map((p) => new Vector3(p.x, fromM, p.y))
    ring.forEach((_, i) => {
      const n = (i + 1) % ring.length, corners = [low[n], low[i], high[i], high[n]].flatMap((p) => p ?? [])
      this.face(corners, color)
    })
    for (const triangle of ShapeUtils.triangulateShape(ring, [])) this.face(triangle.flatMap((k) => high[k] ?? []), roof, 1)
  }
  /** 两圈点数相同的线之间拉一张面：屋盖、看台、风帆 */
  band(a: readonly Vector3[], b: readonly Vector3[], color: Rgb, isClosed = true, up?: 1, away?: Vector3): void {
    a.forEach((p, i) => {
      const n = isClosed ? (i + 1) % a.length : i + 1, corners = [p, a[n], b[n], b[i]].flatMap((v) => v ?? [])
      if (corners.length === 4) this.face(corners, color, up, away)
    })
  }
  /** 方杆。平放、斜放、竖放都行 */
  bar(from: Rgb, to: Rgb, thickM: number, color: Rgb, highM = thickM): void {
    const a = new Vector3(...from), b = new Vector3(...to), along = b.clone().sub(a).normalize()
    const side = Math.abs(along.y) > 0.98 ? new Vector3(1, 0, 0) : new Vector3(-along.z, 0, along.x).normalize(), up = new Vector3().crossVectors(side, along).normalize()
    const ends = [a, b].map((end) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p = 0, q = 0]) => end.clone().addScaledVector(side, p * thickM / 2).addScaledVector(up, q * highM / 2)))
    const [near = [], far = []] = ends, middle = a.clone().add(b).multiplyScalar(0.5)
    near.forEach((p, i) => { const n = (i + 1) % 4; this.face([p, near[n], far[n], far[i]].flatMap((v) => v ?? []), color, undefined, middle) })
    this.face(near, color, undefined, middle); this.face(far, color, undefined, middle)
  }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    for (const name of ['position', 'normal', 'color'] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this[name]), 3))
    return geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
}

export const rectangle = (wideM: number, deepM: number): Outline => [[-wideM / 2, -deepM / 2], [wideM / 2, -deepM / 2], [wideM / 2, deepM / 2], [-wideM / 2, deepM / 2]]
export const polygon = (sides: number, r: number, turnRad = 0): Outline => Array.from({ length: sides }, (_, i) => [r * Math.cos(turnRad + i / sides * 2 * Math.PI), r * Math.sin(turnRad + i / sides * 2 * Math.PI)])
export const steps = (count: number) => Array.from({ length: count + 1 }, (_, i) => i / count)
