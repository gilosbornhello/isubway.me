import type { ExteriorPath } from './exterior-path.ts'
import { ticks, type Range } from './frame.ts'
import { finish } from './materials.ts'
import { banded, brick, lay, type RailView } from './rail-view.ts'
import type { Pen, Shape } from './track-mesh.ts'

// 地面段两边的围栏。人、车和街具怎么让开见 street-clear.ts。
// 推定：地铁的地面段照全封闭画；有轨电车不是全封闭，不画。逐处的现场围栏没有查到公开资料，高度、立柱间距和离轨道多远都是示意。

/** thirdM、wireM：没有、有接触网支柱时离轨道中线多远，支柱立在 4.1 m，围栏在它外面。highM 从地面量起 */
export const FENCE = { thirdM: 3.7, wireM: 4.6, highM: 1.8, postM: 3, barM: 0.3, /** 两股道离得比这近，中间不另拦 */ apartM: 12 } as const
const LOOK = { post: finish(0xc9ccc6, 0.7), rail: finish(0x6f8279, 0.5), base: finish(0xaeb2ad, 0.85) } as const
/** 围栏底座半宽 */
const BASE_HALF_M = 0.09
/** 路基两边放坡，围栏立在坡脚外面 */
const asideOf = (isWired: boolean, footM: number): number => Math.max(isWired ? FENCE.wireM : FENCE.thirdM, 3.05 + (-0.4 - Math.min(-0.45, footM)) * 1.3)
/** 围栏外沿离轨道中线多远。railM 是轨面离地多高，isWired 是有没有接触网支柱。街道让路照它留地方 */
export const fenceReachM = (railM: number, isWired: boolean): number => asideOf(isWired, -railM) + BASE_HALF_M

/** footAt 是地面比轨面高多少，低的是负数 */
export function drawFence(pen: Pen, { frame, supply }: ExteriorPath, range: Range, side: -1 | 1, footAt: (m: number) => number, view: RailView | undefined): void {
  const isWired = supply !== undefined && supply !== 'third-rail', at = (m: number) => side * asideOf(isWired, footAt(m)), { near } = banded(range, view, { behindM: 5, aheadM: 55 }, { behindM: 45, aheadM: 45 })
  const strip = (halfM: number, lowM: number, highM: number) => (m: number): Shape => { const x = at(m), foot = footAt(m); return [[x - halfM, foot + lowM], [x - halfM, foot + highM], [x + halfM, foot + highM], [x + halfM, foot + lowM]] }
  lay(pen, frame, range, [], { stepM: 6, outline: strip(BASE_HALF_M, -0.1, 0.22), finishes: [LOOK.base] })
  for (const highM of [0.4, 1.1, FENCE.highM - 0.1]) lay(pen, frame, range, [], { stepM: 6, outline: strip(0.02, highM - 0.05, highM), finishes: [LOOK.rail] })
  for (const m of ticks(range, FENCE.postM)) if (m + 0.12 < range.toM) { const x = at(m), foot = footAt(m); brick(pen, frame, { fromM: m, toM: m + 0.12 }, [x - 0.06, x + 0.06], [foot, foot + FENCE.highM], LOOK.post) }
  // 竖条两面都看得见，只有近处画
  if (near) for (const m of ticks(near, FENCE.barM)) if (m + 0.03 < near.toM) {
    const x = at(m), foot = footAt(m), [low, high] = [foot + 0.22, foot + FENCE.highM]
    lay(pen, frame, { fromM: m, toM: m + 0.03 }, [], { stepM: 6, outline: [[x, low], [x, high]], finishes: [LOOK.rail] })
    lay(pen, frame, { fromM: m, toM: m + 0.03 }, [], { stepM: 6, outline: [[x, high], [x, low]], finishes: [LOOK.rail] })
  }
}
