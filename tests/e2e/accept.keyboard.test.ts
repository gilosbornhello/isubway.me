import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright'
import { look, pilot, untilCab } from './loop.pilot.ts'
import { frames, look as lookMetro } from './metro.app.ts'
import { arriveInCab, home, useSite } from './metro-rides.app.ts'

// docs/05 的 X13：全程不碰鼠标，设置、开始、暂停、结算、重开、退出，走到哪里都看得见焦点。

const { visit, shoot, origin } = useSite(4208, 'accept-keyboard')

/** 现在的焦点：叫什么，看不看得见框。走过最后一样、还没绕回开头时没有焦点，名字是空的 */
const focused = (page: Page) => page.evaluate<{ name: string; isSeen: boolean }>(`(() => {
  const node = document.activeElement, shown = node.closest('label') ?? node, own = getComputedStyle(node), outer = getComputedStyle(shown), box = node.getBoundingClientRect()
  const has = (style) => (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none'
  return { name: node === document.body ? '' : node.getAttribute('aria-label') || (shown.textContent ?? '').trim(), isSeen: node !== document.body && (has(own) || has(outer)) && box.bottom > 0 && box.top < innerHeight }
})()`)
/** 一直按 Tab 走到这个名字。路过的每一样都要看得见 */
async function tabTo(page: Page, name: RegExp): Promise<void> {
  const passed: string[] = []
  for (let i = 0; i < 60; i++) {
    const now = await focused(page)
    if (name.test(now.name)) { assert.ok(now.isSeen, `${now.name} 的焦点看不见`); return }
    await page.keyboard.press('Tab')
    const next = await focused(page)
    if (next.name) assert.ok(next.isSeen, `${next.name} 的焦点看不见`)
    passed.push(next.name.slice(0, 12))
  }
  assert.fail(`走不到 ${String(name)}：${passed.join(' / ')}`)
}

test('X13：只用键盘走完设置、开始、暂停、两站、结算、重开后段、退出', async () => {
  const { page, end } = await visit('', { size: { width: 1280, height: 800 } })
  await home(page).waitFor()
  await tabTo(page, /^设置/)
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').getByRole('heading', { name: '设置' }).waitFor()
  await tabTo(page, /减少闪烁/)
  await page.keyboard.press('Space')
  await shoot(page, '1-设置')
  await page.keyboard.press('Escape')
  await tabTo(page, /正式司机|体验|规章/)
  for (let i = 0; i < 3 && !await page.getByRole('radio', { name: '体验' }).isChecked(); i++) await page.keyboard.press('ArrowUp')
  assert.ok(await page.getByRole('radio', { name: '体验' }).isChecked())
  await tabTo(page, /^开始驾驶/)
  await shoot(page, '2-开始')
  await page.keyboard.press('Enter')
  await untilCab(page)
  await page.clock.fastForward(100)

  await pilot(page, ({ kmh }) => kmh > 30)
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
  const paused = await focused(page)
  assert.deepEqual([paused.name.startsWith('继续'), paused.isSeen], [true, true], JSON.stringify(paused))
  await shoot(page, '3-暂停')
  await page.keyboard.press('Enter')
  await page.clock.fastForward(100)
  assert.equal((await look(page)).dialog, null)

  const over = await pilot(page, () => false)
  assert.equal(over.dialog, '徐家汇 → 常熟路')
  await tabTo(page, /^重开 衡山路 → 常熟路/)
  await shoot(page, '4-结算')
  await page.keyboard.press('Enter')
  await page.clock.fastForward(100)
  const again = await look(page)
  assert.deepEqual([again.dialog, again.station, again.kmh, again.handle], [null, '停在衡山路', 0, 0])
  await page.keyboard.press('Escape')
  await tabTo(page, /^退出/)
  await page.keyboard.press('Enter')
  await home(page).waitFor()
  assert.equal(await page.locator('canvas').count(), 0)
  await end()
})

test('N12：改键、改大字号、记一条挑错都马上生效；清除本机数据以后都没有了，按键也变回原来的', async () => {
  const { page, end } = await visit('?ride=3', { size: { width: 1280, height: 800 } }), settings = page.locator('dialog.settings')
  const own = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('itrain')).sort())
  await arriveInCab(page)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await settings.getByRole('checkbox', { name: '大字号' }).check()
  assert.equal(await page.locator('html').getAttribute('data-large-text'), 'true')
  await settings.locator('.settings-key', { hasText: /^R$/ }).click()
  await page.keyboard.press('KeyZ')
  await shoot(page, 'N12-改好')
  await settings.getByRole('button', { name: '完成' }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await frames(page, 3)
  assert.match((await lookMetro(page)).message, /按 Z 关门/)
  await page.keyboard.press('KeyM')
  await page.getByRole('textbox').fill('这里的牌子好像不对')
  await page.getByRole('button', { name: '记下来' }).click()
  await page.getByRole('button', { name: '返回首页' }).click()
  await home(page).waitFor()
  await page.getByRole('button', { name: '挑错记录 1 条' }).waitFor()
  assert.ok((await own()).length >= 2, (await own()).join())
  await shoot(page, 'N12-清除前')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await settings.getByRole('button', { name: '清除本机数据' }).click()
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '确定全部删掉' }).click()])
  await home(page).waitFor()
  assert.deepEqual(await own(), [])
  assert.equal(await page.locator('html').getAttribute('data-large-text') === 'true', false, '字号没有变回来')
  assert.equal(await page.getByRole('button', { name: /^挑错记录/ }).count(), 0)
  await shoot(page, 'N12-清除后')
  await page.goto(`${origin}/?ride=3`)
  await arriveInCab(page)
  assert.match((await lookMetro(page)).message, /按 R 关门/)
  await end()
})
