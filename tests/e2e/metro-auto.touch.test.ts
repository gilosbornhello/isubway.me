import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { begin, enterMetro, look, pick } from './metro.app.ts'
import { setPad, settle, useTouchSite } from './touch.app.ts'

// 照平时的方式开，用手指和手柄控制器：选开法、按主按钮、接手、交还。另拍 1024×640 的三种驾驶室。

const { visit } = useTouchSite(4189, 'auto')
const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/SH14/shots` : null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const words = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''
async function until(page: Page, isDone: () => Promise<boolean>, most = 700): Promise<void> {
  for (let i = 0; i < most; i++) { if (await isDone()) return; await page.clock.fastForward(200) }
  assert.fail(`一直没有等到：${JSON.stringify(await look(page))}`)
}
const asks = (page: Page, name: string) => until(page, async () => await page.locator('.metro-pilot-main:visible', { hasText: name }).count() > 0)
const isOn = (page: Page) => page.locator('.metro-pilot.is-on').count()
/** 小台整块在驾驶窗里，按钮够手指点，不压别的 */
const FAULTS = `(() => {
  const a = document.querySelector('.metro-pilot').getBoundingClientRect(), box = document.querySelector('.hud-window').getBoundingClientRect()
  return [...(a.width === 0 ? ['没有小台'] : []), ...(a.left < box.left || a.right > box.right || a.top < box.top || a.bottom > box.bottom ? ['出了驾驶窗'] : []),
    ...[...document.querySelectorAll('.metro-pilot button')].filter((node) => node.getClientRects().length > 0 && node.getBoundingClientRect().height < 43.5).map((node) => '太矮 ' + node.textContent),
    ...[...document.querySelectorAll('.metro-limit, .strip-key, .hud-caption, .zoom-rail, .zoom-tool, .touch-key, .touch-lever, .hud-key')].filter((node) => {
      const b = node.getBoundingClientRect()
      return b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    }).map((node) => '压着 ' + node.className)]
})()`

describe('照平时的方式开：触屏和手柄控制器', { concurrency: 3 }, () => {
  for (const [name, size] of [['手机横屏', { width: 844, height: 390 }], ['1024', { width: 1024, height: 640 }]] as const) {
    test(`触屏 ${name}：点选照平时、点主按钮、拉杆接手、点交还`, async () => {
      const { page, finger, end } = await visit('', { size })
      await enterMetro(page)
      await pick(page, { line: '3 号线' })
      await settle(page)
      await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).tap()
      assert.equal(await words(page, '.metro-way-picks:not(.metro-way-trains) [aria-pressed="true"]'), '照平时的方式开')
      await shoot(page, `触屏-选线-${name}`)
      await begin(page)
      await settle(page)
      for (const press of ['关门', '确认', '发车']) {
        await asks(page, press)
        assert.equal(await words(page, '.metro-pilot-main'), press, '触屏上不写键名')
        if (press === '关门') { await shoot(page, `触屏-主按钮-${name}`); assert.deepEqual(await page.evaluate(FAULTS), []) }
        await finger.tap('.metro-pilot-main')
      }
      await until(page, async () => (await look(page)).kmh > 40)
      assert.equal(await isOn(page), 1)
      assert.ok(!(await look(page)).message.includes('最快'))
      assert.deepEqual(await page.evaluate(FAULTS), [])
      await shoot(page, `触屏-自动-${name}`)
      const { handle } = await look(page)
      await finger.pull(handle, -20)
      await finger.to()
      await page.clock.fastForward(200)
      assert.deepEqual([await isOn(page), (await look(page)).handle], [0, -20])
      assert.deepEqual(await page.evaluate(FAULTS), [])
      await shoot(page, `触屏-接手-${name}`)
      await finger.tap('.metro-pilot-toggle')
      await page.clock.fastForward(200)
      assert.equal(await isOn(page), 1)
      await finger.tap('.metro-pilot-toggle')
      await page.clock.fastForward(200)
      assert.equal(await isOn(page), 0)
      await end()
    })
  }

  test('手柄控制器：十字键选照平时，A 是主按钮不是回零；扳机接手，Back 交还和接手', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1024, height: 640 } }), tap = async (button: number) => {
      await setPad(page, { [button]: 1 })
      await page.clock.fastForward(40)
      await setPad(page, {})
      await page.clock.fastForward(40)
    }, focused = () => page.evaluate(() => document.activeElement?.textContent ?? '')
    const walkTo = async (name: string) => { for (let i = 0; i < 80 && !(await focused()).startsWith(name); i++) await tap(13); assert.ok((await focused()).startsWith(name), name) }
    await enterMetro(page)
    await pick(page, { line: '3 号线' })
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    await setPad(page, {})
    await page.clock.fastForward(40)
    await walkTo('照平时的方式开')
    await tap(0)
    assert.equal(await words(page, '.metro-way-picks:not(.metro-way-trains) [aria-pressed="true"]'), '照平时的方式开')
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    await tap(13)
    assert.equal(await focused(), '照平时的方式开', '手动的两种按不了，焦点不能卡住')
    await walkTo('开这趟车')
    await tap(0)
    await page.waitForTimeout(60)
    for (let i = 0; i < 25; i++) await page.clock.fastForward(100)
    for (const press of ['关门', '确认', '发车']) {
      await asks(page, press)
      assert.equal(await words(page, '.metro-pilot-main'), `${press}手柄 A`)
      await tap(0)
    }
    await until(page, async () => (await look(page)).kmh > 40)
    await tap(0)
    assert.equal(await isOn(page), 1, '没有要按的时候，A 也不会变成接手')
    await shoot(page, '手柄-自动')
    await setPad(page, { 6: 1 })
    await page.clock.fastForward(200)
    await setPad(page, {})
    await page.clock.fastForward(40)
    assert.equal(await isOn(page), 0)
    await tap(8)
    assert.equal(await isOn(page), 1)
    await tap(8)
    assert.equal(await isOn(page), 0)
    await tap(0)
    await page.clock.fastForward(200)
    assert.equal((await look(page)).handle, 0, '自己开的时候 A 还是回零')
    await end()
  })

  test('回车和 T 改作别的用时归那个用处，小台不再写它', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1024, height: 640 }, settings: { bindings: { ...DEFAULT_BINDINGS, view: ['KeyT'] } } })
    await enterMetro(page)
    await pick(page, { line: '10 号线' })
    await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).click()
    await begin(page)
    await until(page, async () => (await look(page)).kmh > 20)
    assert.equal(await words(page, '.metro-pilot-toggle'), '接手')
    await page.keyboard.press('KeyT')
    await page.clock.fastForward(200)
    assert.equal(await isOn(page), 1)
    await end()
  })

  test('1024×640 自动运行：1、15 号线和浦江线；系统在开时不说最快，接手后又说', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1024, height: 640 } })
    await enterMetro(page)
    for (const line of ['1 号线', '15 号线', '浦江线']) {
      await pick(page, { line })
      await page.locator('.metro-way').getByRole('button', { name: '手动驾驶' }).click()
      await page.locator('.metro-mode').getByRole('button', { name: '按限速开' }).click()
      await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).click()
      await begin(page)
      const seen: string[] = []
      await until(page, async () => {
        const main = page.locator('.metro-pilot-main:visible')
        if (await main.count()) await main.click()
        const now = await look(page)
        seen.push(now.message)
        return now.kmh > 40
      })
      assert.deepEqual(seen.filter((own) => /最快|提前|松开|按住/.test(own)), [], line)
      assert.deepEqual(await page.evaluate(FAULTS), [], line)
      await shoot(page, `小屏自动-${line}`)
      await page.locator('.metro-pilot-toggle').click()
      await page.clock.fastForward(200)
      assert.deepEqual(await page.evaluate(FAULTS), [], `${line} 接手后`)
      await until(page, async () => (await look(page)).message !== '' && !(await look(page)).message.includes('接手'), 40)
      assert.ok(!(await look(page)).message.includes('列车自己'))
      await shoot(page, `小屏接手-${line}`)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: /^选线/ }).first().click()
      await page.clock.fastForward(200)
    }
    await end()
  })
})
