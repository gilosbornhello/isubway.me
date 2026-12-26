import { ShapeUtils, Vector2 } from 'three'
import type { Flat } from './city-geometry.ts'

// 楼的平面形状和屋顶。只算点，不碰颜色和材质。
// 外圈统一成一个走向：从外面正对一面墙，起点在左、终点在右。院子反过来，看过去也是起点在左。

export type Ring = readonly Flat[]
/** 屋面上的一片，四个角，各有高低。三角形的第四个角和第三个重合 */
export interface Patch { readonly at: readonly [Flat, Flat, Flat, Flat]; readonly y: readonly [number, number, number, number]; readonly kind: PatchKind }
export type PatchKind = 'deck' | 'tile' | 'gable' | 'metal' | 'glass'
export type RoofKind = 'flat' | 'hip' | 'gable' | 'metal' | 'saw'
/** 顺着楼的长边摆的外接矩形。turnRad 与 Block 相同：长边朝东时为 0，正面朝南 */
export interface Frame { readonly x: number; readonly z: number; readonly turnRad: number; readonly wideM: number; readonly deepM: number }

const cross = (o: Flat, a: Flat, b: Flat): number => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
/** 带正负号的面积。统一后的外圈是负的 */
const signedM2 = (ring: Ring): number => ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length] ?? a; return sum + a.x * b.z - b.x * a.z }, 0) / 2
export const areaM2 = (ring: Ring): number => Math.abs(signedM2(ring))
/** 去掉重复的和几乎在一条直线上的点，再统一走向。不成形的返回空 */
export function tidied(ring: Ring, isHole = false): Flat[] {
  let own = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return !q || Math.hypot(p.x - q.x, p.z - q.z) > 0.15 })
  own = own.filter((p, i) => { const a = own[(i + own.length - 1) % own.length] ?? p, b = own[(i + 1) % own.length] ?? p; return Math.abs(cross(a, p, b)) > 0.03 * Math.hypot(b.x - a.x, b.z - a.z) })
  if (own.length < 3 || areaM2(own) < 4) return []
  return signedM2(own) > 0 === isHole ? own : own.reverse()
}

export function isWithin(ring: Ring, { x, z }: Flat): boolean {
  let isIn = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if (a && b && a.z > z !== b.z > z && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) isIn = !isIn
  }
  return isIn
}
/** 离边最近多远 */
export function toEdgeM(ring: Ring, { x, z }: Flat): number {
  let least = Infinity
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    least = Math.min(least, Math.hypot(x - a.x - dx * t, z - a.z - dz * t))
  })
  return least
}

/** 以每条边为底试一遍，取面积最小的外接矩形；再折到正面朝南 */
export function frameOf(ring: Ring): Frame {
  let best: Frame | null = null
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a, long = Math.hypot(b.x - a.x, b.z - a.z)
    if (long < 0.5) return
    const c = (b.x - a.x) / long, s = (b.z - a.z) / long
    let left = Infinity, right = -Infinity, back = Infinity, front = -Infinity
    for (const { x, z } of ring) { const u = x * c + z * s, v = z * c - x * s; left = Math.min(left, u); right = Math.max(right, u); back = Math.min(back, v); front = Math.max(front, v) }
    const u = (left + right) / 2, v = (back + front) / 2, wide = right - left, deep = front - back
    if (best && wide * deep > best.wideM * best.deepM - 0.01) return
    const isTurned = deep > wide, turn = Math.atan2(s, c) + (isTurned ? Math.PI / 2 : 0)
    best = { x: u * c - v * s, z: u * s + v * c, turnRad: Math.cos(turn) < -1e-6 ? turn - Math.PI * Math.sign(turn) : turn, wideM: Math.max(wide, deep), deepM: Math.min(wide, deep) }
  })
  return best ?? { x: ring[0]?.x ?? 0, z: ring[0]?.z ?? 0, turnRad: 0, wideM: 1, deepM: 1 }
}
export const spotIn = ({ x, z, turnRad }: Pick<Frame, 'x' | 'z' | 'turnRad'>, right: number, down: number): Flat => { const c = Math.cos(turnRad), s = Math.sin(turnRad); return { x: x + right * c - down * s, z: z + right * s + down * c } }

