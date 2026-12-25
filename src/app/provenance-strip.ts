import type { StripReading } from '../line/station-facts-strip.ts'
import { createProvenanceStrip } from '../ui/provenance.ts'

// 按住 Tab 看资料条，松开收起；触屏点按钮开和关。三站和全网共用。

export interface StripOptions {
  /** 驾驶窗 */
  readonly window: HTMLElement
  /** 正在开车。选线、暂停、到站页上 Tab 照常走焦点 */
  readonly isLive: () => boolean
  readonly read: () => StripReading | null
  /** 这条线供电方式没有定论时的说明，没有就不多这一行 */
  readonly power?: () => string | null
}

/** 返回值用来拆下 */
export function attachStrip({ window: host, isLive, read, power }: StripOptions): () => void {
  let isHeld = false, isPinned = false, frameId = 0
  const strip = createProvenanceStrip(() => { isPinned = !isPinned; refresh() })
  host.append(strip.node)

  /** 露着的时候每帧更新，收起来就停 */
  function refresh(): void {
    window.cancelAnimationFrame(frameId)
    const isShown = (isHeld || isPinned) && isLive()
    strip.show(isShown ? read() : null, power?.())
    if (isHeld || isPinned) frameId = window.requestAnimationFrame(refresh)
  }
  function onKeyDown(event: KeyboardEvent): void {
    // Shift+Tab 留给焦点，按钮仍走得到
    if (event.code !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || !isLive()) return
    event.preventDefault()
    if (event.repeat || isHeld) return
    isHeld = true
    refresh()
  }
  function letGo(): void {
    if (!isHeld) return
    isHeld = false
    refresh()
  }
  const onKeyUp = ({ code }: KeyboardEvent): void => { if (code === 'Tab') letGo() }
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp, true) // 暂停页盖上来时也要收到松开
  window.addEventListener('blur', letGo)
  return () => {
    window.cancelAnimationFrame(frameId)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp, true)
    window.removeEventListener('blur', letGo)
    strip.node.remove()
  }
}
