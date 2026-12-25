import type { LineSpec } from './types.ts'
import { GRAVITY_MS2 } from './units.ts'
import type { Train } from './vehicle.ts'

export type Track = Pick<LineSpec, 'profile' | 'curves'>

/** 只留下坡度和弯道，动力学不接触线路包的其余内容 */
export function createTrack({ profile, curves }: LineSpec): Track {
  if (profile.length === 0) throw new RangeError('纵断面没有数据')
  return { profile, curves }
}

/** 折线内线性插值。折线之外按端点取平，车尾在起点之前也能算 */
export function elevationAt(track: Track, m: number): number {
  let previous = track.profile[0]
  if (!previous || m <= previous[0]) return previous?.[1] ?? 0
  for (const point of track.profile) {
    if (m <= point[0]) {
      return previous[1] + (point[1] - previous[1]) * (m - previous[0]) / (point[0] - previous[0])
    }
    previous = point
  }
  return previous[1]
}

/** 上坡为正，即阻碍前进 */
export function gradeForceKN(track: Track, train: Train, frontM: number): number {
  const riseM = elevationAt(track, frontM) - elevationAt(track, frontM - train.lengthM)
  return train.massT * GRAVITY_MS2 * riseM / train.lengthM
}

export function curveForceKN(track: Track, train: Train, frontM: number): number {
  const rearM = frontM - train.lengthM
  let forceKN = 0
  for (const { fromM, toM, radiusM } of track.curves) {
    const insideM = Math.max(0, Math.min(frontM, toM) - Math.max(rearM, fromM))
    forceKN += insideM / train.lengthM * train.massT * GRAVITY_MS2 * train.spec.curveResistanceFactorM / radiusM
  }
  return forceKN
}

export function lineResistanceKN(track: Track, train: Train, frontM: number): number {
  return gradeForceKN(track, train, frontM) + curveForceKN(track, train, frontM)
}
