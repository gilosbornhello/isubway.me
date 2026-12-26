import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import type { PreviewServer } from 'vite'
import { serveIsolated } from './clock.ts'
import { home, openNet, wait } from './net-ride.ts'
import { LAUNCHES, NET_LIMIT } from './net-scene.ts'
import { loadNow, machine } from './ride.ts'
import { tellWeather, watchWeather } from './weather.ts'

// docs/05 第 5.1 节：首页上点一条线，到画出驾驶室、又收下第一个按键，冷缓存不超过 3 秒。
// 每次开一个新的浏览器，没有下载缓存，也没有编过的着色器。19 条线各三次，每次单独判。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/net` : null, RUNS = 3
let server: PreviewServer | undefined
before(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true })
  server = await serveIsolated()
})
after(() => server?.close())

interface Launched { readonly run: number; readonly line: string; /** 资料和脚本读完，开始搭 */ readonly loadedMs: number; readonly firstFrameMs: number; readonly operableMs: number }
async function launch(run: number, { id, name }: (typeof LAUNCHES)[number]): Promise<Launched> {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const { page, problems } = await openNet(browser)
    await home(page)
    const card = page.getByRole('button', { name: new RegExp(`^${name}`) }).first()
    await card.waitFor()
    await card.evaluate((node) => node.addEventListener('click', () => { (window as unknown as { meterByTest: { clickedAt: number } }).meterByTest.clickedAt = performance.now() }, { capture: true, once: true }))
    await card.click()
    const until = async (condition: string) => { for (const deadline = Date.now() + 30_000; !await page.evaluate<boolean>(`Boolean(${condition})`);) { assert.ok(Date.now() < deadline, `${name} 等不到 ${condition}`); await wait(5) } }
    await until('/[1-9]\\d*\\s*%/.test(document.querySelector(".atlas-wait")?.textContent ?? "") || document.querySelector(".metro canvas")')
    const loadedMs = await page.evaluate<number>('performance.now() - window.meterByTest.clickedAt')
    await until('window.meterByTest.firstDrawnAt > 0 && document.querySelector(".metro canvas")')
    // 门开着时手柄照样能动，读数变了才算能操作
    await page.keyboard.press('KeyS')
    await until('Number.parseFloat((document.querySelector(".handle-percent")?.textContent ?? "0").replace("−", "-")) !== 0')
    const times = await page.evaluate<{ firstFrameMs: number; operableMs: number }>('({ firstFrameMs: window.meterByTest.firstDrawnAt - window.meterByTest.clickedAt, operableMs: performance.now() - window.meterByTest.clickedAt })')
    assert.equal(await page.locator('.metro-chip').textContent(), name, '进的不是点的那条线')
    assert.deepEqual(problems, [])
    return { run, line: id, loadedMs, ...times }
  } finally { await browser.close() }
}

for (let run = 1; run <= RUNS; run++) test(`第 ${run} 遍：19 条线各点一次，都在 3 秒内能操作`, async (t) => {
  const weatherBefore = await watchWeather(5), loadBefore = loadNow(), rows: Launched[] = []
  t.diagnostic(tellWeather(weatherBefore))
  for (const ride of LAUNCHES) {
    const row = await launch(run, ride)
    rows.push(row)
    t.diagnostic(`${ride.name}：读完 ${row.loadedMs.toFixed(0)}，第一帧 ${row.firstFrameMs.toFixed(0)}，能操作 ${row.operableMs.toFixed(0)} ms`)
  }
  const weatherAfter = await watchWeather(5)
  t.diagnostic(tellWeather(weatherAfter))
  if (OUT) writeFileSync(`${OUT}/load-${run}.json`, JSON.stringify({ run, machine: machine(), loadBefore, loadAfter: loadNow(), isCalm: weatherBefore.isCalm && weatherAfter.isCalm, weatherBefore, weatherAfter, rows }, null, 2))
  assert.equal(rows.length, 19)
  assert.deepEqual(rows.filter(({ operableMs }) => operableMs > NET_LIMIT.operableMs).map(({ line, operableMs }) => `${line} ${operableMs.toFixed(0)} ms`), [])
})
