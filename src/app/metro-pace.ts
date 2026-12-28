import type { SpeedLimit } from '../core/metro-atc.ts'
import { closeAtTicks, dutyNow, plannedElapsedS, type DutyLog, type DutyPlan, type DutyTrip } from '../core/metro-duty.ts'
import { helpOf, resistOf } from '../core/metro-glide.ts'
import { cruiseRun, cruiseShares, LEAST_TIMED_CRUISE } from '../core/metro-score.ts'
import type { MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { Pace } from '../ui/metro-guide.ts'

// 按时刻表自己开：什么时候该关门、发车，开到多快正好准点。只算，不画。

const TICKS_PER_S = 50
/** 照限速开也要晚这么多秒，就不说开多快；不催 */
const LATE_S = 5
/** 估提速、进站各要多久用的平常力度，m/s²，和比限速低多少，m/s。游戏约定 */
const PUSH_MS2 = 0.7
const STOP_MS2 = 0.65
const UNDER_MS = 3 / 3.6
/** 照提早这么多秒进站来说：有人最后几十米拉得轻，会多用几秒；准点前后各让 5 秒。游戏约定 */
const EARLY_S = 2.2
const TRIES = 12
/** 有的线有很长一段限速 20 km/h，准点的速度比那还低 */
const LEAST_MS = 3
const NEAR_MS2 = 0.35
/** 限速按车头车尾都出了那一段算 */
export interface PacePlan { readonly rules: MetroRules; readonly limits: readonly SpeedLimit[]; readonly lengthM: number }

/** 从现在起一直开 ms 这么快，限速低的地方照限速，到站停稳要多少秒 */
export function tookS({ v, x, stop }: MetroSnapshot, { rules, limits, lengthM }: PacePlan, ms: number): number {
  const endM = x + stop.distanceM, edges = [...new Set([x, endM, ...limits.flatMap(({ fromM, toM }) => [fromM, toM + lengthM]).filter((m) => m > x && m < endM)])].sort((a, b) => a - b)
  const mostAt = (m: number): number => limits.reduce((least, { fromM, toM, kmh }) => (fromM <= m && toM + lengthM > m ? Math.min(least, kmh / 3.6) : least), rules.topSpeedMs) - UNDER_MS
  // 磁浮照它自己的力度算
  const help = helpOf(rules, v), [push, brake] = rules.glide ? [rules.startAccelMs2 - help, rules.adviseMs2 + help] : [PUSH_MS2, STOP_MS2]
  let seconds = 0, at = v
  // 换一个速度，比一下子就变过去多用的时间
  const change = (to: number): void => { seconds += (to - at) ** 2 / 2 / (to > at ? push * to : brake * Math.max(1, at)); at = to }
  edges.forEach((fromM, i) => {
    const toM = edges[i + 1]
    if (toM === undefined) return
    // 限速放开的一截太短就提不上去，离站太近也提不得
    change(Math.max(1, Math.min(ms, mostAt((fromM + toM) / 2), Math.sqrt(at * at + 2 * push * (toM - fromM)), Math.sqrt(2 * brake * (endM - fromM)))))
    seconds += (toM - fromM) / at
  })
  change(0)
  return seconds
}
/** 门开着时算到该关门，关好了算到发车；走着时说开到多快正好准点，早了晚了都照剩下的时间重算 */
export function paceAt(duty: DutyPlan, facts: DutyLog['facts'], now: MetroSnapshot, pacing: PacePlan): Pace {
  const { at, index, planS, clockS } = dutyNow(duty, facts, now)
  if (planS === null || at === 'end') return { closeS: 0, departS: 0, kmh: null }
  if (at === 'stop') return { closeS: ((closeAtTicks(duty, 'GoA2')[index] ?? 0) - now.tick) / TICKS_PER_S, departS: planS - clockS, kmh: null }
  return runPace(now, pacing, planS - EARLY_S - clockS)
}
/** 走着时还剩 leftS 秒该停稳，开到多快正好 */
export function runPace(now: MetroSnapshot, pacing: PacePlan, leftS: number): Pace {
  let slow = LEAST_MS, fast = pacing.rules.topSpeedMs
  // 快进站了只看刹车；怎么开都晚了就照限速开
  if (now.needMs2 > NEAR_MS2 || tookS(now, pacing, fast) > leftS + LATE_S) return { closeS: 0, departS: 0, kmh: null }
  for (let n = 0; n < TRIES; n++) { const middle = (slow + fast) / 2; if (tookS(now, pacing, middle) > leftS) slow = middle; else fast = middle }
  return { closeS: 0, departS: 0, kmh: fast * 3.6 }
}
/** 该开多快差出这么多才换个数说，免得一秒改一回，km/h。游戏约定 */
const HELD_KMH = 3
/** 按时到站的练习：开到多快正好。每开一次要一个新的 */
export function steadyPace(pacing: PacePlan, plannedS: number): (now: MetroSnapshot, runS: number) => Pace {
  let held: Pace | null = null
  return (now, runS) => {
    const next = runPace(now, pacing, plannedS - runS)
    if (held?.kmh == null || next.kmh === null || Math.abs(next.kmh - held.kmh) >= HELD_KMH) held = next
    return held
  }
}
/** 练最省电：巡航照参考时分的这么多倍来，省下的时间留给最后滑；比最多的时间早这么多秒到。游戏约定 */
const SAVE_SHARE = 1.07
const SPARE_S = 12
/** 算过滑得到才叫松手，慢了这么多秒才又叫推，免得来回改 */
const REGRET_S = 8
/** 还没到刹车的地方就慢成这样，算滑不到，m/s */
const LEAST_COAST_MS = 25
/** 现在松手，滑到该刹车的地方再刹停，还要多少秒。滑不到是 Infinity */
export function coastS({ v, stop: { distanceM } }: MetroSnapshot, { rules }: PacePlan): number {
  let at = v, leftM = distanceM, seconds = 0
  while (at > LEAST_COAST_MS) {
    const brakeMs2 = rules.adviseMs2 + helpOf(rules, at)
    if (at * at / 2 / brakeMs2 >= leftM) return seconds + at / brakeMs2
    leftM -= at
    at -= resistOf(rules, at)
    seconds++
  }
  return Infinity
}
/** 最省电的练习，只给磁浮：阻力大，一早松手滑不到站，要先推到省电的车速，最后一长段再滑。每开一次要一个新的 */
export function savingPace(pacing: PacePlan, plannedS: number, mostS: number): (now: MetroSnapshot, runS: number) => Pace {
  const paceOf = steadyPace(pacing, plannedS * SAVE_SHARE)
  let kmh: number | null = null, coasts = false
  return (now, runS) => {
    if (!coasts) kmh = paceOf(now, runS).kmh ?? kmh
    coasts = coastS(now, pacing) <= mostS - SPARE_S - runS + (coasts ? REGRET_S : 0)
    return { closeS: 0, departS: 0, kmh, saves: coasts ? 'coast' : 'hold' }
  }
}
/** 最平稳的练习，只给磁浮：推得轻，提速久，照参考时分的这么多倍来。游戏约定 */
const SOFT_SHARE = 1.11
export function softPace(pacing: PacePlan, plannedS: number): (now: MetroSnapshot, runS: number) => Pace {
  const paceOf = steadyPace(pacing, plannedS * SOFT_SHARE)
  return (now, runS) => ({ ...paceOf(now, runS), saves: 'soft' })
}
/** 一段长过这么多，才照系统的慢巡航算走到哪里该用多久。大站车一段十几公里，照理想驾驶按比例放慢来比，走在快的一截会以为晚了，赶起来就早到。短的一段差不出几秒，照旧。游戏约定 */
const LONG_M = 10_000
/** 只给系统看早晚用，各站几点到、几点开不变 */
export const slowed = (duty: DutyPlan, trip: DutyTrip, rules: MetroRules): DutyPlan => {
  const { stopsM } = trip, shares = cruiseShares(trip, rules, LEAST_TIMED_CRUISE)
  return { ...duty, runs: duty.runs.map((run, i) => { const fromM = stopsM[i] ?? 0, toM = stopsM[i + 1] ?? 0; return toM - fromM < LONG_M ? run : { ...run, ideal: cruiseRun(fromM, toM, trip, rules, shares[i + 1] ?? 1) } }) }
}
/** 走在路上时比计划晚多少秒，早了是负的 */
export const lateAt = (duty: DutyPlan) => ({ tick, x, stop }: MetroSnapshot): number => {
  const leg = stop.index - 1, departS = duty.stops[leg]?.departS
  return departS == null ? 0 : duty.startS + tick / TICKS_PER_S - departS - plannedElapsedS(duty, leg, x)
}