// ---- 没有资料的楼：在给定的长方形里挑一种轮廓，从不超出去 ----

type Local = readonly [right: number, down: number]
/** 前后各分几段，每段往里收多少米 */
function stepped(wideM: number, deepM: number, front: readonly number[], back: readonly number[]): Local[] {
  const side = (cuts: readonly number[], sign: 1 | -1): Local[] => cuts.flatMap((cut, i): Local[] => { const down = sign * (deepM / 2 - cut); return [[(i / cuts.length - 0.5) * wideM, down], [((i + 1) / cuts.length - 0.5) * wideM, down]] })
  return [...side(front, 1), ...side(back, -1).reverse()]
}
/** 四角切掉或磨圆。steps 为 1 是一刀切 */
function cornered(wideM: number, deepM: number, cutM: number, steps: number): Local[] {
  return ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).flatMap(([p, q], k): Local[] => Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (k + i / steps) * Math.PI / 2 // 0 朝南，四分之一圈朝东
    return [p * (wideM / 2 - cutM) + cutM * Math.sin(angle), q * (deepM / 2 - cutM) + cutM * Math.cos(angle)]
  }))
}
const notched = (wideM: number, deepM: number, a: number, b: number): Local[] => {
  const w = wideM / 2, d = deepM / 2
  return [[-w + a, d], [w - a, d], [w - a, d - b], [w, d - b], [w, -d + b], [w - a, -d + b], [w - a, -d], [-w + a, -d], [-w + a, -d + b], [-w, -d + b], [-w, d - b], [-w + a, d - b]]
}
export type Outline = 'plain' | 'jogged' | 'tower' | 'notched' | 'office' | 'block' | 'lane'
export interface Plan { readonly outer: readonly Local[]; readonly hole?: readonly Local[] }
/** pick 给同一个用途永远同一个数，0 至 1 */
export function planOf(kind: Outline, wideM: number, deepM: number, pick: (use: number) => number): Plan {
  const rect = stepped(wideM, deepM, [0], [0]), way = pick(1)
  if (kind === 'jogged' && wideM > 24) {
    // 板楼一个单元一段，前后错开半步
    const count = Math.max(2, Math.min(5, Math.round(wideM / 17))), cutM = Math.min(1.3, deepM * 0.1), cuts = (seed: number) => Array.from({ length: count }, (_, i) => (pick(seed + i) < 0.45 ? cutM : 0))
    return { outer: way < 0.2 ? rect : stepped(wideM, deepM, cuts(10), cuts(20)) }
  }
  if (kind === 'tower') {
    const cutM = Math.min(deepM * 0.2, 3.4), sideM = Math.min(wideM * 0.17, 4.2)
    if (way < 0.3) return { outer: notched(wideM, deepM, sideM, cutM) }
    if (way < 0.62) return { outer: stepped(wideM, deepM, [cutM * 0.5, 0, cutM, 0, cutM * 0.5], [0, cutM, 0]) }
    if (way < 0.85) return { outer: stepped(wideM, deepM, [0, cutM * 0.8, 0], [cutM, 0, cutM]) }
    return { outer: stepped(wideM, deepM, [cutM, 0, 0, cutM], [0, cutM * 0.7, 0]) }
  }
  if (kind === 'office') {
    const least = Math.min(wideM, deepM)
    if (way < 0.24) return { outer: cornered(wideM, deepM, least * 0.13, 1) }
    if (way < 0.46) return { outer: cornered(wideM, deepM, least * (0.16 + 0.2 * pick(2)), 4) }
    if (way < 0.7) return { outer: notched(wideM, deepM, least * 0.09, least * 0.09) }
    if (way < 0.84) return { outer: stepped(wideM, deepM, [0, 1.6, 0], [0, 1.6, 0]) }
  }
  if (kind === 'block' && wideM > 26 && deepM > 20) {
    if (wideM > 52 && deepM > 44 && way < 0.3) return { outer: rect, hole: stepped(wideM - 30, deepM - 28, [0], [0]) }
    if (way < 0.5) return { outer: stepped(wideM, deepM, pick(2) < 0.5 ? [0, 0, deepM * 0.36] : [deepM * 0.36, 0, 0], [0]) }
    if (way < 0.68) return { outer: stepped(wideM, deepM, [0, deepM * 0.3, 0], [0]) }
    if (way < 0.84) return { outer: cornered(wideM, deepM, Math.min(7, deepM * 0.2), 3) }
    return { outer: stepped(wideM, deepM, [0, 2.2, 0], [1.5, 0]) }
  }
  if (kind === 'lane' && wideM > 16 && way < 0.6) return { outer: stepped(wideM, deepM, [0], Array.from({ length: Math.min(4, Math.round(wideM / 9)) }, (_, i) => (pick(30 + i) < 0.4 ? 1.2 : 0))) }
  return { outer: rect }
}

