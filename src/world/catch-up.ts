import type { Flat } from './city-geometry.ts'

// 街道资料一格一格到。连续开着车，旧的还在画，新到的可以分几帧慢慢备；跳站、刚进驾驶室，眼前本来就空着，到一格就要马上摆出来。
// 这里分清是哪一种：跳过去以后，附近的没有到齐、没有摆完，就一直算在补。

/** 两幅之间挪这么远就是跳。磁浮掉到每秒四帧也才 30 米 */
export const LEAP_M = 60
/** 有的跳是镜头滑过去的，一幅挪不了多远。离上回到齐的地方这么远也算 */
const LOST_M = 500
const awayM = (a: Flat, b: Flat): number => Math.hypot(a.x - b.x, a.z - b.z)

export interface CatchUp {
  /** 每幅问一次：这一幅是不是还在补。isRead 是这一带的资料读完了，isPlaced 是读到的都摆上了 */
  isBehind(focus: Flat, isRead: boolean, isPlaced: boolean): boolean
}
export function createCatchUp(): CatchUp {
  let last: Flat | null = null, wholeAt: Flat | null = null, isBehind = true
  return {
    isBehind(focus, isRead, isPlaced) {
      const isLeap = !last || awayM(last, focus) > LEAP_M || (wholeAt !== null && awayM(wholeAt, focus) > LOST_M)
      last = { x: focus.x, z: focus.z }
      if (isLeap) { isBehind = true; wholeAt = null }
      const now = isBehind
      if (isRead) wholeAt = last
      // 最后一格刚到的这一幅也还算
      if (!isLeap && isRead && isPlaced) isBehind = false
      return now
    },
  }
}
