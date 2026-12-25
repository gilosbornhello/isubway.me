import { msToKmh } from './units.ts'
import type { Train } from './vehicle.ts'

/** 平直隧道里的基本阻力，恒为正。公式见 docs/02 第 4.3 节，系数来自车辆包 */
export function resistanceKN({ spec, massT }: Train, speedMs: number): number {
  const speedKmh = msToKmh(speedMs)
  const rollingN = spec.resistanceMassNPerT * massT + spec.resistanceAxleNPerAxle * spec.axles
    + spec.resistanceSpeedNPerTKmh * massT * speedKmh
  const dragShape = spec.dragFirstCarNPerM2Kmh2 + spec.dragPerExtraCarNPerM2Kmh2 * (spec.formation.length - 1)
  const airN = spec.tunnelDragFactor * dragShape * spec.frontAreaM2 * speedKmh * speedKmh
  return (rollingN + airN) / 1000
}