// ---- 屋顶 ----

/** 每条边往里推 insetM，负数往外；边会倒过来就不行，返回 null */
export function insetRing(ring: Ring, insetM: number): Flat[] | null {
  const n = ring.length, out = ring.map((p, i): Flat => {
    const a = ring[(i + n - 1) % n] ?? p, b = ring[(i + 1) % n] ?? p, l1 = Math.hypot(p.x - a.x, p.z - a.z) || 1, l2 = Math.hypot(b.x - p.x, b.z - p.z) || 1
    const n1x = (p.z - a.z) / l1, n1z = -(p.x - a.x) / l1, n2x = (b.z - p.z) / l2, n2z = -(b.x - p.x) / l2, square = Math.max(0.35, 1 + n1x * n2x + n1z * n2z)
    return { x: p.x + (n1x + n2x) / square * insetM, z: p.z + (n1z + n2z) / square * insetM }
  })
  const isKept = ring.every((p, i) => { const q = ring[(i + 1) % n] ?? p, a = out[i] ?? p, b = out[(i + 1) % n] ?? q; return (q.x - p.x) * (b.x - a.x) + (q.z - p.z) * (b.z - a.z) > -1e-6 })
  return isKept ? out : null
}
/** 平面切成三角形，挨着的两个尽量并成一个四边形 */
export function flatPatches(outer: Ring, holes: readonly Ring[], y: number, kind: PatchKind): Patch[] {
  const all = [outer, ...holes].flat(), toShape = (ring: Ring) => ring.map((p) => new Vector2(p.x, p.z)), faces = ShapeUtils.triangulateShape(toShape(outer), holes.map(toShape)), used = new Set<number>(), out: Patch[] = []
  const at = (i: number): Flat => all[i] ?? { x: 0, z: 0 }
  faces.forEach((face, i) => {
    if (used.has(i)) return
    const [a = 0, b = 0, c = 0] = face
    for (let j = i + 1; j < faces.length; j++) {
      const other = faces[j]
      if (!other || used.has(j)) continue
      const apart = other.filter((v) => !face.includes(v)), own = face.filter((v) => !other.includes(v))
      if (apart.length !== 1 || own.length !== 1) continue
      const turn = face.indexOf(own[0] ?? a), [p = 0, q = 0, r = 0] = [face[turn], face[(turn + 1) % 3], face[(turn + 2) % 3]]
      used.add(j)
      // 画的时候沿第一、三个角对折，所以公共边的两头放在这两个位置，凹的四边形才不会翻出去
      out.push({ at: [at(q), at(apart[0] ?? r), at(r), at(p)], y: [y, y, y, y], kind })
      return
    }
    out.push({ at: [at(a), at(b), at(c), at(c)], y: [y, y, y, y], kind })
  })
  return out
}
const middle = (a: Flat, b: Flat): Flat => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 })
const lerp = (a: Flat, b: Flat, t: number): Flat => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
const EAVE_M = 0.45
/** 坡度：升高比进深 */
const SLOPE = { hip: 0.52, gable: 0.52, metal: 0.16 } as const

