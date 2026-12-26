// 街道数据用的平面几何。坐标都是 0.25 m 的整数，x 向东、z 向南。
import type { Step } from './street-encode.ts'

export type Ring = Step[]
export interface Box { x0: number; z0: number; x1: number; z1: number }

export const boxOf = (points: readonly Step[]): Box => {
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (const [x, z] of points) { box.x0 = Math.min(box.x0, x); box.z0 = Math.min(box.z0, z); box.x1 = Math.max(box.x1, x); box.z1 = Math.max(box.z1, z) }
  return box
}
/** 地图上看逆时针为正。单位是步长的平方 */
export function areaOf(ring: readonly Step[]): number {
  let sum = 0, a = ring.at(-1)
  for (const b of ring) { if (a) sum += a[1] * b[0] - a[0] * b[1]; a = b }
  return sum / 2
}
export function centreOf(ring: readonly Step[]): Step {
  const area = areaOf(ring), first = ring[0] ?? [0, 0] as const
  if (area === 0) { const b = boxOf(ring); return [Math.round((b.x0 + b.x1) / 2), Math.round((b.z0 + b.z1) / 2)] }
  let x = 0, z = 0
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a, ax = a[0] - first[0], az = a[1] - first[1], bx = b[0] - first[0], bz = b[1] - first[1], own = az * bx - ax * bz
    x += (ax + bx) * own; z += (az + bz) * own
  })
  return [Math.round(first[0] + x / 6 / area), Math.round(first[1] + z / 6 / area)]
}
export function isInRing(ring: readonly Step[], x: number, z: number): boolean {
  let inside = false, a = ring.at(-1)
  for (const b of ring) {
    if (a && a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside
    a = b
  }
  return inside
}
/** 点到线段的距离 */
export function awayFrom(x: number, z: number, a: Readonly<Step>, b: Readonly<Step>): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / square)) : 0
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
}
const side = (a: Step, b: Step, c: Step): number => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
const within = (a: Step, b: Step, p: Step): boolean => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
/** 碰到也算 */
export function doCross(a: Step, b: Step, c: Step, d: Step): boolean {
  const p = side(a, b, c), q = side(a, b, d), r = side(c, d, a), s = side(c, d, b)
  if (p !== q && r !== s && (p * q < 0 && r * s < 0)) return true
  return p === 0 && within(a, b, c) || q === 0 && within(a, b, d) || r === 0 && within(c, d, a) || s === 0 && within(c, d, b)
}
/** 两条线段的距离 */
export const gapOf = (a: Step, b: Step, c: Step, d: Step): number => (doCross(a, b, c, d) ? 0 : Math.min(awayFrom(a[0], a[1], c, d), awayFrom(b[0], b[1], c, d), awayFrom(c[0], c[1], a, b), awayFrom(d[0], d[1], a, b)))

/** 不自交，也不自己碰自己 */
export function isSimple(ring: readonly Step[]): boolean {
  const n = ring.length
  if (n < 3) return false
  const at = (i: number): Step => ring[i % n] as Step // i 取了余数，一定有
  // 按西边排好再比，大湖几千个点也不用两两都比
  const edges = ring.map((a, i) => ({ i, a, b: at(i + 1), x0: Math.min(a[0], at(i + 1)[0]), x1: Math.max(a[0], at(i + 1)[0]) })).sort((p, q) => p.x0 - q.x0)
  for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
    const e = edges[p], f = edges[q]
    if (!e || !f || f.x0 > e.x1) break
    const gap = Math.abs(e.i - f.i)
    if (gap === 1 || gap === n - 1) {
      // 相邻两边只许共用一个点：不许折回来压在自己身上
      const [first, second] = (e.i + 1) % n === f.i ? [e, f] : [f, e]
      if (side(first.a, first.b, second.b) === 0 && (first.b[0] - first.a[0]) * (second.b[0] - second.a[0]) + (first.b[1] - first.a[1]) * (second.b[1] - second.a[1]) <= 0) return false
    } else if (doCross(e.a, e.b, f.a, f.b)) return false
  }
  return true
}

