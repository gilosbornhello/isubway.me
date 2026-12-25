import type { Snapshot } from '../core/index.ts'
import type { LineData } from '../line/load.ts'
import type { SoundMoment } from './params.ts'

// 三站任务：内核快照加上线路包，换成声音要听的一刻。全网驾驶的在 src/app/metro-sound.ts。

type Place = Pick<LineData, 'stations' | 'curves'>
/** 站口前后这么长的一段里慢慢换过去 */
const MOUTH_M = 18
/** 人坐在车头后面这么远 */
const EAR_M = 2

/** 一段里程里头为 1，两头各用 MOUTH_M 过渡到 0 */
export const insideOf = (m: number, fromM: number, toM: number, mouthM = MOUTH_M): number => Math.max(0, Math.min(1, (Math.min(m - fromM, toM - m) + mouthM) / (2 * mouthM)))

/** 缓和段里从 0 均匀加到 1/半径 */
export function curvatureAt({ curves }: Place, m: number): number {
  const curve = curves.find(({ fromM, toM }) => m > fromM && m < toM)
  return curve ? Math.min(1, Math.min(m - curve.fromM, curve.toM - m) / curve.transitionM) / curve.radiusM : 0
}

export function momentOf({ train, atc, doors, phase, clockS }: Snapshot, line: Place, away = 0): SoundMoment {
  const m = train.x - EAR_M
  return {
    timeS: clockS, speedMs: train.v, tractionRatio: train.tractionRatio, brakeRatio: train.brakeRatio, electricShare: train.electricBrakeShare,
    curvature: curvatureAt(line, m), cover: 1, viaduct: 0, away,
    room: Math.max(...line.stations.map(({ platformFromM, platformToM }) => insideOf(m, platformFromM, platformToM))),
    door: doors.state, doorProgress: doors.progress,
    alarm: atc.intervention === 'emergency' ? 'emergency' : atc.overspeed ? 'overspeed' : null,
    isOver: phase === 'finished' || phase === 'failed',
  }
}
