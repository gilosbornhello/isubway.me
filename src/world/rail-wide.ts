import { drawCap, type Pen, type Shape } from './track-mesh.ts'
import type { TrackFrame } from './frame.ts'
import type { Finish } from './materials.ts'

// 一个大洞走两股道，中间一道隔墙。洞的内径来自资料（见 line/added-lines.ts 的 bore）；
// 洞心离轨面多高、中线离洞心多远、墙多厚都没有查到，这里推定：要装得下车，也要在两股道实际的间距里摆得开。

/** centreM 洞心离轨面；halfM 本线中线离洞心；wallM 隔墙面离洞心；floorM 道床旁边的平地 */
export const WIDE_BORE = { centreM: 1.4, halfM: 2.8, wallM: 0.15, floorM: -0.5, arcs: 14 } as const
/** 两股道隔这么远的照一个大洞画：再近墙没地方立。地图上洞里多数地方画了六七米，个别到九米，12.5 m 的洞其实摆不下九米，多半是地图画偏了，隔墙跟着画厚 */
export const WIDE_GAP = { leastM: 2 * (WIDE_BORE.halfM - WIDE_BORE.wallM) + 0.04, mostM: 9.2 } as const
/** 照一段里程走大洞，里面半径多大 */
export interface WideRange { readonly fromM: number; readonly toM: number; readonly radiusM: number }

/** 高 h 处洞壁离本线中线多远，背着隔墙的一侧 */
export const wideReach = (radiusM: number, h: number): number => Math.sqrt(Math.max(0, radiusM ** 2 - (h - WIDE_BORE.centreM) ** 2)) - WIDE_BORE.halfM
/** 本线正上方的洞顶 */
export const wideRoof = (radiusM: number): number => WIDE_BORE.centreM + Math.sqrt(radiusM ** 2 - WIDE_BORE.halfM ** 2)

/** 本线这半边：弧、地面、隔墙。side 是对向在哪一侧，lidM 以上切开。弧有 arcs 段，另两段是地面和墙 */
export function wideOutline(side: number, radiusM: number, lidM: number): Shape {
  const { centreM: c, halfM, wallM, floorM, arcs } = WIDE_BORE, topM = c + Math.sqrt(radiusM ** 2 - wallM ** 2), atM = Math.min(lidM, topM)
  const from = atM < topM ? Math.PI - Math.asin((atM - c) / radiusM) : Math.PI / 2 + Math.asin(wallM / radiusM), to = Math.PI + Math.asin((c - floorM) / radiusM)
  const arc = Array.from({ length: arcs + 1 }, (_, i) => { const a = from + (to - from) * i / arcs; return [side * (halfM + radiusM * Math.cos(a)), c + radiusM * Math.sin(a)] as const })
  const all = [...arc, [side * (halfM - wallM), floorM] as const, [side * (halfM - wallM), atM] as const]
  return side > 0 ? all : all.reverse()
}

/** 横断面：离本线 x 处从多高到多高是空的。marks 是轮廓的每个角，两个角之间上下边都是直的 */
export interface Hollow { at(x: number): readonly [low: number, high: number] | null; readonly marks: readonly number[] }
/** 照真画出来的那圈面取，不照正圆：管片是多边形，照圆开口就对不齐，边上漏天 */
export const ringHollow = (ring: Shape, by = 0): Hollow => ({
  marks: ring.map(([x]) => x + by),
  at(own) {
    const x = own - by, hits = ring.flatMap(([x0, h0], i) => { const [x1, h1] = ring[(i + 1) % ring.length] ?? [x0, h0]; return (x0 < x) === (x1 < x) ? [] : [h0 + (h1 - h0) * (x - x0) / (x1 - x0)] })
    return hits.length ? [Math.min(...hits), Math.max(...hits)] : null
  },
})
export const boxHollow = (leftM: number, rightM: number, floorM: number, topM: number): Hollow => ringHollow([[leftM, floorM], [rightM, floorM], [rightM, topM], [leftM, topM]])
/** 几个洞并在一起 */
export const bothHollow = (all: readonly Hollow[]): Hollow => ({
  marks: all.flatMap(({ marks }) => marks),
  at(x) { const spans = all.flatMap((one) => { const span = one.at(x); return span ? [span] : [] }); return spans.length ? [Math.min(...spans.map(([low]) => low)), Math.max(...spans.map(([, high]) => high))] : null },
})
/** 离角这么近的两边各取一次，墙边正好是竖的也分得清里外 */
const EDGE_M = 1e-6
/** 断面变了的地方立一面墙：own 这边看得见、other 那边没有的部分。两个角之间、两条边相交处都断开，一片片正好拼满 */
export function drawHead(pen: Pen, frame: TrackFrame, m: number, own: Hollow, other: Hollow, lidM: number, face: Finish, isAway: boolean): void {
  // 正好落在施工缝上的，着色往看得见的一边错开一点，不然整面墙都是缝的颜色
  const cap = { isAway, skinM: m + (isAway ? 0.06 : -0.06) }, marks = [...own.marks, ...other.marks].sort((a, b) => a - b)
  marks.forEach((to, i) => {
    const from = marks[i - 1]
    if (from === undefined || to - from < 4 * EDGE_M) return
    const near = own.at(from + EDGE_M), far = own.at(to - EDGE_M)
    if (!near || !far) return
    const a = other.at(from + EDGE_M), b = other.at(to - EDGE_M), cuts = [0, 1]
    // 两边的轮廓在两个角中间交叉的，从交点断开
    if (a && b) for (const k of [0, 1] as const) for (const [p, q] of [[near[0], far[0]], [near[1], far[1]], [lidM, lidM]] as const) { const d0 = a[k] - p, d1 = b[k] - q; if (d0 * d1 < 0 && Number.isFinite(d0)) cuts.push(d0 / (d0 - d1)) }
    cuts.sort((p, q) => p - q)
    const mix = (p: number, q: number, t: number): number => p + (q - p) * t, rowAt = (t: number) => {
      const low = mix(near[0], far[0], t), top = Math.max(low, Math.min(mix(near[1], far[1], t), lidM)), clip = (h: number) => Math.max(low, Math.min(top, h))
      return { x: mix(from, to, t), low, top, sill: a && b ? clip(mix(a[0], b[0], t)) : top, lintel: a && b ? clip(mix(a[1], b[1], t)) : top }
    }
    cuts.slice(1).forEach((t1, k) => {
      const p = rowAt(cuts[k] ?? 0), q = rowAt(t1)
      if (Math.max(p.sill - p.low, q.sill - q.low) > EDGE_M) drawCap(pen, frame, m, [[p.x, p.low], [q.x, q.low]], [[p.x, p.sill], [q.x, q.sill]], face, cap)
      if (Math.max(p.top - p.lintel, q.top - q.lintel) > EDGE_M) drawCap(pen, frame, m, [[p.x, p.lintel], [q.x, q.lintel]], [[p.x, p.top], [q.x, q.top]], face, cap)
    })
  })
}
