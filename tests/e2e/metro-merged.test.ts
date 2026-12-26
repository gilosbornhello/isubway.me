import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 交路、运行事件、天气、资料来源放在同一页以后：三种窗口下谁也不压谁；夜里下雨也开得完、存得下、接得上。

const { visit, shoot } = useSite(4188, 'itrain/evidence/G1/merged')
const SIZES = [{ width: 1440, height: 810 }, { width: 1024, height: 600 }, { width: 740, height: 360 }] as const
const TRIP = { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' } as const

/** 看得见的钮、选项和署名：不出窗口（滚得到的除外），不互相压，正中点下去就是它自己 */
const crowding = (page: Page, selector: string): Promise<string[]> => page.evaluate(`(() => {
  const out = [], seen = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getBoundingClientRect().width > 1)
    .map((node) => ({ node, name: node.textContent.trim().slice(0, 14) || node.className, box: node.getBoundingClientRect() }))
  const canScroll = (node) => { for (let own = node.parentElement; own; own = own.parentElement) if (/auto|scroll/.test(getComputedStyle(own).overflowY) && own.scrollHeight > own.clientHeight + 1) return true; return false }
  for (const { node, name, box } of seen) {
    if ((box.top < 0 || box.bottom > innerHeight) && canScroll(node)) continue // 滚得到的不算
    if (box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) { out.push(name + ' 出了窗口'); continue }
    const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
    if (getComputedStyle(node).pointerEvents !== 'none' && (!top || !(node.contains(top) || top.contains(node)))) out.push(name + ' 被盖住：' + (top?.className ?? ''))
  }
  seen.forEach((a, i) => seen.slice(i + 1).forEach((b) => {
    if (a.node.contains(b.node) || b.node.contains(a.node)) return
    if (a.box.left < b.box.right - 0.5 && b.box.left < a.box.right - 0.5 && a.box.top < b.box.bottom - 0.5 && b.box.top < a.box.bottom - 0.5) out.push(a.name + ' 压着 ' + b.name)
  }))
  return out
})()`)
const FOOT = '.metro-go button, .metro-go select, .metro-go label, .metro-summary, .zoom-credit, .zoom-tools button, .zoom-strip', HOME = '.start button, .start a, .start h1'
/** 天气、时段、路上：点到要的那一项 */
async function turn(page: Page, box: string, to: string): Promise<void> {
  const key = page.locator(`${box} .metro-cycle`, { hasText: to.split(' ')[0] }), want = to.split(' ')[1] ?? ''
  for (let i = 0; i < 4 && !(await key.first().textContent())?.includes(want); i++) await key.first().click()
  assert.ok((await key.first().textContent())?.includes(want), to)
}

describe('合在一起', () => {
  for (const size of SIZES) {
    const name = `${size.width}×${size.height}`
    test(`${name}：首页和选线页底部，入口、三颗钮、天气、署名都不互相压；接着开出来以后也不压`, async () => {
      const { page, end } = await visit('', { size })
      const homeBefore = await crowding(page, HOME)
      await shoot(page, `${name}-首页`)
      await enterMetro(page)
      await pick(page, TRIP)
      await shoot(page, `${name}-选线`)
      const chooser = await crowding(page, FOOT)
      await page.locator('.zoom-sources').click()
      await page.locator('.sources-close').first().waitFor()
      await shoot(page, `${name}-资料来源`)
      await page.locator('.sources-close').first().click()
      await click(page, '按时刻表开')
      await page.waitForTimeout(60)
      await frames(page, 25)
      await page.keyboard.press('KeyP')
      await frames(page, 2)
      await click(page, '返回首页')
      await page.getByRole('button', { name: /^接着开/ }).waitFor()
      await shoot(page, `${name}-首页接着开`)
      assert.deepEqual({ homeBefore, chooser, homeAfter: await crowding(page, HOME) }, { homeBefore: [], chooser: [], homeAfter: [] })
      await end()
    })
  }

  test('夜里下雨：交路开一半存下，去走一趟值守，看完成绩回首页，再接着开到终点', async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, TRIP)
    await turn(page, '.metro-go', '天气 雨')
    await turn(page, '.metro-go', '时段 夜里')
    await click(page, '按时刻表开')
    await page.waitForTimeout(60)
    await frames(page, 25)
    await pilot(page, ({ station, distanceM }) => station === '衡山路' && distanceM !== null && distanceM < 500)
    const { distanceM } = await look(page), clock = await page.locator('.duty-clock').textContent()
    await page.keyboard.press('KeyP')
    await frames(page, 2)
    await click(page, '返回首页')
    const resume = page.getByRole('button', { name: /^接着开/ }), kept = await resume.textContent()

    await click(page, /^练习和值守/)
    const part = page.locator('.practice-part').nth(1)
    await part.waitFor()
    await turn(page, '.practice-part:nth-of-type(2)', '天气 雨')
    await turn(page, '.practice-part:nth-of-type(2)', '时段 夜里')
    await shoot(page, '值守-选好')
    await part.getByRole('button', { name: /^浦江线/ }).click()
    await arriveInCab(page)
    await shoot(page, '值守-夜里下雨')
    // 系统在开。退出了就按提示接手，赶着上车时不关门
    let isShot = false
    for (let i = 0; i < 9000 && (await look(page)).dialog === null; i++) {
      const { message, canClose, kmh } = await look(page)
      if (kmh > 30 && !isShot) { isShot = true; await shoot(page, '值守-在路上') }
      if (message.startsWith('自动运行退出了。按')) {
        await page.keyboard.press('KeyT')
        await frames(page, 2)
        await pilot(page, (seen) => seen.message.startsWith('停准了'), { cruiseKmh: 45 })
        for (let n = 0; n < 40 && (await look(page)).handle !== 0; n++) await page.keyboard.press((await look(page)).handle > 0 ? 'KeyS' : 'KeyW')
        await page.keyboard.press('KeyQ')
        await frames(page, 20)
        await page.keyboard.press('KeyT')
      } else if (/可以关门/.test(message)) await page.keyboard.press('Enter')
      else if (!/赶着上车|正在上下车/.test(message) && await page.locator('.metro-pilot-main:visible').count()) await page.keyboard.press('Enter')
      else if (canClose && !/赶着上车|正在上下车/.test(message)) await page.keyboard.press('KeyR')
      await page.clock.fastForward(240)
    }
    await page.locator('.practice-duty').waitFor()
    assert.match(await page.locator('.practice-duty').innerText(), /值守[^]*分/)
    await shoot(page, '值守-成绩')
    assert.equal(await page.getByRole('button', { name: /回看这一趟|折返/ }).count(), 0, '值守不记手册')
    assert.deepEqual(await page.locator('dialog[open] .pause-actions button').allTextContents(), ['这趟再开一次', '回练习和值守'])
    await click(page, '回练习和值守')
    await part.waitFor()
    await page.keyboard.press('Escape')

    assert.equal(await resume.textContent(), kept, '值守不动存下的交路')
    await resume.click()
    await arriveInCab(page)
    assert.equal((await look(page)).distanceM, distanceM)
    assert.equal(await page.locator('.duty-clock').textContent(), clock)
    await click(page, '继续')
    await frames(page, 5)
    await shoot(page, '接着开-夜里下雨')
    const over = await pilot(page, () => false)
    assert.match(over.dialog ?? '', /常熟路到了/)
    await page.locator('.duty-table').waitFor()
    await shoot(page, '接着开-成绩')
    await click(page, '返回首页')
    assert.equal(await resume.count(), 0, '开完就没有接着开了')
    await end()
  })
})
