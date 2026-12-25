import { createSim, type SimEvent, type SimState } from '../../src/core/index.ts'
import { hashState } from '../../src/core/hash.ts'
import { runReplay, type Replay, type ReplayResult } from '../../src/core/replay.ts'
import type { LineData, VehicleData } from '../../src/line/load.ts'
import { PACES, playInFrames, type Played } from '../unit/replay-frames.ts'

// 同一段代码在 Node 和 Chrome 里各跑一遍，由 determinism.test.ts 比对。

export interface TraceInput { readonly line: LineData; readonly vehicle: VehicleData; readonly replays: readonly Replay[] }
export interface Trace { readonly result: ReplayResult; readonly hashes: readonly string[]; readonly events: readonly SimEvent[]; readonly finalState: SimState }

/** 输入和输出都是 JSON 文字，两边拿到的数值不受传输方式影响 */
export function traceAll(inputText: string): string {
  const { line, vehicle, replays } = JSON.parse(inputText) as TraceInput
  const traces = replays.map((replay): Trace => {
    const sim = createSim(line, vehicle, replay.options)
    const hashes: string[] = [], events: SimEvent[] = []
    const result = runReplay(replay, sim, (list) => {
      hashes.push(hashState(sim.save()))
      events.push(...list)
    })
    return { result, hashes, events, finalState: sim.save() }
  })
  return JSON.stringify(traces)
}

/** 每份记录按 PACES 的次序各放一遍 */
export function playAll(inputText: string): string {
  const { line, vehicle, replays } = JSON.parse(inputText) as TraceInput
  return JSON.stringify(replays.map((replay) => PACES.map((pace): Played => playInFrames(replay, pace, line, vehicle))))
}
