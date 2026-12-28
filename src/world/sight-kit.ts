import { Vector3 } from 'three'
import type { Rgb } from './city-geometry.ts'
import { polygon, rectangle, type Outline, type Pen } from './city-landmarks-pen.ts'
import type { Parts } from './sight-parts.ts'
import { KIND } from './sight-skin.ts'

// 照资料搭地标。每座楼怎么搭写在 data/<城市>/sight-shapes.json，这里只认下面几种通用构件，不认哪座楼。
// 坐标是那块外框自己的：x 沿宽、z 沿深、y 离地，单位 m。

/** [面的种类, 一格多宽, 一格多高, 从多高起排] */
type Cover = readonly [kind: keyof typeof KIND, u: number, v: number, from?: number]
interface Common {
  readonly at?: readonly [x: number, z: number]
  /** 由东向南转几度 */ readonly turn?: number
  /** 一共几份，每份再挪多少、转几度。x、z 是挪 */ readonly rep?: { readonly n: number; readonly x?: number; readonly z?: number; readonly turn?: number }
  readonly color?: string; readonly skin?: Cover
  /** 走到这么近才摆的小件，m。只有 box、post、bar 可以 */ readonly near?: number
  /** 小件夜里自己亮多少 */ readonly lamp?: number
  /** 几公里高处看不出来，那时不画 */ readonly fine?: true
}
/** own 是地图上的外框；其余是方、圆（椭圆，p 越大越方）、一圈点 */
type Plan = 'own' | { readonly rect: readonly [number, number] } | { readonly oval: readonly [a: number, b: number, sides: number, p?: number] } | { readonly ring: Outline }
/** [高度, x 放大几倍, z 放大几倍, 拧几度, 往 x 挪, 往 z 挪]，后面的可以不写 */
type Tier = readonly [y: number, sx: number, sz?: number, twist?: number, dx?: number, dz?: number]
export type Item = Common & (
  | { readonly is: 'group'; readonly items: readonly Item[] }
  /** 竖着的一块；lean 是顶面往 x、z 各走 1 m 高多少，slim 是近处小件末端缩到几成 */
  | { readonly is: 'box'; readonly size: readonly [number, number]; readonly y: readonly [number, number] }
  | { readonly is: 'post'; readonly r: number; readonly y: readonly [number, number]; readonly slim?: number }
  /** 一层层轮廓连起来的楼。roof 是顶面的颜色，lean 让最上面一层斜着，open 不封顶 */
  | { readonly is: 'stack'; readonly plan: Plan; readonly tiers: readonly Tier[]; readonly roof?: string; readonly lean?: readonly [number, number]; readonly open?: true }
  /** 外框直着拉起来，凹进去的也行 */
  | { readonly is: 'prism'; readonly plan: Plan; readonly y: readonly [number, number]; readonly roof?: string }
  /** 绕竖轴转一圈，[半径, 高度] 从下往上 */
  | { readonly is: 'turn'; readonly profile: readonly (readonly [number, number])[]; readonly sides: number }
  /** 大屋面：高度是 base + 沿宽的一串 + 沿深的一串；wide 是沿深每一排放宽几倍；edge 是檐口多厚 */
  | { readonly is: 'sheet'; readonly size: readonly [number, number]; readonly base: number; readonly across: readonly number[]; readonly along: readonly number[]; readonly wide?: readonly number[]; readonly edge?: number }
  /** 沿一串点的方杆，转弯处接得严，头尾同一点就是一圈。side 是横向朝哪（不给就是水平的横向）；near 时可以是圆的 */
  | { readonly is: 'bar'; readonly path: readonly Rgb[]; readonly wide: number; readonly high?: number; readonly side?: readonly [number, number]; readonly round?: true }
  /** 斜交的网：几圈点之间左右各拉一遍杆，skip 是隔几个点，0 是直着拉 */
  | { readonly is: 'net'; readonly plan: Plan; readonly tiers: readonly Tier[]; readonly wide: number; readonly skip?: number }
)
export interface Shapes {
  readonly colors: Readonly<Record<string, Rgb>>
  /** 每处地标，一块外框一组 */
  readonly sights: Readonly<Record<string, { /** 四周不铺地，比如停在水边的 */ readonly isBare?: true; /** 楼脚下铺地往外伸多宽，不写就是窄窄一圈。地图上没画、按描述推的写在 why */ readonly yardM?: number; /** 从第一块的中心起，这么大一圈里不长树、不摆示意的楼：石台、停机坪 */ readonly clearM?: number; /** 有意没画到登记的高度，比如顶上是机构标志。原因写在 why */ readonly drawnTopM?: number; readonly level: string; readonly why: string; readonly parts: readonly (readonly Item[])[] }>>
  /** 轨道从中间穿过去的：拱桥、盖在股道上的站棚。没有外框，坐标顺着桥，编号和 city-sights.json 的 bridges 对上 */
  readonly spans?: Readonly<Record<string, { readonly level: string; readonly why: string; readonly items: readonly Item[] }>>
}

