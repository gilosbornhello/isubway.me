import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2, Vector3 } from 'three'
import type { Rgb } from './city-geometry.ts'

// 搭地标用的笔：柱体、转体、杆、任意外框的楼。坐标 x 东、y 上、z 南，单位 m。

export const STEEL: Rgb = [0.62, 0.71, 0.76], GLASS: Rgb = [0.5, 0.62, 0.69], STONE: Rgb = [0.8, 0.79, 0.75], WARM: Rgb = [0.72, 0.6, 0.47], ROSE: Rgb = [0.72, 0.42, 0.44], BRICK: Rgb = [0.66, 0.43, 0.36], SLATE: Rgb = [0.38, 0.42, 0.45], WHITE: Rgb = [0.9, 0.92, 0.92], GOLD: Rgb = [0.79, 0.65, 0.36]

export type Outline = readonly (readonly [x: number, z: number])[]
/** 面怎么画，见 sight-skin.ts。u、v 是一格多宽、多高，m；seed 不同的楼灯亮得不一样 */
export interface Skin { readonly kind: number; readonly u: number; readonly v: number; readonly seed?: number; /** 从多高起排第一层 */ readonly from?: number }
export const BARE: Skin = { kind: 0, u: 4, v: 4 }
/** 膜和金属屋面：格子贴着每块面的边排，不按高度排 */
export const FITTED_KIND = 3
export interface Level { readonly y: number; readonly outline: Outline }

/** 转轴上收到这么细就算一点 */
const TIP_M = 0.1

