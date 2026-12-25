import type { LoadCase, VehicleSpec } from './types.ts'

/** 车辆参数加上按载重算好的质量，一趟车里不变 */
export interface Train {
  readonly spec: VehicleSpec
  readonly lengthM: number
  readonly massT: number
  /** 含回转部分的等效质量，只用于由力求加速度 */
  readonly effectiveMassT: number
}

export function createTrain(spec: VehicleSpec, load: LoadCase): Train {
  const passengersT = load === 'AW2' ? spec.passengersAw2 * spec.passengerKg / 1000 : 0
  const massT = spec.massAw0T + passengersT
  return { spec, lengthM: spec.lengthM, massT, effectiveMassT: massT * (1 + spec.rotaryFactor) }
}

/** 低速受起动加速度限制，高速受功率限制 */
export function maxTractionKN(train: Train, speedMs: number): number {
  const { startAccelMs2, powerKW, tractionEfficiency } = train.spec
  const startKN = train.effectiveMassT * startAccelMs2
  return speedMs <= 0 ? startKN : Math.min(startKN, powerKW * tractionEfficiency / speedMs)
}
