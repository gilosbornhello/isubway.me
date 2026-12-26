import { STEP_S } from './units.ts'

// 到终点换到另一头：一步一步来，前一步没做完不能做下一步。
// 真实的折返线在哪、怎么走没有资料，这里一律在站台换端，是示意；用时是推定。

/** cab 有司机的线，人走到另一头；system 无人驾驶的线，系统换端，人不用搬 */
export type TurnKind = 'cab' | 'system'
export type TurnStepId = 'close' | 'neutral' | 'remove' | 'walk' | 'switch' | 'activate'
export interface TurnStep { readonly id: TurnStepId; /** 按下以后要多久 */ readonly takesS: number }

/** 站台上走路多快。推定 */
const WALK_MS = 1.2
/** 计划里另留的余量，晚了可以从这里赶 */
const SPARE_S = 30

export function turnSteps(kind: TurnKind, lengthM: number, doorCloseS: number): TurnStep[] {
  const close: TurnStep = { id: 'close', takesS: doorCloseS }
  if (kind === 'system') return [close, { id: 'switch', takesS: 12 }]
  return [close, { id: 'neutral', takesS: 2 }, { id: 'remove', takesS: 6 }, { id: 'walk', takesS: Math.round(lengthM / WALK_MS) }, { id: 'activate', takesS: 10 }]
}
/** 从计划到站到计划开车，取整 10 秒 */
export const plannedTurnS = (steps: readonly TurnStep[]): number => Math.ceil((steps.reduce((sum, { takesS }) => sum + takesS, 0) + SPARE_S) / 10) * 10

/** 可 JSON 往返 */
export interface TurnState {
  /** 正做到第几步 */
  readonly index: number
  /** 这一步按下了没有 */
  readonly isDoing: boolean
  /** 这一步做了多少步 */
  readonly ticks: number
  /** 从到站开始一共过了多少步 */
  readonly tick: number
}
export const TURN_START: TurnState = { index: 0, isDoing: false, ticks: 0, tick: 0 }
export const isTurned = ({ index }: TurnState, steps: readonly TurnStep[]): boolean => index >= steps.length
export function stepTurn(state: TurnState, isPressed: boolean, steps: readonly TurnStep[]): TurnState {
  const now = steps[state.index], tick = state.tick + 1
  if (!now) return state
  if (!state.isDoing && !isPressed) return { ...state, tick }
  const ticks = state.ticks + 1
  return ticks >= Math.round(now.takesS / STEP_S) ? { index: state.index + 1, isDoing: false, ticks: 0, tick } : { ...state, isDoing: true, ticks, tick }
}
/** 这一步做了多少，0..1 */
export const turnShare = ({ index, ticks }: TurnState, steps: readonly TurnStep[]): number => { const now = steps[index]; return now ? ticks * STEP_S / now.takesS : 1 }
