import type { Notice, SoundMoment } from './params.ts'

// 只响一次的声音。比较相邻两次送来的状态得出，不另接事件：门的每个状态都长过一帧，所以不会漏，状态没变就不会重复。

export type Cue = 'closeChime' | 'openChime' | 'lock' | 'openStop' | 'release' | Notice

export interface Cues {
  next(now: SoundMoment): readonly Cue[]
  /** 重开：忘掉上一趟，不把两趟接在一起 */
  reset(): void
}

/** 压到这么多才算上过闸，松到这么少才算缓解 */
const PRESSED = 0.12, RELEASED = 0.04
/** 松开要保持这么久。停稳的那一步力会瞬间归零，不算 */
const HOLD_S = 0.2

export function createCues(): Cues {
  let door: SoundMoment['door'] | null = null, isPressed = false, letGoS: number | null = null, notice: Notice | null = null

  function doorCue(next: SoundMoment['door']): Cue | null {
    const was = door
    door = next
    if (was === null || was === next) return null
    if (next === 'closing') return 'closeChime'
    if (next === 'opening') return 'openChime'
    if (next === 'closed') return was === 'closing' ? 'lock' : null
    return was === 'opening' ? 'openStop' : null
  }

  function hasReleased({ brakeRatio, electricShare, timeS }: SoundMoment): boolean {
    const pressure = brakeRatio * (1 - electricShare)
    if (pressure > RELEASED) {
      isPressed ||= pressure >= PRESSED
      letGoS = null
      return false
    }
    if (!isPressed) return false
    letGoS ??= timeS
    if (timeS - letGoS < HOLD_S) return false
    isPressed = false
    return true
  }

  return {
    next(now) {
      const cue = doorCue(now.door), released = hasReleased(now), was = notice
      notice = now.notice ?? null
      return now.isOver ? [] : [...(cue ? [cue] : []), ...(released ? ['release' as const] : []), ...(notice && notice !== was ? [notice] : [])]
    },
    reset() {
      door = letGoS = notice = null
      isPressed = false
    },
  }
}
