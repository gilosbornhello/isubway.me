import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright'

// 缩放和全网漫游共用：打开正式页面，数显存、上下文和监听，拦下报错和外部请求。

export const ORIGIN = 'http://127.0.0.1:4183'

/** 赶在页面脚本之前装上：数显存里的东西、上下文和应用挂在窗口上的监听 */
export const COUNTERS = `(() => {
  const seen = window.glByTest = { draws: 0, buffers: 0, textures: 0, contexts: 0, listeners: 0 }, gl = WebGL2RenderingContext.prototype
  const wrap = (name, change) => { const real = gl[name]; gl[name] = function (...args) { change(args[0]); return real.apply(this, args) } }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) wrap(name, () => { seen.draws++ })
  wrap('createBuffer', () => { seen.buffers++ }); wrap('deleteBuffer', (item) => { if (item) seen.buffers-- })
  wrap('createTexture', () => { seen.textures++ }); wrap('deleteTexture', (item) => { if (item) seen.textures-- })
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && kind.startsWith('webgl') && !this.countedByTest) { this.countedByTest = true; seen.contexts++ }
    return context
  }
  const { addEventListener, removeEventListener } = window, isOurs = () => new Error().stack.includes('/assets/')
  window.addEventListener = function (...args) { if (isOurs()) seen.listeners++; return addEventListener.apply(this, args) }
  window.removeEventListener = function (...args) { if (isOurs()) seen.listeners--; return removeEventListener.apply(this, args) }
})()`
export type Used = Record<'draws' | 'buffers' | 'textures' | 'contexts' | 'listeners', number>
export const used = (page: Page): Promise<Used> => page.evaluate('({ ...window.glByTest })')

/** 从开始页进全网漫游。资料真的要读，城市真的要搭，所以真等 */
export async function enterAtlas(page: Page): Promise<void> {
  await page.getByRole('button', { name: /上海全网/ }).first().click()
  for (let i = 0; i < 400 && !await page.locator('.atlas-window canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
  await page.locator('.atlas-window canvas').waitFor()
  await page.waitForTimeout(60) // 尺寸变化由浏览器自己报
  for (let i = 0; i < 3; i++) await page.clock.fastForward(100)
}

/** 画面上的地名有没有和按钮、读数、署名碰上，或者出了三维画面。按浏览器实际排出来的框算 */
export const labelFaults = (page: Page): Promise<string[]> => page.evaluate(`(() => {
  const shown = (node) => node.getClientRects().length > 0, box = (node) => node.getBoundingClientRect()
  const labels = [...document.querySelectorAll('.zoom-label')].filter(shown), view = document.querySelector('.atlas-window, .hud-window')
  const others = [...document.querySelectorAll('.zoom-strip, .zoom-card, .zoom-tool, .zoom-credit, .hud-desk.is-outside, .atlas-panel, .atlas-ride')].filter(shown)
  if (!view) return ['没有画面']
  const frame = box(view)
  return labels.flatMap((label) => {
    const a = box(label), hits = others.filter((other) => { const b = box(other); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom }).map((other) => label.textContent + ' 碰到 ' + other.className)
    return a.left < frame.left || a.right > frame.right || a.top < frame.top || a.bottom > frame.bottom ? [...hits, label.textContent + ' 出画面'] : hits
  })
})()`)
/** 看全城时一定要标出来的：四面最远的终点 */
export const FAR_ENDS = ['滴水湖', '西岑', '奉贤新城', '花桥', '美兰湖'] as const

/** 停在开始页，时钟由测试推 */
export async function openHome(browser: Browser | undefined, size = { width: 1920, height: 1080 }, prepare?: (page: Page) => Promise<unknown>) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: size }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
  await page.addInitScript({ content: COUNTERS })
  await prepare?.(page)
  await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await page.clock.pauseAt(60_000)
  return { context, page, problems }
}
