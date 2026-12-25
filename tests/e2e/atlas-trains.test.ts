import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { enterAtlas, openHome } from './city.app.ts'
import { frames } from './metro.app.ts'

// 全网漫游里的「开这条线」：直接到全网驾驶的选线页，线路和分支都选好了。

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

describe('从漫游去全网驾驶', { concurrency: 3 }, () => {
  for (const [line, route, cars] of [['浦江线', '沈杜公路 → 汇臻路', '4 节胶轮小车'], ['5 号线', '莘庄 → 闵行开发区', '4 节 C 型车'], ['5 号线', '莘庄 → 奉贤新城', '6 节 C 型车']] as const) {
    test(`${line} ${route}：选好这条交路，车是${cars}，回得了开始页`, async () => {
      const { context, page, problems } = await openHome(browser, { width: 1024, height: 640 })
      await enterAtlas(page)
      await page.locator('.atlas-lines').getByRole('button', { name: line }).first().click()
      await frames(page, 1)
      await page.locator('.atlas-routes').getByRole('button', { name: route, exact: true }).click()
      await frames(page, 2)
      await page.getByRole('button', { name: `开这条线，到全网驾驶开${line}`, exact: true }).click()
      for (let i = 0; i < 600 && !await page.locator('.metro canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
      await page.locator('.metro canvas').waitFor()
      await frames(page, 3)
      assert.equal(await page.locator('.atlas-window').count(), 0, '漫游没有收走')
      assert.deepEqual(await page.locator('.atlas-routes [aria-pressed=true]').allInnerTexts(), [route])
      assert.ok((await page.locator('.metro-fleet').first().textContent())?.includes(cars))
      await page.getByRole('button', { name: '返回首页' }).first().click()
      await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
      assert.deepEqual(problems, [])
      await context.close()
    })
  }
})
