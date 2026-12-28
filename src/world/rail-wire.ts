import type { ExteriorPath } from './exterior-path.ts'
import type { Range, Vec3 } from './frame.ts'
import { between } from './rail-view.ts'

// 架空线走在哪里。线只在支点上被拉住，两个支点之间绷直：先在世界坐标里定支点，再连直线，弯道上也不跟着轨道弯。
// 跨距、拉出值、结构高度都是推定，照地铁常见做法；19 条线的逐处资料是未知。

/** 支点隔多远，和桥墩同一处 */
export const SPAN_M = 30
/** 直线上一左一右各拉出多少；弯道上往外拉，最多这么多 */
const STAGGER_M = 0.2, MOST_M = 0.32
/** 弯急的地方 30 m 一跨会偏出受电弓的滑板：一跨里最远处超过这么多，就在正中加一个支点，还不够再对半分。推定，做法照弯道上缩短跨距的常规 */
const REACH_M = 0.4, SPLITS = [1, 2, 4] as const
/** 承力索在支点高出接触线多少、跨中垂下多少。站台上方压低一些，让开天桥 */
const CARRIER = { riseM: 1.15, sagM: 0.7, underRoofM: 0.85, underRoofSagM: 0.45, lowM: 0.6, lowSagM: 0.35 } as const

export interface Overhead {
  /** 这一段里的支点，从小到大；直道上每 30 m 一个，急弯上更密 */
  supportsIn(range: Range): number[]
  /** 接触线的中心 */
  wireAt(m: number): Vec3
  carrierAt(m: number): Vec3
  /** 接触线离轨道中线多远，右为正 */
  lateralAt(m: number): number
}
/** sunkAt：0 露天，1 洞里。洞里是刚性悬挂，每 8 m 一个吊点，跟着轨道走。isByPlatform 是挨着站台没有 */
export function createOverhead(path: Pick<ExteriorPath, 'frame' | 'wireOn'>, { heightAt, sunkAt, isByPlatform, isByLow = () => false }: { heightAt(m: number): number; sunkAt(m: number): number; isByPlatform(m: number): boolean; /** 前后一跨里有矮桥，承力索要压得更低 */ isByLow?(m: number): boolean }): Overhead {
  interface Support { readonly m: number; readonly at: Vec3; readonly isSunk: boolean; readonly riseM: number; readonly sagM: number }
  const { frame } = path, spans = new Map<number, readonly Support[]>()
  /** 一跨长 spanM 时，里程 m 的支点。只有 30 m 的整数倍才左右交替，中间加出来的只管往外拉 */
  function supportOf(m: number, spanM: number): Support {
    const sunk = sunkAt(m), half = spanM / 2, turn = frame.at(m + half).heading - frame.at(m - half).heading, bend = turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))
    // 弯道上一跨的弦比轨道偏里 sagitta。支点往外拉一半，跨中正好偏里一半，滑板两边都磨得到
    const sagittaM = bend * spanM / 8, curved = Math.min(1, Math.abs(sagittaM) / 0.2), k = m / SPAN_M, straight = Number.isInteger(k) ? (k % 2 === 0 ? 1 : -1) * STAGGER_M : 0
    const lateral = Math.max(-MOST_M, Math.min(MOST_M, straight * (1 - curved) - sagittaM / 2)) * (1 - sunk), isBy = isByPlatform(m), isLow = isByLow(m)
    return { m, at: path.wireOn?.(m) ?? frame.at(m).place(lateral, heightAt(m)), isSunk: sunk > 0.98, riseM: isLow ? CARRIER.lowM : isBy ? CARRIER.underRoofM : CARRIER.riseM, sagM: isLow ? CARRIER.lowSagM : isBy ? CARRIER.underRoofSagM : CARRIER.sagM }
  }
  const offAt = (m: number, [atX, , atZ]: Vec3): number => { const { x, z, heading } = frame.at(m); return (atX - x) * Math.cos(heading) + (atZ - z) * Math.sin(heading) }
  /** 第 k 跨分成几小段：头尾两个支点总在，和相邻的跨共用 */
  function spanOf(k: number): readonly Support[] {
    const known = spans.get(k)
    if (known) return known
    const ends = [supportOf(k * SPAN_M, SPAN_M), supportOf((k + 1) * SPAN_M, SPAN_M)] as const
    let made: readonly Support[] = ends
    if (!ends.every(({ isSunk }) => isSunk)) for (const count of SPLITS) {
      const middles = Array.from({ length: count - 1 }, (_, i) => supportOf((k + (i + 1) / count) * SPAN_M, SPAN_M / count))
      made = [ends[0], ...middles, ends[1]]
      const worstM = Math.max(...made.slice(1).flatMap((b, i) => { const a = made[i] ?? b; return [0.25, 0.5, 0.75].map((t) => Math.abs(offAt(a.m + (b.m - a.m) * t, between(a.at, b.at, t)))) }))
      if (worstM <= REACH_M) break
    }
    spans.set(k, made)
    return made
  }
  const spanAt = (m: number): { a: Support; b: Support; t: number } => {
    const k = Math.floor(m / SPAN_M + 1e-9), own = spanOf(k), count = own.length - 1, i = Math.max(0, Math.min(count - 1, Math.floor((m / SPAN_M - k) * count + 1e-9))), a = own[i], b = own[i + 1]
    if (!a || !b) throw new Error(`里程 ${m} 没有支点`)
    return { a, b, t: Math.max(0, (m - a.m) / (b.m - a.m)) }
  }
  const wireAt = (m: number): Vec3 => {
    const { a, b, t } = spanAt(m)
    return a.isSunk && b.isSunk ? frame.at(m).place(0, heightAt(m)) : between(a.at, b.at, t)
  }
  return {
    wireAt,
    carrierAt(m) {
      const { a, b, t } = spanAt(m), [x, y, z] = wireAt(m)
      return [x, y + a.riseM + (b.riseM - a.riseM) * t - Math.min(a.sagM, b.sagM) * ((b.m - a.m) / SPAN_M) ** 2 * 4 * t * (1 - t), z]
    },
    lateralAt: (m) => offAt(m, wireAt(m)),
    supportsIn({ fromM, toM }) {
      const out: number[] = []
      for (let k = Math.floor(fromM / SPAN_M); k * SPAN_M < toM; k++) for (const { m } of spanOf(k).slice(0, -1)) if (m >= fromM && m < toM) out.push(m)
      return out
    },
  }
}
/** 一段里要取哪些点：支点、跨中，加上两头 */
export function wireMarks({ fromM, toM }: Range, everyM: number): number[] {
  const out = [fromM]
  for (let k = Math.floor(fromM / everyM) + 1; k * everyM < toM - 1e-6; k++) if (k * everyM > fromM + 1e-6) out.push(k * everyM)
  return [...out, toM]
}
/** 线画多粗：近处照实，一个像素大约是距离的 0.0017，远处全宽不细于它，不然断成一截一截 */
export const wireHalfM = (ownM: number, awayM: number): number => Math.max(ownM, Math.abs(awayM) * 0.0008)
