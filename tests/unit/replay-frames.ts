import { createSim, type SimEvent } from '../../src/core/index.ts'
import { commandsFrom, createRecorder, type Replay } from '../../src/core/replay.ts'
import type { LineData, VehicleData } from '../../src/line/load.ts'

// 测试用的分帧播放器，Node 和 Chrome 共用。按 docs/02 第 10 节的累加规则切批，不是正式主循环。

const STEP_MS = 20
const MAX_FRAME_MS = 250
const SEED = 20261222

export type Pace = 'fps30' | 'fps60' | 'fps120' | 'stutter'
export const PACES: readonly Pace[] = ['fps30', 'fps60', 'fps120', 'stutter']

export interface Played {
  /** 播放时重新录下的记录 */
  readonly recorded: Replay
  readonly events: readonly SimEvent[]
  /** 每一帧推进了几步 */
  readonly batches: readonly number[]
}

export function playInFrames(replay: Replay, pace: Pace, line: LineData, vehicle: VehicleData): Played {
  const nextFrameMs = framesOf(pace)
  const recorder = createRecorder({ build: replay.build, line, vehicle, options: replay.options }, createSim(line, vehicle, replay.options))
  const commands = commandsFrom(replay)
  const events: SimEvent[] = [], batches: number[] = []
  let waitingMs = 0
  let next = commands.next()
  while (!next.done) {
    waitingMs += Math.min(nextFrameMs(), MAX_FRAME_MS)
    let steps = 0
    for (; waitingMs >= STEP_MS && !next.done; waitingMs -= STEP_MS) {
      events.push(...recorder.step(next.value))
      next = commands.next()
      steps++
    }
    batches.push(steps)
  }
  return { recorded: recorder.finish(), events, batches }
}

function framesOf(pace: Pace): () => number {
  if (pace !== 'stutter') return () => 1000 / Number(pace.slice(3))
  let state = SEED
  const random = () => (state = state * 48271 % 2147483647) / 2147483647
  // 多数帧 4 至 40 毫秒，二十分之一卡 100 至 600 毫秒，超过上限的部分按规则丢弃
  return () => random() < 0.05 ? 100 + random() * 500 : 4 + random() * 36
}
