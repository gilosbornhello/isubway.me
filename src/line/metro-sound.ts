import config from '../../data/shanghai/metro-sound.json'
import type { Fleet } from './metro-fleet.ts'

// 每种车型合成声音用的数，全部推定，见 metro-sound.md。内容由 metro-sound-check.ts 核对。

export const SOUND_CONFIG: unknown = config

/** 形状与 src/audio/params.ts 的 TrainSound 相同，这一层不能引用它 */
export interface FleetSound { readonly motorHzPerMs: number; readonly inverterHz: number; readonly cars: number; readonly carLengthM: number; readonly isTyred: boolean }

export function trainSoundOf({ type, cars, lengthM }: Pick<Fleet, 'type' | 'cars' | 'lengthM'>): FleetSound {
  const { gearRatio, polePairs, wheelM, inverterHz } = config.classes[type]
  return { motorHzPerMs: gearRatio.value * polePairs.value / (Math.PI * wheelM.value), inverterHz: inverterHz.value, cars, carLengthM: lengthM / cars, isTyred: type === 'APM' }
}
