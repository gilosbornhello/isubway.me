import { isShanghai } from '../line/city-facts.ts'
import type { Vec3 } from './frame.ts'
import type { Finish } from './materials.ts'

// 车头的几种大样子：直立、后倾、窄身、大前窗、快车、观景窗。只分大类好认，不照任何真车，不画标志和涂装。
// 坐标和车体相同：x 向右，y 离轨面，z = 0 是车体端面，往外为负。按 3 m 宽画，窄车由调用方收。

/** 与 metro-cabs.json 的 fronts 一一对应 */
export type FrontKind = 'upright' | 'slant' | 'blunt' | 'glass' | 'fast' | 'view'
export interface FrontCut { readonly leanM?: number; readonly hasDoor?: boolean }
type Quad = readonly [Vec3, Vec3, Vec3, Vec3]
type Draw = (corners: Quad, face: Finish) => void
export type FrontLook = Readonly<Record<'body' | 'teal' | 'under' | 'roof' | 'screen' | 'mask' | 'lamp', Finish>>
type Face = Exclude<keyof FrontLook, 'lamp'>
/** 一层的下沿：多高、伸出多少、半宽；往上到下一层之前是什么面。isWrapped 是两侧也是玻璃 */
interface Row { readonly y: number; readonly outM: number; readonly halfM: number; readonly face?: Face; readonly isWrapped?: boolean }
/** 灯和线号在哪个高度，离中线多远 */
interface Front { readonly rows: readonly Row[]; readonly lamp: { readonly y0: number; readonly y1: number; readonly x0: number; readonly x1: number }; readonly markY: number | null; /** 中间一道缝，像应急门 */ readonly seam?: readonly [y0: number, y1: number]; readonly wiper?: readonly [y0: number, y1: number] }
const row = (y: number, outM: number, halfM: number, face?: Face, isWrapped = false): Row => ({ y, outM, halfM, ...(face ? { face } : {}), isWrapped })

