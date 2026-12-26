import type { MetroRules } from '../core/metro.ts'
import { limitsOf } from '../line/metro-limits.ts'
import type { TripSetup } from './journal.ts'

/** 录带要对得上的东西：线网、车、动力和限速。有一样换过，重走一遍就不会停在原处 */
export function tapeKeyOf(networkHash: string, { train, route }: Pick<TripSetup, 'train' | 'route'>, rules: MetroRules): string {
  const { topKmh, rows, through } = limitsOf(route), sum = [...rows, ...(through?.rows ?? [])].reduce((all, [toM, kmh]) => (all * 31 + Math.round(toM * 100) * 7 + kmh) % 1_000_000_007, topKmh)
  return `${networkHash.slice(0, 16)}+${train}+${sum}+${Object.values(rules).join()}`.slice(0, 200)
}
