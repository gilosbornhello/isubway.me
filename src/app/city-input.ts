import { actionFor, type Bindings } from '../input/actions.ts'

// 滚轮、触控板和键盘怎样变成缩放。正数是拉远。

/** 普通鼠标滚一格约 100 像素 */
const PER_PIXEL = 0.045 / 100
const LINE_PX = 33
const PAGE_PX = 400
/** 捏合在浏览器里报成按着 Ctrl 的滚轮，数很小 */
const PINCH = 7
const MOST = 0.12
/** 按一下按钮或按键走多少 */
export const STEP = 0.075

export function wheelStep({ deltaY, deltaMode, ctrlKey }: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>): number {
  const px = deltaY * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1) * (ctrlKey ? PINCH : 1)
  return Number.isFinite(px) ? Math.max(-MOST, Math.min(MOST, px * PER_PIXEL)) : 0
}

/** 往回滚到头正好停在驾驶室，不留一点点缝。只管往回：触控板慢滑每次只有几个像素，往外也归零就永远出不去 */
export const zoomTo = (target: number, by: number): number => {
  const next = target + by
  return by < 0 && next < STEP / 5 ? 0 : Math.min(1, next)
}

export type ZoomKey= 'in' | 'out' | 'home'
const KEYS: Readonly<Record<string, ZoomKey>> = { Equal: 'in', NumpadAdd: 'in', Minus: 'out', NumpadSubtract: 'out', Digit0: 'home', Numpad0: 'home' }

/** 玩家绑给驾驶动作的键优先归驾驶。漫游时没有驾驶动作，给 null */
export const zoomKeyOf = (code: string, bindings: Bindings | null): ZoomKey | null => (bindings && actionFor(bindings, code) ? null : KEYS[code] ?? null)
