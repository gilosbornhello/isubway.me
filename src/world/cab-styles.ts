import type { CabStyle } from './cab.ts'
import { createLid, createRisingDesk } from './cab-cover.ts'
import { ROOM_C, ROOM_OPEN, ROOM_VIEW } from './cab-rooms.ts'
import { createScreenGauge } from './cab-screen.ts'

/** dial 双针表，screen 屏幕，lid 盖板操作台，open 不设司机室，view 观景车头。与 metro-cabs.json 的 cabs 一一对应 */
export type CabStyleKind = 'dial' | 'screen' | 'lid' | 'open' | 'view'

/** 双针表的宽车就是三站任务那一间，返回 undefined 照原样画 */
export function cabStyleOf(kind: CabStyleKind, isNarrow: boolean): CabStyle | undefined {
  const room = isNarrow ? { room: ROOM_C } : {}
  if (kind === 'dial') return isNarrow ? { id: 'dial-c', ...room } : undefined
  if (kind === 'screen') return { id: `screen-${isNarrow ? 'c' : 'a'}`, ...room, gauge: createScreenGauge }
  if (kind === 'lid') return { id: `lid-${isNarrow ? 'c' : 'a'}`, ...room, gauge: createScreenGauge, cover: createLid, hasFoldedSeat: true }
  if (kind === 'open') return { id: 'open', room: ROOM_OPEN, gauge: createScreenGauge, cover: createLid, hasFoldedSeat: true }
  return { id: 'view', room: ROOM_VIEW, gauge: createScreenGauge, cover: createRisingDesk }
}
