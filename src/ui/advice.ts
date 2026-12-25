import type { Advice } from '../core/index.ts'
import { type CurveSample, type CurveStop, indexAt } from './curve.ts'

// 结算页的那一条建议：按 docs/01 第 5.2 节的七行，从曲线里算出数来。只算，不写中文。
// 算不出合适的数时给 null，文案改用不带数的说法，不硬凑。

/** 约七成制动，见 docs/01 第 4.2 节 */
const ADVISED_BRAKE_MS2 = 0.7
/** 全常用制动，见 docs/01 第 3.1 节。只用来把减速度换成手柄百分比 */
const FULL_BRAKE_MS2 = 1
const MARKER_M = 350, APPROACH_M = 600, SLOW_KMH = 15
/** 收回牵引后靠轻制动降速，估算提前量用 */
const EASE_MS2 = 0.5
/** 中高速时还能有的加速度，估算多牵引几秒用 */
const PULL_MS2 = 0.5
/** 离限速还差这么多，才说得上可以再快 */
const SPARE_KMH = 3

export type Tip =
  | { readonly code: 'over'; readonly station: string; readonly lateM: number | null; readonly percent: number }
  | { readonly code: 'short'; readonly lastM: number | null }
  | { readonly code: 'harsh'; readonly lastM: number | null; readonly percent: number }
  | { readonly code: 'rebraking' }
  /** isDrop：限速是在这里降下来的；不是的话就是加速加过了头 */
  | { readonly code: 'overspeed'; readonly station: string; readonly aheadM: number; readonly limitKmh: number; readonly earlierM: number; readonly isDrop: boolean }
  | { readonly code: 'overspeed'; readonly station: null }
  | { readonly code: 'late'; readonly topKmh: number; readonly seconds: number | null }
  | { readonly code: 'doors'; readonly mistake: 'early' | 'side' | 'moving' }

const round5 = (value: number): number => Math.round(value / 5) * 5

export function tipOf({ code, reason }: Advice, samples: readonly CurveSample[], stops: readonly CurveStop[]): Tip {
  const at = reason.station ?? 0, stop = stops[at], fromM = stops[at - 1]?.m ?? -Infinity
  const stopM = stop?.m ?? 0, leg = stop ? samples.filter(({ m }) => m > fromM && m <= stopM + 50) : []
  const approach = leg.filter(({ m }) => m > stopM - APPROACH_M)
  switch (code) {
    case 'over': return { code, station: stop?.name ?? '', ...lateBraking(approach, stopM) }
    case 'short': return { code, lastM: slowPart(approach) }
    case 'harsh': {
      const last = approach.filter(({ speedKmh }) => speedKmh > 1).at(-1)
      return { code, lastM: slowPart(approach), percent: last ? round5(last.handle / 10) : 0 }
    }
    case 'rebraking': return { code }
    case 'overspeed': return overspeed(samples, stops)
    case 'late': {
      const topKmh = leg.reduce((top, { speedKmh }) => Math.max(top, speedKmh), 0), limits = leg.flatMap(({ limitKmh }) => limitKmh ?? [])
      const spareKmh = limits.length ? Math.max(...limits) - SPARE_KMH - topKmh : 0
      return { code, topKmh, seconds: spareKmh >= 2 ? Math.max(1, Math.round(spareKmh / 3.6 / PULL_MS2)) : null }
    }
    case 'doors': return { code, mistake: reason.code === 'closedEarly' ? 'early' : reason.code === 'wrongSide' ? 'side' : 'moving' }
  }
}

/** 最后一次制动从哪里开始，按七成算晚了多少；够早但太轻时为 null。percent 是过 350 米标该拉到的 */
function lateBraking(approach: readonly CurveSample[], stopM: number): { readonly lateM: number | null; readonly percent: number } {
  let start: CurveSample | undefined, wasBraking = false
  for (const sample of approach) {
    if (sample.m > stopM) break
    const isBraking = sample.handle < 0 && sample.speedKmh > 0
    if (isBraking && !wasBraking) start = sample
    wasBraking = isBraking
  }
  const speedMs = (start ?? approach.at(-1))?.speedKmh ?? 0, startMs = speedMs / 3.6
  const lateM = startMs * startMs / 2 / ADVISED_BRAKE_MS2 - (stopM - (start?.m ?? stopM))
  const marker = approach[indexAt(approach, stopM - MARKER_M)], markerMs = (marker?.speedKmh ?? 0) / 3.6
  const percent = round5(markerMs * markerMs / 2 / MARKER_M / FULL_BRAKE_MS2 * 100)
  return { lateM: lateM >= 1 ? lateM : null, percent: Math.max(30, Math.min(100, percent)) }
}

/** 降到 15 km/h 以后又走了多少米 */
function slowPart(approach: readonly CurveSample[]): number | null {
  const fast = approach.reduce((found, { speedKmh }, i) => (speedKmh > SLOW_KMH ? i : found), -1), from = approach[fast + 1], last = approach.at(-1)
  const lengthM = fast >= 0 && from && last ? last.m - from.m : 0
  return lengthM >= 1 ? lengthM : null
}

/** 第一次超速的地方 */
function overspeed(samples: readonly CurveSample[], stops: readonly CurveStop[]): Tip {
  const index = samples.findIndex(({ speedKmh, limitKmh }) => limitKmh !== null && speedKmh > limitKmh + 0.01), over = samples[index]
  const next = over && stops.find(({ m }) => m > over.m)
  if (!over || over.limitKmh === null || !next) return { code: 'overspeed', station: null }
  const { limitKmh } = over, before = samples[index - 1], isDrop = (before?.limitKmh ?? 0) > limitKmh
  const speedMs = over.speedKmh / 3.6, limitMs = limitKmh / 3.6
  return { code: 'overspeed', station: next.name, aheadM: next.m - over.m, limitKmh, earlierM: Math.max(10, Math.ceil((speedMs * speedMs - limitMs * limitMs) / 2 / EASE_MS2 / 10) * 10), isDrop }
}
