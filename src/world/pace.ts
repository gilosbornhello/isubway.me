// 开着车备料，每幅只做一点。只按“每幅几毫秒”给，慢机器一秒画不了几幅，备齐的时间就成倍变长。
// 所以份量跟着一幅画多久走，再给每一件一个期限：拖过了越给越多，到两倍期限一次做完。

/** 一秒 60 幅时一幅这么久。份量都是照它定的 */
const FRAME_MS = 1000 / 60
/** 一幅再久也只当这么久，不让切到后台回来的那一幅做一大堆 */
const MOST_FRAME_MS = 80
/** 跳到一处还没补齐时，一幅里最少、最多拿出这么久 */
const BEHIND_MS = [12, 40] as const
const FULL_MS = 24

export interface Pace {
  /** 每幅开头叫一次 */
  begin(): void
  /** 这一件这一幅可以做几毫秒。workMs 是一秒 60 幅时的份量；sinceMs 是从哪一刻开始做的；isBehind 见 catch-up.ts */
  give(workMs: number, dueMs: number, sinceMs: number, isBehind?: boolean): number
  /** 做了多久，从 fromMs 到现在。下一幅量“一幅画多久”时扣掉，不然越做越多 */
  took(fromMs: number): void
  /** 这一幅已经当场做过一大件，别的留到下一幅 */
  readonly isFull: boolean
}
export function createPace(): Pace {
  let lastMs: number | null = null, spentMs = 0, frameMs = FRAME_MS
  return {
    begin() {
      const nowMs = performance.now()
      if (lastMs !== null) frameMs = Math.max(FRAME_MS, Math.min(MOST_FRAME_MS, nowMs - lastMs - spentMs))
      lastMs = nowMs
      spentMs = 0
    },
    give(workMs, dueMs, sinceMs, isBehind = false) {
      const late = Math.max(0, (performance.now() - sinceMs) / dueMs - 1), share = workMs / FRAME_MS
      if (late >= 1) return Infinity
      return Math.max(frameMs * (share + (1 - share) * late), isBehind ? Math.max(BEHIND_MS[0], Math.min(BEHIND_MS[1], frameMs)) : 0)
    },
    took(fromMs) { spentMs += performance.now() - fromMs },
    get isFull() { return spentMs > FULL_MS },
  }
}
