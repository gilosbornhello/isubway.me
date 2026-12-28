import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createLimitWatch, type DriveMode, type LimitSight, type LimitWatch } from '../../src/app/metro-limits-run.ts'
import type { SpeedLimit } from '../../src/core/metro-atc.ts'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroRules, type MetroSim, type MetroSnapshot } from '../../src/core/metro.ts'
import { planTrip, type TripPlan } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 全网限速共用：资料、一趟车，和一个只照画面提示开的司机。

export const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
export const routes = createShanghaiRoutes(network)
const own = new Set(network.lines.map(({ id }) => id))
export const drivable = network.routes.filter(({ line }) => own.has(line))
export const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }

export interface Trip { readonly sim: MetroSim; readonly watch: LimitWatch; readonly rules: MetroRules; readonly plan: TripPlan; readonly limits: readonly SpeedLimit[]; step(command: Partial<MetroCommand>): readonly MetroEvent[] }
export function tripOf(route: string, { from, to, only, mode = 'limits' }: { readonly from?: string; readonly to?: string; readonly only?: readonly string[]; readonly mode?: DriveMode } = {}, on = routes): Trip {
  const geometry = on.route(route), fleet = fleetOf(route), rules = rulesOf(fleet), plan = planTrip(geometry, from, to, only)
  return tripFrom(plan, tripLimits(limitsOf(route), plan, geometry.loop), fleet.lengthM, rules, mode)
}
export function tripFrom(plan: TripPlan, limits: readonly SpeedLimit[], lengthM: number, rules: MetroRules, mode: DriveMode = 'limits'): Trip {
  const sim = createMetroSim(plan.stopsM, rules), watch = createLimitWatch({ mode, plan, limits, lengthM, rules })
  return {
    sim, watch, rules, plan, limits,
    step(command) {
      const all = { ...IDLE, ...command }, before = sim.snapshot(), events = sim.step(watch.before(all, before))
      watch.after(before, sim.snapshot(), events, all.handle)
      return events
    },
  }
}

const DECIDE_TICKS = 10
/** 每 0.2 秒看一次画面，照提示动手柄：该降速就拉到提示的力度，快到限速就回零，低了再推 */
export function pilotOf(rules: MetroRules, assist = false): (now: MetroSnapshot, sight: LimitSight) => Partial<MetroCommand> {
  let isBraking = false, handle = 0
  return (now, sight) => {
    const { v, door, stop, needMs2, tick } = now
    if (v === 0) isBraking = false
    if (!door.locked || (v === 0 && stop.alignment === 'ok')) {
      handle = 0
      return { handle, assist, door: door.state === 'closed' ? 'open' : door.state === 'open' && door.boarded === 1 && !now.finished ? 'close' : 'none' }
    }
    if (tick % DECIDE_TICKS === 0) {
      // 自己进站：快停时松到三成，停得不冲
      if (!assist && needMs2 >= (v > 3 ? rules.assistMs2 : 0.3)) isBraking = true
      const station = isBraking ? needMs2 : 0, slow = sight.shouldBrake ? sight.needMs2 : 0, ms2 = Math.max(station, slow)
      if (ms2 > 0) handle = -Math.min(1000, Math.round(ms2 / rules.serviceBrakeMs2 * 1000))
      else if (sight.isNear || v * 3.6 > sight.limitKmh - 3) handle = 0
      else if (v * 3.6 < sight.limitKmh - 6 && sight.needMs2 < 0.3) handle = 1000
      else if (handle < 0) handle = 0
    }
    return { handle, assist }
  }
}

export interface Driven { readonly events: readonly MetroEvent[]; readonly fastestOverKmh: number; readonly seconds: number; /** 自动制动和紧急制动的次数 */ readonly interventions: number }
export function driveTrip({ sim, watch, rules, step }: Trip, assist = false): Driven {
  const drive = pilotOf(rules, assist), events: MetroEvent[] = []
  let now = sim.snapshot(), sight = watch.sight(now)
  for (let i = 0; i < 1_500_000 && !now.finished; i++) {
    if (i % DECIDE_TICKS === 0) sight = watch.sight(now)
    events.push(...step(drive(now, sight)))
    now = sim.snapshot()
  }
  assert.ok(now.finished, '一直没开完')
  const { samples, score } = watch.report(), braked = ['serviceBrake', 'overspeedEmergency', 'manualEmergency']
  return {
    events, seconds: now.timeS, fastestOverKmh: samples.reduce((most, { speedKmh, limitKmh }) => Math.max(most, speedKmh - (limitKmh ?? 0)), -Infinity),
    interventions: score?.reasons.reduce((sum, reason) => sum + (braked.includes(reason.code) && 'count' in reason.values ? reason.values.count : 0), 0) ?? 0,
  }
}