export interface Roof { readonly patches: readonly Patch[]; /** 屋脊比檐口高多少 */ readonly riseM: number }
export function roofOf(outer: Ring, holes: readonly Ring[], eaveM: number, kind: RoofKind): Roof {
  const flat = (): Roof => ({ patches: flatPatches(outer, holes, eaveM, kind === 'metal' || kind === 'saw' ? 'metal' : 'deck'), riseM: 0 })
  if (kind === 'flat' || holes.length > 0) return flat()
  const skin: PatchKind = kind === 'metal' || kind === 'saw' ? 'metal' : 'tile'
  if (outer.length === 4 && kind !== 'hip') {
    // 从长边起头，a、b 是前檐，c、d 是后檐
    const long = (i: number) => { const p = outer[i % 4], q = outer[(i + 1) % 4]; return p && q ? Math.hypot(p.x - q.x, p.z - q.z) : 0 }, by = long(0) >= long(1) ? 0 : 1
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => outer[(i + by) % 4])
    if (!a || !b || !c || !d) return flat()
    const deepM = (long(by + 1) + long(by + 3)) / 2
    if (kind === 'saw') {
      // 锯齿形天窗：一面缓坡，一面直玻璃
      const count = Math.max(2, Math.min(9, Math.round(long(by) / 11))), riseM = 2.6, top = eaveM + riseM
      const patches = Array.from({ length: count }, (_, i): Patch[] => {
        const p = lerp(a, b, i / count), q = lerp(a, b, (i + 1) / count), r = lerp(d, c, (i + 1) / count), s = lerp(d, c, i / count)
        return [{ at: [p, q, r, s], y: [top, eaveM, eaveM, top], kind: 'metal' }, { at: [s, p, p, s], y: [eaveM, eaveM, top, top], kind: 'glass' }, { at: [p, q, p, p], y: [eaveM, eaveM, top, top], kind: 'gable' }, { at: [r, s, s, s], y: [eaveM, eaveM, top, top], kind: 'gable' }]
      }).flat()
      return { patches, riseM }
    }
    const riseM = Math.min(kind === 'metal' ? 2.6 : 4.2, deepM / 2 * SLOPE[kind]), out = EAVE_M / Math.max(1, deepM / 2), drop = riseM * out, m = middle(b, c), k = middle(d, a), top = eaveM + riseM
    const over = (p: Flat, ridge: Flat): Flat => lerp(ridge, p, 1 + out)
    return { riseM, patches: [
      { at: [over(a, k), over(b, m), m, k], y: [eaveM - drop, eaveM - drop, top, top], kind: skin }, { at: [over(c, m), over(d, k), k, m], y: [eaveM - drop, eaveM - drop, top, top], kind: skin },
      { at: [b, c, m, m], y: [eaveM, eaveM, top, top], kind: 'gable' }, { at: [d, a, k, k], y: [eaveM, eaveM, top, top], kind: 'gable' },
    ] }
  }
  // 四坡：每条边往里推到快要碰头，剩下的一小条是平的脊
  const { deepM } = frameOf(outer), eave = insetRing(outer, -EAVE_M)
  for (let insetM = deepM * 0.49; insetM > 1.2; insetM *= 0.86) {
    const inner = insetRing(outer, insetM)
    if (!inner || !eave || inner.some((p) => !isWithin(outer, p))) continue
    const slope = kind === 'metal' ? SLOPE.metal : SLOPE.hip, riseM = Math.min(4.2, insetM * slope), low = eaveM - EAVE_M * slope, top = eaveM + riseM
    const sides = outer.map((_, i): Patch => { const j = (i + 1) % outer.length, [p, q, r, s] = [eave[i], eave[j], inner[j], inner[i]] as [Flat, Flat, Flat, Flat]; return { at: [p, q, r, s], y: [low, low, top, top], kind: skin } }) // 三圈点数相同
    return { patches: [...sides, ...flatPatches(inner, [], top, skin)], riseM }
  }
  return flat()
}
