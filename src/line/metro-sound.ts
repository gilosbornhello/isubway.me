import config from '../../data/shanghai/metro-sound.json'
import { perCity } from './city-facts.ts'
import type { Fleet } from './metro-fleet.ts'

// 每种车型合成声音用的数，全部推定，见 metro-sound.md。内容由 metro-sound-check.ts 核对。

export const SOUND_CONFIG: unknown = config

type SoundClass = (typeof config)['classes']['A']
/** 各城只写自己用得到的车型。内容由 soundProblems 核对 */
const classes = perCity('metro-sound', config, (raw) => (raw as { readonly classes: Readonly<Partial<Record<Fleet['type'], SoundClass>>> }).classes)

/** 形状与 src/audio/params.ts 的 TrainSound 相同，这一层不能引用它 */
export interface FleetSound { readonly motorHzPerMs: number; readonly inverterHz: number; readonly cars: number; readonly carLengthM: number; readonly isTyred: boolean }

export function trainSoundOf({ type, cars, lengthM }: Pick<Fleet, 'type' | 'cars' | 'lengthM'>): FleetSound {
  const own = classes()[type]
  if (!own) throw new Error(`${type} 型车没有声音`)
  const { gearRatio, polePairs, wheelM, inverterHz } = own
  return { motorHzPerMs: gearRatio.value * polePairs.value / (Math.PI * wheelM.value), inverterHz: inverterHz.value, cars, carLengthM: lengthM / cars, isTyred: type === 'APM' }
}
