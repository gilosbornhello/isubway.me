import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'

// 照 2026-12-24 的核对改过的几处，在页面上逐个走一遍：开门侧、站台形式、16 号线和浦江线的车、10 号线的常态交路。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/data-fixes` : null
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
const read = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''
const click = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\s*(C|Esc)?$`) }).first().click({ timeout: 5000 })
async function open() {
  const opened = await openHome(browser, { width: 1440, height: 900 })
  await enterMetro(opened.page)
  return { ...opened, async end() { assert.deepEqual(opened.problems, []); await opened.context.close() } }
}
const arrive = (page: Page, station: string) => pilot(page, (seen) => seen.station === station && seen.kmh === 0 && seen.message.startsWith('停准了'))
/** 到车外，转到开门的那一侧看 */
async function outside(page: Page, name: string, side: '左' | '右'): Promise<void> {
  await click(page, '看车外')
  await frames(page, 14)
  if (side === '左') {
    await page.mouse.move(900, 480)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(900 - i * 30, 480)
    await page.mouse.up()
    await frames(page, 3)
  }
  await shoot(page, name)
}

describe('核对后改正的几处', { concurrency: 3 }, () => {
  for (const { name, line, route, back, from, station, side, leaves, basis } of [
    { name: '江杨北路', line: '3 号线', route: '上海南站 → 江杨北路', back: '江杨北路 → 上海南站', from: '铁力路', station: '江杨北路', side: '左', leaves: '右', basis: /（二手） · 推定$/ },
    { name: '花桥', line: '11 号线', route: '迪士尼 → 花桥', back: '花桥 → 迪士尼', from: '光明路', station: '花桥', side: '右', leaves: '右', basis: /（二手）$/ },
  ] as const) test(`${name}：到站开${side}门，反方向发车开${leaves}门`, async () => {
    const { page, end } = await open()
    await pick(page, { line, route, from })
    await begin(page)
    const there = await arrive(page, station)
    assert.match(there.message, new RegExp(`站台在${side}边`))
    await shoot(page, `${name}-1到站驾驶室`)
    await page.keyboard.press('KeyE')
    await outside(page, `${name}-2到站车外`, side)
    await page.keyboard.press('Escape')
    await click(page, '选线')
    await frames(page, 3)
    await pick(page, { line, route: back })
    await begin(page)
    assert.match(await read(page, '.metro-door'), new RegExp(`开${leaves}门`))
    assert.match(await read(page, '.metro-door'), basis)
    await shoot(page, `${name}-3发车驾驶室`)
    await outside(page, `${name}-4发车车外`, leaves)
    await end()
  })

  test('16 号线：每节每侧三个门，停站上下客', async () => {
    const { page, end } = await open()
    await pick(page, { line: '16 号线', route: '龙阳路 → 滴水湖', from: '华夏中路' })
    assert.match(await read(page, '.metro-fleet'), /143\.2 m.*每节每侧 3 个门/)
    await shoot(page, '16号线-1选车')
    await begin(page)
    await arrive(page, '罗山路')
    await page.keyboard.press('KeyE')
    await outside(page, '16号线-2开门', '左')
    await frames(page, 30)
    await shoot(page, '16号线-3上下客')
    assert.equal((await pilot(page, ({ canClose }) => canClose)).station, '罗山路')
    await end()
  })

  test('浦江线：上限 80 km/h，照样停准', async () => {
    const { page, end } = await open()
    await pick(page, { line: '浦江线', route: '沈杜公路 → 汇臻路' })
    assert.match(await read(page, '.metro-fleet'), /宽 2\.85 m.*上限 80 km\/h/)
    await shoot(page, '浦江线-1选车')
    await begin(page)
    const fast = await pilot(page, ({ kmh }) => kmh > 62, { cruiseKmh: 78 })
    assert.ok(fast.kmh > 62)
    await shoot(page, '浦江线-2超过六十')
    await arrive(page, '三鲁公路')
    await page.keyboard.press('KeyE')
    await outside(page, '浦江线-3到站', '右')
    await end()
  })

  test('10 号线：默认开常态交路，地图交路标明不是常态；到航中路停的是岛', async () => {
    const { page, end } = await open()
    await pick(page, { line: '10 号线', route: '航中路 → 新江湾城' })
    const last = () => page.locator('.atlas-stops > li').last().textContent()
    assert.match(await last() ?? '', /新江湾城.*终点/)
    assert.match(await read(page, '.metro-service-note'), /折返/)
    await shoot(page, '10号线-1常态交路')
    await click(page, '地图交路')
    assert.match(await last() ?? '', /基隆路.*终点/, '没自己挑过终点，换开法就跟到新的末站')
    assert.match(await read(page, '.metro-service-note'), /不是常态/)
    await shoot(page, '10号线-2地图交路')
    // 从主线、起点又在折返点外面换过来，仍是默认的常态交路
    await pick(page, { line: '10 号线', route: '虹桥火车站 → 基隆路', from: '高桥' })
    await pick(page, { line: '10 号线', route: '航中路 → 新江湾城' })
    assert.equal(await page.getByRole('button', { name: '常态交路', exact: true }).getAttribute('aria-pressed'), 'true')
    await pick(page, { line: '10 号线', route: '新江湾城 → 航中路', from: '紫藤路' })
    await begin(page)
    assert.match(await read(page, '.metro-toward'), /航中路/)
    assert.match((await arrive(page, '航中路')).message, /站台在右边/)
    await shoot(page, '10号线-3航中路驾驶室')
    await page.keyboard.press('KeyE')
    await outside(page, '10号线-4航中路车外', '右')
    await end()
  })

  for (const { name, trip, side } of [
    { name: '花木路', trip: { line: '7 号线', route: '美兰湖 → 花木路', from: '龙阳路' }, side: '右' },
    { name: '御桥', trip: { line: '18 号线', route: '航头 → 康文路', from: '康桥', to: '御桥' }, side: '左' },
    { name: '港城路', trip: { line: '6 号线', route: '东方体育中心 → 港城路', from: '外高桥保税区北' }, side: '右' },
  ] as const) test(`${name}：站台照形式画`, async () => {
    const { page, end } = await open()
    await pick(page, trip)
    await begin(page)
    assert.match((await arrive(page, name)).message, new RegExp(`站台在${side}边`))
    await shoot(page, `形式-${name}-1驾驶室`)
    await page.keyboard.press('KeyE')
    await outside(page, `形式-${name}-2车外`, side)
    assert.equal((await look(page)).station, name)
    await end()
  })
})
