import { isOnTime } from '../core/on-time.ts'
import type { CurvePoint, StopRecord, TripRecord, TripSetup } from './journal.ts'

// 和自己比：同一趟车以前最好的一遍。只在旁边记和算，不碰这一趟怎么跑。全是纯函数，存取在 journal-store.ts。

export interface MateStop { readonly station: string; /** 从第一站开出到这里开门，几秒。没开门为 null */ readonly atS: number | null; readonly errorM: number | null }
export interface Mate {
  readonly trip: string
  /** 当时的线网、车和限速，见 tape-key.ts */
  readonly hash: string
  /** 世界时，只到分钟 */
  readonly at: string
  /** 起讫站的中文名：存满了问玩家删哪条时用，那时可能在开别的城 */
  readonly from: string; readonly to: string
  /** 越大越好。轻松开又不按时刻表的没有分，只和上一遍比 */
  readonly score: number | null
  readonly stops: readonly MateStop[]
  readonly points: readonly (readonly [m: number, speedKmh: number, atS: number])[]
}

/** 同一趟：交路、起讫、停法、车、开法、天气、停车点和按不按时刻表都一样。停车点挪之前的那一遍另存，不和现在的比，也不盖掉。路上有事的不比 */
export const mateKeyOf = ({ route, service, from, to, train, mode, sky, isMoved }: Pick<TripSetup, 'route' | 'service' | 'from' | 'to' | 'train' | 'mode' | 'sky' | 'isMoved'>, isTimed: boolean): string =>
  [route, service ?? 'all', from, to, train, mode, sky.weather, isTimed ? 'timed' : 'free', ...(isMoved ? ['moved'] : [])].join('|')

const wasOnTime = ({ plan, fact }: StopRecord): boolean => plan?.arriveS != null && fact.arriveS !== null && isOnTime(fact.arriveS - plan.arriveS)
/** 按限速开的照成绩单；轻松开但按时刻表的，照准点的站占几成 */
export function mateScore({ isTimed, stops }: Pick<TripRecord, 'isTimed' | 'stops'>, total: number | null): number | null {
  if (total !== null) return total
  const called = stops.slice(1)
  return isTimed && called.length > 0 ? called.filter(wasOnTime).length / called.length * 100 : null
}
const meanErrorM = ({ stops }: Pick<Mate, 'stops'>): number => { const own = stops.slice(1).map(({ errorM }) => Math.abs(errorM ?? 9)); return own.reduce((sum, errorM) => sum + errorM, 0) / Math.max(1, own.length) }
/** 没有分的总是换成新的；同分比停得准，再一样就留先开的 */
export function isBetter(next: Mate, old: Mate): boolean {
  if (next.score === null || old.score === null) return true
  return next.score !== old.score ? next.score > old.score : meanErrorM(next) < meanErrorM(old)
}

/** 到每一站比那遍晚几秒，早了为负。有一遍没开门的站为 null */
export const gapsOf = (now: Pick<Mate, 'stops'>, old: Pick<Mate, 'stops'>): (number | null)[] => now.stops.map(({ atS }, i) => { const before = old.stops[i]?.atS ?? null; return atS === null || before === null ? null : atS - before })
/** 哪两站之间差得最多。index 是后一站 */
export function widestOf(gaps: readonly (number | null)[]): { readonly index: number; readonly gapS: number } | null {
  let widest: { readonly index: number; readonly gapS: number } | null = null
  for (let i = 1; i < gaps.length; i++) {
    const a = gaps[i - 1] ?? null, b = gaps[i] ?? null
    if (a !== null && b !== null && Math.abs(b - a) > Math.abs(widest?.gapS ?? 0)) widest = { index: i, gapS: b - a }
  }
  return widest
}

/** 存下来约十 KB 以内，图上看不出差别 */
const MOST_POINTS = 320
export function pointsOf(points: readonly CurvePoint[]): Mate['points'] {
  const every = Math.max(1, Math.ceil(points.length / MOST_POINTS))
  return points.filter((_, i) => i % every === 0 || i === points.length - 1).map(([m, speedKmh, , , atS]) => [Math.round(m), speedKmh, Math.round(atS)])
}
