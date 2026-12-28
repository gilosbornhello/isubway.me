import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, frames, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'
import { saved, turnRound, watchTrip } from './metro-shift.app.ts'

// 「上一个班」从首页进去，什么也不改就开始，开完一个来回：电脑上全由自己开，手机横屏照平时的方式开。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4240, 'itrain/evidence/G4/整班与准点/shots')
const PHONE = { width: 844, height: 390 }
const LONG = { timeout: 1_200_000 }

async function openPick(page: Page): Promise<void> {
  await click(page, /^练习和值守/)
  await click(page, '上一个班')
  await arriveInCab(page)
  await frames(page, 3)
}
async function start(page: Page): Promise<void> {
  await click(page, '开始上班')
  await page.waitForTimeout(60)
  await frames(page, 25)
}
/** 一站一站接着开到终点：代驾一次的步数只够几站 */
async function driveAll(page: Page): ReturnType<typeof pilot> {
  for (let at = ''; ;) {
    const seen = await pilot(page, ({ canClose, station }) => canClose && station !== at, { heeds: true })
    if (seen.dialog !== null) return seen
    at = seen.station
  }
}
const picked = (page: Page) => page.getByLabel('这个班多长').locator('option:checked').innerText()
const rows = async (page: Page) => (await page.locator('.shift-end tbody tr').allInnerTexts()).map((row) => row.replace(/\s+/g, ' '))
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

describe('上一个班的默认', () => {
  test('电脑：第一次来是 5 号线支线短班，写着约 55 分；自己开完一个来回；下次默认上次选的线里最短的班', LONG, async () => {
    const { page, end } = await visit()
    await openPick(page)
    assert.match(await page.locator('.metro-ends').innerText(), /闵行开发区[^]*莘庄/)
    assert.equal(await picked(page), '短班：1 个来回，约 55 分')
    assert.equal(await page.getByLabel('这个班多长').locator('option').count(), 3, '半班、整班还能选')
    await shoot(page, 'default-a-选班-1440')
    await start(page)
    assert.match((await driveAll(page)).dialog ?? '', /莘庄到了/)
    await frames(page, 4)
    assert.equal(await page.getByRole('button', { name: '反方向开' }).count(), 0)
    assert.doesNotMatch(await page.locator('.metro-over').innerText(), /由你手动开/)
    await click(page, '折返，往回开')
    await turnRound(page)
    await frames(page, 25)
    assert.match((await driveAll(page)).dialog ?? '', /闵行开发区到了/)
    await frames(page, 4)
    const own = await rows(page)
    console.log(`读数 电脑：${own.join('；')}；${await page.locator('.shift-end .duty-sum').innerText()}`)
    assert.equal(own.length, 2)
    for (const row of own) { assert.doesNotMatch(row, /系统开|值守/); assert.match(row, /10\/10 站/) }
    assert.equal(await saved(page), null)
    await shoot(page, 'default-b-总成绩单-1440')
    await page.reload()
    await openPick(page)
    assert.match(await picked(page), /约 55 分/)
    await pick(page, { line: '17 号线' })
    await page.reload()
    await openPick(page)
    assert.match(await page.locator('.metro-ends').innerText(), /虹桥火车站[^]*淀山湖大道|淀山湖大道[^]*虹桥火车站/)
    assert.match(await picked(page), /约 1 小时 10 分/)
    await end()
  })

  test('手机横屏：照平时的方式开，去程系统开、每站准点；折返前先说下一趟自己开；成绩单写明哪趟是系统开的', LONG, async () => {
    const { page, end } = await visit('', { size: PHONE, touch: true })
    await openPick(page)
    await click(page, '照平时的方式开')
    await frames(page, 3)
    assert.match(await picked(page), /约 55 分/)
    assert.ok(await fits(page))
    await shoot(page, 'default-c-选班-844')
    await start(page)
    assert.match((await watchTrip(page)).title, /莘庄到了/)
    await frames(page, 4)
    assert.match(await page.locator('.metro-over').innerText(), /下一趟由你手动开。/)
    const [first = ''] = await rows(page)
    assert.match(first, /值守 \d+ 分 系统开，(9|10)\/10 站/)
    await page.getByText('下一趟由你手动开。').scrollIntoViewIfNeeded()
    assert.ok(await fits(page))
    await shoot(page, 'default-d-折返前-844')
    await click(page, '折返，往回开')
    await turnRound(page)
    await frames(page, 25)
    assert.match((await driveAll(page)).dialog ?? '', /闵行开发区到了/)
    await frames(page, 4)
    const own = await rows(page)
    console.log(`读数 手机：${own.join('；')}；${await page.locator('.shift-end .duty-sum').innerText()}`)
    assert.match(own[0] ?? '', /系统开/)
    assert.doesNotMatch(own[1] ?? '', /系统开|值守/)
    assert.doesNotMatch(await page.locator('.metro-over').innerText(), /下一趟由你手动开/)
    await shoot(page, 'default-e-总成绩单-844')
    await end()
  })

  test('10 号线虹桥火车站到虹桥2号航站楼：系统开也准点；不按时刻表开完，折返和反方向开分得清', { timeout: 300_000 }, async () => {
    const { page, end } = await visit()
    await openPick(page)
    await pick(page, { line: '10 号线', route: '虹桥火车站 → 基隆路', from: '虹桥火车站', to: '虹桥2号航站楼' })
    await click(page, '照平时的方式开')
    await start(page)
    assert.match((await watchTrip(page)).title, /虹桥2号航站楼到了/)
    await frames(page, 4)
    assert.match((await rows(page))[0] ?? '', /值守 100 分 系统开，1\/1 站/)
    await page.goto(`${new URL(page.url()).origin}/?ride=network`)
    await arriveInCab(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '衡山路' })
    await begin(page)
    assert.match((await pilot(page, () => false)).dialog ?? '', /衡山路到了/)
    await frames(page, 4)
    for (const name of ['折返，往回开', '反方向开']) assert.equal(await page.getByRole('button', { name }).count(), 1)
    assert.match(await page.locator('.metro-over').innerText(), /「折返」是换一头，接着往回开。「反方向开」是从这一站另开一趟。/)
    await shoot(page, 'default-f-折返和反方向')
    await end()
  })
})