const rad = (deg: number): number => deg * Math.PI / 180
function ringOf(plan: Plan, own: Outline): Outline {
  if (plan === 'own') { const [a] = own, b = own.at(-1); return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.1 ? own.slice(0, -1) : own }
  if ('rect' in plan) return rectangle(...plan.rect)
  if ('ring' in plan) return plan.ring
  const [a, b, sides, p = 2] = plan.oval
  return polygon(sides, 1).map(([x, z]) => { const r = (Math.abs(x) ** p + Math.abs(z) ** p) ** (-1 / p); return [x * r * a, z * r * b] as const })
}
const placed = (ring: Outline, [, sx, sz = sx, twist = 0, dx = 0, dz = 0]: Tier): Outline => {
  const c = Math.cos(rad(twist)), s = Math.sin(rad(twist))
  return ring.map(([x, z]) => [x * sx * c - z * sz * s + dx, x * sx * s + z * sz * c + dz] as const)
}
const points = (ring: Outline, y: number, [gx, gz]: readonly [number, number] = [0, 0]): Vector3[] => ring.map(([x, z]) => new Vector3(x, y + gx * x + gz * z, z))

/** 给笔就画大形体，给 Parts 就摆近处的小件，两样的资料是同一份 */
export type Tool = { readonly pen: Pen } | { readonly parts: Parts }
export function layItems(tool: Tool, items: readonly Item[], colors: Shapes['colors'], own: Outline, isHigh = false): void {
  const dye = (name = ''): Rgb => { const color = colors[name]; if (!color) throw new Error(`没有颜色 ${name}`); return color }
  const on = 'pen' in tool ? tool.pen : tool.parts
  for (const item of items) {
    if (isHigh && item.fine) continue
    const { at: [x, z] = [0, 0], turn = 0, rep: { n, x: dx = 0, z: dz = 0, turn: more = 0 } = { n: 1 } } = item
    for (let k = 0; k < n; k++) on.within(0, 0, rad(more * k), () => { on.within(x + dx * k, z + dz * k, rad(turn), () => {
      if (item.is === 'group') layItems(tool, item.items, colors, own, isHigh)
      else if ('parts' in tool) { if (item.near) layNear(tool.parts, item, item.near, dye(item.color)) }
      else if (!item.near) {
        const { pen } = tool, draw = () => { layBig(pen, item, dye, own) }
        if (item.skin) { const [kind, u, v, from = 0] = item.skin; pen.clad({ kind: KIND[kind], u, v, from }, draw) } else draw()
      }
    }) })
  }
}
function layNear(parts: Parts, item: Item, seenM: number, color: Rgb): void {
  const { lamp = 0 } = item
  if (item.is === 'box') parts.box(0, 0, ...item.size, ...item.y, color, { seenM, lamp })
  else if (item.is === 'post') parts.post(0, 0, item.r, ...item.y, color, { seenM, lamp, taper: item.slim ?? 1 })
  else if (item.is === 'bar') item.path.slice(1).forEach((to, i) => { parts.rod(item.path[i] ?? to, to, item.wide, color, item.high ?? item.wide, { seenM, lamp, isRound: item.round ?? false }) })
  else throw new Error(`${item.is} 不能当小件`)
}
function layBar(pen: Pen, path: readonly Vector3[], wide: number, high: number, color: Rgb, flat?: readonly [number, number], hasEnds = true): void {
  const first = path[0], last = path.at(-1), isRing = path.length > 3 && !!first && !!last && first.distanceTo(last) < 0.01
  const way = path.slice(1).map((p, i) => p.clone().sub(path[i] ?? p).normalize())
  const cuts = path.map((p, i) => {
    const before = way[i - 1] ?? (isRing ? way.at(-1) : way[0]) ?? new Vector3(), after = way[i] ?? (isRing ? way[0] : way.at(-1)) ?? before, along = before.clone().add(after).normalize()
    const side = flat ? new Vector3(flat[0], 0, flat[1]) : Math.abs(along.y) > 0.98 ? new Vector3(1, 0, 0) : new Vector3(-along.z, 0, along.x).normalize(), up = new Vector3().crossVectors(side, along).normalize(), miter = 1 / Math.max(0.5, along.dot(after))
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a = 0, b = 0]) => { const corner = p.clone().addScaledVector(side, a * wide / 2).addScaledVector(up, b * high / 2 * miter); return corner.setY(Math.max(0, corner.y)) })
  })
  cuts.slice(1).forEach((cut, i) => { const low = cuts[i] ?? cut; pen.band(low, cut, color, true, undefined, [...low, ...cut].reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(8)) })
  if (!isRing && hasEnds) for (const [a, b, c, d] of [cuts[0] ?? [], cuts.at(-1) ?? []]) if (a && b && c && d) pen.band([a, b], [d, c], color, false)
}
function layBig(pen: Pen, item: Item, dye: (name?: string) => Rgb, own: Outline): void {
  const color = dye(item.color)
  if (item.is === 'box') pen.box(0, 0, ...item.size, ...item.y, color)
  else if (item.is === 'post') pen.turn([[item.r, item.y[0]], [item.r * (item.slim ?? 1), item.y[1]], [0, item.y[1]]], color, 8)
  else if (item.is === 'prism') pen.prism(ringOf(item.plan, own), ...item.y, color, item.roof ? dye(item.roof) : color)
  else if (item.is === 'turn') pen.turn(item.profile, color, item.sides)
  else if (item.is === 'bar') layBar(pen, item.path.map((p) => new Vector3(...p)), item.wide, item.high ?? item.wide, color, item.side)
  else if (item.is === 'stack') {
    const ring = ringOf(item.plan, own), rows = item.tiers.map((tier, i) => points(placed(ring, tier), tier[0], i === item.tiers.length - 1 ? item.lean : undefined))
    rows.slice(1).forEach((row, i) => { const low = rows[i] ?? row, middle = [...low, ...row].reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(low.length * 2); pen.band(low, row, color, true, undefined, middle) })
    const top = rows.at(-1)
    if (top && !item.open) pen.lid(top, item.roof ? dye(item.roof) : color)
  } else if (item.is === 'sheet') {
    const { size: [w, d], base, across, along, wide, edge = 0 } = item
    const rows = along.map((lift, j) => across.map((y, i) => new Vector3((i / (across.length - 1) - 0.5) * w * (wide?.[j] ?? 1), base + y + lift, (j / (along.length - 1) - 0.5) * d))), [first] = rows, last = rows.at(-1)
    rows.slice(1).forEach((row, j) => { pen.band(rows[j] ?? row, row, color, false, 1) })
    if (!edge || !first || !last) return
    const rim = [...first, ...rows.slice(1, -1).flatMap((row) => row.at(-1) ?? []), ...[...last].reverse(), ...rows.slice(1, -1).reverse().flatMap((row) => row[0] ?? [])]
    pen.band(rim.map((p) => p.clone().setY(p.y - edge)), rim, color, true, undefined, new Vector3(0, base, 0))
  } else if (item.is === 'net') {
    const ring = ringOf(item.plan, own), { skip = 1 } = item, rows = item.tiers.map((tier) => points(placed(ring, tier), tier[0]))
    rows.slice(1).forEach((row, i) => { (rows[i] ?? row).forEach((from, k, low) => { for (const side of skip ? [skip, -skip] : [0]) { const to = row[(k + side + low.length) % low.length] ?? from; layBar(pen, [from, to], item.wide, item.wide, color, undefined, false) } }) })
  }
}
