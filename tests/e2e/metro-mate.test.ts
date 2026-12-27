import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, frames, pick, pilot } from './metro.app.ts'
import { click, useSite } from './metro-rides.app.ts'

// G4：同一趟再开一遍，和自己最好那遍比。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4211, 'itrain/evidence/G4/shots')
const TRIP = { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' } as const
const kept = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(':mate:')).map((key) => JSON.parse(localStorage.getItem(key) ?? '') as { readonly score: number; readonly at: string; readonly stops: readonly { readonly atS: number }[] }))

describe('和自己比', () => {
  test('头一遍只记下；再开慢一点，途中说晚几秒，到站逐站列；差的那遍不替掉好的；关了就不比', async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, TRIP)
    await page.locator('.metro-mode').getByRole('button', { name: '按限速开', exact: true }).click()
    await frames(page, 2)
    assert.equal(await page.locator('.metro-mate').isVisible(), false, '没开过就没有开关')
    await begin(page)
    assert.match((await pilot(page, () => false, { cruiseKmh: 66 })).dialog ?? '', /常熟路到了/)
    await frames(page, 4)
    await page.locator('.mate-kept').waitFor()
    assert.match(await page.locator('.mate-kept').innerText(), /记下了/)
    assert.equal(await page.locator('.mate table').count(), 0)
    const [first, ...none] = await kept(page)
    assert.ok(first && none.length === 0 && first.score > 0 && first.stops.length === 3)

    await click(page, '这趟再开一次')
    await page.waitForTimeout(60)
    await frames(page, 25)
    // 第二遍故意开慢，每站都晚
    const spoken = await pilot(page, ({ message }) => /比最好那遍/.test(message), { cruiseKmh: 40 })
    assert.match(spoken.message, /比最好那遍：晚 \d+ 秒/)
    await page.keyboard.down('Tab')
    await frames(page, 3)
    assert.match(await page.locator('.strip-list').innerText(), /和自己比\s*比最好那遍：晚 \d+ 秒/)
    await shoot(page, 'mate-a-途中')
    await page.keyboard.up('Tab')
    assert.match((await pilot(page, () => false, { cruiseKmh: 40 })).dialog ?? '', /常熟路到了/)
    await frames(page, 4)
    await page.locator('.mate table').waitFor()
    assert.match(await page.locator('.mate').innerText(), /和最好那遍比（\d{4}-\d\d-\d\d，\d+ 分）\s*全程慢 .*差得最多的是 .* — .*，慢 /)
    assert.equal(await page.locator('.mate tbody tr').count(), 2)
    assert.match(await page.locator('.chart-legend').innerText(), /最好那遍/)
    await shoot(page, 'mate-b-到站')
    await page.locator('.mate').scrollIntoViewIfNeeded()
    await shoot(page, 'mate-c-逐站')
    const [best] = await kept(page), isKept = /还留着/.test(await page.locator('.mate-kept').innerText())
    assert.ok(best && best.score >= first.score && isKept === (best.stops[2]?.atS === first.stops[2]?.atS))

    await click(page, '回全网选线')
    await frames(page, 4)
    const toggle = page.locator('.metro-mate')
    assert.match(await toggle.innerText(), /和自己比/)
    for (const size of [{ width: 844, height: 390 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      await frames(page, 4)
      const box = await toggle.boundingBox(), go = await page.locator('.metro-begin').boundingBox()
      assert.ok(box && go && box.y >= 0 && box.y + box.height <= size.height && go.y + go.height <= size.height, `${size.width}：${JSON.stringify([box, go])}`)
      await shoot(page, `mate-d-选线-${size.width}`)
    }
    await toggle.locator('input').uncheck()
    await begin(page)
    assert.match((await pilot(page, ({ message }) => /比最好那遍/.test(message), { cruiseKmh: 66 })).dialog ?? '', /常熟路到了/)
    await frames(page, 4)
    await page.locator('.mate-kept').waitFor()
    assert.equal(await page.locator('.mate table').count(), 0)
    await end()
  })
})
