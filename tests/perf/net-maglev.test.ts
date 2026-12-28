import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import type { PreviewServer } from 'vite'
import { look } from '../e2e/metro.app.ts'
import { serveIsolated } from './clock.ts'
import { megabytes, readMemory, spreadOf } from './meter.ts'
import { home, openNet, sampleNet, setQuality, toChooser, until, wait, zoomOf } from './net-ride.ts'
import { NET_LIMIT as LIMIT } from './net-scene.ts'
import { SAMPLE_S } from './ride.ts'
import { tellWeather, watchWeather } from './weather.ts'

// 磁浮线的门槛和全网一样，难在快：每秒八十多米，街道和楼都要赶在前面读好。按真实时间开到最高速再采。
// 要给 browser-run 加 --minutes 12。

let server: PreviewServer | undefined
before(async () => { server = await serveIsolated() })
after(() => server?.close())

test('首页点磁浮线，冷缓存三次，都在 3 秒内能操作', async (t) => {
  const times: number[] = []
  for (let run = 0; run < 3; run++) {
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      const { page, problems } = await openNet(browser)
      await home(page)
      const card = page.locator('.home-rides').getByRole('button', { name: /磁浮线/ }).first()
      await card.evaluate((node) => node.addEventListener('click', () => { (window as unknown as { meterByTest: { clickedAt: number } }).meterByTest.clickedAt = performance.now() }, { capture: true, once: true }))
      await card.click()
      await until(page, () => page.evaluate<boolean>('window.meterByTest.firstDrawnAt > 0 && Boolean(document.querySelector(".metro canvas"))'), '第一帧')
      await page.keyboard.press('KeyS')
      await until(page, async () => (await look(page)).handle !== 0, '手柄动')
      times.push(await page.evaluate<number>('performance.now() - window.meterByTest.clickedAt'))
      assert.deepEqual(problems, [])
    } finally { await browser.close() }
  }
  t.diagnostic(`能操作 ${times.map((ms) => ms.toFixed(0)).join('、')} ms`)
  assert.deepEqual(times.filter((ms) => ms > LIMIT.operableMs), [])
})

for (const route of ['龙阳路 → 浦东1号2号航站楼', '浦东1号2号航站楼 → 龙阳路']) test(`${route}：最高速采 ${SAMPLE_S} 秒，中档`, { timeout: 420_000 }, async (t) => {
  const weatherBefore = await watchWeather(5), browser = await chromium.launch({ channel: 'chrome' })
  try {
    const { page, problems } = await openNet(browser)
    await home(page)
    await setQuality(page, '中')
    await toChooser(page)
    await page.locator('.metro-pick').getByRole('button', { name: '磁浮线', exact: true }).click()
    await page.locator('.atlas-title', { hasText: '磁浮线' }).waitFor()
    await page.locator('.atlas-routes').getByRole('button', { name: route, exact: true }).click()
    await page.getByRole('button', { name: /^照平时的方式开/ }).first().click()
    await page.getByRole('button', { name: '开这趟车' }).click()
    await until(page, async () => await zoomOf(page) === 0 && (await look(page)).label !== '', '进驾驶室')
    // 关门、发车都要人确认
    await until(page, async () => {
      const { kmh, message } = await look(page)
      if (/按“/.test(message)) await page.keyboard.press('Enter')
      await wait(200)
      return kmh >= 290
    }, '开到 290 km/h', 300_000)
    const { frames, seen } = await sampleNet(page, route, async (isOver) => { while (!isOver()) await wait(50) }), peakMB = megabytes((await readMemory(page)).peakBytes)
    const work = spreadOf(frames.map(({ workMs }) => workMs)), gap = spreadOf(frames.map(({ gapMs }) => gapMs))
    const draws = Math.max(...frames.map((one) => one.draws)), triangles = Math.max(...frames.map((one) => one.triangles))
    const show = ({ p50, p95, p99, max }: typeof work) => [p50, p95, p99, max].map((ms) => ms.toFixed(2)).join('/')
    t.diagnostic(`开跑前${tellWeather(weatherBefore)}；跑完后${tellWeather(await watchWeather(5))}`)
    t.diagnostic(`${seen.map(({ kmh, distanceM }) => `${kmh} km/h 剩 ${distanceM} m`).join('；')}；${frames.length} 帧，整帧 ${show(work)}，间隔 ${show(gap)} ms（50/95/99/最大）；绘制 ${draws}，三角形 ${triangles}，贴图和离屏最多 ${peakMB.toFixed(1)} MB`)
    assert.deepEqual(problems, [])
    assert.ok(seen.every(({ kmh }) => kmh >= 215), '采的时候没有在高速')
    assert.deepEqual([draws <= LIMIT.draws, triangles <= LIMIT.triangles, peakMB <= LIMIT.textureMB], [true, true, true], '绘制、三角形、贴图')
    assert.ok(frames.length >= SAMPLE_S * 55, `只采到 ${frames.length} 帧`)
    for (const { p95, p99, max } of [work, gap]) assert.ok(p95 <= LIMIT.p95Ms && p99 <= LIMIT.p99Ms && max <= LIMIT.maxMs, `${show(work)}，${show(gap)}`)
  } finally { await browser.close() }
})
