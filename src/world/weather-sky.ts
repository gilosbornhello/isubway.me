import type { CityUniforms } from './city-material.ts'

// 玩家选的天气换成街景用的三个数。怎么画由街、楼、树各自看这三个数，见 city-material.ts。

export type SkyKind = 'clear' | 'cloudy' | 'rain'
export const SKIES: Readonly<Record<SkyKind, { readonly cloud: number; readonly wet: number }>> = { clear: { cloud: 0, wet: 0 }, cloudy: { cloud: 0.8, wet: 0 }, rain: { cloud: 1, wet: 1 } }
export function applySky({ night, cloud, wet }: Pick<CityUniforms, 'night' | 'cloud' | 'wet'>, kind: SkyKind, isNight: boolean): void {
  const sky = SKIES[kind]
  night.value = isNight ? 1 : 0
  cloud.value = sky.cloud
  wet.value = sky.wet
}
/** 车外看，拉到这么远雨丝就淡了，再远不画 */
export const RAIN_SEEN_M = { full: 300, none: 1500 } as const
