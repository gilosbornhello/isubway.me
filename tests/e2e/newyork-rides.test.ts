import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { look, pilot } from './metro.app.ts'
import { arriveInCab, click, openMoscow, useSite } from './metro-rides.app.ts'

// 纽约三条短程从头开到尾；开完一段换到别的城再换回来。生产构建、真 Chrome，全用键盘。

interface NewYorkRide { readonly id: string; readonly stations: readonly string[] }
const { rides } = JSON.parse(readFileSync(new URL('../../data/newyork/metro-rides.json', import.meta.url), 'utf8')) as { readonly rides: readonly NewYorkRide[] } // 格式由单元用例查
const { visit, shoot } = useSite(4238, 'newyork-rides')
const SIZE = { width: 1280, height: 720 }, CRUISE = { cruiseKmh: 45 }
const titled = (page: Page, name: string) => page.getByRole('heading', { name: `${name}轨道交通` }).waitFor()
async function pickCity(page: Page, name: string): Promise<void> {
  await page.locator('.home-city').click()
  await page.locator('dialog.city-pick').getByRole('button', { name, exact: true }).click()
  await titled(page, name)
}

describe('纽约短程', { concurrency: 2 }, () => {
  for (const [id, last] of [['4', '莫肖卢公园道'], ['7', '法庭广场'], ['a', '臭氧公园-莱弗茨林荫路']] as const) test(`${id.toUpperCase()} 线短程：从头开到尾，下一站和终点都对，停得准`, { timeout: 170_000 }, async () => {
    const stations = rides.find((own) => own.id === id)?.stations ?? assert.fail(id)
    assert.equal(stations.at(-1), last)
    const { page, asked, end } = await visit(`?city=newyork&ride=${id}`, { size: SIZE })
    await arriveInCab(page)
    assert.equal((await look(page)).station, stations[0]) // 停着时写本站，开出去才写下一站
    await shoot(page, `${id}-驾驶室`)
    await page.keyboard.press('KeyC')
    await page.clock.fastForward(3000)
    await shoot(page, `${id}-车外`)
    await page.keyboard.press('KeyC')
    await page.clock.fastForward(1000)
    assert.equal((await pilot(page, ({ kmh }) => kmh > 25, CRUISE)).station, stations[1])
    const { dialog } = await pilot(page, () => false, CRUISE)
    assert.equal(dialog, `${last}到了`)
    await shoot(page, `${id}-终点`)
    assert.deepEqual(asked.filter((url) => /\/city\/(shanghai|moscow|tokyo)\//.test(url) && !/\/metro-stations-[\w-]+\.json$/.test(url)), [])
    await end()
  })

  test('在纽约开一段，换到莫斯科开一段，再换回纽约：每次都是那座城的线，不出错', { timeout: 170_000 }, async () => {
    const { page, end } = await visit('?city=newyork', { prepare: openMoscow, size: SIZE })
    await titled(page, '纽约')
    for (const [name, line] of [['纽约', /^7 号线，/], ['莫斯科', /^3 号线/], ['纽约', /^A 线，/]] as const) {
      if (!await page.getByRole('heading', { name: `${name}轨道交通` }).count()) await pickCity(page, name)
      await page.locator('.home-keys').getByRole('button', { name: line }).click()
      await arriveInCab(page)
      const seen = await pilot(page, ({ kmh }) => kmh > 25, CRUISE)
      assert.equal(seen.dialog, null)
      await shoot(page, `换城-${name}-${line.source.slice(1, 2)}`)
      await page.keyboard.press('Escape')
      await click(page, '返回首页')
      await titled(page, name)
    }
    await end()
  })
})
