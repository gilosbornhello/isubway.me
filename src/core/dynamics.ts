import { resistanceKN } from './resistance.ts'
import { lineResistanceKN, type Track } from './track.ts'
import type { DriveInput, Handle, Motion, TrainState } from './types.ts'
import { msToKmh, STEP_S } from './units.ts'
import { maxTractionKN, type Train } from './vehicle.ts'

// 计算顺序和规则见 docs/02 第 4 节。

const HANDLE_FULL = 1000

/** 推进一步，即 20 ms。不改动传入的状态 */
export function stepTrain(state: TrainState, input: DriveInput, train: Train, track: Track): TrainState {
  const forceKN = applyForceKN(state, input, train)
  const opposingKN = resistanceKN(train, state.v) + lineResistanceKN(track, train, state.x)
  // 停着时默认保持制动：没有牵引力，下坡也不溜；有牵引力，也要大过阻力才动
  if (state.v === 0 && forceKN <= Math.max(0, opposingKN)) return { x: state.x, v: 0, a: 0, forceKN }
  const a = (forceKN - opposingKN) / train.effectiveMassT
  return { ...integrate(state, a), a, forceKN }
}

/** 手柄和各种限制合成的目标轮周力，尚未考虑冲击率 */
export function targetForceKN(input: DriveInput, train: Train, speedMs: number): number {
  const { emergencyMs2, fullServiceMs2 } = train.spec
  if (input.emergency) return -train.effectiveMassT * emergencyMs2
  const ratio = effectiveHandle(input) / HANDLE_FULL
  return ratio >= 0 ? ratio * maxTractionKN(train, speedMs) : ratio * train.effectiveMassT * fullServiceMs2
}

function effectiveHandle({ handle, serviceBrake, tractionAllowed }: DriveInput): Handle {
  if (!Number.isInteger(handle) || Math.abs(handle) > HANDLE_FULL) throw new RangeError(`手柄值无效：${handle}`)
  if (serviceBrake) return -HANDLE_FULL
  return tractionAllowed ? handle : Math.min(handle, 0)
}

function applyForceKN(state: TrainState, input: DriveInput, train: Train): number {
  const targetKN = targetForceKN(input, train, state.v)
  if (input.emergency) return targetKN // 紧急制动立即到位，不受冲击率限制
  const maxChangeKN = train.effectiveMassT * train.spec.jerkMs3 * STEP_S
  const changeKN = Math.max(-maxChangeKN, Math.min(maxChangeKN, targetKN - state.forceKN))
  const forceKN = state.forceKN + changeKN
  // 车速升高后功率上限会下降，渐变中的牵引力不能超过它
  return forceKN > 0 ? Math.min(forceKN, maxTractionKN(train, state.v)) : forceKN
}

/** 匀加速走一步。步内会停下时直接求停车位置，这样停车点不受步长影响 */
export function integrate({ x, v }: Motion, accelMs2: number): Motion {
  const nextV = v + accelMs2 * STEP_S
  if (nextV <= 0 && accelMs2 < 0) return { x: x + v * v / (-2 * accelMs2), v: 0 }
  return { x: x + (v + nextV) / 2 * STEP_S, v: nextV }
}

/** 0..1，在车辆包给的两个车速之间线性变化。只供声音和仪表使用，不影响总制动力 */
export function electricBrakeShare(speedMs: number, emergency: boolean, train: Train): number {
  if (emergency) return 0
  const { electricBrakeZeroKmh, electricBrakeFullKmh } = train.spec
  const share = (msToKmh(speedMs) - electricBrakeZeroKmh) / (electricBrakeFullKmh - electricBrakeZeroKmh)
  return Math.max(0, Math.min(1, share))
}
