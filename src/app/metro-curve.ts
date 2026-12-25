import type { MetroSnapshot } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { CurveSample, CurveStop } from '../ui/curve.ts'

// 全网驾驶这一趟的速度曲线和停准记录。只看不改，不影响仿真。

/** 每 5 步一个，与三站任务相同 */
const SAMPLE_TICKS = 5

export interface CurveLog {
  readonly samples: readonly CurveSample[]
  readonly stops: readonly CurveStop[]
  /** 每走一步调用。limitKmh 没有资料就给 null */
  note(now: MetroSnapshot, handle: number, limitKmh: number | null): void
  /** 在第几站开了门 */
  opened(stop: number, now: MetroSnapshot): void
  /** 重开：tick 之后的都作废。从头再开给 0 */
  cut(tick: number): void
}

export function createCurveLog({ stations, stopsM }: Pick<TripPlan, 'stations' | 'stopsM'>, nameOf: (station: string) => string): CurveLog {
  let samples: { readonly tick: number; readonly sample: CurveSample }[] = [], errors: { readonly tick: number; readonly stop: number; readonly errorM: number }[] = []
  return {
    get samples() { return samples.map(({ sample }) => sample) },
    get stops() {
      return stations.map((station, i) => ({ m: stopsM[i] ?? 0, station, name: nameOf(station), errorM: errors.find(({ stop }) => stop === i)?.errorM ?? null }))
    },
    note({ tick, x, v, timeS }, handle, limitKmh) {
      if (tick % SAMPLE_TICKS !== 0) return
      const last = samples.at(-1)?.sample, speedKmh = Math.abs(v) * 3.6
      if (last && speedKmh === 0 && last.speedKmh === 0 && last.m === x && last.handle === handle) return // 停着不动，不必一直记
      samples.push({ tick, sample: { m: x, speedKmh, limitKmh, handle, atS: timeS } })
    },
    opened(stop, { tick, x }) { errors.push({ tick, stop, errorM: x - (stopsM[stop] ?? x) }) },
    cut(tick) {
      samples = samples.filter((own) => own.tick < tick)
      errors = errors.filter((own) => own.tick < tick)
    },
  }
}
