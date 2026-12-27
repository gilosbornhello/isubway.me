import type { Busy } from '../core/metro-events.ts'
import type { Grip } from '../core/metro-grip.ts'
import type { MetroRules, MetroWorld } from '../core/metro.ts'
import { lineCabOf } from '../line/metro-cabs.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { isUngated } from '../line/gate-gaps.ts'
import { callsOf, doorOf } from '../line/metro-doors.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import { gateOf } from '../line/metro-gates.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import type { TripSetup } from './journal.ts'
import { blockingOf, createEventWatch, type EventWatch } from './metro-events-run.ts'

// 由种子排出这一趟路上的事。开车、接着开、回看都从这里要，三处才一模一样。不碰页面。

export interface EventTrain { readonly rules: MetroRules; readonly lengthM: number; /** 同一颗种子，路上的事一样。回看和接着开靠它 */ readonly seed: number }
/** 平常时没有人看着，返回 undefined */
export function watchEvents(route: RouteGeometry, plan: TripPlan, { rules, lengthM, seed }: EventTrain, busy: Busy, isDuty = false): EventWatch | undefined {
  if (busy === 'calm' && !isDuty) return undefined
  const limits = tripLimits(limitsOf(route.id), plan, route.loop)
  return createEventWatch({ seed, busy, isDuty, plan, limits, lengthM, blocking: blockingOf(lineCabOf(route.info.line).signal.value), rules })
}
/** 依次各站的站台门停偏多少米以内才开，没有站台门的是 null */
export const gatesOf = (stations: readonly string[]): (number | null)[] => stations.map((station) => gateOf(station)?.toleranceM ?? null)
/** 记进这一趟的设定。一座有站台门的站都没有就不记，和原来一样。给了 on，门先不画的那几站按没有站台门的规则走，见 gate-gaps.ts */
export function gatesFor(stations: readonly string[], on?: { readonly route: string; readonly service?: ServiceId | undefined }): Pick<TripSetup, 'gatesM'> {
  const gatesM = gatesOf(stations), calls = callsOf(stations)
  if (!gatesM.some((own) => own !== null)) return {}
  return { gatesM: on ? gatesM.map((own, i) => { const station = stations[i] ?? ''; return isUngated(on.route, station, doorOf(on.route, station, on.service, calls[i]).side) ? null : own }) : gatesM }
}
/** 交给仿真的：哪站人多、哪段轨面湿、哪站有站台门。都没有就不给，和原来一样。站台门照这一趟的设定，不现查：旧记录里没有 */
export const worldOf = (events: EventWatch | undefined, grip: Grip | undefined, { gatesM }: Pick<TripSetup, 'gatesM'> = {}): { readonly world?: MetroWorld } =>
  (events || grip || gatesM ? { world: { ...events?.world, ...(grip && { grip }), ...(gatesM && { gateM: (stop: number) => gatesM[stop] ?? null }) } } : {})
