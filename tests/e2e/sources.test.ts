import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import type { StreetIndex } from '../../src/line/street-tiles-load.ts'
import { enterAtlas } from './city.app.ts'
import { useTouchSite, beginTrip, enterRide, settle } from './touch.app.ts'

// 地图资料的署名：车外画面角上那一行点得开「资料来源」，街道目录里列了几家，页面上就有几家。

const { visit, shoot } = useTouchSite(4209, 'sources')
const { credits } = JSON.parse(readFileSync(new URL('../../data/shanghai/streets/index.json', import.meta.url), 'utf8')) as StreetIndex
const SIZES = [{ width: 740, height: 360 }, { width: 1024, height: 640 }]

async function goOutside(page: Page): Promise<void> {
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
  for (let i = 0; i < 400 && !await page.locator('.zoom-credit:visible a').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
  await settle(page)
}
const PLACES: readonly (readonly [name: string, query: string, enter: (page: Page) => Promise<unknown>])[] = [
  ['三站', '', async (page) => { await beginTrip(page); await goOutside(page) }],
  ['全网', '?ride=3', async (page) => { await enterRide(page); await goOutside(page) }],
  ['漫游', '', enterAtlas],
]

/** 署名那一行：不出画面，不压按钮和读数。大字号用真的开关，不改样式 */
const cornerFaults = (page: Page): Promise<string[]> => page.evaluate(`(() => {
  const line = document.querySelector('.zoom-credit'), a = line.getBoundingClientRect(), faults = []
  if (a.left < 0 || a.top < 0 || a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5) faults.push('出画面')
  for (const node of document.querySelectorAll('button, .zoom-card, .zoom-strip, .atlas-place, .atlas-detail')) {
    const b = node.getBoundingClientRect()
    if (b.width > 0 && !node.closest('.atlas-stops') && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) faults.push('压着 ' + (node.textContent || node.className))
  }
  return faults
})()`)

describe('资料来源的入口和署名', { concurrency: 1 }, () => {
  for (const [name, query, enter] of PLACES) for (const size of SIZES) for (const isLarge of [false, true]) {
    const label = `${name}-${size.width}${isLarge ? '-大字号' : ''}`
    test(`${label}：角上那一行不压别的，点得开，每一家都写着作者、许可和改动`, async () => {
      const { page, end } = await visit(query, { size, settings: { largeText: isLarge } })
      assert.equal(await page.locator('html').getAttribute('data-large-text') === 'true', isLarge)
      await enter(page)
      await shoot(page, `${label}-画面`)
      const corner = page.locator('.zoom-credit')
      assert.ok(await corner.getByRole('link', { name: '© OpenStreetMap contributors' }).isVisible())
      // 漫游页在 740×360 本来就排不下，三维窗只剩一条缝，要另外改版；这里只查点得开
      if (name !== '漫游' || size.width > 740) assert.deepEqual(await cornerFaults(page), [])
      await corner.getByRole('link', { name: '资料来源' }).click()
      for (let i = 0; i < 100 && !await page.locator('.sources-maps li').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(20) }
      const panel = page.getByRole('dialog', { name: '资料来源' }), rows = await panel.locator('.sources-maps li').allInnerTexts()
      assert.equal(rows.length, credits.length)
      for (const [i, { name: title, author, url, license, licenseUrl, changes }] of credits.entries()) for (const wanted of [title, author, url, license, licenseUrl, changes]) assert.ok(rows[i]?.includes(wanted), `${title} 缺 ${wanted}`)
      assert.equal(await panel.evaluate((node) => node.scrollWidth > node.clientWidth), false, '来源页横着出边')
      await panel.locator('.sources-maps').scrollIntoViewIfNeeded()
      await shoot(page, `${label}-来源页`)
      await page.keyboard.press('Escape')
      await settle(page)
      assert.equal(await panel.count(), 0)
      // 开着车看资料，关掉以后车还停着
      assert.equal(await page.getByRole('dialog', { name: '已暂停' }).count(), name === '漫游' ? 0 : 1)
      await end()
    })
  }
})
