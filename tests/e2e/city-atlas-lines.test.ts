import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import type { MetroLine } from '../../src/line/shanghai-schema.ts'
import { open as network } from '../unit/airport.shared.ts'
import { enterAtlas, openHome } from './city.app.ts'

// 正式页面上逐条点过 19 条地铁轻轨、磁浮和市域机场线、48 条交路，屏幕上的站名表与资料包逐站对照。
// 期望值全部从 data/ 读，不在这里另抄一份名单。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city-atlas` : null
const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), nameOf = (id: string) => names.get(id) ?? assert.fail(id)
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const frame = (page: Page) => page.clock.fastForward(100)
const stopsOn = (page: Page) => page.locator('.atlas-stop').allInnerTexts()
/** 按读屏软件听到的名字找，前缀相同的「1 号线」「11 号线」不会认错 */
const chip = (page: Page, line: MetroLine) => page.locator('.atlas-lines').getByRole('button', { name: new RegExp(`^${line.name.zh}(，|$)`) })
/** 磁浮的画法选了才下载，要真等；钟是停着的，边等边推 */
async function arrive(page: Page, title: string): Promise<void> {
  for (let i = 0; i < 200 && await page.locator('.atlas-title').innerText() !== title; i++) { await page.waitForTimeout(15); await frame(page) }
}
async function press(page: Page, name: string, within = '.atlas'): Promise<void> {
  await page.locator(within).getByRole('button', { name, exact: true }).first().click()
  await frame(page)
}

