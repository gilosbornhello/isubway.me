import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { frames, look } from './metro.app.ts'

// 正式页面上的练习和值守：首页两步进得去，开得完，有成绩和建议，马上能再来，值守处理一件事。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/G2/practice` : null
const DESK = { width: 1440, height: 900 }, PHONE = { width: 844, height: 390 }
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
const seeded = (seed: number) => (page: Page) => page.addInitScript({ content: `crypto.getRandomValues = (list) => { list.fill(${seed}); return list }` })
const textOf = (page: Page, selector: string): Promise<string> => page.evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); return node && !node.hidden && getComputedStyle(node).visibility === 'visible' ? node.textContent : '' })()`)
/** 第一步：首页点「练习和值守」。第二步：点一张牌子，就在驾驶室里了 */
async function enter(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^练习和值守/ }).click()
  await page.locator('.practice-card').first().waitFor()
}
async function choose(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name }).click()
  for (let i = 0; i < 600 && !await page.locator('.metro canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
  await page.waitForTimeout(60)
  await frames(page, 3)
}
async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}
/** 看读数推和拉，停在 done 成立或弹出对话框时 */
async function drive(page: Page, cruiseKmh: number, done: (message: string) => boolean = () => false): Promise<void> {
  let isBraking = false
  for (let i = 0; i < 9000; i++) {
    const { message, distanceM, kmh, handle, dialog } = await look(page)
    if (dialog !== null || done(message)) return
    if (/停车点还有|停过了/.test(message)) { isBraking = false; await setHandle(page, handle, 0); await page.keyboard.down('KeyF'); await frames(page, 60); await page.keyboard.up('KeyF') } else if (distanceM !== null) {
      const v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM)
      if (kmh === 0 && distanceM > 60) isBraking = false
      isBraking ||= v > 0 && distanceM > 0 && needMs2 >= 0.6
      await setHandle(page, handle, isBraking ? -Math.max(5, Math.min(100, needMs2 * 100)) : Math.max(0, Math.min(100, (cruiseKmh - kmh) * 10)))
    }
    await page.clock.fastForward(100)
  }
  assert.fail(`一直没有完：${JSON.stringify(await look(page))}`)
}
const title = (page: Page): Promise<string | null> => look(page).then(({ dialog }) => dialog)
/** 页面有没有横着跑出去、牌子有没有互相压着 */
const faults = (page: Page, selector: string): Promise<string[]> => page.evaluate(`(() => {
  const boxes = [...document.querySelectorAll(${JSON.stringify(selector)})].map((node) => [node.textContent, node.getBoundingClientRect()]), out = []
  for (const [name, a] of boxes) { if (a.left < 0 || a.right > innerWidth + 0.5) out.push(name + ' 出界'); if (a.height < 43.5) out.push(name + ' 太矮') }
  boxes.forEach(([name, a], i) => boxes.slice(i + 1).forEach(([other, b]) => { if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(name + ' 压着 ' + other) }))
  return out
})()`)

describe('练习和值守', { concurrency: 1 }, () => {
  for (const [name, size] of [['电脑', DESK], ['小屏', PHONE]] as const) {
    test(`${name}：首页有入口，次序对；练习页放得下，每张牌子都有名字；Esc 回首页`, async () => {
      const { context, page, problems } = await openHome(browser, size)
      const ways = await page.locator('.home-way').evaluateAll((nodes) => nodes.map((node) => node.className))
      assert.deepEqual(ways.map((own) => /start-(\w+)/.exec(own)?.[1]), ['metro', 'handbook', 'practice', 'atlas'])
      assert.deepEqual(await faults(page, '.home-way'), [])
      await shoot(page, `${name}-首页`)
      await enter(page)
      assert.deepEqual(await faults(page, '.practice-card'), [])
      assert.equal(await page.locator('.practice-card').count(), 5 + 7)
      await shoot(page, `${name}-练习页`)
      await page.keyboard.press('Escape')
      await page.locator('.start-practice').waitFor()
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('连续对标十次：开进来就在走，停十次，每次写出差多少；一条建议；再来一次马上开始；最好成绩留在练习页', async () => {
    const { context, page, problems } = await openHome(browser, DESK, seeded(5))
    await enter(page)
    await choose(page, /^连续对标十次/)
    assert.ok((await look(page)).kmh >= 35, '一开始就在走')
    assert.match(await textOf(page, '.metro-event:not([hidden])'), /第 1 次，共 10 次/)
    await shoot(page, '对标-1-开进来')
    await drive(page, 45, (message) => message.includes('马上再来'))
    await shoot(page, '对标-2-停一次')
    await drive(page, 45)
    assert.equal(await title(page), '连续对标十次')
    assert.equal(await page.locator('.practice-tries li').count(), 10)
    assert.match(await page.locator('.practice-score').innerText(), /^平均差 \d\.\d\d m$/)
    assert.match(await page.locator('.practice-advice').innerText(), /一条建议/)
    await shoot(page, '对标-3-成绩')
    await page.getByRole('button', { name: '再来一次' }).click()
    await frames(page, 5)
    assert.ok((await look(page)).kmh >= 30)
    assert.match(await textOf(page, '.metro-event:not([hidden])'), /第 1 次，共 10 次/)
    await page.keyboard.press('Escape')
    await frames(page, 2)
    assert.notEqual(await title(page), null, '随时能停')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('小屏不看距离：离站多远都不写；乱停也算得出，不会卡住', async () => {
    const { context, page, problems } = await openHome(browser, PHONE, seeded(9))
    await enter(page)
    await choose(page, /^不看距离对标/)
    assert.equal(await textOf(page, '.metro-distance'), '')
    await shoot(page, '小屏-不看距离')
    for (let i = 0; i < 2000 && await title(page) === null; i++) { const { kmh, handle } = await look(page); if (kmh > 0) await setHandle(page, handle, -80); await page.clock.fastForward(200) }
    assert.equal(await title(page), '不看距离对标')
    assert.equal(await page.locator('.practice-tries li').count(), 5)
    await shoot(page, '小屏-不看距离-成绩')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('最省电：开一段，写出几度电；成绩留在练习页上', async () => {
    const { context, page, problems } = await openHome(browser, DESK, seeded(3))
    await enter(page)
    await choose(page, /^最省电/)
    await drive(page, 70)
    assert.equal(await title(page), '最省电')
    const score = await page.locator('.practice-score').innerText()
    assert.match(score, /^\d+\.\d\d 度$/)
    await shoot(page, '最省电-成绩')
    await page.getByRole('button', { name: '换一种练习' }).click()
    await page.locator('.practice-card').first().waitFor()
    assert.match(await page.getByRole('button', { name: /^最省电/ }).innerText(), new RegExp(`最好：${score}`))
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('小屏值守：看清再关门；自动运行退出就接手，开到下一站再交还；到站页有值守的分', async () => {
    const { context, page, problems } = await openHome(browser, PHONE, seeded(2))
    await enter(page)
    await choose(page, /^浦江线/)
    const said = new Set<string>()
    let hasTaken = false, isBack = false
    for (let i = 0; i < 9000 && await title(page) === null; i++) {
      const { message, canClose } = await look(page)
      if (!said.has(message)) { said.add(message); if (/赶着上车|可以关门/.test(message)) await shoot(page, `小屏-值守-${message.slice(0, 5)}`) }
      if (message.startsWith('自动运行退出了。按')) {
        await shoot(page, '小屏-值守-退出')
        await page.keyboard.press('KeyT')
        hasTaken = true
        await frames(page, 2)
        await drive(page, 45, (now) => now.startsWith('停准了'))
        await setHandle(page, (await look(page)).handle, 0)
        await page.keyboard.press('KeyQ')
        await frames(page, 20)
        await page.keyboard.press('KeyT')
        isBack = true
      } else if (/可以关门/.test(message)) await page.keyboard.press('Enter')
      else if (!/赶着上车|正在上下车/.test(message) && await page.locator('.metro-pilot-main:visible').count()) await page.keyboard.press('Enter')
      else if (canClose && isBack && !/赶着上车|正在上下车/.test(message)) await page.keyboard.press('KeyR')
      await page.clock.fastForward(240)
    }
    assert.ok(hasTaken, [...said].join(' / '))
    const box = page.locator('.practice-duty')
    await box.waitFor()
    assert.match(await box.innerText(), /值守[^]*分[^]*接手/)
    await box.scrollIntoViewIfNeeded()
    await shoot(page, '小屏-值守-成绩')
    assert.deepEqual(problems, [])
    await context.close()
  })
})
