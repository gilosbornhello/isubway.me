import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { enterAtlas, labelFaults } from './city.app.ts'
import { frames, enterMetro, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click } from './metro-rides.app.ts'
import { auditPhone } from './phone.audit.ts'
import { settle, useTouchSite } from './touch.app.ts'

// T18E：手机横屏把每一页走一遍，平常字号和大字号都走。各页先拍完再一起判，图才齐。

const { visit, shoot } = useTouchSite(4210, 'phone-pages')
const SIZES = [{ width: 740, height: 360 }, { width: 844, height: 390 }] as const
const TRIP = { line: '1 号线', route: '莘庄 → 富锦路', from: '衡山路', to: '常熟路' } as const

interface Walk { readonly page: Page; check(name: string, main?: readonly string[]): Promise<void>; end(): Promise<void> }
async function walk(size: (typeof SIZES)[number], largeText: boolean, prepare?: string): Promise<Walk> {
  const { page, end } = await visit('', { size, settings: { largeText } }), mark = `${size.width}${largeText ? '-大字' : ''}`, faults: Record<string, readonly string[]> = {}
  if (prepare) { await page.addInitScript({ content: prepare }); await page.reload() }
  await settle(page)
  return {
    page,
    /** main 是这一页的主按钮：不滚动就要整颗在屏幕里 */
    async check(name, main = []) {
      await shoot(page, `${name}-${mark}`)
      const found = await auditPhone(page, main)
      if (found.length > 0) faults[name] = found
    },
    async end() { assert.deepEqual(faults, {}); await end() },
  }
}
async function openBook(page: Page): Promise<void> {
  await click(page, /^司机手册/)
  for (let i = 0; i < 300 && !await page.locator('.book-lines').count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
  await settle(page)
}
async function toReplay(page: Page): Promise<void> {
  await click(page, '回看这一趟')
  for (let i = 0; i < 1500 && !await page.locator('.replay').count(); i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
  await page.locator('.replay').waitFor()
  await settle(page)
}
/** 点一张练习的牌子，进驾驶室 */
async function practise(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name }).click()
  await arriveInCab(page)
  await settle(page)
}

