import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { enterAtlas, labelFaults, openHome } from './city.app.ts'
import { begin, enterMetro, pick } from './metro.app.ts'

// 正式页面上的地标名：拉到合适的远近就有，关得掉，站名不受影响，不碰按钮。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city-sights` : null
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
const frames = async (page: Page, count: number) => { for (let i = 0; i < count; i++) await page.clock.fastForward(100) }
const texts = (page: Page, kind: string) => page.locator(`.zoom-label.is-${kind}:visible`).allInnerTexts()
/** 上面那排按钮：够高、不相叠、字装得下、不出画面 */
const toolFaults = (page: Page) => page.evaluate(`(() => {
  const list = [...document.querySelectorAll('.zoom-tool')].filter((n) => n.getClientRects().length > 0).map((n) => ({ n, b: n.getBoundingClientRect() })), out = []
  list.forEach(({ n, b }, i) => {
    if (b.height < 44 || n.scrollWidth > n.clientWidth + 1 || b.left < 0 || b.right > innerWidth + 0.5) out.push(n.textContent)
    for (const { n: m, b: c } of list.slice(i + 1)) if (b.left < c.right - 0.5 && c.left < b.right - 0.5 && b.top < c.bottom - 0.5 && c.top < b.bottom - 0.5) out.push(n.textContent + ' 压着 ' + m.textContent)
  })
  return out
})()`) as Promise<string[]>

for (const size of [{ width: 1920, height: 1080 }, { width: 1024, height: 640 }]) test(`地标名：有得看、关得掉、不挡站名和按钮 ${size.width}`, async () => {
  const { context, page, problems } = await openHome(browser, size)
  await enterAtlas(page)
  await page.locator('.atlas-lines').getByRole('button', { name: '2 号线' }).first().click()
  await frames(page, 2)
  await page.getByRole('button', { name: '陆家嘴', exact: true }).first().click()
  await page.getByRole('button', { name: '看街区', exact: true }).click()
  await frames(page, 30)
  const places = await texts(page, 'place'), stations = await texts(page, 'station')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/陆家嘴-${size.width}.png` })
  assert.ok(places.length >= 2, `只标了 ${places.join('、')}`)
  assert.deepEqual(places.filter((name) => stations.includes(name)), [])
  assert.deepEqual([await labelFaults(page), await toolFaults(page)], [[], []])
  const toggle = page.getByRole('button', { name: '隐藏地标名', exact: true })
  await toggle.click()
  await frames(page, 5)
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await texts(page, 'place'), [])
  assert.deepEqual((await texts(page, 'station')).sort(), stations.sort(), '关掉地标名，站名变了')
  await toggle.click()
  await frames(page, 5)
  assert.deepEqual((await texts(page, 'place')).sort(), places.sort())
  assert.deepEqual(problems, [])
  await context.close()
})

for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 640 }]) test(`按限速开拉到车外：限速牌、镜头按钮和地名互不相挡 ${size.width}`, async () => {
  const { context, page, problems } = await openHome(browser, size)
  await enterMetro(page)
  await pick(page, { line: '1 号线', route: '富锦路 → 莘庄', from: '人民广场', to: '一大会址·黄陂南路' })
  await page.locator('.metro-mode').getByRole('button', { name: '按限速开', exact: true }).click()
  await begin(page)
  await page.getByRole('button', { name: /^看车外/ }).first().click({ timeout: 5000 })
  await frames(page, 30)
  for (const look of ['看街区', '看全城']) {
    await page.getByRole('button', { name: look, exact: true }).click({ timeout: 5000 })
    await frames(page, 30)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/限速牌-${look}-${size.width}.png` })
    assert.ok(await page.locator('.metro-limit').isVisible() && await page.getByRole('button', { name: '隐藏地标名', exact: true }).isVisible())
    const hits = await page.evaluate(`(() => {
      const sign = document.querySelector('.metro-limit').getBoundingClientRect()
      return [...document.querySelectorAll('.zoom-tool, .zoom-label, .zoom-card, .hud-desk.is-outside')].filter((n) => n.getClientRects().length > 0).filter((n) => { const b = n.getBoundingClientRect(); return b.left < sign.right && sign.left < b.right && b.top < sign.bottom && sign.top < b.bottom }).map((n) => n.textContent)
    })()`)
    assert.deepEqual([hits, await labelFaults(page), await toolFaults(page)], [[], [], []], look)
  }
  assert.deepEqual(problems, [])
  await context.close()
})
