import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { lateAt, slowed } from '../../src/app/metro-pace.ts'
import { createMetroRun, type MetroRun } from '../../src/app/metro-run.ts'
import { closeAtTicks, createDutyLog, planDuty, type DutyPlan, type DutyTrip } from '../../src/core/metro-duty.ts'
import { wetLimitMs2, wetShare } from '../../src/core/metro-grip.ts'
import { cruiseShares, LEAST_TIMED_CRUISE } from '../../src/core/metro-score.ts'
import { AUTO_PLAY, autoLevelOf, keepsHere } from '../../src/line/metro-cabs.ts'
import { planTrip, type TripPlan } from '../../src/line/metro-drive.ts'
import { dwellsOf, easesHere } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf, type Service } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { gripOf, type Weather } from '../../src/line/metro-weather.ts'
import type { ShanghaiRoutes } from '../../src/line/shanghai-route.ts'

// 按时刻表、照平时的方式从头开到尾，和页面上接的一样：时刻表、巡航、早晚、限速看守、雨天的黏着。值守的几下当场就按。

export interface TimedLeg { readonly to: string; /** 正为晚，负为早 */ readonly gapS: number; readonly errorM: number }
export interface TimedTrip {
  readonly plan: TripPlan; readonly duty: DutyPlan; readonly legs: readonly TimedLeg[]; readonly run: MetroRun
  /** 冲过停车点、过站、自动制动、紧急制动，一共几次 */
  readonly wrongs: number
  readonly overKmh: number
  /** 压在湿轨上时，制动最多用了黏着的几成 */
  readonly grip: number
}
export function rideTimed(routes: ShanghaiRoutes, id: string, { weather = 'clear', service }: { readonly weather?: Weather; readonly service?: Service } = {}): TimedTrip {
  const route = routes.route(id), fleet = fleetOf(id), rules = rulesOf(fleet), level = autoLevelOf(route.info.line), { lengthM } = fleet, plan: TripPlan = { ...planTrip(route, service?.stops[0], service?.stops.at(-1), service?.stops), ...easesHere() }, stops = plan.stations.length
  const limits = tripLimits(limitsOf(id), plan, route.loop), trip: DutyTrip = { ...plan, limits, lengthM }, duty = planDuty(trip, rules, 35_970, 36_000, dwellsOf(routes, plan.stations)), log = createDutyLog(stops, duty.startS), grip = gripOf(weather, route, plan, fleet), wetMs2 = grip ? wetLimitMs2(grip, true) : 0
  const pilot = createAutoPilot({ level, rules, play: AUTO_PLAY, stops, limits, lengthM, cruise: cruiseShares(trip, rules, LEAST_TIMED_CRUISE), closeAtTick: closeAtTicks(duty, level), lateS: lateAt(plan.eased ? slowed(duty, trip, rules) : duty), ...keepsHere(rules) })
  const watch = createLimitWatch({ mode: 'limits', plan, limits, lengthM, rules }), quiet = () => undefined, own: { run?: MetroRun } = {}
  let wrongs = 0, overKmh = 0, used = 0, was = 'none'
  const run = own.run = createMetroRun({
    plan, rules, assist: false, pilot, watch, ...(grip && { world: { grip } }), onPause: quiet, onView: quiet, onAssist: quiet,
    onEvent(event) { if (own.run) log.note(event, own.run.now); if (event.type === 'skipped' || event.type === 'endBrake' || (event.type === 'arrived' && event.errorM > 0.5)) wrongs++ },
    onStep(now) {
      const { x, v } = now, drive = own.run?.save().drive ?? 0
      if (watch.intervention !== was) { was = watch.intervention; wrongs++ }
      if (now.emergency) wrongs++
      if (now.tick % 25 === 0) overKmh = Math.max(overKmh, v * 3.6 - watch.sight(now).limitKmh)
      if (grip && drive < 0 && v > 0 && wetShare(grip, x) > 0) used = Math.max(used, -drive / wetMs2)
    },
  })
  run.frame(0)
  for (let ms = 20; !run.now.finished && ms < 12_000_000; ms += 20) { run.frame(ms); const ask = pilot.ask(run.now); if (ask && !(ask === 'close' && (pilot.closeInS(run.now) ?? 0) > 0)) pilot.confirm(ms) }
  const legs = plan.stations.slice(1).map((to, i): TimedLeg => { const { arriveS = null, errorM = null } = log.facts[i + 1] ?? {}; return { to, gapS: (arriveS ?? Infinity) - (duty.stops[i + 1]?.arriveS ?? 0), errorM: Math.abs(errorM ?? Infinity) } })
  return { plan, duty, legs, run, wrongs, overKmh, grip: used }
}
