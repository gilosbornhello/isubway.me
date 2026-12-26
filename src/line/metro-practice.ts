import type { EnergyRule } from '../core/metro-meter.ts'
import config from '../../data/shanghai/metro-practice.json'
import { isShanghai, perCity } from './city-facts.ts'
import { levelName, lineCabOf, type WayId } from './metro-cabs.ts'
import { startsOf } from './metro-drive.ts'
import type { Fleet } from './metro-fleet.ts'
import { rides, type Ride } from './metro-rides.ts'
import type { RouteGeometry } from './shanghai-route.ts'

// 练习和值守在哪条线、哪一段，还有算用电的数。数和出处在 metro-practice.json。

export const PRACTICE_CONFIG = config
export const practiceRules = { timeShare: config.rules.timeShare.value, onTimeS: config.rules.onTimeS.value } as const

export function energyRuleOf({ lengthM }: Pick<Fleet, 'lengthM'>): EnergyRule {
  const { emptyTPerM, loadTPerM, loadShare, rotaryFactor, efficiency } = config.energy
  return { massT: lengthM * (emptyTPerM.value + loadTPerM.value * loadShare.value), rotaryFactor: rotaryFactor.value, efficiency: efficiency.value }
}

/** 练习挑这几条：地下长车、过江、高架、短车、胶轮，站距都不长。站段用首页短程的头一段 */
const DRILL_LINES = ['1', '2', '3', '5', 'pujiang'] as const
/** 别的城写在自己的短程资料里 */
const ownDrills = perCity('metro-rides', { drills: DRILL_LINES }, (raw) => (raw as { readonly drills?: readonly string[] }).drills ?? [])
const rideOfLine = (line: string): Ride => {
  const ride = rides().find((own) => own.line === line)
  if (!ride) throw new Error(`${line} 没有短程`)
  return ride
}
export const drillRides = (): Ride[] => (isShanghai() ? DRILL_LINES : ownDrills()).map(rideOfLine)

export interface DutyLine { readonly ride: Ride; readonly way: Exclude<WayId, 'GoA1' | 'GoA2' | 'unknown'>; /** 资料的等级，给人看 */ readonly level: string }
/** 平时自动开、不用司机一直开的线，照资料里的自动化等级挑，不在这里点名。没有查到等级的不算 */
export const dutyLines = (): DutyLine[] => rides().flatMap((ride) => { const { value, level } = lineCabOf(ride.line).way; return value === 'GoA1' || value === 'GoA2' || value === 'unknown' ? [] : [{ ride, way: value, level: levelName(level) }] })
/** 值守跑几站 */
export const DUTY_STOPS = 5
/** 首页短程有的从快到终点的地方开始，往后站数不够，就往回挪，凑满几站 */
export function dutyStart(route: RouteGeometry, from: string, only?: readonly string[]): string {
  const starts = startsOf(route, only), at = starts.indexOf(from), need = DUTY_STOPS - 1
  return route.loop || starts.length - at >= need ? from : starts[Math.max(0, starts.length - need)] ?? from
}
