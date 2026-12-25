import type { Command, Handle } from '../core/index.ts'
import { isShellAction, type Action, type DriveAction, type ShellAction } from './actions.ts'

// 把按下、松开变成每一步的 Command，手感规则见 docs/01 第 3.1 节。
// 按键带自己的时刻，走到那一步才生效，所以帧率高低不影响结果。

const HANDLE_LIMIT = 1000
const TAP_HANDLE = 50
const REPEAT_DELAY_MS = 250
/** 每秒 60%，每步 20 毫秒 */
const REPEAT_HANDLE_PER_STEP = 12
/** 按住经过 0 时停 150 毫秒，向上取整到 8 步 */
const ZERO_PAUSE_STEPS = 8
export const EMERGENCY_HOLD_MS = 300

/** 连续的手柄输入。lever：触屏拉杆拉到哪里就是哪里。lean：扳机压着就一直走，rate 为 -1 至 1，压到底与按住键盘一样快 */
export type HandleMotion = { readonly type: 'lever'; readonly handle: Handle } | { readonly type: 'lean'; readonly rate: number }

type DoorRequest = Exclude<Command['door'], 'none'>
type InputEvent =
  | { readonly type: 'press' | 'release'; readonly action: DriveAction; readonly source: string; readonly timeMs: number }
  | { readonly type: 'motion'; readonly motion: HandleMotion; readonly timeMs: number }
  | { readonly type: 'releaseAll' }

export interface Mapper {
  /** source 区分按键、按钮等来源，全部松开才算松开。timeMs 与 next 用同一时钟。返回 false 表示暂停中，不收 */
  press(action: Action, source: string, timeMs: number): boolean
  release(action: Action, source: string, timeMs: number): void
  /** 触屏拉杆和手柄控制器的扳机。返回 false 表示暂停中，不收 */
  move(motion: HandleMotion, timeMs: number): boolean
  /** 走一步。timeMs 是这一步的时刻，之后才发生的按键留到后面 */
  next(timeMs: number): Command
  /** 玩家暂停：松开所有键，手柄位置和已按下的边沿保留 */
  suspend(): void
  /** 失焦或重开：连手柄和排队的输入一起清零。同样不再收驾驶动作 */
  reset(): void
  resume(): void
  /** 自动运行时手柄由系统推着，玩家接手就从这里接着走 */
  take(handle: Handle): void
  /** 暂停时内核不走步，快照里的手柄还是旧值，界面要显示这个 */
  readonly handle: Handle
}

export interface MapperOptions { readonly onShellAction: (action: ShellAction) => void }

