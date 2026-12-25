import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { ORIGIN } from './city.app.ts'

// 给 T12 的底数：用真时钟在正式页面上量每帧实际耗时。这里只保证量得到、不报错，快慢的门槛由 T12 定。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city-timing` : null
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

/**
 * 包住每帧回调，记间隔和脚本耗时。显卡是另外排队做的，光看脚本看不出来；
 * waits 打开时画完就读回一个像素，等显卡真做完，得到整帧耗时。两种分开量，免得等待拖慢间隔。
 * 画面没变时应用不重画，那种空转的帧只算间隔，不算进耗时。
 */
const METER = `(() => {
  const meter = window.meterByTest = { gl: null, waits: false, drew: false, last: 0, gaps: [], script: [], whole: [] }, { getContext } = HTMLCanvasElement.prototype, real = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4)
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { const context = getContext.call(this, kind, ...rest); if (context && kind.startsWith('webgl')) meter.gl = context; return context }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const draw = WebGL2RenderingContext.prototype[name]
    WebGL2RenderingContext.prototype[name] = function (...args) { meter.drew = true; return draw.apply(this, args) }
  }
  window.requestAnimationFrame = (callback) => real((at) => {
    const from = performance.now()
    meter.drew = false
    callback(at)
    const { gl } = meter, scriptMs = performance.now() - from
    if (!meter.waits && at !== meter.last) { if (meter.last) meter.gaps.push(at - meter.last); meter.last = at }
    if (!gl || !meter.drew) return
    if (!meter.waits) { meter.script.push(scriptMs); return }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); meter.whole.push(performance.now() - from)
  })
})()`
type Meter = Record<'gaps' | 'script' | 'whole', number[]>
interface Row { readonly stage: string; readonly frames: number; /** 其中真重画了的 */ readonly drawn: number; readonly gapMs: Spread; readonly scriptMs: Spread; readonly wholeMs: Spread }
interface Spread { readonly middle: number; readonly p95: number; readonly most: number }

function spreadOf(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b), at = (share: number) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? NaN).toFixed(2))
  return { middle: at(0.5), p95: at(0.95), most: at(1) }
}
async function measure(page: Page, stage: string): Promise<Row> {
  await page.waitForTimeout(600) // 等镜头停稳
  await page.evaluate('Object.assign(window.meterByTest, { waits: false, last: 0, gaps: [], script: [], whole: [] })')
  await page.waitForTimeout(900)
  await page.evaluate('window.meterByTest.waits = true')
  await page.waitForTimeout(500)
  const { gaps, script, whole } = await page.evaluate('({ gaps: window.meterByTest.gaps, script: window.meterByTest.script, whole: window.meterByTest.whole })') as Meter
  await page.evaluate('window.meterByTest.waits = false')
  assert.ok(script.length > 5 && whole.length > 3, `${stage} 只量到 ${script.length} 帧`)
  return { stage, frames: gaps.length, drawn: script.length, gapMs: spreadOf(gaps), scriptMs: spreadOf(script), wholeMs: spreadOf(whole) }
}

const click = (page: Page, name: string | RegExp, exact = true) => page.getByRole('button', { name, exact }).first().click()
async function wheelTo(page: Page, target: number): Promise<void> {
  const slider = page.getByRole('slider', { name: '镜头远近' })
  for (let i = 0; i < 120; i++) {
    const left = target - Number(await slider.getAttribute('aria-valuenow'))
    if (Math.abs(left) < 2) return
    await page.mouse.wheel(0, Math.sign(left) * Math.min(100, Math.abs(left) * 16))
    await page.waitForTimeout(20)
  }
  assert.fail(`滚不到 ${target}`)
}

async function driveRows(page: Page): Promise<Row[]> {
  await click(page, '开始驾驶')
  const rows = [await measure(page, '驾驶：驾驶室')], { width, height } = page.viewportSize() ?? assert.fail()
  await page.mouse.move(width / 2, height * 0.35)
  await page.mouse.wheel(0, 100)
  await page.locator('.zoom[data-state=ready]').waitFor()
  for (const [stage, target] of [['跟车', 16], ['街区', 42], ['市区', 68], ['全上海', 100]] as const) {
    await wheelTo(page, target)
    rows.push(await measure(page, `驾驶：${stage}`))
  }
  await page.keyboard.press('Escape')
  await click(page, '退出')
  return rows
}
async function atlasRows(page: Page): Promise<Row[]> {
  await click(page, /上海全网/, false)
  await page.locator('.atlas-window canvas').waitFor()
  const rows = [await measure(page, '漫游：全网')]
  for (const line of ['3 号线', '1 号线']) {
    await click(page, line, false)
    // 停站时车不动，走起来才是真负担
    const play = page.getByRole('button', { name: '播放', exact: true })
    if (await play.count()) await play.click()
    for (const look of ['看街区', '回到车头', '车头前方']) {
      await click(page, look)
      rows.push(await measure(page, `漫游：${line} ${look}`))
    }
  }
  return rows
}

describe('每帧实际耗时，留给 T12', () => {
  for (const dpr of [1, 2]) {
    test(`1920x1080，像素比 ${dpr}：驾驶和漫游各处都量得到`, async (t) => {
      const context = await (browser ?? assert.fail()).newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr }), page = await context.newPage(), problems: string[] = []
      page.on('pageerror', (error) => problems.push(String(error)))
      await page.addInitScript({ content: METER })
      await page.goto(ORIGIN)
      const rows = [...await driveRows(page), ...await atlasRows(page)]
      const about = await page.evaluate(`(() => { const { gl } = window.meterByTest, own = gl.getExtension('WEBGL_debug_renderer_info'); return { renderer: own ? gl.getParameter(own.UNMASKED_RENDERER_WEBGL) : '未知', width: gl.drawingBufferWidth, height: gl.drawingBufferHeight } })()`)
      t.diagnostic(JSON.stringify(about))
      for (const { stage, frames, drawn, gapMs, scriptMs, wholeMs } of rows) t.diagnostic(`${stage}：${frames} 帧（重画 ${drawn}），间隔 ${gapMs.middle}/${gapMs.p95}，脚本 ${scriptMs.middle}/${scriptMs.p95}，等显卡做完 ${wholeMs.middle}/${wholeMs.p95} ms（中位/95%）`)
      if (OUT) writeFileSync(`${OUT}/像素比${dpr}.json`, JSON.stringify({ about, rows }, null, 2))
      assert.equal(rows.length, 12)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }
})
