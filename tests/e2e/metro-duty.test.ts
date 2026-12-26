import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin as start, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// G1：按时刻表开、中途存下接着开、到发表和运行图、折返。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4187, 'itrain/evidence/G1/shots')
const read = async (page: Page, selector: string): Promise<string> => await page.locator(selector).first().textContent() ?? ''
const TRIP = { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' } as const
async function timed(page: Page): Promise<void> {
  await page.getByRole('button', { name: '按时刻表开' }).click()
  await page.waitForTimeout(60)
  await frames(page, 25)
}

describe('按时刻表开', () => {
  test('有钟有早晚，中途离开能接着开，到终点有到发表和运行图，折返往回开', async () => {
    const { page, origin, end } = await visit()
    await enterMetro(page)
    await pick(page, TRIP)
    await shoot(page, '1-选线')
    await timed(page)
    assert.match(await read(page, '.duty-strip'), /^10:00|^09:59/)
    assert.match(await read(page, '.duty-plan'), /10:00:00 发车/)
    await shoot(page, '2-等发车')
    const seen = await pilot(page, ({ station, distanceM }) => station === '衡山路' && distanceM !== null && distanceM < 500)
    assert.equal(seen.dialog, null)
    assert.match(await read(page, '.duty-plan'), /衡山路 10:0\d:\d\d 到/)
    await shoot(page, '3-在路上')
    const clock = await read(page, '.duty-clock'), { distanceM } = await look(page)
    await page.keyboard.press('KeyP')
    await frames(page, 2)
    assert.match(await read(page, 'dialog'), /离开后，钟也停在这里/)
    await click(page, '返回首页')
    await shoot(page, '4-首页接着开')
    assert.match(await read(page, '.start-resume'), /徐家汇 → 常熟路.*衡山路/)

    await page.goto(`${origin}/`) // 关掉再来
    await click(page, /^接着开/)
    await arriveInCab(page)
    assert.equal(await read(page, '.duty-clock'), clock, '离开的时间不算')
    assert.equal((await look(page)).distanceM, distanceM)
    await shoot(page, '5-接回来')
    await click(page, '继续')
    const over = await pilot(page, () => false)
    assert.match(over.dialog ?? '', /常熟路到了/)
    await frames(page, 4)
    await page.locator('.duty-table').waitFor()
    assert.equal(await page.locator('.duty-table tbody tr').count(), 3)
    await shoot(page, '6-到站页')

    await click(page, '折返，往回开')
    for (let i = 0; i < 40 && !await page.locator('.duty-turn').count(); i++) { await page.waitForTimeout(20); await frames(page, 1) }
    await frames(page, 10)
    await shoot(page, '7-折返')
    for (const step of ['关门', '手柄回零', '取下操纵', '走到另一头', '激活这一头']) {
      const press = page.locator('.duty-turn .menu-primary')
      assert.equal(await press.textContent(), step)
      await press.click()
      if (step === '走到另一头') { await frames(page, 25); await shoot(page, '8-走到另一头') }
      for (let i = 0; i < 200 && await press.textContent() === step; i++) await frames(page, 1)
    }
    await click(page, '开始往回开')
    await frames(page, 30)
    assert.match(await read(page, '.metro-toward'), /莘庄/)
    assert.equal((await look(page)).station, '常熟路')
    assert.match(await read(page, '.duty-plan'), /发车/)
    await shoot(page, '9-往回开')
    await end()
  })

  test('不按时刻表开的，和原来一样没有钟', async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, TRIP)
    await start(page)
    assert.equal(await page.locator('.duty-strip:visible').count(), 0)
    await end()
  })
})
