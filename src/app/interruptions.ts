/** 只要求用到的部分，测试里不需要浏览器 */
export interface PageVisibility extends EventTarget { readonly hidden: boolean }

/** 显卡重启、驱动更新时，浏览器会收走画布里的一切，过一会儿再还一块空的。返回值用来拆下；自己交还上下文之前要先拆 */
export function watchPicture(canvas: EventTarget, { onLost, onRestored }: { readonly onLost: () => void; readonly onRestored: () => void }): () => void {
  const onLoss = (event: Event): void => {
    event.preventDefault() // 不拦住，浏览器就不再归还
    onLost()
  }
  canvas.addEventListener('webglcontextlost', onLoss)
  canvas.addEventListener('webglcontextrestored', onRestored)
  return () => {
    canvas.removeEventListener('webglcontextlost', onLoss)
    canvas.removeEventListener('webglcontextrestored', onRestored)
  }
}

/** 点击、按键时通知，声音趁这时才开得了。只听不拦，按键照样归游戏。在捕获阶段听，别处拦下了也知道 */
export function watchGestures(view: EventTarget, onGesture: () => void): () => void {
  const types = ['keydown', 'pointerdown', 'pointerup'], options = { capture: true, passive: true }
  for (const type of types) view.addEventListener(type, onGesture, options)
  return () => { for (const type of types) view.removeEventListener(type, onGesture, options) }
}

/** 失焦、切到后台、离开页面时通知一次。回来时不通知：继续要由玩家动手。返回值用来拆下 */
export function watchInterruptions(view: EventTarget, page: PageVisibility, onInterrupt: () => void): () => void {
  const onVisibility = (): void => { if (page.hidden) onInterrupt() }
  view.addEventListener('blur', onInterrupt)
  view.addEventListener('pagehide', onInterrupt)
  page.addEventListener('visibilitychange', onVisibility)
  return () => {
    view.removeEventListener('blur', onInterrupt)
    view.removeEventListener('pagehide', onInterrupt)
    page.removeEventListener('visibilitychange', onVisibility)
  }
}
