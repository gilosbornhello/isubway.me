import type { Page } from 'playwright'

// 换尺寸会清空画布。这里记下“清空以后还没有重画”：浏览器这时出一帧，玩家看到的就是黑的。
// 写成字符串：tsx 会给具名函数加上页面里没有的辅助函数

const PROBE = `(() => {
  const own = window.blankByTest = { isBlank: false, clears: 0, frames: 0, black: 0 }, { prototype: canvas } = HTMLCanvasElement, { prototype: gl } = WebGL2RenderingContext, bound = new WeakMap()
  for (const key of ['width', 'height']) {
    const { get, set } = Object.getOwnPropertyDescriptor(canvas, key)
    Object.defineProperty(canvas, key, { get, set(value) { if (this.isConnected && this.closest('.metro, .atlas')) { own.isBlank = true; own.clears++ } set.call(this, value) } })
  }
  const { bindFramebuffer } = gl
  gl.bindFramebuffer = function (target, buffer) { if (target !== this.READ_FRAMEBUFFER) bound.set(this, buffer); return bindFramebuffer.call(this, target, buffer) }
  for (const key of ['drawArrays', 'drawElements']) {
    const draw = gl[key]
    gl[key] = function (...all) { if (!bound.get(this) && this.canvas.isConnected) own.isBlank = false; return draw.apply(this, all) }
  }
  // 真时钟才数：动画帧里寄出的信，要等这一帧排版、观察尺寸、出画都做完才收到
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => { own.frames++; if (own.isBlank) own.black++ }
  const { requestAnimationFrame } = window, count = () => { port2.postMessage(0); requestAnimationFrame(count) }
  if (window.countsBlank) requestAnimationFrame(count)
})()`
export interface Blank { readonly isBlank: boolean; readonly clears: number; readonly frames: number; readonly black: number }
/** 打开页面以前叫。counts 只在没有假时钟时给 */
export const watchBlank = (page: Page, counts = false): Promise<unknown> => page.addInitScript({ content: `window.countsBlank = ${counts};${PROBE}` })
export const blankOf = (page: Page): Promise<Blank> => page.evaluate('({ ...window.blankByTest })')
