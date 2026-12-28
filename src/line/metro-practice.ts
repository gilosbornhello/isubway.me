import type { EnergyRule } from '../core/metro-meter.ts'
import legs from '../../data/shanghai/metro-legs.json'
import config from '../../data/shanghai/metro-practice.json'
import { isShanghai, perCity } from './city-facts.ts'
import { levelName, lineCabOf, type WayId } from './metro-cabs.ts'
import { startsOf } from './metro-drive.ts'
import type { Fleet } from './metro-fleet.ts'
import { lineRides, rides, type Ride } from './metro-rides.ts'
import type { RouteGeometry } from './shanghai-route.ts'

// 练习和值守在哪条线、哪一段，还有算用电的数。数和出处在 metro-practice.json。

export const PRACTICE_CONFIG = config
export const practiceRules = { timeShare: config.rules.timeShare.value, onTimeS: config.rules.onTimeS.value } as const

export function energyRuleOf({ lengthM }: Pick<Fleet, 'lengthM'>): EnergyRule {
  const { emptyTPerM, loadTPerM, loadShare, rotaryFactor, efficiency } = config.energy
  return { massT: lengthM * (emptyTPerM.value + loadTPerM.value * loadShare.value), rotaryFactor: rotaryFactor.value, efficiency: efficiency.value }
}

/** 别的城挑几条，写在自己的短程资料里 */
const ownDrills = perCity('metro-rides', { drills: [] as readonly string[] }, (raw) => (raw as { readonly drills?: readonly string[] }).drills ?? [])
const rideOfLine = (line: string): Ride => {
  const ride = rides().find((own) => own.line === line)
  if (!ride) throw new Error(`${line} 没有短程`)
  return ride
}
/** 上海每条线都能练，开首页短程的头一段 */
export const drillRides = (): readonly Ride[] => (isShanghai() ? lineRides() : ownDrills().map(rideOfLine))
export interface DrillLeg { readonly from: string; readonly to: string; readonly km: number; /** 参考时分，推定 */ readonly runS: number }
const LEGS = legs.of as unknown as Readonly<Record<string, readonly [to: string, km: number, runS: number]>> // JSON 推不出定长的数组，内容由 metro-practice.test.ts 核对
/** 练的是哪一段。只有上海写了 */
export function drillLeg({ line, stations }: Pick<Ride, 'line' | 'stations'>): DrillLeg | null {
  const own = isShanghai() ? LEGS[line] : undefined
  return own ? { from: stations[0] ?? '', to: own[0], km: own[1], runS: own[2] } : null
}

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
