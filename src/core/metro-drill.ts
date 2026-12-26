import { createDice } from './metro-events.ts'
import type { MeterReading } from './metro-meter.ts'

// 专项练习的规则：每次从哪里开始、算多少分、给哪条建议。都是游戏约定。分数一律越小越好。

export type DrillId = 'align' | 'blind' | 'eco' | 'smooth' | 'ontime'
export const DRILLS: readonly DrillId[] = ['align', 'blind', 'eco', 'smooth', 'ontime']
/** 对标的两种要连着停好几次 */
export const TRIES: Readonly<Record<DrillId, number>> = { align: 10, blind: 5, eco: 1, smooth: 1, ontime: 1 }
export const isAligning = (id: DrillId): boolean => id === 'align' || id === 'blind'

/** 对标从离停车点多远、多快开始。每次不一样，同一个种子排出来的一样 */
export interface Approach { readonly aheadM: number; readonly speedMs: number }
export function approaches(seed: number, tries: number): Approach[] {
  const dice = createDice(seed)
  return Array.from({ length: tries }, () => ({ aheadM: 190 + Math.round(dice() * 60), speedMs: (40 + Math.round(dice() * 10)) / 3.6 }))
}

/** 一次停车。errorM 正为冲过；开一段的没停在站上是 null */
export interface TryResult { readonly errorM: number | null }
export interface DrillFacts {
  readonly tries: readonly TryResult[]
  readonly reading: MeterReading
  /** 参考时分，秒 */
  readonly plannedS: number
  /** 省电和平稳最多用这么久 */
  readonly mostS: number
}
export type Miss = 'overrun' | 'slow'
export type AdviceCode = 'over' | 'short' | 'spread' | 'fine' | 'coast' | 'slower' | 'ecoFine' | 'stop' | 'changes' | 'smoothFine' | 'late' | 'early' | 'onTime' | Miss
export interface DrillResult {
  /** 对标是平均差多少米，省电是千瓦时，平稳是颠簸数，准点是差几秒。不算数时为 null */
  readonly score: number | null
  readonly miss: Miss | null
  readonly advice: AdviceCode
}
/** 偏得比这还多，就按差这么多算 */
export const WORST_M = 5
const mean = (list: readonly number[]): number => (list.length === 0 ? 0 : list.reduce((sum, own) => sum + own, 0) / list.length)

export function judgeDrill(id: DrillId, { tries, reading, plannedS, mostS }: DrillFacts): DrillResult {
  if (isAligning(id)) {
    const errors = tries.map(({ errorM }) => (errorM === null ? WORST_M : Math.max(-WORST_M, Math.min(WORST_M, errorM)))), score = mean(errors.map(Math.abs)), lean = mean(errors)
    return { score, miss: null, advice: score <= 0.2 ? 'fine' : lean > score * 0.6 ? 'over' : lean < score * -0.6 ? 'short' : 'spread' }
  }
  if (tries[0]?.errorM == null) return { score: null, miss: 'overrun', advice: 'overrun' }
  if (id === 'ontime') { const late = reading.runS - plannedS; return { score: Math.abs(late), miss: null, advice: late > 1 ? 'late' : late < -1 ? 'early' : 'onTime' } }
  if (reading.runS > mostS) return { score: null, miss: 'slow', advice: 'slow' }
  if (id === 'eco') return { score: reading.kwh, miss: null, advice: reading.coastShare < 0.25 ? 'coast' : reading.runS < plannedS - 5 ? 'slower' : 'ecoFine' }
  return { score: reading.rough, miss: null, advice: reading.stopMs2 > 0.35 ? 'stop' : reading.rough > 3.2 ? 'changes' : 'smoothFine' }
}
/** 存下来比：四舍五入到界面上看得见的位数，看着一样的不算新纪录 */
export const DIGITS: Readonly<Record<DrillId, number>> = { align: 2, blind: 2, eco: 2, smooth: 2, ontime: 1 }
export const rounded = (id: DrillId, score: number): number => { const per = [1, 10, 100][DIGITS[id]] ?? 100; return Math.round(score * per) / per }
