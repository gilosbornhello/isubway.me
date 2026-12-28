import type { Glide } from '../core/metro-glide.ts'
import type { MetroRules } from '../core/metro.ts'
import { isFormer, underRules } from '../line/former-rules.ts'
import { hasNewSignal } from '../line/metro-cabs.ts'
import { limitsOf, rowsOf } from '../line/metro-limits.ts'
import { pathKey, stopMarks } from '../line/stop-marks.ts'
import type { TripSetup } from './journal.ts'

/** 磁浮的几张表压成一个数 */
const sumOf = (glide: Glide): number => [...glide.resist, ...glide.eddy, [glide.liftS, glide.landS]].flat().reduce((all, own) => (all * 31 + Math.round(own * 1e6)) % 1_000_000_007, 7)

type KeySetup = Pick<TripSetup, 'train' | 'route' | 'isMoved'> & Partial<Pick<TripSetup, 'busy'>>
/** 录带要对得上的东西：线网、车、动力、限速和停车点。停车点挪之前的旧录带不带记号，照当时的那几样对。有一样换过，重走一遍就不会停在原处。信号只在路上有事时管用，换过信号的线才写 */
export function tapeKeyOf(networkHash: string, { train, route, isMoved, busy = 'calm' }: KeySetup, { glide, ...rest }: MetroRules): string {
  const own = limitsOf(route), { topKmh, through } = own, rows = [...rowsOf(own, !isMoved), ...(through ? rowsOf(through, !isMoved) : [])], MOST = 1_000_000_007
  const laid = rows.reduce((all, [toM, kmh]) => (all * 31 + Math.round(toM * 100) * 7 + kmh) % MOST, topKmh), { routes } = stopMarks()
  const sum = isMoved ? [false, true].flatMap((isThrough) => Object.entries(routes[pathKey(route, isThrough)] ?? {})).filter(([, { aheadM }]) => aheadM !== 0).reduce((all, [station, { aheadM }]) => (all * 31 + station.length * 199 + aheadM) % MOST, laid) : laid
  const signal = busy !== 'calm' && !isFormer() && hasNewSignal(route) ? '+signal2' : ''
  return `${networkHash.slice(0, 16)}+${train}+${sum}${signal}+${Object.values({ ...rest, ...(glide && { glide: sumOf(glide) }) }).join()}`.slice(0, 200)
}
/** 录带照哪一套规则走：现在的，换限速、换信号以前的，或都对不上 */
export function ageOf(key: string, networkHash: string, setup: KeySetup, rules: MetroRules): 'now' | 'former' | null {
  const isUnder = (former: boolean): boolean => underRules(former, () => key === tapeKeyOf(networkHash, setup, rules))
  return isUnder(false) ? 'now' : isUnder(true) ? 'former' : null
}
