import { type CurveSample, thin } from '../ui/curve.ts'
import type { PastCurve } from '../ui/result.ts'
import type { CurveRecord, Store } from './store.ts'

// 上一趟的曲线从哪来、这一趟的怎么存。同一趟指同一条线、同样的起讫和停法。

/** 每格最多留四点，存下来约四十 KB，叠在图上看不出差别 */
const BUCKETS = 350
const round = (value: number, per: number): number => Math.round(value * per) / per

export interface CurveMemory {
  readonly previous: PastCurve | null
  /** 开完一趟：它成为下一次的「上次」。返回这一趟该对照的那条 */
  finish(samples: readonly CurveSample[]): PastCurve | null
}

export function rememberCurve(store: Pick<Store, 'loadCurve' | 'saveCurve'>, trip: string, hash: string): CurveMemory {
  const saved = store.loadCurve(trip)
  let previous: PastCurve | null = saved && { samples: saved.points.map(([m, speedKmh, limitKmh, handle, atS]) => ({ m, speedKmh, limitKmh, handle, atS })), isStale: saved.hash !== hash }
  return {
    get previous() { return previous },
    finish(samples) {
      const compared = previous
      previous = { samples: thin(samples, BUCKETS), isStale: false } // 存不下也不妨碍这次打开页面时对照
      store.saveCurve({ trip, hash, points: previous.samples.map(({ m, speedKmh, limitKmh, handle, atS }): CurveRecord['points'][number] => [round(m, 10), round(speedKmh, 10), limitKmh, handle, round(atS, 10)]) })
      return compared
    },
  }
}
