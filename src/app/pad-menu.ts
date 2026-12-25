import { createPad, type MenuMove } from '../input/gamepad.ts'

// 手柄控制器走菜单：十字键选，A 按。开车的页面由 controls.ts 管，首页和漫游页只要这一半。

/** 标准布局之外的不认，见 src/input/gamepad.ts */
export const readPads = (): readonly (Gamepad | null)[] => navigator.getGamepads?.() ?? []

/** node 里能走到的都算。first 是焦点还在外面时头一下落在哪里 */
export interface MenuPage { readonly node: HTMLElement; readonly first: string }

/** 有弹窗就在最上面那张里走，没有才在页面里走。返回 false 表示没有可走的 */
export function moveIn(root: HTMLElement, page: MenuPage | null, move: MenuMove): boolean {
  const dialog = [...root.querySelectorAll('dialog')].filter(({ open }) => open).at(-1), node = dialog ?? page?.node
  if (node) walk(node, move, dialog ? undefined : page?.first)
  return node !== undefined
}

/** 不开车的页面用。poll 每帧叫一次 */
export function createPadMenu(root: HTMLElement, pageOf: () => MenuPage | null): { poll(nowMs: number): void } {
  return createPad(readPads, { press: () => false, release: () => undefined, move: () => false, menu: (move) => moveIn(root, pageOf(), move), onUse: () => undefined, onLost: () => undefined })
}
/** 页面自己没有每帧的活时用。接着手柄才每帧问，没有就一帧也不跑。返回值用来拆下 */
export function attachPadMenu(root: HTMLElement, pageOf: () => MenuPage | null): () => void {
  const pad = createPadMenu(root, pageOf)
  let frameId: number | null = null
  const step = (nowMs: number): void => { pad.poll(nowMs); frameId = null; start() }
  const start = (): void => { if (frameId === null && readPads().some((own) => own?.connected)) frameId = window.requestAnimationFrame(step) }
  window.addEventListener('gamepadconnected', start)
  start()
  return () => {
    window.removeEventListener('gamepadconnected', start)
    if (frameId !== null) window.cancelAnimationFrame(frameId)
  }
}

/** 十字键在菜单里走，到头绕回来。给了 first，焦点还在外面时先落到它上面 */
function walk(dialog: HTMLElement, move: MenuMove, first?: string): void {
  const now = document.activeElement, start = first && !dialog.contains(now) ? dialog.querySelector<HTMLElement>(first) : null
  if (start) {
    start.focus()
    return
  }
  if (move === 'ok') {
    if (now instanceof HTMLElement && dialog.contains(now)) now.click()
    return
  }
  const stops = [...dialog.querySelectorAll<HTMLElement>('button, input, select, a[href]')].filter((node) => !node.matches(':disabled') && node.getClientRects().length > 0)
  const at = stops.findIndex((node) => node === now)
  stops.at(move === 'next' ? (at + 1) % stops.length : Math.max(at, 0) - 1)?.focus()
}