/** 坐标以当前地标的中心为原点；yaw 是由东向南转多少 */
export class Pen {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  readonly index: number[] = []
  /** 高空简版：只有它才画的三角形，和它不画的那几段 index */
  private readonly plain: number[] = []
  private readonly fine: (readonly [from: number, to: number])[] = []
  /** 每个顶点在第几格（u、v），一格实际多大 */
  readonly place: number[] = []
  readonly kind: number[] = []
  skin: Skin = BARE
  /** 没有指定怎么画时，按颜色挑：玻璃色的画幕墙，石头色的开窗 */
  dress: ReadonlyMap<Rgb, Skin> | null = null
  /** 0 至 1，一处一个数，亮灯的样子才不一样 */
  seed = 0
  /** 每一笔从第几个顶点起，用来一笔一笔投影子。山坡一类不投的记成 -1 - 起点 */
  readonly strokes: number[] = []
  isCasting = true
  x = 0
  z = 0
  /** 立在山上的，从多高画起 */
  baseM = 0
  yaw = 0
  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: Rgb, u = x / this.skin.u, v = z / this.skin.v, wideM = this.skin.u): number {
    this.place.push(u, v, wideM, this.skin.v)
    this.kind.push(this.skin.kind + ((this.skin.seed ?? 0) + this.seed) % 1 * 0.98)
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    this.normal.push(nx * c - nz * s, ny, nx * s + nz * c)
    this.color.push(...color)
    return this.position.push(this.x + x * c - z * s, y + this.baseM, this.z + x * s + z * c) / 3 - 1
  }
  /** 换一种面画，画完换回来 */
  clad(skin: Skin, draw: () => void): void {
    const old = this.skin
    this.skin = skin
    draw()
    this.skin = old
  }
  /** 记下新的一笔；要换面画的，换好了再画，返回真 */
  private isDressed(color: Rgb, draw: () => void): boolean {
    const own = this.skin === BARE ? this.dress?.get(color) : undefined
    if (own) this.clad(own, draw)
    else this.strokes.push(this.isCasting ? this.position.length / 3 : -1 - this.position.length / 3)
    return own !== undefined
  }
  /** 同一样东西画两份：近看一份，几公里高处看一份省的。省的不投影子，也不进 index */
  twice(near: () => void, high: () => void): void {
    const from = this.index.length, wasCasting = this.isCasting
    near()
    const to = this.index.length
    this.fine.push([from, to])
    this.isCasting = false
    high()
    this.isCasting = wasCasting
    for (const vertex of this.index.splice(to)) this.plain.push(vertex)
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
    if (this.isDressed(color, () => { this.loft(levels, color) })) return
    // 边短的是弧面，窗格绕着一圈连续排；边长的每面各排整数格
    const first = levels[0]?.outline ?? [], sides = first.map(([x, z], k) => { const [p, q] = first[(k + 1) % first.length] ?? [x, z]; return Math.hypot(p - x, q - z) }), round = sides.reduce((a, b) => a + b, 0), isRound = first.length > 8
    const cells = Math.max(1, Math.round(round / this.skin.u)), starts: number[] = []
    let runM = 0
    for (const side of sides) { starts.push(runM / (round || 1) * cells); runM += side }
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
        const own = Math.max(1, Math.round((sides[k] ?? 0) / this.skin.u)), from = isRound ? starts[k] ?? 0 : 0, to = isRound ? starts[k + 1] ?? cells : own, wideM = (sides[k] ?? 0) / Math.max(to - from, 1e-3) || this.skin.u
        const [p, q, r, s] = ([[a, low.y, from], [b, low.y, to], [c, top.y, to], [d, top.y, from]] as const).map(([[x, z], y, u]) => this.vertex(x, y, z, nx * outward, ny * outward, nz * outward, color, u, (y - (this.skin.from ?? 0)) / this.skin.v, wideM))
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
    if (this.isDressed(color, () => { this.turn(profile, color, segments, x, z) })) return
    const around = Math.max(1, Math.round(2 * Math.PI * Math.max(...profile.map(([r]) => r)) / this.skin.u))
    let alongM = 0
    const rows = profile.map(([r, y], i) => {
      const before = profile[i - 1]
      if (before) alongM += Math.hypot(r - before[0], y - before[1])
      const v = (this.skin.kind === FITTED_KIND ? alongM : y) / this.skin.v
      const [r0, y0] = profile[i - 1] ?? [r, y], [r1, y1] = profile[i + 1] ?? [r, y], length = Math.hypot(y1 - y0, r1 - r0) || 1
      return Array.from({ length: segments + 1 }, (_, k) => {
        const angle = k / segments * 2 * Math.PI, c = Math.cos(angle), s = Math.sin(angle)
        return this.vertex(x + r * c, y, z + r * s, c * (y1 - y0) / length, -(r1 - r0) / length, s * (y1 - y0) / length, color, k / segments * around, v)
      })
    })
    rows.slice(1).forEach((top, i) => {
      const low = rows[i] ?? top
      // 收成一点的那头，挨着它的一半三角形没有面积，不要
      const [isPoint, isTip] = [i, i + 1].map((at) => (profile[at]?.[0] ?? 0) <= TIP_M)
      for (let k = 0; k < segments; k++) {
        if (!isPoint) this.index.push(low[k] ?? 0, top[k] ?? 0, low[k + 1] ?? 0)
        if (!isTip) this.index.push(low[k + 1] ?? 0, top[k] ?? 0, top[k + 1] ?? 0)
      }
    })
  }
  ball(r: number, y: number, color: Rgb, x = 0, z = 0): void {
    // 球小就分得粗些，圆不圆看不出来
    const rows = r < 9 ? 6 : r < 20 ? 8 : 10
    this.turn(Array.from({ length: rows + 1 }, (_, i) => { const a = (i / rows - 0.5) * Math.PI; return [Math.max(0.01, r * Math.cos(a)), y + r * Math.sin(a)] as const }), color, rows * 2, x, z)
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
    const { kind, u: cellU, v: cellV } = this.skin, long = Math.hypot(n.x, n.z)
    let place = (p: Vector3, _: number): readonly [number, number, number] => [p.x / cellU, p.z / cellV, cellU]
    if (kind === FITTED_KIND && corners.length === 4) {
      const last = corners[3] ?? a, nu = Math.max(1, Math.round(a.distanceTo(b) / cellU)), nv = Math.max(1, Math.round(a.distanceTo(last) / cellV))
      place = (_, i) => [i === 1 || i === 2 ? nu : 0, i > 1 ? nv : 0, a.distanceTo(b) / nu]
    } else if (long > 0.42) {
      const along = (p: Vector3) => (p.x * n.z - p.z * n.x) / long, spots = corners.map(along), from = Math.min(...spots), wideM = Math.max(...spots) - from, cells = Math.max(1, Math.round(wideM / cellU))
      place = (p) => [(along(p) - from) / wideM * cells, (p.y - (this.skin.from ?? 0)) / cellV, wideM / cells]
    }
    const first = corners.map((p, i) => this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, color, ...place(p, i) as [number, number, number]))
    for (let k = 2; k < first.length; k++) this.index.push(first[0] ?? 0, first[k - 1] ?? 0, first[k] ?? 0)
  }
  /** 任意外框的楼，凹进去的也行。顶可以是平的，也可以每个角给一个高度 */
  prism(outline: Outline, fromM: number, top: number | ((x: number, z: number) => number), color: Rgb, roof: Rgb = color): void {
    if (this.isDressed(color, () => { this.prism(outline, fromM, top, color, roof) })) return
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
  /** 一圈点盖成顶面，斜着、凹着都行 */
  lid(ring: readonly Vector3[], color: Rgb): void {
    if (this.isDressed(color, () => { this.lid(ring, color) })) return
    for (const triangle of ShapeUtils.triangulateShape(ring.map(({ x, z }) => new Vector2(x, z)), [])) this.face(triangle.flatMap((k) => ring[k] ?? []), color, 1)
  }
  /** 两圈点数相同的线之间拉一张面：屋盖、看台、风帆 */
  band(a: readonly Vector3[], b: readonly Vector3[], color: Rgb, isClosed = true, up?: 1, away?: Vector3): void {
    if (this.isDressed(color, () => { this.band(a, b, color, isClosed, up, away) })) return
    a.forEach((p, i) => {
      const n = isClosed ? (i + 1) % a.length : i + 1, corners = [p, a[n], b[n], b[i]].flatMap((v) => v ?? [])
      if (corners.length === 4) this.face(corners, color, up, away)
    })
  }
  /** 方杆。平放、斜放、竖放都行 */
  bar(from: Rgb, to: Rgb, thickM: number, color: Rgb, highM = thickM, hasEnds = true): void {
    const a = new Vector3(...from), b = new Vector3(...to), along = b.clone().sub(a).normalize()
    const side = Math.abs(along.y) > 0.98 ? new Vector3(1, 0, 0) : new Vector3(-along.z, 0, along.x).normalize(), up = new Vector3().crossVectors(side, along).normalize()
    const ends = [a, b].map((end) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p = 0, q = 0]) => end.clone().addScaledVector(side, p * thickM / 2).addScaledVector(up, q * highM / 2)))
    const [near = [], far = []] = ends, middle = a.clone().add(b).multiplyScalar(0.5)
    near.forEach((p, i) => { const n = (i + 1) % 4; this.face([p, near[n], far[n], far[i]].flatMap((v) => v ?? []), color, undefined, middle) })
    if (hasEnds) { this.face(near, color, undefined, middle); this.face(far, color, undefined, middle) }
  }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    for (const name of ['position', 'normal', 'color'] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this[name]), 3))
    geometry.setAttribute('place', new BufferAttribute(new Float32Array(this.place), 4)).setAttribute('kind', new BufferAttribute(new Float32Array(this.kind), 1))
    return geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
  /** 高空用的一份：顶点和 build 出来的共用，只有索引不同 */
  buildHigh(near: BufferGeometry): BufferGeometry {
    const geometry = new BufferGeometry(), kept: number[] = []
    let from = 0
    for (const [start, end] of [...this.fine, [this.index.length, 0] as const]) {
      for (let i = from; i < start; i++) kept.push(this.index[i] ?? 0)
      from = end
    }
    for (const [name, attribute] of Object.entries(near.attributes)) geometry.setAttribute(name, attribute)
    return geometry.setIndex(new BufferAttribute(new Uint32Array([...kept, ...this.plain]), 1))
  }
}

export const rectangle = (wideM: number, deepM: number): Outline => [[-wideM / 2, -deepM / 2], [wideM / 2, -deepM / 2], [wideM / 2, deepM / 2], [-wideM / 2, deepM / 2]]
export const polygon = (sides: number, r: number, turnRad = 0): Outline => Array.from({ length: sides }, (_, i) => [r * Math.cos(turnRad + i / sides * 2 * Math.PI), r * Math.sin(turnRad + i / sides * 2 * Math.PI)])
export const steps = (count: number) => Array.from({ length: count + 1 }, (_, i) => i / count)
