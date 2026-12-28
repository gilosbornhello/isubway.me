import { LEAD_S } from '../core/metro-duty.ts'
import type { PlannedEvent } from '../core/metro-events.ts'
import { aheadAt, flowAt, type Breaks, type LineRun, type Place } from '../core/metro-traffic.ts'
import { shapeOfTrain, trainOf } from '../line/metro-cabs.ts'
import { doorOf, type DoorSide } from '../line/metro-doors.ts'
import { planTraffic, USUAL_CLOCK_S, type Traffic } from '../line/metro-traffic.ts'
import type { Hour } from '../line/metro-weather.ts'
import type { RouteGeometry, ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { OtherTrain } from '../world/exterior-others.ts'
import type { TripSetup } from './journal.ts'
import type { LeaveNote } from './metro-run.ts'

// 路上别的车现在在哪里：开车、接着开、回看都从这里问。只看钟、种子和自己离站的流水，所以三处一样。
// 只交给画面和声音，不回到仿真里去。

export type TripClock = NonNullable<TripSetup['clock']>
/** 不按时刻表开的，白天当作 10 点，夜里当作 20 点半 */
export const clockOf = (hour: Hour, timing: { readonly startS: number; readonly departS?: number } | null): TripClock => {
  const startS = timing?.startS ?? USUAL_CLOCK_S[hour]
  return { startS, departS: timing?.departS ?? startS + LEAD_S }
}

export interface TrafficOptions {
  readonly routes: ShanghaiRoutes; readonly route: RouteGeometry; readonly stations: readonly string[]
  readonly only?: readonly string[] | undefined
  readonly clock: TripClock; readonly seed: number
  readonly breaks?: Breaks
  /** 见 TrafficTrip */
  readonly halts?: readonly number[] | undefined
  readonly eased?: boolean | undefined
  /** 这一趟路上的事，里面有没有「前车未走」 */
  readonly events?: readonly PlannedEvent[]
}
export interface TrafficWatch {
  readonly plan: Traffic
  /** timeS 是游戏时间，leaves 是到现在为止的流水；以后的几条会自己略过 */
  at(timeS: number, frontM: number, leaves: readonly LeaveNote[]): OtherTrain[]
}
/** 比画得出的距离宽一些，真正画不画由画面定 */
const NEAR_M = 1700

/** 自己几点从各站开始关门；没停就过去的按经过的时刻 */
export function leftAt(leaves: readonly LeaveNote[], timeS: number, startS: number): number[] {
  const left: number[] = []
  for (const { kind, stop, timeS: at } of leaves) {
    if (at > timeS) break
    if (kind === 'closing' || kind === 'passed') left[stop] = startS + at
    if (kind === 'reopened') delete left[stop]
  }
  return left
}

export function watchTraffic({ routes, route, stations, only, clock: { startS, departS }, seed, breaks, halts, eased, events = [] }: TrafficOptions): TrafficWatch {
  const plan = planTraffic({ routes, route, plan: { stations }, only, clockS: startS, departS, seed, breaks, halts, eased }), { flows, ahead, headwayS } = plan, event = events.find((own) => own.kind === 'ahead')
  const looks = new Map<string, Pick<OtherTrain, 'fleet' | 'shape'>>()
  /** 车头上写着线号，所以线不同就算另一种车 */
  function lookOf(own: RouteGeometry, line: string): Pick<OtherTrain, 'fleet' | 'shape'> {
    const key = `${own.id}|${line}`, known = looks.get(key), train = trainOf(own.id, null), look = known ?? { fleet: `${train.fleet.id}|${line}`, shape: shapeOfTrain(train, line) }
    if (!known) looks.set(key, look)
    return look
  }
  /** 停着的那一站开哪一侧门。没有资料就两侧一起 */
  function sideOf({ id, info, lengthM, loop }: RouteGeometry, { stopsM }: LineRun, stop: number, way: OtherTrain['way']): DoorSide | null {
    // 对向的车每站都排了，停的地方又挪过，照第几站认
    if (way !== 'ahead') { const own = info.stops[stop % info.stops.length]; return own ? doorOf(id, own.station).side : null }
    const anyM = stopsM[stop] ?? 0, m = loop ? anyM - Math.floor(anyM / lengthM) * lengthM : anyM, at = info.stops.find((own) => Math.abs(own.m - m) < 1)
    return at ? doorOf(id, at.station).side : null
  }
  const trainFrom = (own: RouteGeometry, run: LineRun, way: OtherTrain['way'], { x, v, stop, door, shown = 1 }: Place, line = own.info.line, id?: string): OtherTrain[] =>
    [{ ...(id !== undefined && { id }), ...lookOf(own, line), way, frontM: x, speedMs: v, door, doorSide: door > 0 ? sideOf(own, run, stop, way) : null, shown }]
  const inside = ({ loop, lengthM }: RouteGeometry, m: number): number => (loop ? m : Math.max(0, Math.min(lengthM, m)))
  return {
    plan,
    at(timeS, frontM, leaves) {
      const clockS = startS + timeS, here = route.poseAt(inside(route, frontM))
      const facing = flows.flatMap(({ route: own, options, lineOf }, i) => flowAt(options, clockS).flatMap((place) => {
        const { x, z } = own.poseAt(inside(own, place.x))
        return Math.hypot(x - here.x, z - here.z) < NEAR_M ? trainFrom(own, options.run, own === flows[0]?.route ? 'opposite' : 'beside', place, lineOf(place.id), `${i} ${place.id}`) : []
      }))
      const closed = event && leaves.find(({ kind, stop, timeS: at }) => kind === 'closed' && stop === event.stop && at <= timeS)
      const front = aheadAt(ahead, clockS, leftAt(leaves, timeS, startS), event && { event, startS: closed ? startS + closed.timeS : null })
      return [...((headwayS > 0 || event) && front.x - frontM < NEAR_M ? trainFrom(route, ahead.run, 'ahead', front) : []), ...facing]
    },
  }
}
