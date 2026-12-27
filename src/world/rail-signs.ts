import type { ExteriorPath } from './exterior-path.ts'
import type { Range } from './frame.ts'
import { finish } from './materials.ts'
import { brick, type RailView } from './rail-view.ts'
import { drawCap, type Pen } from './track-mesh.ts'

// 轨旁牌子上的数字，和限速牌。
// 限速多少、从哪里变，照 metro-limits.json，和驾驶台上显示的是同一份：绝大多数是按弯道半径推定的。牌子的样子和立在哪一侧是示意，真实限速牌没有逐处资料。

/** 从 m 起限速 kmh */
export interface LimitMark { readonly m: number; readonly kmh: number }

const INK = finish(0x24302f, 0.7), PLATE = finish(0xf0c53a, 0.55), EDGE = finish(0x23292a, 0.7), POST = finish(0x6f7f83, 0.5)
/** 离车头这么远以内才画。再远一个字不到两个像素 */
const SEEN = { behindM: 30, aheadM: 160 } as const
const SIGN = { halfWideM: 0.34, highM: 0.5, digitM: 0.34, outM: 3.55, lowM: 1.35, tunnelLowM: 2.2, tunnelOutM: 1.95 } as const

/** 一段里要立哪些。环线上每圈各有一块 */
export function limitsIn(marks: readonly LimitMark[], { fromM, toM }: Range, lapM?: number): LimitMark[] {
  if (lapM === undefined) return marks.filter(({ m }) => m >= fromM && m < toM)
  return marks.flatMap((own) => { const m = own.m + Math.ceil((fromM - own.m) / lapM) * lapM; return m < toM ? [{ ...own, m }] : [] })
}

/** 朝来车的一块牌子。洞里挂在右边管壁上，露天立在右边；挨着右侧站台的不立，免得挡住人 */
export function drawLimitSigns(pen: Pen, path: ExteriorPath, part: Range, { view, isSunk, lidM, side, wallM, isByPlatform }: { readonly view: RailView | undefined; readonly isSunk: boolean; readonly lidM: number; readonly side: -1 | 1; /** 挂在离中线这么远的直墙上。不给就照管壁 */ readonly wallM?: number; isByPlatform(m: number): boolean }): void {
  if (!path.limits || (isSunk && lidM < SIGN.tunnelLowM + SIGN.highM)) return
  const range = view ? { fromM: Math.max(part.fromM, view.atM - SEEN.behindM), toM: Math.min(part.toM, view.atM + SEEN.aheadM) } : part, { frame } = path
  for (const { m, kmh } of limitsIn(path.limits, range, path.lapM)) {
    if (m + 0.1 > part.toM || isByPlatform(m)) continue
    const centre = side * (isSunk ? (wallM === undefined ? SIGN.tunnelOutM : wallM - SIGN.halfWideM) : SIGN.outM), lowM = isSunk ? SIGN.tunnelLowM : SIGN.lowM, { halfWideM: half, highM } = SIGN
    brick(pen, frame, { fromM: m, toM: m + 0.03 }, [centre - half, centre + half], [lowM, lowM + highM], EDGE, false)
    drawCap(pen, frame, m - 0.004, [[centre - half + 0.03, lowM + 0.03], [centre + half - 0.03, lowM + 0.03]], [[centre - half + 0.03, lowM + highM - 0.03], [centre + half - 0.03, lowM + highM - 0.03]], PLATE)
    drawDigits(pen, path, m - 0.01, String(kmh), centre, lowM + (highM - SIGN.digitM) / 2, SIGN.digitM * (kmh > 99 ? 0.8 : 1))
    if (!isSunk) brick(pen, frame, { fromM: m + 0.03, toM: m + 0.09 }, [centre - 0.03, centre + 0.03], [-0.42, lowM + highM - 0.05], POST)
  }
}

/** 七段数字。每段 [左, 下, 宽, 高]，按 1 宽 2 高 */
const SEGMENTS = { a: [0, 1.76, 1, 0.24], b: [0.76, 1, 0.24, 1], c: [0.76, 0, 0.24, 1], d: [0, 0, 1, 0.24], e: [0, 0, 0.24, 1], f: [0, 1, 0.24, 1], g: [0, 0.88, 1, 0.24] } as const
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'] as const
export function drawDigits(pen: Pen, { frame }: ExteriorPath, m: number, word: string, centre: number, lowM: number, highM: number): void {
  const unit = highM / 2, stepM = unit * 1.45, from = centre - (word.length * stepM - unit * 0.45) / 2
  ;[...word].forEach((digit, k) => {
    for (const part of DIGITS[Number(digit)] ?? '') {
      const [x, y, w, h] = SEGMENTS[part as keyof typeof SEGMENTS], left = from + k * stepM + x * unit, low = lowM + y * unit // 字母来自上面同一张表
      drawCap(pen, frame, m, [[left, low], [left + w * unit, low]], [[left, low + h * unit], [left + w * unit, low + h * unit]], INK)
    }
  })
}
