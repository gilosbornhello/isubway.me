import { createDice } from './metro-events.ts'

// 值守：列车自己开，人看着车门和站台，看清没有人再上车才关门，出了事接手。都是游戏约定。
// 状态可 JSON 往返，同样的种子和操作，结果逐位一致。

const TICKS_PER_S = 50
/** 看清以后这么久内关门，不扣分 */
export const PROMPT_S = 5
/** 自动运行退出、停稳以后，这么久内接手，不扣分 */
export const TAKE_S = 10

/** 上下客满了以后，还有人赶着上车，过多少步才没有人。每站一个数，约三站里有一站没有人赶 */
export function stragglers(seed: number, stops: number): number[] {
  const dice = createDice(seed ^ 0x5bd1e995)
  return Array.from({ length: stops }, () => { const odds = dice(), long = dice(); return odds < 0.35 ? 0 : Math.round((2 + 5 * long) * TICKS_PER_S) })
}

export interface DutyState {
  /** 这一站上下客满了的那一步；还没有是 null */
  readonly boardedTick: number | null
  readonly closes: readonly { readonly stop: number; /** 看清以后过了几步才关 */ readonly waitTicks: number }[]
  /** 还有人在上车就关门，几次 */
  readonly hasty: number
  /** 没有事也接手，几次 */
  readonly needless: number
  /** 停稳以后过了几步才接手；没有遇到是 null */
  readonly takeTicks: number | null
  readonly stoppedTick: number | null
}
export const DUTY_START: DutyState = { boardedTick: null, closes: [], hasty: 0, needless: 0, takeTicks: null, stoppedTick: null }

export interface DutyScore { readonly total: number; readonly slow: number; readonly hasty: number; readonly needless: number; readonly late: number; readonly faults: number }
/** 100 分起：关慢一次扣 4，抢着关一次扣 10，没事接手一次扣 10，接手慢扣 10，路上的事做错一次扣 10 */
export function scoreDuty({ closes, hasty, needless, takeTicks }: DutyState, faults: number): DutyScore {
  const slow = closes.filter(({ waitTicks }) => waitTicks > PROMPT_S * TICKS_PER_S).length, late = takeTicks !== null && takeTicks > TAKE_S * TICKS_PER_S ? 1 : 0
  return { total: Math.max(0, 100 - 4 * slow - 10 * (hasty + needless + late + faults)), slow, hasty, needless, late, faults }
}
/** 平均多久关门，秒。一次都没有是 null */
export const meanCloseS = ({ closes }: DutyState): number | null => (closes.length === 0 ? null : closes.reduce((sum, { waitTicks }) => sum + waitTicks, 0) / closes.length / TICKS_PER_S)
