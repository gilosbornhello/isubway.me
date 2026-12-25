import { hashState } from './hash.ts'
import type { CodeKmh, Command, Handle, Motion, Sim, SimEvent, SimOptions } from './types.ts'

// 录制与回放，格式见 docs/02 第 9 节。

const FORMAT = 'itrain.replay/1'
const SAMPLE_TICKS = 5
/** 录制前的「上一步指令」，第一步与它比较 */
const NO_INPUT: Command = { handle: 0, emergency: false, releaseEmergency: false, creep: false, door: 'none', horn: false }

export interface Replay {
  readonly format: typeof FORMAT
  readonly build: string
  readonly lineId: string; readonly lineHash: string
  readonly vehicleId: string; readonly vehicleHash: string
  readonly options: SimOptions
  /** 只记变化，步号递增。边沿指令会占两条：按下，以及下一步恢复 */
  readonly commands: readonly (readonly [tick: number, change: Partial<Command>])[]
  readonly finalTick: number
  readonly finalHash: string
}

/** 线路包或车辆包的身份 */
export interface PackageId { readonly id: string; readonly hash: string }
export interface ReplaySource { readonly build: string; readonly line: PackageId; readonly vehicle: PackageId; readonly options: SimOptions }

/** 速度曲线上的一点，供结算图和评分使用 */
export interface Sample extends Motion { readonly tick: number; readonly a: number; readonly handle: Handle; readonly codeKmh: CodeKmh }

export interface Recorder {
  /** 代替 sim.step。每一步都要从这里走 */
  step(command: Command): readonly SimEvent[]
  /** 开始时一个，之后每 5 步一个 */
  readonly samples: readonly Sample[]
  finish(): Replay
}

/** sim 可以刚建好，也可以从存档恢复。后一种情况，回放时要给同一份存档 */
export function createRecorder({ build, line, vehicle, options }: ReplaySource, sim: Sim): Recorder {
  const commands: [number, Partial<Command>][] = []
  const samples = [readSample(sim)]
  let { tick } = sim.snapshot()
  let previous = NO_INPUT
  return {
    samples,
    step(command) {
      if (sim.snapshot().tick !== tick) throw new Error('有的步没有经过录制器')
      const events = sim.step(command)
      if (sim.snapshot().tick === tick) return events // 已经结束，内核不再推进
      const change = changesFrom(previous, command)
      if (Object.keys(change).length > 0) commands.push([tick, change])
      previous = { ...previous, ...change }
      tick++
      if (tick % SAMPLE_TICKS === 0) samples.push(readSample(sim))
      return events
    },
    finish: () => ({
      format: FORMAT, build,
      lineId: line.id, lineHash: line.hash, vehicleId: vehicle.id, vehicleHash: vehicle.hash,
      options: { ...options }, commands: [...commands], finalTick: tick, finalHash: hashState(sim.save()),
    }),
  }
}

function readSample(sim: Sim): Sample {
  const { tick, train: { x, v, a, handle }, atc: { codeKmh } } = sim.snapshot()
  return { tick, x, v, a, handle, codeKmh }
}

function changesFrom(previous: Command, next: Command): Partial<Command> {
  return {
    ...(next.handle !== previous.handle && { handle: next.handle + 0 }), // 加 0 把 −0 归一成 0
    ...(next.emergency !== previous.emergency && { emergency: next.emergency }),
    ...(next.releaseEmergency !== previous.releaseEmergency && { releaseEmergency: next.releaseEmergency }),
    ...(next.creep !== previous.creep && { creep: next.creep }),
    ...(next.door !== previous.door && { door: next.door }),
    ...(next.horn !== previous.horn && { horn: next.horn }),
  }
}

/** 还原每一步的完整指令。fromTick 之前的变化先合并，所以能从中途接着放 */
export function* commandsFrom({ commands, finalTick }: Replay, fromTick = 0): Generator<Command, void> {
  let command = NO_INPUT
  let index = 0
  for (let tick = fromTick; tick < finalTick; tick++) {
    for (let next = commands[index]; next && next[0] <= tick; next = commands[++index]) {
      if (next[0] < tick && tick > fromTick) throw new RangeError(`回放的步号没有递增：${next[0]}`)
      command = { ...command, ...next[1] }
    }
    yield command
  }
  if (index < commands.length) throw new RangeError('回放的指令超出了终点')
}

export type ReplayMismatch = 'format' | 'line' | 'vehicle'

/** 空表才能与新成绩比较。build 不同不算：数据相同时，结果是否一致由 finalHash 判断 */
export function replayMismatches(replay: Replay, { line, vehicle }: Pick<ReplaySource, 'line' | 'vehicle'>): ReplayMismatch[] {
  if (replay.format !== FORMAT) return ['format'] // 其余字段的含义已不可靠
  const problems: ReplayMismatch[] = []
  if (replay.lineId !== line.id || replay.lineHash !== line.hash) problems.push('line')
  if (replay.vehicleId !== vehicle.id || replay.vehicleHash !== vehicle.hash) problems.push('vehicle')
  return problems
}

export interface ReplayResult { readonly isSame: boolean; readonly finalTick: number; readonly finalHash: string }

/** 从 sim 当前的步号放到终点。sim 要用 replay.options 建；onStep 在每一步之后调用，供逐步比对 */
export function runReplay(replay: Replay, sim: Sim, onStep?: (events: readonly SimEvent[]) => void): ReplayResult {
  for (const command of commandsFrom(replay, sim.snapshot().tick)) {
    const events = sim.step(command)
    onStep?.(events)
  }
  const { tick: finalTick } = sim.snapshot()
  const finalHash = hashState(sim.save())
  return { isSame: finalTick === replay.finalTick && finalHash === replay.finalHash, finalTick, finalHash }
}
