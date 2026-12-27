import type { MetroRules } from '../core/metro.ts'
import { isFormer, underRules } from '../line/former-rules.ts'
import { hasNewSignal } from '../line/metro-cabs.ts'
import { limitsOf } from '../line/metro-limits.ts'
import type { TripSetup } from './journal.ts'

type KeySetup = Pick<TripSetup, 'train' | 'route'> & Partial<Pick<TripSetup, 'busy'>>
/** 录带要对得上的东西：线网、车、动力和限速。有一样换过，重走一遍就不会停在原处。信号只在路上有事时管用，换过信号的线才写 */
export function tapeKeyOf(networkHash: string, { train, route, busy = 'calm' }: KeySetup, rules: MetroRules): string {
  const { topKmh, rows, through } = limitsOf(route), sum = [...rows, ...(through?.rows ?? [])].reduce((all, [toM, kmh]) => (all * 31 + Math.round(toM * 100) * 7 + kmh) % 1_000_000_007, topKmh)
  const signal = busy !== 'calm' && !isFormer() && hasNewSignal(route) ? '+signal2' : ''
  return `${networkHash.slice(0, 16)}+${train}+${sum}${signal}+${Object.values(rules).join()}`.slice(0, 200)
}
/** 录带照哪一套规则走：现在的，换限速、换信号以前的，或都对不上 */
export function ageOf(key: string, networkHash: string, setup: KeySetup, rules: MetroRules): 'now' | 'former' | null {
  const isUnder = (former: boolean): boolean => underRules(former, () => key === tapeKeyOf(networkHash, setup, rules))
  return isUnder(false) ? 'now' : isUnder(true) ? 'former' : null
}
