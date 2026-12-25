import type { Alignment, DoorState, OpenRequest, Phase, RefuseReason, StationSpec } from './types.ts'

// 规则和步数见 docs/02 第 7 节，1 步 = 20 ms。

const OPENING_TICKS = 150
const CHIME_TICKS = 100
const CLOSING_TICKS = 175

export const DOORS_OPEN: DoorState = { state: 'open', ticks: 0 }
export const DOORS_OPENING: DoorState = { state: 'opening', ticks: 0 }
export const DOORS_CLOSING: DoorState = { state: 'closing', ticks: 0 }
const DOORS_CLOSED: DoorState = { state: 'closed', ticks: 0 }

/** 推进一步。按下的那一步也算在动作时间里 */
export function advanceDoors({ state, ticks }: DoorState): DoorState {
  if (state === 'closed') return DOORS_CLOSED
  if (state === 'opening' && ticks + 1 >= OPENING_TICKS) return DOORS_OPEN
  if (state === 'closing' && ticks + 1 >= CHIME_TICKS + CLOSING_TICKS) return DOORS_CLOSED
  return { state, ticks: ticks + 1 }
}

/** 0 为关严，1 为全开 */
export function doorProgress({ state, ticks }: DoorState): number {
  if (state === 'closed') return 0
  if (state === 'open') return 1
  return state === 'opening' ? ticks / OPENING_TICKS : 1 - Math.max(0, ticks - CHIME_TICKS) / CLOSING_TICKS
}

export interface OpenContext {
  readonly speedMs: number
  readonly alignment: Alignment
  readonly doorSide: StationSpec['doorSide']
  readonly doors: DoorState
  readonly phase: Phase
}

/** ignore：门已经开着或正在开，重复按没有影响 */
export function judgeOpening(request: OpenRequest, context: OpenContext): 'open' | 'ignore' | RefuseReason {
  const { speedMs, alignment, doorSide, doors, phase } = context
  if (speedMs > 0) return 'moving'
  if (alignment === 'none') return 'notAligned'
  if (request !== 'requestOverride' && request !== (doorSide === 'left' ? 'openLeft' : 'openRight')) return 'wrongSide'
  if (doors.state === 'open' || doors.state === 'opening') return 'ignore'
  if (phase !== 'stopped') return 'notAvailable'
  if (request === 'requestOverride' && alignment === 'ok') return 'notAvailable'
  return alignment === (request === 'requestOverride' ? 'over' : 'ok') ? 'open' : 'notAligned'
}
