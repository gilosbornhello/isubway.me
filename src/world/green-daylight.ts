import type { Vector3 } from 'three'

// 一天里的光只在这里算：天色、天光、阳光和影子跟着 night、cloud 两个数走，别处只读结果。
// 两个数都是 0 时，下面每一项正好是 1 或原来的颜色，画面和没有昼夜时一样。夜里和阴天的数值是示意，按看得清楚定的。

type Rgb = readonly [number, number, number]
export interface Daylight {
  /** 乘在所有不发光的面上 */
  readonly daylight: Rgb
  /** 直射的一份还剩几成。阴天和夜里没有明显的向阳面 */
  readonly sunlight: number
  /** 地上的影子有多深，1 是晴天 */
  readonly shadeK: number
  readonly horizon: Rgb
  readonly zenith: Rgb
}
/** 城市的夜空被灯火映成灰橙，不是黑的；楼和树的体块要看得清 */
const NIGHT = { daylight: [0.51, 0.525, 0.6], horizon: [0.385, 0.335, 0.3], zenith: [0.125, 0.135, 0.185] } as const
/** 阴天整体暗一点、偏灰，天上没有蓝色 */
const CLOUD = { daylight: [0.83, 0.85, 0.875], horizon: [0.74, 0.765, 0.775], zenith: [0.6, 0.64, 0.67] } as const
const mix = (a: number, b: number, t: number): number => a + (b - a) * t
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
const unit = (v: number): number => Math.max(0, Math.min(1, v))

export function daylightOf(night: number, cloud: number, day: { readonly horizon: Rgb; readonly zenith: Rgb }): Daylight {
  const n = unit(night), k = unit(cloud)
  return {
    daylight: blend(blend([1, 1, 1], CLOUD.daylight, k), NIGHT.daylight, n),
    sunlight: (1 - 0.8 * k) * (1 - 0.5 * n), shadeK: (1 - 0.82 * k) * (1 - 0.6 * n),
    horizon: blend(blend(day.horizon, CLOUD.horizon, k), NIGHT.horizon, n), zenith: blend(blend(day.zenith, CLOUD.zenith, k), NIGHT.zenith, n),
  }
}

export interface DaylightUniforms { readonly night: { value: number }; readonly cloud: { value: number }; readonly daylight: { value: Vector3 }; readonly sunlight: { value: number }; readonly shadeK: { value: number }; readonly horizon: { value: Vector3 }; readonly zenith: { value: Vector3 } }
/** 每帧写一遍，共用这组参数的材质都跟着变 */
export function applyDaylight(uniforms: DaylightUniforms, day: { readonly horizon: Rgb; readonly zenith: Rgb }): void {
  const own = daylightOf(uniforms.night.value, uniforms.cloud.value, day)
  uniforms.sunlight.value = own.sunlight
  uniforms.shadeK.value = own.shadeK
  uniforms.daylight.value.set(...own.daylight)
  uniforms.horizon.value.set(...own.horizon)
  uniforms.zenith.value.set(...own.zenith)
}
