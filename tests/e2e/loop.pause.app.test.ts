import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { untilCab } from './loop.pilot.ts'

// 「自动」画质嫌慢时会把画面画小一点。暂停前最后几帧量出来的慢，不能等画面停住了才生效：停住的画面要一直一样。

let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

/** 显卡每帧都报 25 毫秒，单位是纳秒，什么时候报也由用例定，不靠机器真的忙。显卡忙时，结果本来就会晚几帧才到 */
const SLOW = `(() => {
  const gl = WebGL2RenderingContext.prototype, { getQueryParameter, getParameter } = gl, GPU_DISJOINT = 0x8fbb
  window.isHeldByTest = false
  gl.getQueryParameter = function (query, what) {
    if (what === this.QUERY_RESULT_AVAILABLE) return !window.isHeldByTest
    return what === this.QUERY_RESULT ? 25e6 : getQueryParameter.call(this, query, what)
  }
  gl.getParameter = function (what) { return what === GPU_DISJOINT ? false : getParameter.call(this, what) }
})()`

test('画质「自动」、机器慢时：停下前那几帧的结果晚到，暂停的画面也不变小，继续以后才变', async (t) => {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage()
  await page.addInitScript({ content: SLOW })
  await page.clock.install({ time: 0 })
  await page.goto('http://127.0.0.1:4183')
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await page.clock.pauseAt(60_000)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  await untilCab(page)
  const widthPx = () => page.locator('.hud canvas').evaluate((node: HTMLCanvasElement) => node.width)
  const run = async (frames: number) => { for (let i = 0; i < frames; i++) await page.clock.fastForward(100) }
  const hold = (isHeld: boolean) => page.evaluate(`window.isHeldByTest = ${isHeld}`)
  // 连着慢 3 秒才画小。先跑 2.8 秒，之后的结果扣着，停下以后才放出来，正好在暂停后的第一帧凑满
  await run(28)
  await hold(true)
  await run(6)
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
  await hold(false)
  const seen = [await widthPx()]
  for (let i = 0; i < 10; i++) { await run(1); seen.push(await widthPx()) }
  await page.getByRole('button', { name: '继续' }).click()
  await run(3)
  const resumedPx = await widthPx()
  t.diagnostic(`暂停中每帧的宽度：${seen.join(' ')}；继续后 ${resumedPx}`)
  assert.deepEqual([...new Set(seen)], [1440], '停住的画面变了大小')
  assert.equal(resumedPx, 1296, '没有画小，这个用例没有测到东西')
  await context.close()
})
