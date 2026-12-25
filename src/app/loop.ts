import type { Command, Recorder, Sim, SimEvent, Snapshot } from '../core/index.ts'

// 固定步长主循环，规则见 docs/02 第 10 节。自己不取时间，每帧由外面传入时刻，测试可用模拟时钟。

const STEP_MS = 20
/** 卡顿后最多补这么久，多出的时间丢掉。连同上一帧的余数不会超过 13 步 */
const MAX_FRAME_MS = 250
const PAUSED_FRAME_MS = 100

/** 要录制时 step 用录制器的，否则直接用内核的 */
export interface Drive { readonly step: Recorder['step']; readonly snapshot: Sim['snapshot'] }

/** src/input 的映射器符合这个形状 */
export interface LoopInput {
  next(stepTimeMs: number): Command
  suspend(): void
  reset(): void
  resume(): void
}

/** interrupted 包括失焦、切到后台和控制器断开，手柄会清零 */
export type PauseReason = 'player' | 'interrupted'

/** 画面按 alpha 在两个快照之间插值，声音和界面用 current */
export interface FrameView {
  readonly previous: Snapshot
  readonly current: Snapshot
  readonly alpha: number
  readonly pausedBy: PauseReason | null
}

export interface LoopOptions {
  readonly drive: Drive
  readonly input: LoopInput
  /** 只在有事件的那一步之后调用。可以在里面暂停 */
  readonly onEvents?: (events: readonly SimEvent[], current: Snapshot) => void
  readonly onFrame: (view: FrameView) => void
}

export interface Loop {
  /** nowMs 要与按键的时刻用同一时钟，浏览器里就是 requestAnimationFrame 给的时刻 */
  frame(nowMs: number): void
  pause(reason: PauseReason): void
  resume(): void
  readonly pausedBy: PauseReason | null
  /** 随时可读，暂停后不必等下一帧 */
  readonly view: FrameView
}

export function createLoop({ drive, input, onEvents, onFrame }: LoopOptions): Loop {
  let current = drive.snapshot()
  let previous = current
  let waitingMs = 0
  /** null 表示下一帧只定时刻，不补之前的时间 */
  let lastMs: number | null = null
  let lastDrawnMs = -Infinity
  let pausedBy: PauseReason | null = null

  const step = (timeMs: number): void => {
    const events = drive.step(input.next(timeMs))
    previous = current
    current = drive.snapshot()
    if (events.length > 0) onEvents?.(events, current)
  }

  const advance = (nowMs: number): void => {
    waitingMs += Math.max(0, Math.min(nowMs - (lastMs ?? nowMs), MAX_FRAME_MS))
    lastMs = nowMs
    // 事件回调里暂停会把 waitingMs 清零，循环随之结束
    while (waitingMs >= STEP_MS) {
      waitingMs -= STEP_MS
      step(nowMs - waitingMs)
    }
  }

  const readView = (): FrameView => ({ previous, current, alpha: waitingMs / STEP_MS, pausedBy })

  return {
    frame(nowMs) {
      if (pausedBy === null) advance(nowMs)
      else if (nowMs - lastDrawnMs < PAUSED_FRAME_MS) return
      lastDrawnMs = nowMs
      onFrame(readView())
    },
    pause(reason) {
      // 已经暂停时又失焦，也要清零
      if (reason === 'interrupted') input.reset()
      else if (pausedBy === null) input.suspend()
      if (pausedBy !== 'interrupted') pausedBy = reason
      waitingMs = 0
      lastMs = null
      previous = current // 余数已清掉，否则画面会退回前一个快照
    },
    resume() {
      if (pausedBy === null) return
      pausedBy = null
      input.resume()
    },
    get pausedBy() { return pausedBy },
    get view() { return readView() },
  }
}

/** 连续运动的量，供画面使用。其余的直接读 current */
export interface MotionView { readonly x: number; readonly v: number; readonly doorProgress: number }

export function interpolate({ previous, current, alpha }: Pick<FrameView, 'previous' | 'current' | 'alpha'>): MotionView {
  const mix = (from: number, to: number): number => from + (to - from) * alpha
  // 停下的那一步只剩不到 1 毫米，不再补：补完要等下一步，画面会比仪表和声音晚停两三帧
  const { x, v } = current.train, hasStopped = v === 0
  return {
    x: hasStopped ? x : mix(previous.train.x, x),
    v: hasStopped ? 0 : mix(previous.train.v, v),
    doorProgress: mix(previous.doors.progress, current.doors.progress),
  }
}