describe('手机横屏走一遍', { concurrency: 1 }, () => {
  for (const size of SIZES) for (const largeText of [false, true]) {
    const mark = `${size.width}×${size.height}${largeText ? ' 大字' : ''}`

    test(`${mark}：首页、练习和值守、选线页、漫游页`, async () => {
      const { page, check, end } = await walk(size, largeText)
      await check('首页', ['.start-metro', '.start-handbook', '.start-practice', '.start-atlas'])
      await click(page, /^练习和值守/)
      await page.locator('.practice-card').first().waitFor()
      await settle(page)
      await check('练习页', ['.practice-exit', '.practice-card'])
      await click(page, '回首页')
      await enterMetro(page)
      await settle(page)
      await check('选线', ['.metro-begin', '.duty-begin'])
      assert.equal(await page.locator('.key-view span').textContent(), '看车外', '还没开车就写对，不露出三站的「看左侧站台」')
      const cycles = page.locator('.metro-trip .metro-cycle')
      for (let i = 0; i < await cycles.count(); i++) for (let n = 0; n < 2; n++) await cycles.nth(i).click() // 字最长的一档：雨、晚高峰一类
      await settle(page)
      await check('选线-换天气', ['.metro-begin', '.duty-begin'])
      await click(page, '返回首页')
      await enterAtlas(page)
      await settle(page)
      await check('漫游', ['.atlas-open-lines', '.atlas-play', '.atlas-exit', '.atlas-metro'])
      assert.deepEqual(await labelFaults(page), [], '地名和按钮相压')
      await page.locator('.atlas-open-lines').tap()
      await settle(page)
      await check('漫游-选线', ['.atlas-open-lines', '.atlas-route', '.atlas-stop[aria-current]'])
      await end()
    })

    test(`${mark}：按时刻表开、接着开、到站页、折返、回看、手册四页`, async () => {
      const { page, check, end } = await walk(size, largeText)
      await enterMetro(page)
      await pick(page, TRIP)
      await click(page, '按时刻表开')
      await page.waitForTimeout(60)
      await frames(page, 25)
      await settle(page)
      await check('按时刻表-等发车')
      await pilot(page, ({ distanceM, kmh }) => kmh > 50 && distanceM !== null && distanceM < 500)
      await check('按时刻表-在路上')
      await page.keyboard.press('KeyP')
      await settle(page)
      await click(page, '返回首页')
      await settle(page)
      await check('首页-接着开', ['.start-resume', '.start-metro', '.start-handbook', '.start-practice', '.start-atlas'])
      // 以后会多一行城市按钮：先塞一行一样高的，主按钮还在屏幕里才算留出了位置
      await page.locator('.home-ways').evaluate((node) => { const row = document.createElement('div'); row.className = 'test-row'; row.style.cssText = 'flex: none; height: 44px; outline: 2px dashed'; node.before(row) })
      await check('首页-多一行', ['.start-resume', '.start-metro', '.start-handbook', '.start-practice', '.start-atlas'])
      await click(page, /^接着开/)
      await arriveInCab(page)
      await settle(page)
      await check('接回来-暂停', ['dialog[open] .menu-primary'])
      await click(page, '继续')
      assert.match((await pilot(page, () => false)).dialog ?? '', /常熟路到了/)
      await page.locator('.duty-table').waitFor()
      await settle(page)
      await check('到站页', ['dialog[open] .menu-primary'])
      await page.locator('.duty-diagram').scrollIntoViewIfNeeded()
      await shoot(page, `到站页-运行图-${size.width}${largeText ? '-大字' : ''}`)
      await toReplay(page)
      await check('回看', ['.replay-play', '.replay-close'])
      await click(page, '站台')
      await settle(page)
      await check('回看-站台', ['.replay-play', '.replay-close'])
      await click(page, '关掉回看')
      await settle(page)
      await click(page, '折返，往回开')
      for (let i = 0; i < 40 && !await page.locator('.duty-turn').count(); i++) { await page.waitForTimeout(20); await frames(page, 1) }
      await frames(page, 10)
      await check('折返', ['.duty-turn .menu-primary'])
      await page.locator('.duty-turn .menu-secondary').click()
      await settle(page)
      if (await page.locator('dialog[open]').count()) await click(page, '返回首页')
      await openBook(page)
      await check('手册-点亮全网', ['.book-exit', '.book-line'])
      await click(page, /^1 号线，点亮 1 段/)
      await settle(page)
      await page.locator('.book-section[data-state="lit"]').click()
      await settle(page)
      await check('手册-一段', ['.book-go button'])
      await click(page, '最近十趟')
      await click(page, '看曲线')
      await settle(page)
      await check('手册-最近十趟')
      await click(page, '各线成绩')
      await settle(page)
      await check('手册-各线成绩')
      await click(page, '开过的车')
      await settle(page)
      await check('手册-开过的车')
      await end()
    })

    test(`${mark}：练习和值守开着时、暂停和成绩`, async () => {
      const { page, check, end } = await walk(size, largeText, 'crypto.getRandomValues = (list) => { list.fill(2); return list }')
      await click(page, /^练习和值守/)
      await practise(page, /^连续对标十次/)
      await check('对标-开着')
      await page.keyboard.press('Escape')
      await settle(page)
      await check('对标-暂停', ['dialog[open] .menu-primary'])
      await click(page, '继续')
      // 不停车，直接冲过去：十次都算停过，成绩单最长
      for (let i = 0; i < 6000 && (await look(page)).dialog === null; i++) { const { kmh, handle } = await look(page); if (kmh > 0 && handle > -80) await page.keyboard.press('KeyS'); await frames(page, 1, 200) }
      await settle(page)
      await check('对标-成绩', ['dialog[open] .menu-primary'])
      await click(page, '换一种练习')
      await page.locator('.practice-card').first().waitFor()
      await practise(page, /^浦江线/)
      await check('值守-开着')
      for (let i = 0; i < 2000 && !/可以关门|赶着上车/.test((await look(page)).message); i++) await frames(page, 1, 200)
      await check('值守-关门')
      await page.keyboard.press('KeyC')
      for (let i = 0; i < 200 && !await page.locator('.hud-desk.is-outside').count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
      await settle(page)
      await check('值守-看车外')
      await page.keyboard.press('Escape')
      await settle(page)
      await check('值守-暂停', ['dialog[open] .menu-primary'])
      await click(page, '回练习和值守')
      await page.locator('.practice-card').first().waitFor()
      await click(page, '回首页')
      // 最挤的一种：系统在开，又按时刻表
      await enterMetro(page)
      await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).tap()
      await click(page, '按时刻表开')
      await page.waitForTimeout(60)
      await frames(page, 25)
      await settle(page)
      await check('系统在开又有钟')
      await end()
    })
  }

  for (const size of SIZES) for (const largeText of [false, true]) test(`全网驾驶 ${size.width}×${size.height}${largeText ? ' 大字' : ''}：顶上一直看得到开往哪里`, async () => {
    const { page, end } = await visit('?ride=3', { size, settings: { largeText } })
    await arriveInCab(page)
    await settle(page)
    // 上海最长的两个终点名，和最长的一句停过、再下一站，一起放进去
    for (const [selector, words] of [['.metro-toward', '往 蟠祥路·国家会计学院'], ['.metro-next', '浦东1号2号航站楼'], ['.metro-before', '停过 上海国际旅游度假区'], ['.metro-after', '再下一站 上海国际旅游度假区'], ['.metro-count', '第 28 / 45 站']] as const) await page.locator(selector).evaluate((node, own) => { node.textContent = own }, words)
    await shoot(page, `顶栏-${size.width}${largeText ? '-大字' : ''}`)
    const seen = await page.locator('.metro-top').evaluate((top) => ['.metro-chip', '.metro-toward', '.metro-next', '.metro-distance'].map((selector) => {
      const node = top.querySelector(selector), box = node?.getBoundingClientRect()
      return node && box && box.width > 0 && box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1 ? '' : `${selector} 看不全`
    }).filter(Boolean))
    assert.deepEqual(seen, [])
    await end()
  })
})
