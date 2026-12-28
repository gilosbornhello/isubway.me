import config from '../../data/shanghai/metro-sound.json'
import { perCity } from './city-facts.ts'
import type { Fleet } from './metro-fleet.ts'

// 每种车型合成声音用的数，全部推定，见 metro-sound.md。内容由 metro-sound-check.ts 核对。

export const SOUND_CONFIG: unknown = config

type SoundClass = (typeof config)['classes']['A'] & { readonly polePitchM?: { readonly value: number } }
/** 各城只写自己用得到的车型。内容由 soundProblems 核对 */
const classes = perCity('metro-sound', config, (raw) => (raw as { readonly classes: Readonly<Partial<Record<Fleet['type'], SoundClass>>> }).classes)

/** 形状与 src/audio/params.ts 的 TrainSound 相同，这一层不能引用它 */
export interface FleetSound { readonly motorHzPerMs: number; readonly inverterHz: number; readonly cars: number; readonly carLengthM: number; readonly isTyred: boolean; /** 磁浮车，没有轮子 */ readonly isGliding?: true }

export function trainSoundOf({ type, cars, lengthM }: Pick<Fleet, 'type' | 'cars' | 'lengthM'>): FleetSound {
  const own = classes()[type]
  if (!own) throw new Error(`${type} 型车没有声音`)
  // 直线电机：每走两个极距是一个电周期。变流设备在地面，车上听不到它的音
  if (own.polePitchM) return { motorHzPerMs: 1 / (2 * own.polePitchM.value), inverterHz: 0, cars, carLengthM: lengthM / cars, isTyred: false, isGliding: true }
  const { gearRatio, polePairs, wheelM, inverterHz } = own
  return { motorHzPerMs: gearRatio.value * polePairs.value / (Math.PI * wheelM.value), inverterHz: inverterHz.value, cars, carLengthM: lengthM / cars, isTyred: type === 'APM' }
}
