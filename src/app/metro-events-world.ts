import type { Busy } from '../core/metro-events.ts'
import type { Grip } from '../core/metro-grip.ts'
import type { MetroRules, MetroWorld } from '../core/metro.ts'
import { lineCabOf } from '../line/metro-cabs.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { blockingOf, createEventWatch, type EventWatch } from './metro-events-run.ts'

// 由种子排出这一趟路上的事。开车、接着开、回看都从这里要，三处才一模一样。不碰页面。

export interface EventTrain { readonly rules: MetroRules; readonly lengthM: number; /** 同一颗种子，路上的事一样。回看和接着开靠它 */ readonly seed: number }
/** 平常时没有人看着，返回 undefined */
export function watchEvents(route: RouteGeometry, plan: TripPlan, { rules, lengthM, seed }: EventTrain, busy: Busy, isDuty = false): EventWatch | undefined {
  if (busy === 'calm' && !isDuty) return undefined
  const limits = tripLimits(limitsOf(route.id), plan, route.loop)
  return createEventWatch({ seed, busy, isDuty, plan, limits, lengthM, blocking: blockingOf(lineCabOf(route.info.line).signal.value), rules })
}
/** 交给仿真的：哪站人多、哪段轨面湿。都没有就不给，和原来一样 */
export const worldOf = (events: EventWatch | undefined, grip: Grip | undefined): { readonly world?: MetroWorld } => (events || grip ? { world: { ...events?.world, ...(grip && { grip }) } } : {})
