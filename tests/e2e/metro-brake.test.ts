import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { frames, begin, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// G4：司机自己开的线，头三趟提示什么时候刹车，以后自己看。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4233, 'itrain/evidence/G4/shots')
const TOLD = /开始刹车|该刹车了/, KEY = 'itrain:v1:brake'
const kept = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY)

/** 站名后面带假名，pick 里的写法对不上 */
async function pickEnd(page: Page, station: string): Promise<void> {
  await page.locator('.metro-ends button', { hasText: '终点' }).first().click()
  await page.locator('.atlas-stops').getByRole('button', { name: new RegExp(`^${station}`) }).click()
  await frames(page, 2)
}

describe('两种司机', () => {
  test('手动线：头一趟照旧提示并记一趟；满三趟不提示，停稳说怎么停的；选线页和暂停页都能开；自动线没有开关', { timeout: 120_000 }, async () => {
    const { page, end } = await visit('?city=tokyo&ride=network'), toggle = page.locator('.metro-brakes label')
    await arriveInCab(page)
    await pick(page, { line: '丸之内线' })
    assert.equal(await toggle.count(), 0, '自动驾驶的线没有')
    await pick(page, { line: '银座线' })
    await pickEnd(page, '表参道')
    assert.match(await toggle.innerText(), /提示什么时候刹车[^]*再提示 3 趟/)
    for (const size of [{ width: 844, height: 390 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      await frames(page, 4)
      const box = await toggle.boundingBox(), go = await page.locator('.metro-begin').boundingBox()
      assert.ok(box && go && box.y >= 0 && box.y + box.height <= size.height && go.y + go.height <= size.height, `${size.width}：${JSON.stringify([box, go])}`)
      await shoot(page, `brake-a-选线-${size.width}`)
    }
    await begin(page)
    assert.match((await pilot(page, ({ message }) => TOLD.test(message), { cruiseKmh: 50 })).message, TOLD)
    await shoot(page, 'brake-b-提示')
    assert.match((await pilot(page, () => false, { cruiseKmh: 50 })).dialog ?? '', /表参道到了/)
    assert.equal(await kept(page), '1')

    // 另外两趟不重开，直接记成满三趟
    await page.evaluate((key) => localStorage.setItem(key, '3'), KEY)
    await page.reload()
    await arriveInCab(page)
    await pick(page, { line: '银座线' })
    await pickEnd(page, '表参道')
    // 这一趟开过，「和自己比」也出来了，两个开关都要放得下
    await page.setViewportSize({ width: 844, height: 390 })
    await frames(page, 4)
    for (const own of [toggle, page.locator('.metro-mate')]) { const box = await own.boundingBox(); assert.ok(box && box.y >= 0 && box.y + box.height <= 390, JSON.stringify(box)) }
    await shoot(page, 'brake-e-两个开关')
    await page.setViewportSize({ width: 1440, height: 900 })
    await frames(page, 4)
    await pickEnd(page, '外苑前')
    assert.equal(await toggle.locator('input').isChecked(), false)
    await begin(page)
    const stopped = await pilot(page, ({ message }) => TOLD.test(message) || /米开始刹/.test(message), { cruiseKmh: 50 })
    assert.match(stopped.message, /离站 \d+ 米开始刹，(一把停下|分 \d+ 把)，滑行 \d+ 米，(正好停准|停[过短] \d+ 厘米)/)
    await shoot(page, 'brake-c-停稳')
    await pilot(page, ({ kmh }) => kmh > 20, { cruiseKmh: 50 })
    await page.keyboard.press('Escape')
    await frames(page, 3)
    const own = page.locator('dialog[open] .metro-brake input')
    assert.equal(await own.isChecked(), false)
    await own.check()
    await shoot(page, 'brake-d-暂停')
    await click(page, '继续')
    await frames(page, 3)
    assert.match((await pilot(page, ({ message }) => TOLD.test(message), { cruiseKmh: 50 })).message, TOLD)
    assert.equal(await kept(page), 'true')
    assert.equal((await look(page)).dialog, null)
    await end()
  })
})
