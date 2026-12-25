import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { frames, look } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// ?ride= 的进出：刷新、半路退出、写错、出错，都不会把人困在里面。

const { visit, origin } = useSite(4187, 'metro-launch')

describe('直达地址', { concurrency: 3 }, () => {
  test('刷新回到同一趟的起点；还在读资料时就能返回首页，不会又被带进去', async () => {
    const { page, end } = await visit('?ride=3')
    await arriveInCab(page)
    await page.reload()
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    await page.reload()
    await click(page, '返回首页')
    await home(page).waitFor()
    await page.waitForTimeout(400)
    await frames(page, 5)
    assert.deepEqual([page.url(), await page.locator('.metro, .atlas-wait').count()], [`${origin}/`, 0])
    await end()
  })

  test('?ride=network 到选线页，仍是原来的初始选择，辅助进站没有替他开', async () => {
    const { page, end } = await visit('?ride=network')
    await arriveInCab(page)
    assert.equal(await page.locator('.atlas-title').textContent(), '1 号线')
    assert.equal(await page.getByRole('checkbox', { name: /辅助进站/ }).isChecked(), false)
    await page.getByRole('button', { name: '开这趟车' }).click()
    await frames(page, 5)
    assert.equal(await page.locator('.metro-keys').isVisible(), false)
    await end()
  })

  test('写错的地址回正常首页，不把写的东西显示出来，也不去读全网资料；?debug=1 照旧', async () => {
    for (const query of ['?ride=99', '?ride=maglev', '?ride=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E']) {
      const { page, asked, end } = await visit(query)
      await home(page).waitFor()
      assert.doesNotMatch(await page.locator('body').innerHTML(), /onerror|maglev|ride=/)
      const heavy = asked.filter((url) => /\/(network|city|corridor|metro)-/.test(url))
      assert.deepEqual(heavy, [])
      assert.equal(page.url(), `${origin}/`)
      await end()
    }
    const { page, end } = await visit('?debug=1&ride=3')
    await page.locator('pre').waitFor()
    assert.equal(await page.locator('.metro, .start, .atlas-wait').count(), 0)
    await end()
  })

  test('全网资料读不到：说明原因，能再读一次，也能返回首页', async () => {
    let isBroken = true
    const { page } = await visit('?ride=3', { prepare: (own) => own.route('**/network-*.json', (route) => (isBroken ? route.abort() : route.continue())) })
    await page.getByText('全网资料没有读到。').waitFor()
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), '3 号线 虹口足球场 → 大柏树')
    isBroken = false
    await click(page, '再读一次')
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    isBroken = true
    await page.reload()
    await page.getByText('全网资料没有读到。').waitFor()
    await click(page, '返回首页')
    await home(page).waitFor()
    assert.equal(page.url(), `${origin}/`)
    await page.context().close()
  })
})
