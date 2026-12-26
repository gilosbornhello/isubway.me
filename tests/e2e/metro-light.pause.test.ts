import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { enterMetro, frames, look, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 生产构建、真 Chrome：全网暂停页里调画质和减少闪烁，画面被显卡收走再还回来。行程、手柄和速度都要留着。

const { visit, shoot } = useSite(4197, 'metro-light-pause')
const canvasWidth = (page: Page) => page.locator('.metro canvas').evaluate((node) => (node as HTMLCanvasElement).width)
/** 不打折的宽度。不拿自动档当时的宽度来比：机器忙时自动档自己已经降到和低档一样 */
const fullWidth = (page: Page) => page.locator('.metro canvas').evaluate((node) => Math.floor(node.clientWidth * window.devicePixelRatio))
const alertOf = (page: Page) => page.getByRole('dialog').getByRole('alert').textContent()
async function drive(page: Page): Promise<void> {
  await arriveInCab(page)
  const seen = await pilot(page, ({ kmh }) => kmh > 30)
  assert.equal(seen.dialog, null)
}
/** 收走要在页面里留着那个扩展，才还得回来 */
async function lose(page: Page): Promise<void> {
  await page.evaluate(`{ const gl = document.querySelector('.metro canvas').getContext('webgl2'); window.lent = gl.getExtension('WEBGL_lose_context'); window.lent.loseContext() }`)
  await page.waitForTimeout(80) // 事件由浏览器自己发
  await frames(page, 2)
}
async function giveBack(page: Page): Promise<void> {
  await page.evaluate('window.lent.restoreContext()')
  await page.waitForTimeout(150)
  await frames(page, 3)
}

describe('全网暂停里的画面', { concurrency: 3 }, () => {
  test('画质和减少闪烁当场生效，继续时速度、手柄、离站距离都没变；下次打开还记得', async () => {
    const { page, end } = await visit('?ride=3', { size: { width: 1200, height: 750 } })
    await drive(page)
    await page.keyboard.press('Escape')
    const before = await look(page), dialog = page.getByRole('dialog'), full = await fullWidth(page)
    assert.equal(before.dialog, '已暂停')
    assert.equal(await dialog.getByRole('radio', { name: '自动' }).isChecked(), true)
    await shoot(page, '暂停-自动')
    await dialog.getByRole('radio', { name: '低' }).check()
    await dialog.getByRole('checkbox', { name: /减少闪烁/ }).check()
    await frames(page, 3)
    assert.ok(await canvasWidth(page) < full * 0.8, `低档仍是 ${await canvasWidth(page)} / ${full}`)
    await shoot(page, '暂停-低')
    await dialog.getByRole('radio', { name: '高' }).check()
    await frames(page, 3)
    assert.ok(await canvasWidth(page) >= full)
    await shoot(page, '暂停-高')
    await click(page, '继续')
    const { kmh, handle, distanceM, station } = await look(page)
    assert.deepEqual([kmh, handle, distanceM, station], [before.kmh, before.handle, before.distanceM, before.station])
    await frames(page, 5)
    assert.ok(((await look(page)).distanceM ?? 0) < (before.distanceM ?? 0), '继续以后车没有走')
    await page.reload()
    await arriveInCab(page)
    await page.keyboard.press('Escape')
    assert.deepEqual([await dialog.getByRole('radio', { name: '高' }).isChecked(), await dialog.getByRole('checkbox', { name: /减少闪烁/ }).isChecked()], [true, true])
    await end()
  })

  test('画面被收走：停住说明，按键、按钮都不能盲开；还回来接着开，什么都没丢', async () => {
    const { page, end } = await visit('?ride=3', { size: { width: 1200, height: 750 } })
    await drive(page)
    const before = await look(page)
    await lose(page)
    assert.match(await alertOf(page) ?? '', /画面中断/)
    assert.equal(await page.getByRole('button', { name: '继续', exact: true }).isDisabled(), true)
    await page.keyboard.press('Escape')
    await frames(page, 5)
    assert.equal((await look(page)).dialog, '已暂停', '没有画面还是开走了')
    await giveBack(page)
    assert.match(await alertOf(page) ?? '', /画面恢复/)
    await shoot(page, '画面恢复')
    await click(page, '继续')
    const seen = await look(page)
    assert.deepEqual([seen.dialog, seen.kmh, seen.handle, seen.distanceM, seen.station], [null, before.kmh, before.handle, before.distanceM, before.station])
    await frames(page, 5)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').getByRole('alert').count(), 0, '说过一次就够了')
    await end()
  })

  test('等了十秒还没有：换成重新载入。选线时没有车可停，也说得清楚，恢复后还在选线', async () => {
    const { page, end } = await visit('', { size: { width: 1200, height: 750 } })
    await enterMetro(page)
    await lose(page)
    assert.match(await alertOf(page) ?? '', /画面中断/)
    await frames(page, 21, 500)
    assert.match(await alertOf(page) ?? '', /没能恢复/)
    assert.equal(await page.getByRole('button', { name: '重新载入' }).isVisible(), true)
    await shoot(page, '画面没能恢复')
    await giveBack(page)
    assert.equal((await look(page)).dialog, null)
    assert.equal(await page.getByRole('button', { name: '开这趟车' }).isVisible(), true)
    await end()
  })
})