/** 去掉重复点、折返和几乎在一条直线上的点，最多偏 tolerance 步；统一成逆时针 */
export function tidyRing(points: readonly Step[], tolerance: number): Ring {
  const ring = [...points]
  for (let isChanged = true; isChanged && ring.length >= 3;) {
    isChanged = false
    for (let i = 0; i < ring.length && ring.length >= 3; i++) {
      const a = ring[(i + ring.length - 1) % ring.length] as Step, b = ring[i] as Step, c = ring[(i + 1) % ring.length] as Step // 都取了余数
      const isSame = a[0] === b[0] && a[1] === b[1]
      const isBack = side(a, b, c) === 0 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0
      if (isSame || isBack || side(a, b, c) === 0) { ring.splice(i, 1); i--; isChanged = true }
    }
  }
  if (ring.length < 3) return []
  // 从离得最远的两点起，两半各自化简
  const first = ring[0] as Step
  let far = 0, most = -1
  ring.forEach((p, i) => { const own = Math.hypot(p[0] - first[0], p[1] - first[1]); if (own > most) { most = own; far = i } })
  const slim = [...slimLine(ring.slice(0, far + 1), tolerance).slice(0, -1), ...slimLine([...ring.slice(far), first], tolerance).slice(0, -1)]
  const best = slim.length >= 3 && isSimple(slim) ? slim : ring
  return areaOf(best) < 0 ? best.reverse() : best
}
/** 折线化简，首尾和 keep 里的点一定留着 */
export function slimLine(points: readonly Step[], tolerance: number, keep?: (i: number) => boolean): Step[] {
  const isKept = points.map((_, i) => i === 0 || i === points.length - 1 || (keep?.(i) ?? false)), marks = isKept.flatMap((own, i) => (own ? [i] : []))
  const visit = (from: number, to: number): void => {
    const a = points[from], b = points[to]
    let far = -1, most = tolerance
    if (a && b) for (let i = from + 1; i < to; i++) { const p = points[i]; if (p) { const own = awayFrom(p[0], p[1], a, b); if (own > most) { most = own; far = i } } }
    if (far < 0) return
    isKept[far] = true
    visit(from, far); visit(far, to)
  }
  marks.forEach((to, i) => { const from = marks[i - 1]; if (from !== undefined) visit(from, to) })
  // 和留下的前一个点比，不是和原来的前一个比，不然重合的末点会整个不见
  return points.filter((_, i) => isKept[i]).filter((p, i, all) => i === 0 || p[0] !== all[i - 1]?.[0] || p[1] !== all[i - 1]?.[1])
}

/** 一条直线：d 是有正负的距离，t 是沿线的位置 */
export interface Cut { d(p: Step): number; t(x: number, z: number): number }
export interface Shape { outer: Ring; holes: Ring[] }

/** 留下 d > 0 的一侧。外圈和洞一起切，切穿的洞并进外圈。线不能正好穿过顶点 */
export function clip({ outer, holes }: Shape, cut: Cut): Shape[] {
  interface Chain { points: Step[]; fromT: number; toT: number }
  const chains: Chain[] = [], whole: Ring[] = [], wholeHoles: Ring[] = []
  // 洞要和外圈反着走，切口才配得成对；原始数据里方向是随意的
  const turn = Math.sign(areaOf(outer))
  for (const ring of [outer, ...holes.map((hole) => (Math.sign(areaOf(hole)) === turn ? [...hole].reverse() : hole))]) {
    const ds = ring.map((p) => cut.d(p)), start = ds.findIndex((d, i) => d > 0 && (ds[(i + ds.length - 1) % ds.length] ?? 0) <= 0)
    if (start < 0) { if ((ds[0] ?? 0) > 0) (ring === outer ? whole : wholeHoles).push(ring); continue }
    const crossing = (i: number, j: number): { p: Step; t: number } => {
      const a = ring[i] as Step, b = ring[j] as Step, da = ds[i] ?? 0, db = ds[j] ?? 0, s = da / (da - db), x = a[0] + (b[0] - a[0]) * s, z = a[1] + (b[1] - a[1]) * s // 下标取过余数
      return { p: [Math.round(x), Math.round(z)], t: cut.t(x, z) }
    }
    let open: Chain | null = null
    for (let k = 0; k < ring.length; k++) {
      const i = (start + k) % ring.length, before = (i + ring.length - 1) % ring.length, after = (i + 1) % ring.length
      if ((ds[i] ?? 0) <= 0) continue
      if (!open) { const enter = crossing(before, i); open = { points: [enter.p], fromT: enter.t, toT: 0 } }
      open.points.push(ring[i] as Step)
      if ((ds[after] ?? 0) <= 0) { const leave = crossing(i, after); open.points.push(leave.p); open.toT = leave.t; chains.push(open); open = null }
    }
  }
  // 沿线排好，每两个一对，中间那段在图形里面
  const ends = chains.flatMap((chain) => [{ chain, isFrom: true, t: chain.fromT }, { chain, isFrom: false, t: chain.toT }]).sort((a, b) => a.t - b.t)
  const partner = new Map<Chain, Chain>()
  for (let i = 0; i + 1 < ends.length; i += 2) {
    const a = ends[i], b = ends[i + 1]
    if (!a || !b || a.isFrom === b.isFrom) return [] // 图形自己有交叉，配不成对
    partner.set(a.isFrom ? b.chain : a.chain, a.isFrom ? a.chain : b.chain)
  }
  const left = new Set(chains)
  for (const first of chains) {
    if (!left.has(first)) continue
    const ring: Ring = []
    for (let own: Chain | undefined = first; own && left.has(own); own = partner.get(own)) { ring.push(...own.points); left.delete(own) }
    whole.push(ring)
  }
  return whole.map((ring) => ({ outer: ring, holes: wholeHoles.filter((hole) => { const p = hole[0]; return p !== undefined && isInRing(ring, p[0] + 0.01, p[1] + 0.013) }) }))
}
/** 在 x 或 z 等于 at 的地方切成两半。整数坐标不会正好落在 at - 0.5 上 */
export function split(shape: Shape, axis: 0 | 1, at: number): [low: Shape[], high: Shape[]] {
  const t = (x: number, z: number) => (axis === 0 ? z : x)
  const high = clip(shape, { d: (p) => p[axis] - at + 0.5, t }), low = clip(shape, { d: (p) => at - 0.5 - p[axis], t })
  return [low, high]
}
/** 沿着洞的中间切，直到没有洞 */
export function withoutHoles(shape: Shape, depth = 0): Ring[] {
  const hole = shape.holes[0]
  if (!hole) return [shape.outer]
  if (depth > 40) return []
  const b = boxOf(hole), axis = b.x1 - b.x0 > b.z1 - b.z0 ? 1 : 0, at = axis === 0 ? Math.round((b.x0 + b.x1) / 2) : Math.round((b.z0 + b.z1) / 2)
  return split(shape, axis, at).flat().flatMap((own) => withoutHoles(own, depth + 1))
}

