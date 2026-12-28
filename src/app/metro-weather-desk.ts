import type { Grip } from '../core/metro-grip.ts'
import { wetShare } from '../core/metro-grip.ts'
import type { MetroSnapshot } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { Fleet } from '../line/metro-fleet.ts'
import { FAIR, gripOf, type Sky, type Weather } from '../line/metro-weather.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { createCycle } from '../ui/metro-events.ts'
import { el } from '../ui/start.ts'
import { weatherText as words } from '../ui/text.metro-weather.zh.ts'

// 选天气、算这一趟的黏着、打滑时说一句。画面由 world 那边画。平常的晴天什么也不加。

/** 打滑的话至少留这么久，免得一闪一闪，步 */
const HOLD_TICKS = 75
const WET_SAY_TICKS = 300

export interface WeatherDesk {
  /** 放在选线页底部那一行里：天气、时段，和雨天才有的一句 */
  readonly nodes: readonly HTMLElement[]
  readonly weather: Weather
  readonly sky: Sky
  /** 只有雨天、有露天段才给 */
  begin(route: RouteGeometry, plan: TripPlan, fleet: Fleet): Grip | undefined
  /** 每画一次叫一次。isAuto：系统在开就不教人动手柄 */
  update(now: MetroSnapshot, isAuto: boolean): string | null
  /** 选的是不是磁浮：没有轮子，雨天的说明不一样 */
  setGlide(isGlide: boolean): void
  /** 换成指定的天气，给练习和值守用 */
  set(sky: Sky): void
}
export function createWeatherDesk(onSky: (sky: Sky) => void): WeatherDesk {
  let sky = FAIR, grip: Grip | undefined, held: { readonly line: string; readonly fromTick: number; readonly ticks: number } | null = null, isTold = false
  const weathers = createCycle(words.label, words.names, (weather) => set({ ...sky, weather })), hours = createCycle(words.hour, words.hours, (hour) => set({ ...sky, hour })), basis = el('p', 'metro-trip-note is-basis', words.basis)
  function show(): void {
    weathers.show(sky.weather)
    hours.show(sky.hour)
    basis.hidden = sky.weather !== 'rain'
  }
  function set(next: Sky): void { sky = next; show(); onSky(next) }
  weathers.node.title = words.basis
  show()
  return {
    nodes: [weathers.node, hours.node, basis], set,
    setGlide(isGlide) { basis.textContent = weathers.node.title = isGlide ? words.glideBasis : words.basis },
    get weather() { return sky.weather },
    get sky() { return sky },
    begin(route, plan, fleet) {
      held = null
      isTold = false
      return (grip = gripOf(sky.weather, route, plan, fleet))
    },
    update(now, isAuto) {
      if (!grip || isAuto) return null
      const { tick, slip = null, v } = now
      if (held && (tick < held.fromTick || tick - held.fromTick > held.ticks || v === 0)) held = null
      if (slip) held = { line: words.slip[slip], fromTick: tick, ticks: HOLD_TICKS }
      else if (!isTold && v > 2 && wetShare(grip, now.x) > 0) { isTold = true; held = { line: words.wetAhead, fromTick: tick, ticks: WET_SAY_TICKS } }
      return held?.line ?? null
    },
  }
}
