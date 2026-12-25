// 驾驶内核的唯一出口。限制见 docs/02 第 1.3 节。
export { commandsFrom, createRecorder, replayMismatches, runReplay } from './replay.ts'
export type { PackageId, Recorder, Replay, ReplayMismatch, ReplayResult, ReplaySource, Sample } from './replay.ts'
export { MAX_POINTS, score } from './score.ts'
export type { Advice, AdviceCode, Medal, ReasonCode, ReasonDetail, ScoreCard, ScoreItem, ScoreReason, ScoreRoute } from './score.ts'
export { createSim, restartFromDeparture } from './session.ts'
export type {
  Alignment, CodeKmh, Command, Handle, LoadCase, MarkerM, OpenRequest, Phase, RefuseReason,
  RouteSpec, Sim, SimEvent, SimOptions, SimState, Snapshot, VehicleSpec,
} from './types.ts'
