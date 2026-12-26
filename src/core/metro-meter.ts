import type { MetroSnapshot } from './metro.ts'

// 练习用的几只表：用了多少电、开得稳不稳、走了多久、滑了多久。只看，不影响仿真。

const STEP_S = 0.02
const J_PER_KWH = 3.6e6
export interface EnergyRule { readonly massT: number; readonly rotaryFactor: number; readonly efficiency: number }

/** 一步的牵引用电，J。driveMs2 是牵引或制动给的加速度，不含阻力；制动时不用电，也不算送回去的 */
export const tractionJ = ({ massT, rotaryFactor, efficiency }: EnergyRule, driveMs2: number, movedM: number): number => (driveMs2 > 0 ? massT * 1000 * (1 + rotaryFactor) * driveMs2 * movedM / efficiency : 0)

export interface MeterReading {
  readonly kwh: number
  /** 加速度来回变了多少，再加上停下那一刻的两倍，m/s²。越小越稳 */
  readonly rough: number
  /** 从动起来到最近一次停下，秒 */
  readonly runS: number
  readonly topMs: number
  /** 不牵引也不制动的时间占几成 */
  readonly coastShare: number
  /** 停下那一刻的减速度 */
  readonly stopMs2: number
}
export interface Meter { add(before: MetroSnapshot, now: MetroSnapshot, driveMs2: number): void; read(): MeterReading }

export function createMeter(rule: EnergyRule): Meter {
  let joules = 0, varied = 0, a = 0, startTick: number | null = null, endTick = 0, topMs = 0, coastTicks = 0, stopMs2 = 0
  return {
    add(before, now, driveMs2) {
      const isMoving = now.v !== 0 || before.v !== 0
      if (!isMoving) return
      startTick ??= before.tick
      endTick = now.tick
      joules += tractionJ(rule, driveMs2, now.x - before.x)
      topMs = Math.max(topMs, now.v)
      if (Math.abs(driveMs2) < 0.02) coastTicks++
      if (now.v === 0) { stopMs2 = Math.max(0, -a); a = 0; return } // 停下的那一步没走完，用上一步的
      const next = (now.v - before.v) / STEP_S
      varied += Math.abs(next - a)
      a = next
    },
    read: () => { const ticks = startTick === null ? 0 : endTick - startTick; return { kwh: joules / J_PER_KWH, rough: varied + 2 * stopMs2, runS: ticks * STEP_S, topMs, coastShare: ticks === 0 ? 0 : coastTicks / ticks, stopMs2 } },
  }
}
