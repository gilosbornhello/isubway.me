import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { arriveInCab, useSite } from './metro-rides.app.ts'

// 选线页：交路名下面的一行小字，和没有查到自动化等级的线怎么写。生产构建、真 Chrome。

const { visit, shoot } = useSite(4211, 'city-route-notes')
const SIZES = [{ width: 844, height: 390 }, { width: 740, height: 360 }, { width: 1280, height: 720 }] as const

describe('选线页的交路说明', () => {
  for (const isLarge of [false, true]) test(`深圳 3 号线：小字在交路名下面，写了年份和推定；按钮都在画面里、点得到${isLarge ? '（大字号）' : ''}`, async () => {
    const { page, end } = await visit('?city=shenzhen&ride=network', { size: SIZES[0], prepare: async (own) => { if (isLarge) await own.addInitScript(() => localStorage.setItem('itrain:v1:settings', JSON.stringify({ largeText: true }))) } })
    await arriveInCab(page)
    const begin = page.getByRole('button', { name: '开这趟车' }), notes = page.locator('.metro-pick .atlas-routes p'), picks = page.locator('.metro-pick .atlas-routes .atlas-route'), chipOf = (name: string) => page.locator('.metro-pick .atlas-lines').getByRole('button', { name, exact: true })
    await chipOf('1 号线').click()
    assert.equal(await notes.count(), 0, '没有要说明的不多占一行')
    const before = await begin.boundingBox()
    await chipOf('3 号线').click()
    assert.deepEqual(await notes.allInnerTexts(), Array.from({ length: 4 }, () => '2018 年的资料，现在还开不开没查到（推定）'))
    assert.deepEqual(await begin.boundingBox(), before, '开车的按钮没有挪动')
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await page.waitForTimeout(60)
      const box = await begin.boundingBox()
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `开这趟车在 ${JSON.stringify(box)}`)
      for (let i = 0; i < await picks.count(); i++) {
        const pick = picks.nth(i)
        await pick.click()
        assert.equal(await picks.nth(i).getAttribute('aria-pressed'), 'true')
        if (size.width < 900) assert.ok(((await picks.nth(i).boundingBox())?.height ?? 0) >= 44, '手机上按钮不小于 44 像素')
      }
      const faults = await notes.evaluateAll((nodes) => nodes.flatMap((node) => {
        const own = node.getBoundingClientRect(), above = node.previousElementSibling?.getBoundingClientRect()
        return [...(Number.parseFloat(getComputedStyle(node).fontSize) < 12.9 ? ['字太小'] : []), ...(node.scrollWidth > node.clientWidth + 1 ? ['裁字'] : []), ...(!above || own.top < above.bottom ? ['压住按钮'] : [])]
      }))
      assert.deepEqual(faults, [], `${size.width}×${size.height}`)
      await notes.first().scrollIntoViewIfNeeded()
      await shoot(page, `深圳3号线-${size.width}x${size.height}${isLarge ? '-大字号' : ''}`)
    }
    await end()
  })

  test('没有查到自动化等级的线：写没有查到，不写几级', async () => {
    for (const [city, name] of [['shenzhen', '6 号线支线'], ['beijing', '13 号线']] as const) {
      const { page, end } = await visit(`?city=${city}&ride=network`, { size: SIZES[0] })
      await arriveInCab(page)
      await page.locator('.metro-pick .atlas-lines').getByRole('button', { name, exact: true }).click()
      const card = page.locator('.metro-way')
      assert.equal(await card.locator('strong').first().innerText(), '自动化等级没有查到，先按有司机开')
      assert.doesNotMatch(await page.locator('.metro-panel').innerText(), /unknown|GoA/)
      await card.scrollIntoViewIfNeeded()
      await shoot(page, `等级未知-${name}`)
      await end()
    }
  })
})
