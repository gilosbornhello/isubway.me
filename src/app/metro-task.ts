import type { Busy } from '../core/metro-events.ts'
import type { DrillId } from '../core/metro-drill.ts'
import type { Sky, Weather } from '../line/metro-weather.ts'

/** 从「练习和值守」带到全网驾驶页的一件事 */
export type MetroTask =
  | { readonly kind: 'drill'; readonly id: DrillId; readonly line: string; readonly sky: Sky }
  | { readonly kind: 'duty'; readonly line: string; readonly busy: Busy; readonly sky: Sky }

/** 最好成绩的名字：哪一项、哪条线。雨天另算 */
export const bestName = (id: DrillId | 'duty', line: string, weather: Weather): string => `${id}:${line}${weather === 'rain' ? ':rain' : ''}`