export function createMapper({ onShellAction }: MapperOptions): Mapper {
  let isSuspended = false
  let queue: InputEvent[] = []
  let doors: DoorRequest[] = []
  let releases = 0
  let handle: Handle = 0
  let zeroPause = 0
  /** 只有最后按的方向在走。被它顶掉的方向要重新按 */
  let moving: { readonly action: 'traction' | 'brake'; readonly sinceMs: number } | null = null
  /** 拉杆一下子越过 0 时，先在 0 停一步，下一步再到这里 */
  let leverTarget: Handle | null = null
  let lean = 0
  /** 手柄只有整数格，扳机轻压时每步不足一格，余数留到后面 */
  let leanRest = 0
  let isEmergencySent = false
  const held = new Map<DriveAction, { readonly sources: Set<string>; readonly sinceMs: number }>()
  /** 这一步里按下过的，或刚刚按满时长的，即使已经松开也要占一步 */
  const pulses = new Set<DriveAction>()

  const stopMotion = (): void => {
    leverTarget = null
    lean = leanRest = 0
  }

  /** 后来的输入说了算：拉杆、扳机和按键不同时走 */
  const applyMotion = (motion: HandleMotion): void => {
    moving = null
    if (motion.type === 'lever') {
      stopMotion()
      const to = Math.max(-HANDLE_LIMIT, Math.min(HANDLE_LIMIT, Math.round(motion.handle)))
      leverTarget = handle * to < 0 ? to : null
      handle = leverTarget === null ? to : 0
      return
    }
    leverTarget = null
    if (Math.sign(motion.rate) !== Math.sign(lean)) {
      leanRest = 0
      zeroPause = 0
    }
    lean = Math.max(-1, Math.min(1, motion.rate))
  }

  const applyPress = (action: DriveAction, source: string, timeMs: number): void => {
    const hold = held.get(action)
    if (hold) hold.sources.add(source)
    else held.set(action, { sources: new Set([source]), sinceMs: timeMs })
    switch (action) {
      case 'traction':
      case 'brake':
        stopMotion()
        handle = moveHandle(handle, action, TAP_HANDLE)
        zeroPause = 0
        moving = { action, sinceMs: timeMs }
        break
      case 'neutral':
        stopMotion()
        handle = 0
        moving = null
        break
      case 'openLeft':
      case 'openRight':
      case 'close':
      case 'requestOverride':
        doors.push(action)
        break
      case 'releaseEmergency':
        releases++
        break
      case 'creep':
      case 'horn':
        pulses.add(action)
        break
      case 'emergency':
        isEmergencySent = false
    }
  }

  const applyRelease = (action: DriveAction, source: string, timeMs: number): void => {
    const hold = held.get(action)
    if (!hold?.sources.delete(source) || hold.sources.size > 0) return
    held.delete(action)
    if (moving?.action === action) moving = null
    // 卡顿时可能按满又松开了，中间一步都没走
    if (action === 'emergency' && !isEmergencySent && timeMs - hold.sinceMs >= EMERGENCY_HOLD_MS) pulses.add(action)
  }

  const releaseAll = (): void => {
    held.clear()
    moving = null
    stopMotion()
  }

  const applyUntil = (timeMs: number): void => {
    for (let event = queue[0]; event && (event.type === 'releaseAll' || event.timeMs <= timeMs); event = queue[0]) {
      queue.shift()
      if (event.type === 'releaseAll') releaseAll()
      else if (event.type === 'motion') applyMotion(event.motion)
      else (event.type === 'press' ? applyPress : applyRelease)(event.action, event.source, event.timeMs)
    }
  }

  const repeatHandle = (timeMs: number): void => {
    if (!moving || timeMs - moving.sinceMs < REPEAT_DELAY_MS) return
    if (zeroPause > 0 && --zeroPause > 0) return
    const before = handle
    handle = moveHandle(handle, moving.action, REPEAT_HANDLE_PER_STEP)
    if (handle === 0 && before !== 0) zeroPause = ZERO_PAUSE_STEPS
  }

  const leanHandle = (): void => {
    if (lean === 0 || (zeroPause > 0 && --zeroPause > 0)) return
    leanRest += Math.abs(lean) * REPEAT_HANDLE_PER_STEP
    const by = Math.floor(leanRest), before = handle
    leanRest -= by
    handle = moveHandle(handle, lean > 0 ? 'traction' : 'brake', by)
    if (handle === 0 && before !== 0) zeroPause = ZERO_PAUSE_STEPS
  }

  const readEmergency = (timeMs: number): boolean => {
    const hold = held.get('emergency')
    const isActive = pulses.has('emergency') || (hold !== undefined && timeMs - hold.sinceMs >= EMERGENCY_HOLD_MS)
    isEmergencySent ||= isActive
    return isActive
  }

  return {
    press(action, source, timeMs) {
      if (isShellAction(action)) {
        onShellAction(action)
        return true
      }
      if (isSuspended) return false
      queue.push({ type: 'press', action, source, timeMs })
      return true
    },
    release(action, source, timeMs) {
      if (!isSuspended && !isShellAction(action)) queue.push({ type: 'release', action, source, timeMs })
    },
    move(motion, timeMs) {
      if (!isSuspended) queue.push({ type: 'motion', motion, timeMs })
      return !isSuspended
    },
    next(timeMs) {
      pulses.clear()
      if (leverTarget !== null) handle = leverTarget
      leverTarget = null
      applyUntil(timeMs)
      repeatHandle(timeMs)
      leanHandle()
      const command: Command = {
        handle,
        emergency: readEmergency(timeMs),
        releaseEmergency: releases > 0,
        creep: held.has('creep') || pulses.has('creep'),
        door: doors.shift() ?? 'none',
        horn: held.has('horn') || pulses.has('horn'),
      }
      if (releases > 0) releases--
      return command
    },
    suspend() {
      isSuspended = true
      queue.push({ type: 'releaseAll' })
    },
    reset() {
      isSuspended = true
      queue = []
      doors = []
      releases = 0
      handle = 0
      zeroPause = 0
      releaseAll()
    },
    resume() { isSuspended = false },
    take(to) { handle = to },
    get handle() { return handle },
  }
}

/** 从牵引到制动、或反过来，都先停在 0 */
function moveHandle(from: Handle, action: 'traction' | 'brake', by: number): Handle {
  const to = action === 'traction' ? from + by : from - by
  if (from * to < 0) return 0
  return Math.max(-HANDLE_LIMIT, Math.min(HANDLE_LIMIT, to))
}
