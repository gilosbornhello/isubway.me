import type { RouteGeometry } from './shanghai-route.ts'

// 出站以后，到下一站这一段什么样。只看线路资料里的敷设方式和站距，没有别的数。

export type Laid = 'underground' | 'elevated' | 'surface'
/** 这么长才值得说；短过这么多的一小截（多半是进出洞的引道）不说。游戏约定 */
const LONG_M = 3000
const SCRAP_M = 300

/** 依次是哪几种，挨着的同一种并起来。没有查到的不算 */
export function laidBetween({ structures, lengthM, loop }: Pick<RouteGeometry, 'structures' | 'lengthM' | 'loop'>, fromM: number, toM: number): Laid[] {
  const laid: Laid[] = []
  // 环线绕过起点时接着往后排
  for (let atM = 0; atM < toM && (loop || atM === 0); atM += lengthM) for (const { structure, ...own } of structures) {
    if (structure === 'unknown' || Math.min(toM, own.toM + atM) - Math.max(fromM, own.fromM + atM) < SCRAP_M) continue
    if (laid.at(-1) !== structure) laid.push(structure)
  }
  return laid
}
/** 特别长，或者中途换了敷设方式才有。km 是 null 就是不长 */
export function aheadOf(route: Pick<RouteGeometry, 'structures' | 'lengthM' | 'loop'>, fromM: number, toM: number): { readonly km: number | null; readonly laid: readonly Laid[] } | null {
  const laid = laidBetween(route, fromM, toM), isLong = toM - fromM >= LONG_M
  return isLong || laid.length > 1 ? { km: isLong ? (toM - fromM) / 1000 : null, laid } : null
}
