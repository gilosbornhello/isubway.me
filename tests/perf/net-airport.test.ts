import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import type { PreviewServer } from 'vite'
import { look } from '../e2e/metro.app.ts'
import { serveIsolated } from './clock.ts'
import { megabytes, readMemory, spreadOf } from './meter.ts'
import { depart, driveNet, home, openNet, sampleNet, setQuality, toChooser, until } from './net-ride.ts'
import { NET_LIMIT as LIMIT } from './net-scene.ts'
import { SAMPLE_S } from './ride.ts'
import { tellWeather, watchWeather } from './weather.ts'

// 市域机场线的门槛和全网一样。难在西头的地面和高架：每秒四十多米，街道和楼都要赶在前面读好。按真实时间手动开到 150 以上再采。
// 要给 browser-run 加 --minutes 12。

let server: PreviewServer | undefined
before(async () => { server = await serveIsolated() })
after(() => server?.close())

test('首页点市域机场线，冷缓存三次，都在 3 秒内能操作', async (t) => {
  const times: number[] = []
  for (let run = 0; run < 3; run++) {
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      const { page, problems } = await openNet(browser)
      await home(page)
      const card = page.locator('.home-rides').getByRole('button', { name: /市域机场线/ }).first()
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

const ENDS = ['虹桥2号航站楼', '浦东1号2号航站楼'] as const
for (const pick of [{ route: ENDS.join(' → '), to: '中春路' }, { route: [...ENDS].reverse().join(' → '), from: '中春路' }]) test(`${pick.route}：虹桥到中春路之间最高速采 ${SAMPLE_S} 秒，中档`, { timeout: 420_000 }, async (t) => {
  const weatherBefore = await watchWeather(5), browser = await chromium.launch({ channel: 'chrome' })
  try {
    const { page, problems } = await openNet(browser)
    await home(page)
    await setQuality(page, '中')
    await toChooser(page)
    await page.locator('.metro-pick').getByRole('button', { name: '市域机场线', exact: true }).click()
    await page.getByRole('button', { name: /^手动驾驶/ }).first().click()
    await depart(page, { line: '市域机场线', ...pick })
    await driveNet(page, ({ kmh }) => kmh >= 145, { cruiseKmh: 170 })
    const { frames, seen } = await sampleNet(page, pick.route, async (isOver) => { await driveNet(page, isOver, { cruiseKmh: 170 }) }), peakMB = megabytes((await readMemory(page)).peakBytes)
    const work = spreadOf(frames.map(({ workMs }) => workMs)), gap = spreadOf(frames.map(({ gapMs }) => gapMs))
    const draws = Math.max(...frames.map((one) => one.draws)), triangles = Math.max(...frames.map((one) => one.triangles))
    const show = ({ p50, p95, p99, max }: typeof work) => [p50, p95, p99, max].map((ms) => ms.toFixed(2)).join('/')
    t.diagnostic(`开跑前${tellWeather(weatherBefore)}；跑完后${tellWeather(await watchWeather(5))}`)
    t.diagnostic(`${seen.map(({ kmh, distanceM }) => `${kmh} km/h 剩 ${distanceM} m`).join('；')}；${frames.length} 帧，整帧 ${show(work)}，间隔 ${show(gap)} ms（50/95/99/最大）；绘制 ${draws}，三角形 ${triangles}，贴图和离屏最多 ${peakMB.toFixed(1)} MB`)
    assert.deepEqual(problems, [])
    assert.ok(seen.every(({ kmh }) => kmh >= 135), '采的时候没有在高速')
    assert.deepEqual([draws <= LIMIT.draws, triangles <= LIMIT.triangles, peakMB <= LIMIT.textureMB], [true, true, true], '绘制、三角形、贴图')
    assert.ok(frames.length >= SAMPLE_S * 55, `只采到 ${frames.length} 帧`)
    for (const { p95, p99, max } of [work, gap]) assert.ok(p95 <= LIMIT.p95Ms && p99 <= LIMIT.p99Ms && max <= LIMIT.maxMs, `${show(work)}，${show(gap)}`)
  } finally { await browser.close() }
})
