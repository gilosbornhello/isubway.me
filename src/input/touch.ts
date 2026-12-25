import type { Handle } from '../core/index.ts'

// 触屏：竖向拉杆，和驾驶窗里的单指转头、双指缩放。都按手指各自记账，几根手指可以同时用。

const FULL = 1000
/** 与键盘按一下相同，每格 5% */
const NOTCH = 50
/** 拉杆离中间这么近就吸在 0 上，占半边行程的几分 */
export const LEVER_SNAP = 0.12

/** 拉杆位置，-1 最下、1 最上，换成手柄 */
export function handleAt(position: number): Handle {
  const size = Math.min(1, Math.abs(position))
  if (size < LEVER_SNAP) return 0
  const notches = Math.max(1, Math.round((size - LEVER_SNAP) / (1 - LEVER_SNAP) * FULL / NOTCH))
  return Math.sign(position) * notches * NOTCH
}
/** 手柄该画在拉杆的哪里，与 handleAt 相反 */
export const positionOf = (handle: Handle): number => (handle === 0 ? 0 : Math.sign(handle) * (LEVER_SNAP + Math.abs(handle) / FULL * (1 - LEVER_SNAP)))

export interface LeverOptions {
  readonly handle: () => Handle
  /** 从中间到一头有多少像素 */
  readonly travelPx: () => number
  /** 返回 false 表示现在不收，这次拖动作废 */
  readonly onMove: (handle: Handle, timeMs: number) => boolean
}
/** 从手指按下的地方算相对移动：碰一下拉杆不会让手柄跳过去。返回值用来作废正在进行的拖动 */
export function attachLever(node: HTMLElement, { handle, travelPx, onMove }: LeverOptions): { stop(): void } {
  let held: { readonly id: number; y: number; position: number; sent: Handle } | null = null
  node.addEventListener('pointerdown', ({ button, pointerId, clientY }) => {
    if (button !== 0 || held) return
    node.setPointerCapture(pointerId)
    held = { id: pointerId, y: clientY, position: positionOf(handle()), sent: handle() }
  })
  node.addEventListener('pointermove', ({ pointerId, clientY, timeStamp }) => {
    if (held?.id !== pointerId) return
    // 拉过头的部分不记，往回拉马上有反应
    held.position = Math.max(-1, Math.min(1, held.position + (held.y - clientY) / travelPx()))
    held.y = clientY
    const next = handleAt(held.position)
    if (next === held.sent) return
    held.sent = next
    if (!onMove(next, timeStamp)) held = null
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) node.addEventListener(type, ({ pointerId }) => { if (held?.id === pointerId) held = null })
  return { stop() { held = null } }
}

/** 两指距离变成 2.7 倍，镜头走全程的这么多 */
const PINCH_SHARE = 0.4
/** 正数是拉远，与滚轮相同 */
export const pinchStep = (beforePx: number, afterPx: number): number => (beforePx > 0 && afterPx > 0 ? -Math.log(afterPx / beforePx) * PINCH_SHARE : 0)

export interface TouchViewOptions {
  readonly canStart: () => boolean
  readonly onDrag: (rightPx: number, downPx: number) => void
  readonly onDragEnd: () => void
  readonly onPinch: (step: number) => void
}
interface Finger { readonly x: number; readonly y: number }
const gap = ([a, b]: readonly Finger[]): number => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0)

/** 一根手指转头，两根缩放。鼠标不归这里管 */
export function watchTouchView(node: HTMLElement, { canStart, onDrag, onDragEnd, onPinch }: TouchViewOptions): void {
  const fingers = new Map<number, Finger>()
  node.addEventListener('pointerdown', ({ pointerType, pointerId, clientX: x, clientY: y }) => {
    if (pointerType === 'mouse' || fingers.size === 2 || !canStart()) return
    node.setPointerCapture(pointerId)
    fingers.set(pointerId, { x, y })
    if (fingers.size === 2) onDragEnd()
  })
  node.addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
    const before = fingers.get(pointerId)
    if (!before) return
    const was = gap([...fingers.values()])
    fingers.set(pointerId, { x, y })
    if (fingers.size === 2) onPinch(pinchStep(was, gap([...fingers.values()])))
    else onDrag(x - before.x, y - before.y)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    node.addEventListener(type, ({ pointerId }) => { if (fingers.delete(pointerId) && fingers.size === 0) onDragEnd() })
  }
}
