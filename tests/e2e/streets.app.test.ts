import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { frames, look } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 生产构建里坐进驾驶室看沿途街景：写明是示意，街上的车跟着游戏时间走，暂停就停，换线照样开。

const { visit, shoot } = useSite(4191, 'streets-app')
/** 画面本身，不含界面 */
const picture = async (page: Page): Promise<string> => (await page.locator('.metro canvas').screenshot()).toString('base64')

describe('驾驶室外的街', { concurrency: 2 }, () => {
  for (const id of ['3', '16']) test(`?ride=${id}：写明沿途街景示意；停站时街上的车在走，暂停就停`, async () => {
    const { page, end } = await visit(`?ride=${id}`)
    await arriveInCab(page)
    await frames(page, 30)
    assert.match((await look(page)).count, /沿途街景示意/)
    await shoot(page, `${id}-驾驶室`)
    await page.keyboard.press('KeyC')
    await frames(page, 40)
    await shoot(page, `${id}-车外`)
    const before = await picture(page)
    await frames(page, 10)
    assert.ok(before !== await picture(page), '停站时街上没有动静')
    await page.keyboard.press('Escape')
    await frames(page, 5)
    const paused = await picture(page)
    await frames(page, 20)
    assert.ok(paused === await picture(page), '暂停以后画面还在动')
    await end()
  })

  test('换线：3 号线换到 9 号线再换浦江线，画面照常，没有报错', async () => {
    const { page, end } = await visit('?ride=3')
    await arriveInCab(page)
    await page.keyboard.press('Escape')
    await click(page, '选线')
    for (const line of ['9', '浦江']) {
      await page.locator('.metro-pick').getByRole('button', { name: new RegExp(`^${line}`) }).first().click()
      await frames(page, 5)
    }
    await click(page, '开这趟车')
    await frames(page, 40)
    assert.equal(await page.locator('.metro-chip').textContent(), '浦江线')
    assert.match((await look(page)).count, /沿途街景示意/)
    assert.equal(await page.locator('.metro canvas').count(), 1)
    await shoot(page, '换到浦江线')
    await end()
  })
})
