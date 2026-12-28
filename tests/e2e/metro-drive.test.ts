import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'

// 正式页面上的全网驾驶：生产构建、真 Chrome、真键盘。从开始页进去，选线，自己开，到站开关门，接着开。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-drive` : null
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
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).first().click()
const stored = (page: Page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))

describe('全网驾驶', { concurrency: 1 }, () => {
  test('1 号线从莘庄开起：键盘起步、刹车、开关门，连开两站；暂停、失焦都不溜车', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1440, height: 900 }), saved = await stored(page)
    assert.ok(await page.getByRole('button', { name: /^全网驾驶/ }).isVisible())
    await shoot(page, '01-开始页')
    await enterMetro(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路' })
    await frames(page, 10)
    await shoot(page, '02-选车')
    await begin(page)
    const start = await look(page)
    assert.deepEqual([start.station, start.kmh, start.count.startsWith('第 1 / 28 站')], ['莘庄', 0, true])
    await shoot(page, '03-莘庄驾驶室')
    await page.keyboard.press('KeyR')
    await frames(page, 35)
    assert.equal((await look(page)).station, '外环路')
    // 按住 W，松开后仍在走
    await page.keyboard.down('KeyW')
    await frames(page, 20)
    await page.keyboard.up('KeyW')
    await frames(page, 60)
    const fast = await look(page)
    assert.ok(fast.kmh > 15 && fast.handle > 50, JSON.stringify(fast))
    await shoot(page, '04-行驶中')

    // 暂停和失焦：车不动，手柄归零
    await page.keyboard.press('Escape')
    assert.equal((await look(page)).dialog, '已暂停')
    const paused = await look(page)
    await frames(page, 50, 240)
    assert.deepEqual([(await look(page)).kmh, (await look(page)).distanceM], [paused.kmh, paused.distanceM])
    await click(page, '继续')
    await frames(page, 2)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    assert.equal((await look(page)).dialog, '已暂停')
    await click(page, '继续')
    await frames(page, 2)
    assert.equal((await look(page)).handle, 0)

    const first = await pilot(page, ({ canClose, station }) => canClose && station === '外环路')
    assert.equal(first.dialog, null)
    await shoot(page, '05-外环路开门')
    const second = await pilot(page, ({ canClose, station }) => canClose && station === '莲花路')
    assert.match(second.count, /第 3 \/ 28 站/)
    // 只多出司机手册和上次开的线两个键，别的逐字不变；手册里正好是开过门的这两站
    const entries = JSON.parse(await stored(page)) as [string, string][], others = entries.filter(([key]) => key !== 'itrain:v1:journal' && key !== 'itrain:v1:line'), [book, ...more] = entries.filter(([key]) => key === 'itrain:v1:journal')
    assert.equal(JSON.stringify(others), saved, '不动存档')
    assert.deepEqual(entries.filter(([key]) => key === 'itrain:v1:line'), [['itrain:v1:line', '1']], '记住上次开的线')
    assert.deepEqual([(JSON.parse(book?.[1] ?? '{}') as { stations?: unknown }).stations, more], [{ '1/waihuanlu': 1, '1/lianhua-road': 1 }, []])
    assert.deepEqual(problems, [])
    await context.close()
  })
})
