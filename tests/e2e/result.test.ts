import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import { score } from '../../src/core/index.ts'
import { line, vehicle } from '../helpers/autodriver.ts'
import { driveTrip, type TripName } from '../reference/replays/trips.ts'

// T16：结算页的曲线、游标、存满说明，和全网 2 站到 40 站的到站页。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T16` : null
const LARGE = { width: 1440, height: 900 }, SMALL = { width: 1024, height: 640 }
let server: ViteDevServer | undefined, browser: Browser | undefined, page: Page
const problems: string[] = []
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await createServer({ logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await (await browser.newContext({ viewport: LARGE, hasTouch: true })).newPage()
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183/?debug=1', { waitUntil: 'networkidle' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/result.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
const shoot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const reading = () => page.locator('.chart-reading').innerText()
const plot = () => page.locator('.chart-plot')

/** 对话框不出屏幕，里面没有东西横着溢出，按钮都点得到，站名互不相叠。chart-plot 不算：圆点停在两头时露出半个，外面留了位置 */
const faultsOf = (): Promise<string[]> => page.evaluate(`(() => {
  const faults = [], dialog = document.querySelector('dialog[open]'), out = (r) => r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5
  if (out(dialog.getBoundingClientRect())) faults.push('对话框出屏幕')
  for (const node of [dialog, ...dialog.querySelectorAll('div, section, dl, ol')]) if (node.scrollWidth > node.clientWidth + 1 && !node.matches('.chart-names, .chart-plot')) faults.push('横向溢出 ' + node.className)
  for (const node of dialog.querySelectorAll('.result-actions button, .pause-actions button')) {
    const r = node.getBoundingClientRect(), hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    if (out(r) || !node.contains(hit)) faults.push('点不到 ' + node.textContent)
  }
  const names = [...dialog.querySelectorAll('.chart-names span')].map((node) => node.getBoundingClientRect()).sort((a, b) => a.left - b.left), box = dialog.querySelector('.chart-names').getBoundingClientRect()
  names.forEach((r, i) => { if (i && r.left < names[i - 1].right) faults.push('站名相叠'); if (r.left < box.left - 1 || r.right > box.right + 1) faults.push('站名出界') })
  return faults
})()`)
async function checkSizes(name: string): Promise<void> {
  for (const size of [LARGE, SMALL]) {
    await page.setViewportSize(size)
    await shoot(`${name}-${size.width}`)
    assert.deepEqual(await faultsOf(), [], `${name} ${size.width}`)
  }
  await page.setViewportSize(LARGE)
}
const resultOf = (name: TripName, more: object = {}) => {
  const { events, samples } = driveTrip(name)
  return { card: score(events, samples, line), difficulty: 'driver', saved: true, canRestartSection: true, runs: [], vehicleHash: vehicle.hash, problems: [], events, samples, ...more }
}

test('F10、F12：三条线都在；键盘、鼠标、触屏都能移动游标，读出里程、速度、手柄', async () => {
  await call('result', resultOf('restless'))
  assert.match(await page.locator(':focus').innerText(), /^重开/, '打开时焦点在重开上')
  for (const name of ['now', 'before', 'limit']) assert.match(await page.locator(`path.chart-${name}`).getAttribute('d') ?? '', /^M[\d. ]+/, name)
  assert.match(await page.locator('.chart-legend').innerText(), /本次\s*上次\s*允许速度（推定）/)
  await plot().focus()
  await page.keyboard.press('Home')
  assert.match(await reading(), /^0 m · 在徐家汇/)
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp')
  const byKey = await reading()
  assert.match(byKey, /离衡山路 [\d.]+ k?m\s+\d+ km\/h\s+上次 \d+\s+允许 \d+\s+手柄 [+−]?\d+%/)
  assert.equal(await plot().getAttribute('aria-valuetext'), byKey.split('\n').filter(Boolean).join('，'))
  const box = await plot().boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + box.width * 0.7, box.y + 20)
  const byMouse = await reading()
  assert.notEqual(byMouse, byKey)
  assert.match(byMouse, /离常熟路/)
  await page.touchscreen.tap(box.x + box.width * 0.2, box.y + 20)
  assert.match(await reading(), /离衡山路/)
  await checkSizes('result')
  await page.getByRole('button', { name: '车站介绍' }).click()
  assert.deepEqual(await call('takeCalls'), ['station 2'])
})

test('没有上一趟、资料换过，都说明；越站页也有曲线', async () => {
  await call('result', resultOf('ideal'), { hasBefore: false })
  assert.match(await page.locator('.chart-remark').innerText(), /还没有上一趟的曲线/)
  await call('result', resultOf('ideal'), { isStale: true })
  assert.match(await page.locator('.chart-remark').innerText(), /线路资料已更新/)
  await call('result', resultOf('overrun', { saved: null }))
  await checkSizes('missed')
})

test('存满：先说明旧成绩都在，按了才删最旧的；放不下也如实说', async () => {
  const full = resultOf('restless', { saved: false, runs: Array.from({ length: 5 }, () => ({ lineHash: line.hash, vehicleHash: vehicle.hash, card: { total: 50 } })), problems: [{ area: 'runs', reason: 'full' }] })
  await call('result', full)
  const status = page.getByRole('status')
  assert.match(await status.innerText(), /还没存下。已有的 5 趟都在/)
  assert.deepEqual(await call('takeCalls'), [], '没按之前什么都不删')
  await checkSizes('full')
  await page.getByRole('button', { name: '删掉最旧的，存下这一趟' }).click()
  assert.equal(await status.innerText(), '存下了，删掉了最旧的 2 趟。')
  await call('result', full, { dropped: 0 })
  await page.getByRole('button', { name: '删掉最旧的，存下这一趟' }).click()
  assert.match(await status.innerText(), /还是放不下，已有成绩没有动/)
})

test('全网 2 站和 40 站：限速未知不画红线并说明，没有评分就不编分数；长行程不卡，能一段一段看', async () => {
  await call('journey', 2, null)
  assert.equal(await page.locator('.chart-legs').count(), 0)
  await checkSizes('journey-2')
  const openMs = await call<number>('journey', 40, null), moveMs = await call<number>('slide', 400)
  console.log(`40 站：打开 ${openMs.toFixed(0)} ms，移动一次游标 ${moveMs.toFixed(3)} ms`)
  assert.ok(openMs < 300, `打开 ${openMs} ms`)
  assert.ok(moveMs < 4, `移动 ${moveMs} ms`)
  assert.equal(await page.locator('path.chart-limit').getAttribute('d'), '')
  const words = await page.getByRole('dialog').innerText()
  assert.match(words, /限速未知，不画红线/)
  assert.match(words, /没有评分/)
  assert.doesNotMatch(words, /\d+ 分(?!钟)|undefined|NaN|允许速度/)
  assert.equal(await page.locator('.journey-stops li').count(), 40)
  await checkSizes('journey-40')
  await page.getByRole('combobox', { name: '看哪一段' }).selectOption({ index: 5 })
  assert.equal(await page.locator('.chart-names span').count(), 2)
  await page.getByRole('button', { name: '后一段' }).click()
  await checkSizes('journey-40-leg')
})

test('评分接上以后：五项和建议照样显示，限速画红线', async () => {
  const { card } = resultOf('restless')
  await call('journey', 12, 80, card)
  assert.equal(await page.locator('.result-total').innerText(), `${card.total} 分`)
  assert.match(await page.locator('path.chart-limit').getAttribute('d') ?? '', /^M/)
  await checkSizes('journey-card')
  await call('closeAll')
  assert.deepEqual(problems, [])
})
