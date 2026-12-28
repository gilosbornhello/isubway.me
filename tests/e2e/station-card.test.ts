import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, preview, type PreviewServer, type ViteDevServer } from 'vite'
import type { Swept } from './station-card.page.ts'
import { openHome } from './city.app.ts'
import { pilot as pilotCab } from './loop.pilot.ts'
import { begin, enterMetro, frames, pick, pilot } from './metro.app.ts'

// T15 车站卡、资料条和来源页：生产构建、真 Chrome、真键盘。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T15` : null
const SMALL = { width: 1024, height: 640 }, LARGE = { width: 1440, height: 900 }
let server: PreviewServer | undefined
let bench: ViteDevServer | undefined
let browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  bench = await createServer({ logLevel: 'warn' })
  await bench.listen()
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
  await bench?.close()
})
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const card = (page: Page) => page.locator('dialog.station-card')
const link = (page: Page) => page.getByRole('button', { name: '车站介绍' })
const isFocused = (page: Page, selector: string) => page.locator(selector).first().evaluate((node) => node === document.activeElement)
/** 卡片在画面里，不横滚 */
async function fits(page: Page, selector = 'dialog.station-card'): Promise<void> {
  const found = await page.locator(selector).evaluate((node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { isIn: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight, isWide: node.scrollWidth > node.clientWidth } })
  assert.deepEqual(found, { isIn: true, isWide: false }, selector)
}
/** 几样东西都看得见，谁也不压着谁 */
async function apart(page: Page, selectors: readonly string[]): Promise<void> {
  const boxes = await Promise.all(selectors.map(async (selector) => ({ selector, box: await page.locator(selector).boundingBox() ?? assert.fail(`${selector} 看不见`) })))
  for (const [i, { selector, box: a }] of boxes.entries()) for (const { selector: other, box: b } of boxes.slice(i + 1)) {
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${selector} 和 ${other} 相叠`)
  }
}
async function openCard(page: Page): Promise<void> {
  await link(page).focus()
  await page.keyboard.press('Enter')
  await page.locator('.card-full').waitFor()
}

test('523 个分线站的卡挨个打开都不报错，1024x640 展开全部资料也不出边', async () => {
  const page = await (browser ?? assert.fail()).newPage({ viewport: SMALL }), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183/', { waitUntil: 'networkidle' })
  const { count, faults } = await page.evaluate<Swept>(`import('/tests/e2e/station-card.page.ts').then((m) => m.sweep())`)
  assert.deepEqual([count, faults, problems], [523, [], []])
  await page.close()
})

describe('正式页面', { concurrency: 1 }, () => {
  test('来源页：首页读好后断网，全部来源、网址和 OpenStreetMap 署名仍在，Esc 关掉后焦点回到按钮', async () => {
    const { page, context, problems } = await openHome(browser, SMALL)
    for (let i = 0; i < 10; i++) { await page.waitForTimeout(100); await page.clock.fastForward(300) }
    await context.setOffline(true)
    await page.getByRole('button', { name: '资料来源' }).focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: '资料来源' }), words = await panel.innerText()
    for (const wanted of ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright', 'ODbL', 'https://zh.wikipedia.org/zh-hans/上海轨道交通1号线', 'jtw.sh.gov.cn', 'www.sucdri.com', '用在：开门侧']) assert.ok(words.includes(wanted), wanted)
    assert.ok(await panel.locator('li').count() > 100)
    await fits(page, 'dialog.source-list')
    await shoot(page, '来源页-断网-1024')
    await page.keyboard.press('Escape')
    assert.equal(await panel.count(), 0)
    assert.ok(await isFocused(page, '.start-foot .menu-link'))
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('选线页、驾驶中、暂停页和终点：卡片都能用键盘开关，焦点回到原处；Tab 按住看资料条', async () => {
    const { page, context, problems } = await openHome(browser, SMALL)
    await enterMetro(page)
    await pick(page, { line: '4 号线', route: '内圈', from: '上海火车站', to: '宝山路' })
    await apart(page, ['.metro-picking-row .card-link', '.metro-mode', '.metro-begin'])
    await shoot(page, '选线页-开法和车站介绍-1024')
    await openCard(page)
    assert.equal(await card(page).locator('h1').textContent(), '宝山路', '正在选的是终点')
    await page.locator('.card-pick').selectOption({ label: '上海火车站' })
    assert.equal(await card(page).locator('h1').textContent(), '上海火车站')
    assert.match(await card(page).innerText(), /启用[^]*2005 年[^]*公开二手/)
    await shoot(page, '选线页-速览-1024')
    await page.locator('.card-pick').selectOption({ label: '宝山路' })
    await page.locator('.card-full summary').click()
    assert.match(await card(page).innerText(), /内圈[^]*右侧[^]*外圈[^]*左侧/)
    await fits(page)
    await shoot(page, '选线页-宝山路详细-1024')
    await page.keyboard.press('Escape')
    assert.equal(await card(page).count(), 0)
    assert.ok(await isFocused(page, '.metro-picking-row .card-link'))
    const wide = await page.locator('.metro-panel').evaluate((node) => node.scrollWidth > node.clientWidth)
    assert.equal(wide, false)

    await begin(page)
    assert.equal(await page.locator('.strip-list').isVisible(), false)
    await page.keyboard.down('Tab')
    await frames(page, 2)
    const strip = await page.locator('.strip-list').innerText()
    assert.match(strip, /里程[^]*离起点[^]*推定[^]*限速[^]*\d+ km\/h[^]*推定[^]*坡度[^]*未知[^]*半径[^]*推定/)
    assert.equal(/(\d+) km\/h/.exec(strip)?.[1], await page.locator('.metro-limit-kmh').textContent(), '资料条和限速牌同一个数')
    await apart(page, ['.strip-key', '.strip-list', '.metro-limit'])
    await fitsStrip(page)
    await shoot(page, '全网-资料条-1024')
    await page.keyboard.up('Tab')
    await frames(page, 2)
    assert.equal(await page.locator('.strip-list').isVisible(), false)
    await page.locator('.strip-key').click()
    await frames(page, 2)
    assert.ok(await page.locator('.strip-list').isVisible(), '触屏点一下打开')
    await page.locator('.strip-key').click()
    await page.getByRole('button', { name: /^看车外/ }).click()
    await frames(page, 14)
    await page.keyboard.down('Tab')
    await frames(page, 2)
    await apart(page, ['.strip-key', '.strip-list', '.metro-limit'])
    await shoot(page, '全网-资料条-车外-1024')
    await page.keyboard.up('Tab')
    await page.keyboard.press('KeyC')
    await frames(page, 14)

    await page.keyboard.press('Escape')
    await openCard(page)
    await page.keyboard.press('KeyP') // 看卡片时的按键不能让车开起来
    await page.keyboard.press('Escape')
    assert.deepEqual([await card(page).count(), await page.locator('dialog.pause').count()], [0, 1])
    assert.ok(await isFocused(page, '.pause .card-link'))
    await fits(page, 'dialog.pause')
    await shoot(page, '全网-暂停-1024')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('dialog.pause').count(), 0)

    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '宝山路到了')
    await context.setOffline(true)
    await openCard(page)
    assert.equal(await card(page).locator('h1').textContent(), '宝山路', '断网也打得开')
    await page.keyboard.press('Escape')
    assert.ok(await isFocused(page, '.metro-over .card-link'))
    assert.ok(await page.locator('.metro-over .card-link').evaluate((node) => node.getBoundingClientRect().width < 120), '链接不拉成整行')
    await fits(page, 'dialog.metro-over')
    await shoot(page, '全网-到站-1024')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('逐站查来的资料没有读到：卡片照样打得开，界面不说，控制台只留一条错', async () => {
    const { page, context, problems } = await openHome(browser, SMALL, (own) => own.route('**/assets/**/research-*.json', (route) => route.fulfill({ status: 404, body: '' })))
    await enterMetro(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路' })
    await openCard(page)
    assert.doesNotMatch(await page.locator('body').innerText(), /没有读到/)
    assert.equal(problems.filter((own) => /^逐站查来的资料没有读到，卡片上先少几项/.test(own)).length, 1, problems.join('\n'))
    await context.close()
  })

  test('三站挑战：资料条带公开和推定，暂停页打开衡山路的卡，内容与资料一致', async () => {
    const { page, context, problems } = await openHome(browser, LARGE)
    await page.getByRole('radio', { name: '体验' }).check()
    await page.getByRole('button', { name: '开始驾驶' }).click()
    await page.locator('.hud canvas').first().waitFor()
    await page.waitForTimeout(200)
    await frames(page, 5)
    await page.keyboard.down('Tab')
    await frames(page, 2)
    assert.match(await page.locator('.strip-list').innerText(), /里程[^]*K11\+051[^]*公开[^]*限速[^]*km\/h[^]*推定[^]*坡度[^]*平坡[^]*推定[^]*半径[^]*推定/)
    await fitsStrip(page)
    await shoot(page, '三站-资料条-1440')
    await page.keyboard.up('Tab')
    await page.keyboard.press('Escape')
    await openCard(page)
    await page.locator('.card-pick').selectOption({ label: '衡山路' })
    await page.locator('.card-full summary').click()
    const words = await card(page).innerText()
    for (const wanted of [/衡山路/, /Hengshan Road/, /1995 年/, /1995-04-10/, /可换乘\s*无/, /站台形式\s*岛式/, /开门侧\s*左侧/, /12,430 m/, /站层\s*未知/, /深度\s*未知/, /维基百科：上海轨道交通1号线/]) assert.match(words, wanted)
    await shoot(page, '三站-衡山路详细-1440')
    await page.setViewportSize(SMALL)
    await fits(page)
    await shoot(page, '三站-衡山路详细-1024')
    await page.keyboard.press('Escape')
    await fits(page, 'dialog.pause')
    await shoot(page, '三站-暂停-1024')

    await page.keyboard.press('Escape')
    assert.equal((await pilotCab(page, () => false)).dialog, '徐家汇 → 常熟路')
    await openCard(page)
    assert.equal(await card(page).locator('h1').textContent(), '常熟路', '成绩单打开终点站的卡')
    await fits(page)
    await page.keyboard.press('Escape')
    assert.deepEqual([await card(page).count(), await page.locator('dialog.result').count()], [0, 1])
    assert.ok(await link(page).evaluate((node) => node === document.activeElement))
    await fits(page, 'dialog.result')
    await shoot(page, '三站-成绩单-1024')
    assert.deepEqual(problems, [])
    await context.close()
  })
})

/** 资料条在画面里，不和字幕、按钮、卡片叠着 */
async function fitsStrip(page: Page): Promise<void> {
  const found = await page.evaluate(`(() => {
    const box = (node) => node.getBoundingClientRect(), shown = (node) => node.getClientRects().length > 0, strip = box(document.querySelector('.strip-list')), view = box(document.querySelector('.hud-window'))
    const hits = [...document.querySelectorAll('.strip-key, .hud-caption, .hud-guide, .metro-top, .hud-top, .zoom-strip, .zoom-card, .zoom-tools, .hud-desk button')].filter(shown).filter((node) => { const b = box(node); return b.width > 0 && strip.left < b.right && b.left < strip.right && strip.top < b.bottom && b.top < strip.bottom }).map((node) => node.className)
    return [...hits, ...(strip.left < view.left || strip.right > view.right ? ['出画面'] : [])]
  })()`)
  assert.deepEqual(found, [])
}
