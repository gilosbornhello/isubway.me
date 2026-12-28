import type { MetroRules } from './metro.ts'

// 车受的力。钢轮和胶轮照原来的两个数算；磁浮没有轮子，照一张随车速变的表算，另有起浮、落下和涡流制动。
// 表由 data/shanghai/maglev.json 给，这里只查表，不含任何线路的数。

const STEP_S = 0.02
/** 算紧急制动要多远时，车速按这么大一格往下数 */
const SPEED_STEP_MS = 0.5
/** 算阻力帮了多少时，把这段路分成几份 */
const HELP_PARTS = 8

/** 由慢到快，每行是车速 m/s 和减速度 m/s²。中间按直线取，两头照头尾的值 */
export type SpeedTable = readonly (readonly [speedMs: number, ms2: number])[]
/** 磁浮车才有 */
export interface Glide {
  /** 空气、导向和车载发电加起来的阻力 */
  readonly resist: SpeedTable
  /** 紧急制动：快时靠涡流，慢下来落到滑橇上磨停 */
  readonly eddy: SpeedTable
  /** 关好门以后浮起来、停稳以后落下去各用多久 */
  readonly liftS: number
  readonly landS: number
}
type Drag = Pick<MetroRules, 'topSpeedMs' | 'rollingMs2' | 'dragAtTopMs2' | 'glide'>

export function tableAt(table: SpeedTable, v: number): number {
  let before = table[0]
  for (const row of table) {
    if (row[0] >= v) return before && row[0] > before[0] ? before[1] + (row[1] - before[1]) * (v - before[0]) / (row[0] - before[0]) : row[1]
    before = row
  }
  return before?.[1] ?? 0
}

/** 不牵引也不制动时慢下来多快 */
export function resistOf({ topSpeedMs, rollingMs2, dragAtTopMs2, glide }: Drag, v: number): number {
  if (glide) return tableAt(glide.resist, v)
  const speed = v / topSpeedMs
  return rollingMs2 + dragAtTopMs2 * speed * speed
}
/** 从 v 匀着刹停，这一路上阻力平均帮了多少。磁浮的阻力大，提示和辅助进站要先扣掉；钢轮车的小，不扣，旧结果才逐位相同 */
export function helpOf({ glide }: Pick<MetroRules, 'glide'>, v: number): number {
  if (!glide) return 0
  let sum = 0
  for (let i = 0.5; i < HELP_PARTS; i++) sum += tableAt(glide.resist, v * Math.sqrt(i / HELP_PARTS))
  return sum / HELP_PARTS
}
/** 牵引在这个车速还剩几成 */
export const powerOf = ({ fullForceToMs }: Pick<MetroRules, 'fullForceToMs'>, v: number): number => (v > fullForceToMs ? fullForceToMs / v : 1)
export const emergencyOf = ({ emergencyBrakeMs2, glide }: Pick<MetroRules, 'emergencyBrakeMs2' | 'glide'>, v: number): number => (glide ? tableAt(glide.eddy, v) : emergencyBrakeMs2)
/** 磁浮车紧急制动要多远，不算阻力 */
export function eddyStopM({ eddy }: Glide, v: number): number {
  let sum = 0
  for (let high = v; high > 0; high -= SPEED_STEP_MS) {
    const low = Math.max(0, high - SPEED_STEP_MS), middle = (high + low) / 2
    sum += middle * (high - low) / tableAt(eddy, middle)
  }
  return sum
}

/** 浮起了几成，走一步。要走才浮，停稳就落 */
export const liftStep = ({ liftS, landS }: Glide, lift: number, isUp: boolean): number => Math.max(0, Math.min(1, lift + (isUp ? STEP_S / liftS : -STEP_S / landS)))