describe('全网漫游：线路、站名和资料一致', { concurrency: 3 }, () => {
  test('19 条地铁轻轨、磁浮和市域机场线、48 条交路逐条点过：站名表与资料逐站相同，合计 532 站次', async (t) => {
    const { context, page, problems } = await openHome(browser)
    await enterAtlas(page)
    assert.equal(await page.locator('.atlas-lines button').count(), 21)
    let routesSeen = 0, stationsSeen = 0
    for (const line of network.lines) {
      const own = network.routes.filter((route) => route.line === line.id), seen = new Set<string>()
      await chip(page, line).click()
      await arrive(page, line.name.zh)
      await frame(page)
      assert.equal(await page.locator('.atlas-title').innerText(), line.name.zh)
      assert.equal(await chip(page, line).getAttribute('aria-pressed'), 'true')
      assert.equal(await page.locator('.atlas-route').count(), own.length, line.name.zh)
      for (const [i, route] of own.entries()) {
        const button = page.locator('.atlas-route').nth(i), expected = route.stops.map(({ station }) => nameOf(station)), label = await button.innerText()
        assert.equal(label, route.loop ? { inner: '内圈', outer: '外圈' }[route.loop] : `${expected[0]} → ${expected.at(-1)}`)
        await button.click()
        await frame(page)
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
        const shown = await stopsOn(page)
        assert.deepEqual(shown, expected, `${line.name.zh} ${label}`)
        for (const name of shown) seen.add(name)
        // 末站真的点得到，点了就停在那里
        const last = shown.at(-1) ?? assert.fail()
        await press(page, last, '.atlas-stops')
        assert.equal(await page.locator('.atlas-place').innerText(), `停在 ${last}`)
        assert.equal(await page.locator('.atlas-stop[aria-current]').innerText(), last)
        routesSeen++
      }
      assert.deepEqual([...seen].sort(), line.stations.map(nameOf).sort(), `${line.name.zh} 有站点不到`)
      stationsSeen += seen.size
    }
    t.diagnostic(`点过 ${routesSeen} 条交路，${stationsSeen} 站次`)
    assert.deepEqual([routesSeen, stationsSeen], [48, 532])
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('过站不停的不能选，后来补上的能选；换乘按钮与资料一致，磁浮也在', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1024, height: 640 })
    await enterAtlas(page)
    const byId = (id: string) => network.lines.find((line) => line.id === id) ?? assert.fail(id)
    const passed = network.routes.flatMap((route) => route.passes.map(({ name }) => ({ line: route.line, name: name.zh })))
    assert.ok(passed.some(({ line, name }) => line === '14' && name === '龙居路'))
    await chip(page, byId('14')).click()
    await frame(page)
    for (let i = 0; i < 2; i++) {
      await page.locator('.atlas-route').nth(i).click()
      await frame(page)
      assert.ok(!(await stopsOn(page)).includes('龙居路'), '龙居路过站不停，不该能选')
    }
    await chip(page, byId('9')).click()
    await frame(page)
    await press(page, '金吉路', '.atlas-stops')
    assert.equal(await page.locator('.atlas-place').innerText(), '停在 金吉路')

    for (const [line, station] of [['1', '徐家汇'], ['2', '龙阳路'], ['2', '浦东1号2号航站楼'], ['3', '宜山路'], ['4', '世纪大道'], ['5', '东川路'], ['8', '沈杜公路'], ['10', '虹桥火车站'], ['11', '嘉定新城'], ['16', '龙阳路'], ['pujiang', '沈杜公路']] as const) {
      const id = byId(line).stations.find((own) => nameOf(own) === station) ?? assert.fail(`${line} ${station}`)
      const group = network.nameGroups.find((g) => g.near && g.stations.includes(id))?.stations ?? [id]
      const expected = network.lines.filter((other) => other.id !== line && other.stations.some((own) => group.includes(own))).map(({ name }) => `换到${name.zh}`)
      await chip(page, byId(line)).click()
      await frame(page)
      // 支线上的站，先选停它的那条交路
      await page.locator('.atlas-route').nth(network.routes.filter((route) => route.line === line).findIndex(({ stops }) => stops.some((stop) => stop.station === id))).click()
      await frame(page)
      await press(page, station, '.atlas-stops')
      const shown = await page.locator('.atlas-transfers button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''))
      assert.deepEqual(shown.sort(), expected.sort(), `${line} 号线 ${station}`)
      if (['龙阳路', '浦东1号2号航站楼'].includes(station)) assert.ok(shown.includes('换到磁浮线'), `${station} 没有换到磁浮的按钮`)
    }
    // 从换乘按钮过去，线和站都跟着换
    await chip(page, byId('pujiang')).click()
    await frame(page)
    await press(page, '沈杜公路', '.atlas-stops')
    await press(page, '换到8 号线')
    assert.equal(await page.locator('.atlas-title').innerText(), '8 号线')
    assert.equal(await page.locator('.atlas-place').innerText(), '停在 沈杜公路')
    assert.deepEqual(problems, [])
    await context.close()
  })

  for (const size of [{ width: 1920, height: 1080 }, { width: 1024, height: 640 }]) test(`${size.width}x${size.height}：磁浮和别的线一样点得开，两座站、两个方向都能坐，换到地铁再换回来`, async () => {
    const { context, page, problems } = await openHome(browser, size)
    assert.match(await page.getByRole('button', { name: /上海全网/ }).innerText(), /21 条线，能看也能开/)
    await enterAtlas(page)
    const maglev = network.lines.find(({ id }) => id === 'maglev') ?? assert.fail()
    await chip(page, maglev).click()
    await arrive(page, '磁浮线')
    for (let i = 0; i < 5; i++) await frame(page)
    assert.equal(await page.getByRole('dialog').count(), 0, '不再只给一张资料')
    assert.equal(await page.locator('.atlas-title').innerText(), '磁浮线')
    assert.equal(await page.locator('.atlas-route').count(), 2)
    assert.deepEqual(await stopsOn(page), ['龙阳路', '浦东1号2号航站楼'])
    await press(page, '龙阳路', '.atlas-stops')
    await press(page, '换到2 号线')
    assert.equal(await page.locator('.atlas-title').innerText(), '2 号线')
    await press(page, '换到磁浮线')
    assert.deepEqual([await page.locator('.atlas-title').innerText(), await page.locator('.atlas-place').innerText()], ['磁浮线', '停在 龙阳路'])
    await page.getByRole('button', { name: '只看这条线' }).click()
    for (let i = 0; i < 3; i++) await frame(page)
    assert.ok(await page.locator('.zoom-label:visible', { hasText: '龙阳路' }).count() > 0)
    await shoot(page, `${size.width}x${size.height}-磁浮`)
    assert.deepEqual(problems, [])
    await context.close()
  })
})
