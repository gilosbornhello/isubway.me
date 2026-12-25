import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { megabytes, METER, readAbout, readMemory } from './meter.ts'
import { begin, chooseQuality, ORIGIN, SIZE } from './ride.ts'
import { noCounts, tourCity } from './soak-trip.ts'

// 预算按中档、像素比 1 判，在 budget.test.ts。这里看别的档和高密度屏：进驾驶室、去一趟全城、再换到高档，峰值也不超过 96 MB。

const MOST_MB = 96
let server: PreviewServer | undefined, browser: Browser | undefined
before(async () => {
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

for (const deviceScaleFactor of [1, 2]) test(`像素比 ${deviceScaleFactor}：四档都走一遍，贴图和离屏最多时不超过 ${MOST_MB} MB`, async (t) => {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor }), page = await context.newPage()
  await page.addInitScript({ content: METER })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await begin(page)
  const peaks: Record<string, number> = {}
  for (const quality of ['自动', '低', '中', '高'] as const) {
    await chooseQuality(page, quality)
    await page.waitForTimeout(500)
    if (quality === '高') await tourCity(page, noCounts())
    const { textureBytes, targetBytes, peakBytes } = await readMemory(page), { width, height } = await readAbout(page)
    peaks[quality] = megabytes(peakBytes)
    t.diagnostic(`${quality}：画布 ${width}×${height}，现在 ${megabytes(textureBytes + targetBytes).toFixed(1)} MB，至今最多 ${megabytes(peakBytes).toFixed(1)} MB`)
  }
  await context.close()
  for (const [quality, peak] of Object.entries(peaks)) assert.ok(peak <= MOST_MB, `到${quality}档为止最多 ${peak.toFixed(1)} MB`)
})
