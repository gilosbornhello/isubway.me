import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome, used } from './city.app.ts'
import { begin, enterMetro, frames, look, pick } from './metro.app.ts'

// 正式页面上的天气：雨天露天段会打滑，雨只多画一两次，减少闪烁时没有闪电。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/G2/weather` : null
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
const LINE_3 = { line: '3 号线', route: '江杨北路 → 上海南站', from: '江杨北路', to: '铁力路' }
const drawsOf = async (page: Page): Promise<number> => { const from = (await used(page)).draws; await frames(page, 1); return (await used(page)).draws - from }

describe('天气', { concurrency: 1 }, () => {
  test('雨天：露天线推满和全制动都会打滑，提示说怎么办；雨最多多画 3 次', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1440, height: 900 })
    await enterMetro(page)
    await pick(page, LINE_3)
    const cycle = page.locator('.metro-trip .metro-cycle').nth(1)
    assert.match(await cycle.getAttribute('aria-label') ?? '', /天气：晴/)
    const dry = await drawsOf(page)
    await cycle.click()
    await cycle.click()
    assert.match(await cycle.getAttribute('aria-label') ?? '', /天气：雨/)
    await frames(page, 3)
    assert.ok(await drawsOf(page) - dry <= 3, '雨多画了不止 3 次')
    await shoot(page, '雨-1-选车')
    await begin(page)
    await page.keyboard.press('KeyR')
    await frames(page, 40)
    for (let i = 0; i < 20; i++) await page.keyboard.press('KeyW')
    const said = new Set<string>()
    for (let i = 0; i < 80; i++) { await frames(page, 1); said.add((await look(page)).message) }
    assert.ok([...said].some((words) => words.includes('牵引收到一半')), [...said].join(' / '))
    await shoot(page, '雨-2-空转')
    for (let i = 0; i < 9; i++) await page.keyboard.press('KeyS')
    for (let i = 0; i < 200 && (await look(page)).kmh < 55; i++) await frames(page, 1)
    await shoot(page, '雨-3-开着')
    for (let i = 0; i < 35; i++) await page.keyboard.press('KeyS')
    said.clear()
    for (let i = 0; i < 30; i++) { await frames(page, 1); said.add((await look(page)).message) }
    assert.ok([...said].some((words) => words.includes('制动收到八成')), [...said].join(' / '))
    await shoot(page, '雨-4-滑行')
    await page.keyboard.press('KeyC')
    await frames(page, 30)
    await shoot(page, '雨-5-车外')
    assert.deepEqual(problems, [])
    await context.close()
  })

  const PHONE = { width: 844, height: 390 }, DESK = { width: 1440, height: 900 }
  for (const [name, clicks, isNight, size] of [['阴', 1, false, PHONE], ['晴', 0, true, DESK], ['阴', 1, true, PHONE], ['雨', 2, true, DESK], ['雨', 2, true, PHONE]] as const) {
    const label = `${name}${isNight ? '夜' : '天'}-${size.width}`
    test(`${label}：天气和时段各选各的，都点得到，开得动`, async () => {
      const { context, page, problems } = await openHome(browser, size)
      await enterMetro(page)
      await pick(page, LINE_3)
      const cycles = page.locator('.metro-trip .metro-cycle')
      for (let i = 0; i < clicks; i++) await cycles.nth(1).click()
      if (isNight) await cycles.nth(2).click()
      assert.match(await cycles.nth(1).getAttribute('aria-label') ?? '', new RegExp(`天气：${name}`))
      assert.match(await cycles.nth(2).getAttribute('aria-label') ?? '', new RegExp(`时段：${isNight ? '夜里' : '白天'}`))
      assert.ok((await page.locator('.atlas-stops').boundingBox() ?? assert.fail()).height >= 88)
      await shoot(page, `${label}-1-选车`)
      await begin(page)
      await page.keyboard.press('KeyR')
      await frames(page, 40)
      for (let i = 0; i < 10; i++) await page.keyboard.press('KeyW')
      await frames(page, 100)
      assert.ok((await look(page)).kmh > 10)
      await shoot(page, `${label}-2-开着`)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }
})