/** 最上面一层的高度跟着车高走，这里先写 0 */
const TOP = 0
const FRONTS: Readonly<Record<FrontKind, Front>> = {
  // 早期的大车：几乎一刀切，窗小，窗上一条深色
  upright: { rows: [row(0.42, 0.5, 1.32, 'under'), row(0.95, 0.62, 1.42, 'body'), row(1.62, 0.66, 1.43, 'teal'), row(1.7, 0.66, 1.43, 'body'), row(2.02, 0.65, 1.43, 'screen'), row(2.88, 0.56, 1.42, 'mask'), row(3.2, 0.5, 1.36, 'body'), row(3.5, 0.3, 1.24, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 1.16, y1: 1.42, x0: 0.72, x1: 1.24 }, markY: 3.02, wiper: [2.06, 2.7] },
  // 上半截明显往后仰
  slant: { rows: [row(0.42, 1.0, 1.2, 'under'), row(0.95, 1.24, 1.3, 'body'), row(1.72, 1.28, 1.32, 'teal'), row(1.8, 1.27, 1.32, 'screen'), row(2.95, 0.6, 1.3, 'mask'), row(3.35, 0.28, 1.22, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 1.2, y1: 1.4, x0: 0.6, x1: 1.2 }, markY: 3.12, wiper: [1.86, 2.6] },
  // 窄车：平脸，中间一道缝把前窗分成两块
  blunt: { rows: [row(0.42, 0.34, 1.34, 'under'), row(0.95, 0.44, 1.44, 'body'), row(1.86, 0.46, 1.45, 'screen'), row(3.0, 0.4, 1.43, 'mask'), row(3.28, 0.34, 1.36, 'body'), row(3.52, 0.2, 1.22, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 1.34, y1: 1.62, x0: 1.02, x1: 1.3 }, markY: 3.13, seam: [0.98, 2.98] },
  // 平时没人开的大车：前窗从腰线一直到顶，两侧也是玻璃
  glass: { rows: [row(0.42, 0.86, 1.24, 'under'), row(0.9, 1.06, 1.34, 'body'), row(1.3, 1.1, 1.36, 'mask'), row(1.52, 1.08, 1.36, 'screen', true), row(3.12, 0.52, 1.34, 'mask'), row(3.42, 0.24, 1.22, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 1.35, y1: 1.47, x0: 0.34, x1: 1.26 }, markY: 3.24 },
  // 快车：鼻子伸得最长，从低处一路斜上去
  fast: { rows: [row(0.42, 1.12, 1.0, 'under'), row(0.8, 1.3, 1.06, 'body'), row(1.24, 1.26, 1.14, 'body'), row(1.64, 1.1, 1.22, 'screen', true), row(2.86, 0.4, 1.28, 'mask'), row(3.2, 0.2, 1.24, 'body'), row(3.5, 0.08, 1.2, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 0.94, y1: 1.12, x0: 0.44, x1: 0.98 }, markY: 3.0 },
  // 小车：整面一块大窗，灯在最下面
  view: { rows: [row(0.42, 0.16, 1.32, 'under'), row(0.74, 0.24, 1.42, 'body'), row(1.2, 0.27, 1.44, 'screen', true), row(3.14, 0.16, 1.42, 'body'), row(3.5, 0.06, 1.24, 'roof'), row(TOP, 0, 0.9)], lamp: { y0: 0.86, y1: 1.02, x0: 0.86, x1: 1.28 }, markY: null },
}

/** 七段数字：每段的左下角和大小，按 1 宽 2 高画 */
const STROKE = 0.24
const SEGMENTS = { a: [0, 2 - STROKE, 1, STROKE], b: [1 - STROKE, 1, STROKE, 1], c: [1 - STROKE, 0, STROKE, 1], d: [0, 0, 1, STROKE], e: [0, 0, STROKE, 1], f: [0, 1, STROKE, 1], g: [0, 1 - STROKE / 2, 1, STROKE] } as const
const DIGITS: Readonly<Record<string, string>> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' }
const DIGIT_M = 0.075

/** 前脸在这个高度伸出多少 */
function outOf(rows: readonly Row[], y: number): number {
  const i = Math.max(1, rows.findIndex((own) => own.y >= y)), low = rows[i - 1], high = rows[i] ?? low
  if (!low || !high) return 0
  return high.y === low.y ? high.outM : low.outM + (high.outM - low.outM) * (y - low.y) / (high.y - low.y)
}
/** 灯面离前脸多远 */
const LAMP_PROUD_M = 0.024
/** 前脸连车钩最多伸出多少，停车位置和前后车的空当照它留 */
const REACH_M = 1.3
/** 灯的中心：离中线、离轨面、伸出车体端面多远。按 3 m 宽算。光斑也照这个放 */
export interface LampSpot { readonly lateralM: number; readonly heightM: number; readonly outM: number }
export function lampOf(kind: FrontKind): LampSpot {
  const { rows, lamp: { x0, x1, y0, y1 } } = FRONTS[kind]
  return { lateralM: (x0 + x1) / 2, heightM: (y0 + y1) / 2, outM: (outOf(rows, y0) + outOf(rows, y1)) / 2 + LAMP_PROUD_M }
}

export function drawFront(draw: Draw, kind: FrontKind, { halfM, topM, mark, cut: { leanM = 0, hasDoor = false } = {} }: { readonly halfM: number; readonly topM: number; readonly mark?: string | undefined; readonly cut?: FrontCut | undefined }, look: FrontLook): void {
  const { lamp, markY, seam, wiper, ...front } = FRONTS[kind], glassAt = front.rows.findIndex(({ face }) => face === 'screen'), first = front.rows[0]
  // 前窗下沿不动，上沿和再往上的往后收，收不过车体端面
  const rows = front.rows.map((own, i) => (own.y === TOP ? { ...own, y: topM } : i > glassAt ? { ...own, outM: Math.max(0.03, own.outM - leanM) } : own))
  if (!first) return
  const outAt = (y: number): number => outOf(rows, y)
  /** 贴在前脸上的一块，proud 是离面多少 */
  const patch = (x0: number, x1: number, y0: number, y1: number, face: Finish, proudM = 0.014): void =>
    draw([[x1, y0, -outAt(y0) - proudM], [x0, y0, -outAt(y0) - proudM], [x0, y1, -outAt(y1) - proudM], [x1, y1, -outAt(y1) - proudM]], face)
  /** 车体端面在这个高度的半宽：檐口以上往里收 */
  const bodyAt = (y: number): number => (y >= topM ? 0.95 : y > 3.12 ? halfM - 0.14 * (y - 3.12) / 0.34 : halfM)
  rows.slice(1).forEach((high, i) => {
    const low = rows[i] ?? first, face = look[low.face ?? 'body'], side = low.face === 'screen' && !low.isWrapped ? look.body : face, a = bodyAt(low.y), b = bodyAt(high.y)
    draw([[low.halfM, low.y, -low.outM], [-low.halfM, low.y, -low.outM], [-high.halfM, high.y, -high.outM], [high.halfM, high.y, -high.outM]], face)
    draw([[a, low.y, 0], [low.halfM, low.y, -low.outM], [high.halfM, high.y, -high.outM], [b, high.y, 0]], side)
    draw([[-low.halfM, low.y, -low.outM], [-a, low.y, 0], [-b, high.y, 0], [-high.halfM, high.y, -high.outM]], side)
  })
  draw([[-halfM, first.y, 0], [halfM, first.y, 0], [first.halfM, first.y, -first.outM], [-first.halfM, first.y, -first.outM]], look.under)
  for (const side of [-1, 1]) {
    const x0 = Math.min(side * lamp.x0, side * lamp.x1), x1 = Math.max(side * lamp.x0, side * lamp.x1)
    patch(x0 - 0.05, x1 + 0.05, lamp.y0 - 0.05, lamp.y1 + 0.05, look.mask)
    patch(x0, x1, lamp.y0, lamp.y1, look.lamp, LAMP_PROUD_M)
  }
  /** 上下跨几层的一条，每层折一下，不然会埋进折角里 */
  const stripe = (x0: number, x1: number, y0: number, y1: number): void => { const at = [y0, ...rows.map(({ y }) => y).filter((y) => y > y0 && y < y1), y1]; at.slice(1).forEach((y, i) => patch(x0, x1, at[i] ?? y0, y, look.body, 0.018)) }
  if (hasDoor) for (const x of [-0.4, 0.36]) stripe(x, x + 0.04, 1.3, 3.1)
  // 折着贴只给上海；别的城市照原来一整条贴，车头不变
  if (seam && isShanghai()) stripe(-0.05, 0.05, seam[0], seam[1])
  else if (seam) patch(-0.05, 0.05, seam[0], seam[1], look.body, 0.018)
  // 车钩：一段钩身，前面一块方的钩头。样子是示意。鼻子长的车头收在罩里，不露出来；胶轮小车没有资料，也不画
  if (kind !== 'view' && outAt(0.72) + 0.42 < REACH_M) for (const [half, y0, y1, fromM, toM, face] of [[0.09, 0.62, 0.8, 0, 0.3, look.under], [0.19, 0.52, 0.9, 0.3, 0.42, look.mask]] as const) {
    const back = -outAt(0.72) - fromM, front = -outAt(0.72) - toM
    draw([[half, y0, front], [-half, y0, front], [-half, y1, front], [half, y1, front]], face)
    draw([[half, y1, front], [-half, y1, front], [-half, y1, back], [half, y1, back]], face)
    for (const side of [-1, 1]) {
      const near: Vec3 = [side * half, y0, front], far: Vec3 = [side * half, y0, back], farTop: Vec3 = [side * half, y1, back], nearTop: Vec3 = [side * half, y1, front]
      draw(side > 0 ? [far, near, nearTop, farTop] : [near, far, farTop, nearTop], face)
    }
  }
  if (wiper) patch(0.3, 0.34, wiper[0], wiper[1], look.under, 0.02)
  const digits = markY === null ? [] : [...(mark ?? '')].filter((letter) => letter in DIGITS), stepM = DIGIT_M * 1.5
  digits.forEach((digit, k) => {
    // 面朝我们时，我们的左边是车的右边：从 +x 往 −x 写
    const leftM = (digits.length * stepM - DIGIT_M * 0.5) / 2 - k * stepM
    for (const part of DIGITS[digit] ?? '') {
      const [x = 0, y = 0, w = 0, h = 0] = SEGMENTS[part as keyof typeof SEGMENTS] // 字母来自上面同一张表
      patch(leftM - (x + w) * DIGIT_M, leftM - x * DIGIT_M, (markY ?? 0) + (y - 1) * DIGIT_M, (markY ?? 0) + (y + h - 1) * DIGIT_M, look.teal, 0.02)
    }
  })
}
