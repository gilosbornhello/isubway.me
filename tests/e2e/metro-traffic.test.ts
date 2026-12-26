import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, frames, pick, pilot } from './metro.app.ts'
import { click, useSite } from './metro-rides.app.ts'

// G3：路上有别的车以后，照样开得完、看得了回看；资料条说清楚间隔从哪里来、哪些没有画。

const { visit, shoot } = useSite(4187, 'itrain/evidence/G3/shots')
const notes = async (page: Page): Promise<string> => { await page.locator('.strip-key').click(); await frames(page, 2); const says = await page.locator('.strip-list').innerText(); await page.locator('.strip-key').click(); return says }

/** 资料条里几行说明从上往下排，谁也不压谁 */
const STACKED = `(() => {
  const rows = [...document.querySelectorAll('.strip-note dd')].map((node) => node.getBoundingClientRect()).filter(({ height }) => height > 0)
  return [rows.length, rows.slice(1).filter((row, i) => row.top < rows[i].bottom - 0.5).length]
})()`

describe('会车和前车', () => {
  test('露天的一段开到终点，资料条写明间隔和折返，回看照常', async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '3 号线', route: '江杨北路 → 上海南站', from: '虹口足球场', to: '东宝兴路' })
    await begin(page)
    const says = await notes(page)
    assert.match(says, /约 \d+ 分.*公开（搜索服务转述，原页未直接打开），2026-12-25 取到/)
    assert.match(says, /折返未画。简化：自己前面没有画夹在中间的另一条线/)
    await page.locator('.strip-key').click()
    await frames(page, 2)
    assert.deepEqual(await page.evaluate(STACKED), [3, 0])
    await shoot(page, '0-资料条')
    await page.locator('.strip-key').click()
    await shoot(page, '1-发车')
    const over = await pilot(page, () => false)
    assert.match(over.dialog ?? '', /东宝兴路到了/)
    await frames(page, 4)
    await click(page, '回看这一趟')
    await page.locator('.replay-play').waitFor()
    await frames(page, 20)
    await shoot(page, '2-回看')
    await end()
  })
})
