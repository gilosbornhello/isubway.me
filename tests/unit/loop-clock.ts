import type { Loop } from '../../src/app/loop.ts'

// 模拟时钟。主循环只认传给它的时刻，所以测试不用等真实时间。

export type Pace = 'fps30' | 'fps60' | 'fps120' | 'stutter' | 'jitter'
export const PACES = ['fps30', 'fps60', 'fps120', 'stutter'] as const satisfies readonly Pace[]
const SEED = 20261222

/** 每次调用返回下一帧的时刻，第一帧是 startMs */
export function clockOf(pace: Pace, startMs = 0): () => number {
  let nowMs = startMs
  let isFirst = true
  const nextMs = intervalOf(pace)
  return () => {
    if (!isFirst) nowMs += nextMs()
    isFirst = false
    return nowMs
  }
}

function intervalOf(pace: Pace): () => number {
  if (pace !== 'stutter' && pace !== 'jitter') return () => 1000 / Number(pace.slice(3))
  let state = SEED
  const random = () => (state = state * 48271 % 2147483647) / 2147483647
  // jitter 忽快忽慢，但不超过单帧上限，时间不会丢
  if (pace === 'jitter') return () => 4 + random() * 240
  // stutter 有二十分之一的帧卡 100 至 600 毫秒，超过上限的部分被丢掉
  return () => random() < 0.05 ? 100 + random() * 500 : 4 + random() * 36
}

/** 一帧一帧走到 done 成立，返回帧数 */
export function runFrames(loop: Loop, clock: () => number, done: (nowMs: number) => boolean, beforeFrame?: (nowMs: number) => void): number {
  for (let frames = 1; frames < 200_000; frames++) {
    const nowMs = clock()
    beforeFrame?.(nowMs)
    loop.frame(nowMs)
    if (done(nowMs)) return frames
  }
  throw new Error('帧数太多，条件一直没有成立')
}
