import type { AtcEvent, AtcInput, AtcSnapshot, AtcState, BlockSpec, CodeChange, CodeKmh, DriveInput, Handle } from './types.ts'
import { msToKmh } from './units.ts'

// 规则和数值见 docs/02 第 6 节。每步先由这里判断，再把 toDriveInput 的结果交给 stepTrain。

const CODES: readonly CodeKmh[] = [0, 20, 30, 45, 55, 65, 80]
/** 下标是前方空闲分区数，更多则按最后一档 */
const FREE_BLOCK_CODES: readonly CodeKmh[] = [0, 20, 45, 65, 80]
const CREEP_KMH = 20
const TOLERANCE_KMH = 1e-9
const ASSURANCE_TICKS = 200
const ASSURED_ACCEL_MS2 = -0.715
const HANDLE_FULL_BRAKE = -1000

export const ATC_START: AtcState = { intervention: 'none', overspeedTick: null, needHandleNeutral: false }

export interface Block extends BlockSpec { readonly clearCodeKmh: CodeKmh }
export type Blocks = readonly Block[]

/** 分区首尾相接由 src/line 的校验保证，这里只把速度码收窄到档位表 */
export function createBlocks(specs: readonly BlockSpec[]): Blocks {
  if (specs.length === 0) throw new RangeError('分区表没有数据')
  return specs.map(({ fromM, toM, clearCodeKmh }) => {
    const code = CODES.find((known) => known === clearCodeKmh)
    if (code === undefined) throw new RangeError(`速度码不在档位表：${clearCodeKmh}`)
    return { fromM, toM, clearCodeKmh: code }
  })
}

/** 车头恰好在分界上时算右侧分区。不在任何分区内就是没有速度码，为 0 */
export function codeAt(blocks: Blocks, x: number, occupiedBlock: number | null): CodeKmh {
  const index = blockIndexAt(blocks, x)
  const block = blocks[index]
  return block ? blockCode(block, index, occupiedBlock) : 0
}

/** 前方最近一处数值不同的分界。有前车时只看到它所在的分区为止 */
export function nextCodeChange(blocks: Blocks, x: number, occupiedBlock: number | null): CodeChange | null {
  const here = blockIndexAt(blocks, x)
  if (here < 0) return null
  const codeHere = codeAt(blocks, x, occupiedBlock)
  const isTrainAhead = occupiedBlock !== null && occupiedBlock >= here
  for (const [index, block] of blocks.entries()) {
    if (index <= here || (isTrainAhead && index > occupiedBlock)) continue
    const codeKmh = blockCode(block, index, occupiedBlock)
    if (codeKmh !== codeHere) return { atM: block.fromM, codeKmh }
  }
  return null
}

function blockIndexAt(blocks: Blocks, x: number): number {
  return blocks.findIndex(({ fromM, toM }) => fromM <= x && x < toM)
}

function blockCode({ clearCodeKmh }: Block, index: number, occupiedBlock: number | null): CodeKmh {
  if (occupiedBlock === null || index > occupiedBlock) return clearCodeKmh
  const freeBlocks = occupiedBlock - index - 1 // 与前车同区时为 -1，同样给 0
  const followCode = freeBlocks < 0 ? 0 : FREE_BLOCK_CODES[freeBlocks] ?? 80
  return followCode < clearCodeKmh ? followCode : clearCodeKmh
}

function allowedKmh({ x, creepActive, occupiedBlock }: AtcInput, blocks: Blocks): CodeKmh {
  return creepActive ? CREEP_KMH : codeAt(blocks, x, occupiedBlock)
}

const isOver = (speedMs: number, codeKmh: CodeKmh): boolean => msToKmh(speedMs) > codeKmh + TOLERANCE_KMH

/** 推进一步，不改动传入的状态 */
export function stepAtc(state: AtcState, input: AtcInput, blocks: Blocks): { state: AtcState; events: AtcEvent[] } {
  const events: AtcEvent[] = []
  const next = judge(state, input, allowedKmh(input, blocks), events)
  // 放在最后：解除自动制动的同一步，手柄若已在零位或制动位，就不必再回零
  const needHandleNeutral = next.needHandleNeutral && input.handle > 0
  return { state: { ...next, needHandleNeutral }, events }
}

function judge(state: AtcState, input: AtcInput, codeKmh: CodeKmh, events: AtcEvent[]): AtcState {
  const { tick, x, v, a } = input
  const intervene = (level: 'service' | 'emergency', overspeedTick: number | null): AtcState => {
    events.push({ type: 'intervention', tick, level, x })
    return { ...state, intervention: level, overspeedTick }
  }
  if (state.intervention === 'emergency') return canRelease(input) ? { ...state, intervention: 'none' } : state
  if (input.emergency) return intervene('emergency', null)
  if (isOver(v, codeKmh)) {
    if (state.overspeedTick === null) {
      events.push({ type: 'overspeed', tick, x, kmh: msToKmh(v), codeKmh })
      return intervene('service', tick)
    }
    const isBrakeWeak = tick - state.overspeedTick >= ASSURANCE_TICKS && a > ASSURED_ACCEL_MS2
    return isBrakeWeak ? intervene('emergency', null) : state
  }
  if (state.intervention === 'service') return { intervention: 'none', overspeedTick: null, needHandleNeutral: true }
  return state
}

/** 紧急按钮还按着时不能缓解 */
function canRelease({ v, handle, emergency, releaseEmergency }: AtcInput): boolean {
  return v === 0 && handle === HANDLE_FULL_BRAKE && releaseEmergency && !emergency
}

export function readAtc(state: AtcState, input: AtcInput, blocks: Blocks): AtcSnapshot {
  const codeKmh = allowedKmh(input, blocks)
  return {
    codeKmh,
    next: nextCodeChange(blocks, input.x, input.occupiedBlock),
    overspeed: isOver(input.v, codeKmh),
    intervention: state.intervention,
    needHandleNeutral: state.needHandleNeutral,
  }
}

/** 紧急锁定、自动制动、回零和门锁合成动力学的指令 */
export function toDriveInput(state: AtcState, handle: Handle, isDoorLocked: boolean): DriveInput {
  return {
    handle,
    emergency: state.intervention === 'emergency',
    serviceBrake: state.intervention === 'service',
    tractionAllowed: isDoorLocked && !state.needHandleNeutral,
  }
}