export function hullOf(points: readonly Step[]): Ring {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: readonly Step[]): Step[] => {
    const out: Step[] = []
    for (const p of list) {
      while (out.length >= 2 && side(out.at(-2) as Step, out.at(-1) as Step, p) <= 0) out.pop() // 长度刚查过
      out.push(p)
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}
/** 最窄外接矩形的两条边长，步 */
export function sidesOf(ring: readonly Step[]): [short: number, long: number] {
  let best: [number, number] = [0, 0], least = Infinity
  const hull = hullOf(ring)
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length] ?? a, length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length === 0) return
    const ux = (b[0] - a[0]) / length, uz = (b[1] - a[1]) / length, us = hull.map((p) => p[0] * ux + p[1] * uz), vs = hull.map((p) => p[1] * ux - p[0] * uz)
    const wide = Math.max(...us) - Math.min(...us), deep = Math.max(...vs) - Math.min(...vs)
    if (wide * deep < least) { least = wide * deep; best = [Math.min(wide, deep), Math.max(wide, deep)] }
  })
  return best
}

/** 按格子存带外框的东西，只问附近的 */
export function createGrid<T>(cell: number) {
  const cells = new Map<number, { item: T; box: Box }[]>(), keyOf = (i: number, j: number) => (i + 2 ** 20) * 2 ** 21 + j + 2 ** 20
  return {
    add(item: T, box: Box): void {
      const entry = { item, box }
      for (let i = Math.floor(box.x0 / cell); i <= Math.floor(box.x1 / cell); i++) for (let j = Math.floor(box.z0 / cell); j <= Math.floor(box.z1 / cell); j++) {
        const key = keyOf(i, j), list = cells.get(key)
        if (list) list.push(entry)
        else cells.set(key, [entry])
      }
    },
    /** 外框碰到这个范围的，不重复，先后按加进来的次序 */
    near({ x0, z0, x1, z1 }: Box, reach = 0): T[] {
      const out = new Set<{ item: T; box: Box }>()
      for (let i = Math.floor((x0 - reach) / cell); i <= Math.floor((x1 + reach) / cell); i++) for (let j = Math.floor((z0 - reach) / cell); j <= Math.floor((z1 + reach) / cell); j++) {
        for (const entry of cells.get(keyOf(i, j)) ?? []) if (entry.box.x0 <= x1 + reach && entry.box.x1 >= x0 - reach && entry.box.z0 <= z1 + reach && entry.box.z1 >= z0 - reach) out.add(entry)
      }
      return [...out].map(({ item }) => item)
    },
  }
}
export type Grid<T> = ReturnType<typeof createGrid<T>>
