import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { lineRides } from '../../src/line/metro-rides.ts'
import { enterAtlas } from './city.app.ts'
import { frames, look } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// 从全网漫游去开正在看的线。上海直接坐进首页那一格的同一趟车；别的城到全网驾驶的选线页，线路和方向都选好了。

const { visit } = useSite(4243, 'atlas-trains')
const RIDES = lineRides(), GROUP = 7

describe('从漫游去开车', { concurrency: 3 }, () => {
  for (let first = 0; first < RIDES.length; first += GROUP) {
    const group = RIDES.slice(first, first + GROUP)
    test(`上海 ${group.map(({ name }) => name).join('、')}：点进驾驶室开这条线，就在首页那一格的起点站`, { timeout: 240_000 }, async () => {
      const { page, end } = await visit('', { size: { width: 1024, height: 640 } })
      for (const { name, stations } of group) {
        await home(page).waitFor()
        await enterAtlas(page)
        await page.locator('.atlas-lines').getByRole('button', { name }).first().click()
        // 磁浮的画法选了才下载，要真等
        for (let i = 0; i < 400 && await page.locator('.atlas-title').innerText() !== name; i++) { await page.waitForTimeout(15); await frames(page, 1, 20) }
        assert.match(await page.locator('.atlas-grade').innerText(), new RegExp(`从${stations[0]}开到${stations.at(-1)}。`))
        await page.getByRole('button', { name: `进驾驶室开这条线，${name}`, exact: true }).click()
        await arriveInCab(page)
        assert.equal(await page.locator('.atlas-window').count(), 0, '漫游没有收走')
        assert.deepEqual([(await look(page)).station, await page.locator('.metro-panel').isVisible()], [stations[0], false], name)
        await page.keyboard.press('Escape')
        await click(page, '返回首页')
      }
      await home(page).waitFor()
      await end()
    })
  }

  test('深圳照旧：到全网驾驶的选线页，正在看的方向选好了，回得了首页', async () => {
    const { page, end } = await visit('?city=shenzhen', { size: { width: 1024, height: 640 } }), route = '松岗 → 科学馆'
    await page.getByRole('button', { name: /深圳全网/ }).first().click()
    for (let i = 0; i < 600 && !await page.locator('.atlas-window canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
    await frames(page, 3)
    assert.match(await page.locator('.atlas-grade').innerText(), /这里只看不开。想自己开，到全网驾驶选这条线。/)
    await page.locator('.atlas-lines').getByRole('button', { name: '6 号线', exact: true }).click()
    await frames(page, 1)
    await page.locator('.atlas-routes').getByRole('button', { name: route, exact: true }).click()
    await frames(page, 2)
    await page.getByRole('button', { name: '开这条线，到全网驾驶开6 号线', exact: true }).click()
    await arriveInCab(page)
    assert.equal(await page.locator('.atlas-window').count(), 0, '漫游没有收走')
    assert.deepEqual(await page.locator('.atlas-routes [aria-pressed=true]').allInnerTexts(), [route])
    await click(page, '返回首页')
    await page.getByRole('heading', { name: '深圳轨道交通' }).waitFor()
    await end()
  })
})
