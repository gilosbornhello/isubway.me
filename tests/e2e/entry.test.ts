import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { lineRides } from '../../src/line/metro-rides.ts'
import { enterAtlas } from './city.app.ts'
import { frames, look } from './metro.app.ts'
import { arriveInCab } from './metro-rides.app.ts'
import { read, settle, useTouchSite } from './touch.app.ts'

// 磁浮和机场线找得到、开得动：都从首页开始点，不用网址参数，经首页格子、全网驾驶、上海全网三条路进驾驶室，关门、推手柄、车走起来。

const { visit, shoot } = useTouchSite(4244, 'entry')
const LINES = lineRides().slice(19)
const SIZES = [['电脑', { width: 1440, height: 900 }, false], ['手机横屏', { width: 844, height: 390 }, true], ['手机竖屏', { width: 390, height: 844 }, true]] as const
type Press = (selector: string, name?: string) => Promise<void>

/** 三条路，从首页点到坐进驾驶室 */
const WAYS: Readonly<Record<string, (page: Page, press: Press, line: string) => Promise<void>>> = {
  首页格子: async (page, press, line) => { await press('.home-keys button', `${line}，`); await arriveInCab(page) },
  全网驾驶: async (page, press, line) => {
    await press('.start-metro')
    await arriveInCab(page)
    await press('.metro-pick .atlas-chip', line)
    await settle(page)
    await press('.metro-begin')
  },
  上海全网: async (page, press, line) => {
    await enterAtlas(page)
    if (await page.locator('.atlas-open-lines').isVisible()) await press('.atlas-open-lines')
    await press('.atlas-lines .atlas-chip', line)
    // 磁浮的画法选了才下载，要真等
    for (let i = 0; i < 400 && await page.locator('.atlas-title').textContent() !== line; i++) { await page.waitForTimeout(15); await frames(page, 1, 20) }
    await press('.atlas-metro')
    await arriveInCab(page)
  },
}

describe('磁浮和机场线的入口', { concurrency: 3 }, () => {
  for (const [screen, size, touch] of SIZES) {
    test(`${screen}：首页不用往下翻就写着几条线都能开、磁浮和机场线在内`, async () => {
      const { page, end } = await visit('', { size, touch })
      const lead = page.locator('.home-lead'), box = await lead.boundingBox() ?? assert.fail('没有这句')
      assert.equal(await lead.innerText(), '21 条线都能开，磁浮线和市域机场线也在内。')
      assert.ok(box.y >= 0 && box.y + box.height <= size.height && box.x + box.width <= size.width, JSON.stringify(box))
      assert.match(await page.locator('.start-atlas').innerText(), /21 条线，能看也能开/)
      await shoot(page, `首页-${screen}`)
      await end()
    })
    for (const [way, go] of Object.entries(WAYS)) for (const { name } of LINES) test(`${screen}，经${way}开${name}：关门、推手柄，车走起来`, { timeout: 90_000 }, async () => {
      const { page, finger, end } = await visit('', { size, touch }), turned = page.locator('dialog.touch-turn[open]')
      const press: Press = async (selector, label) => {
        if (await turned.count()) {
          await page.setViewportSize({ width: size.height, height: size.width })
          await settle(page)
          const goOn = page.getByRole('button', { name: '继续' }) // 选线页还没开车，没有暂停要点
          if (await goOn.count()) await goOn.tap()
          await settle(page)
        }
        const key = label === undefined ? page.locator(selector) : page.locator(`${selector}:is([aria-label^="${label}"], [title^="${label}"])`)
        await (touch ? key.first().tap() : key.first().click())
      }
      await go(page, press, name)
      // 竖着拿的，进了驾驶室会请你横过来，横过来点继续再开
      assert.equal(await turned.count() > 0, screen === '手机竖屏' && way !== '全网驾驶')
      for (let i = 0; i < 300 && !await turned.count() && !(await read(page)).canClose; i++) await frames(page, 2)
      assert.equal(await page.locator('.metro-chip').textContent(), name)
      await press(touch ? '.touch-close' : '.key-close')
      for (let i = 0; i < 100 && !(await read(page)).locked; i++) await frames(page, 2)
      if (touch) await finger.pull(0, 100)
      else for (let i = 0; i < 20; i++) await page.keyboard.press('KeyW')
      await frames(page, 80)
      const seen = await look(page)
      assert.ok(seen.kmh > 0, JSON.stringify(seen))
      await shoot(page, `${screen}-${way}-${name}`)
      if (touch) await finger.to()
      await end()
    })
  }
})
