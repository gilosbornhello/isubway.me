import type { Snapshot } from '../../src/core/index.ts'
import type { DriveAction } from '../../src/input/actions.ts'
import type { Driver } from '../helpers/autodriver.ts'

// 把自动司机想要的指令换成按键。手柄只能一格一格按，和玩家一样。单元测试和浏览器测试共用

const TAP_HANDLE = 50

export function tapsFor(driver: Driver, now: Snapshot, handle: number): DriveAction[] {
  const want = driver(now)
  const steps = Math.round((want.handle - handle) / TAP_HANDLE)
  const taps = Array.from({ length: Math.abs(steps) }, (): DriveAction => (steps > 0 ? 'traction' : 'brake'))
  if (want.door !== 'none') taps.push(want.door)
  if (want.creep) taps.push('creep')
  return taps
}
