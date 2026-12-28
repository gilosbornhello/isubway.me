import type { Grip } from '../core/metro-grip.ts'
import config from '../../data/shanghai/metro-weather.json'
import type { TripPlan } from './metro-drive.ts'
import type { Fleet } from './metro-fleet.ts'
import type { RouteGeometry } from './shanghai-route.ts'

// 天气对行车的影响：只有雨天、只有露天段。数和出处在 metro-weather.json。

export const WEATHER_CONFIG = config
export type Weather = 'clear' | 'cloudy' | 'rain'
/** 时段。和天气各选各的，只改画面 */
export type Hour = 'day' | 'night'
export interface Sky { readonly weather: Weather; readonly hour: Hour }
export const FAIR: Sky = { weather: 'clear', hour: 'day' }

/** 这一趟露天的里程，和 plan.stopsM 同一个起点。环线绕过起点时接着往后排。多留一截，车头过了终点也算得到 */
export function openTrack({ structures, lengthM, loop }: Pick<RouteGeometry, 'structures' | 'lengthM' | 'loop'>, { stopsM }: Pick<TripPlan, 'stopsM'>): { readonly fromM: number; readonly toM: number }[] {
  const lastM = (stopsM.at(-1) ?? 0) + 500, laps = loop ? Math.ceil(lastM / lengthM) : 1, spans: { fromM: number; toM: number }[] = []
  for (let lap = 0; lap < laps; lap++) for (const { fromM, toM, structure } of structures) {
    if (structure !== 'elevated' && structure !== 'surface') continue
    const own = { fromM: fromM + lap * lengthM, toM: toM + lap * lengthM }, previous = spans.at(-1)
    if (previous && previous.toM >= own.fromM - 0.01) previous.toM = own.toM
    else spans.push(own)
  }
  return spans
}
/** 不下雨、全程在洞里，就没有黏着这回事 */
export function gripOf(weather: Weather, route: Pick<RouteGeometry, 'structures' | 'lengthM' | 'loop'>, plan: Pick<TripPlan, 'stopsM'>, { type, lengthM, glide }: Pick<Fleet, 'type' | 'lengthM' | 'glide'>): Grip | undefined {
  if (weather !== 'rain' || glide) return undefined // 高速磁浮没有轮子，不靠黏着
  const wet = openTrack(route, plan), { wetMu, driveShare, brakeShare, keep } = type === 'APM' ? config.tyre : config.steel
  return wet.length === 0 ? undefined : { wet, lengthM, wetMu: wetMu.value, driveShare: driveShare.value, brakeShare: brakeShare.value, keep: keep.value }
}
