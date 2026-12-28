import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, pick } from './metro.app.ts'
import { zoomOf } from './metro-rides.app.ts'
import { beginTrip, driveOn, enterRide, read, setPad, settle, useTouchSite, type Driver, type Fingers } from './touch.app.ts'

const { visit, shoot } = useTouchSite(4187, 'touch')

const byFinger = (page: Page, finger: Fingers): Driver => ({
  async frame({ handle }, percent, ms) {
    if (handle !== percent) { await finger.pull(handle, percent); await finger.to() }
    await page.clock.fastForward(ms)
  },
  door: (kind) => finger.tap(kind === 'open' ? '.touch-openLeft' : '.touch-close'),
  async creep() {
    const box = await page.locator('.touch-creep').boundingBox() ?? assert.fail('没有慢速前行')
    await finger.to([box.x + 20, box.y + 20])
    for (let i = 0; i < 30; i++) await page.clock.fastForward(100)
    await finger.to()
  },
})
const byPad = (page: Page): Driver => {
  const tap = async (button: number, frames = 1) => {
    await setPad(page, { [button]: 1 })
    for (let i = 0; i < frames; i++) await page.clock.fastForward(100)
    await setPad(page, {})
    await page.clock.fastForward(20)
  }
  return {
    async frame({ handle }, percent, ms) {
      const error = percent - handle, depth = 0.08 + 0.92 * Math.min(1, Math.abs(error) / (ms * 0.06))
      await setPad(page, Math.abs(error) < 1 ? {} : { [error > 0 ? 7 : 6]: depth })
      await page.clock.fastForward(ms)
    },
    door: (kind) => tap(kind === 'open' ? 14 : 13), creep: () => tap(3, 30),
  }
}
/** 看得见的按钮都够大、不出屏幕、不压驾驶窗里的台面 */
const FAULTS = `[...document.querySelectorAll('.hud button, .touch-lever')].filter((node) => node.getClientRects().length > 0).flatMap((node) => {
  const a = node.getBoundingClientRect(), name = node.textContent
  return [...(a.width < 43.5 || a.height < 43.5 ? ['太小 ' + name + ' ' + a.width + '×' + a.height] : []), ...(a.left < 0 || a.top < 0 || a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5 ? ['出屏幕 ' + name] : [])]
})`

/** 车外那排镜头按钮不压车速小窗和字幕 */
const TOOL_FAULTS = `[...document.querySelectorAll('.zoom-tool')].flatMap((tool) => [...document.querySelectorAll('.zoom-card, .hud-caption, .zoom-rail')].filter((node) => {
  const a = tool.getBoundingClientRect(), b = node.getBoundingClientRect()
  return a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}).map((node) => tool.textContent + ' 压着 ' + node.className))`
/** 资料条打开后在驾驶窗里，不压按钮、限速牌、字幕和远近滑杆 */
const STRIP_FAULTS = `(() => {
  const a = document.querySelector('.strip-list').getBoundingClientRect(), box = document.querySelector('.hud-window').getBoundingClientRect()
  return [...(a.width === 0 ? ['没打开'] : []), ...(a.left < box.left || a.right > box.right || a.bottom > box.bottom ? ['出了驾驶窗'] : []),
    ...[...document.querySelectorAll('.strip-key, .metro-limit, .hud-caption, .zoom-card, .touch-key, .touch-lever, .hud-key')].filter((node) => {
      const b = node.getBoundingClientRect()
      return b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    }).map((node) => '压着 ' + node.className)]
})()`
/** 限速牌整块看得见，不压触屏两栏、字幕、远近滑杆和台面按钮 */
const SIGN_FAULTS = `(() => {
  const sign = document.querySelector('.metro-limit'), a = sign?.getBoundingClientRect()
  if (!a || a.width === 0) return ['没有限速牌']
  const box = document.querySelector('.hud-window').getBoundingClientRect(), out = a.left < box.left || a.right > box.right || a.top < box.top || a.bottom > box.bottom ? ['出了驾驶窗'] : []
  return [...out, ...[...document.querySelectorAll('.touch-key, .touch-lever, .hud-caption, .zoom-card, .zoom-rail, .hud-key, .strip-key, .zoom-tool')].filter((node) => {
    const b = node.getBoundingClientRect()
    return b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  }).map((node) => '压着 ' + node.className)]
})()`
const LIMIT_TRIP = { line: '3 号线', route: '江杨北路 → 上海南站', from: '江杨北路', to: '铁力路' }

describe('触屏和手柄控制器', { concurrency: 3 }, () => {
  test('手指开完三站全程，直到结算', async () => {
    const { page, finger, end } = await visit('', { settings: { difficulty: 'easy' } })
    await beginTrip(page)
    assert.equal((await read(page)).message, '点「关门」关门。')
    assert.deepEqual(await page.evaluate(FAULTS), [])
    await shoot(page, '三站-手机横屏')
    const over = await driveOn(page, byFinger(page, finger), 58)
    assert.equal(over.dialog, '徐家汇 → 常熟路')
    await shoot(page, '三站-结算')
    await end()
  })

  test('手指开完 3 号线短程；双指从驾驶室缩到城市再回来', async () => {
    const { page, finger, end } = await visit('?ride=3')
    await enterRide(page)
    assert.deepEqual(await page.evaluate(FAULTS), [])
    await shoot(page, '3号线-手机横屏')
    for (let i = 0; i < 5; i++) {
      await finger.to([300, 200], [560, 200])
      await finger.to([400, 200], [440, 200])
      await finger.to()
      await page.clock.fastForward(200)
    }
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.ok(await zoomOf(page) > 90, `${await zoomOf(page)}`)
    await shoot(page, '3号线-缩到全城')
    assert.deepEqual(await page.evaluate(FAULTS), [])
    for (let i = 0; i < 6; i++) {
      await finger.to([400, 200], [440, 200])
      await finger.to([250, 200], [590, 200])
      await finger.to()
      await page.clock.fastForward(200)
    }
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.equal(await zoomOf(page), 0)
    assert.equal((await driveOn(page, byFinger(page, finger), 70)).dialog, '大柏树到了')
    await end()
  })

  test('一手拉杆一手按钮：拉着牵引时按别的不会松；松手停在原位；紧急制动要按住', async () => {
    const { page, finger, end } = await visit('', { settings: { difficulty: 'easy' }, size: { width: 1180, height: 820 } })
    await beginTrip(page)
    await finger.tap('.touch-close')
    for (let i = 0; i < 70; i++) await page.clock.fastForward(100)
    await finger.pull(0, 60)
    await page.clock.fastForward(100)
    const lever = await page.locator('.touch-lever').boundingBox() ?? assert.fail(), horn = await page.locator('.touch-horn').boundingBox() ?? assert.fail()
    assert.equal((await read(page)).handle, 60)
    const held = [lever.x + 12, lever.y + 30] as const
    await finger.to(held, [horn.x + 10, horn.y + 10])
    assert.ok(await page.locator('.touch-horn.is-down').count() || (await page.clock.fastForward(100), await page.locator('.touch-horn.is-down').count()))
    await finger.to()
    for (let i = 0; i < 40; i++) await page.clock.fastForward(100)
    const moving = await read(page)
    assert.ok(moving.kmh > 5 && moving.handle > 0, JSON.stringify(moving))
    await shoot(page, '三站-平板')
    assert.deepEqual(await page.evaluate(FAULTS), [])
    await finger.tap('.touch-emergency')
    for (let i = 0; i < 3; i++) await page.clock.fastForward(100)
    assert.doesNotMatch((await read(page)).message, /紧急制动/)
    const red = await page.locator('.touch-emergency').boundingBox() ?? assert.fail()
    await finger.to([red.x + 40, red.y + 40])
    for (let i = 0; i < 5; i++) await page.clock.fastForward(100)
    await finger.to()
    assert.match((await read(page)).message, /^紧急制动/)
    await end()
  })

  test('竖过来就停下，请横过来；能进设置；横回去停在暂停页，点继续才走', async () => {
    const { page, end } = await visit('', { settings: { difficulty: 'easy' } })
    await beginTrip(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await settle(page)
    assert.equal(await page.getByRole('heading', { name: '请横过来' }).isVisible(), true)
    await shoot(page, '竖屏')
    await page.locator('.touch-turn').getByRole('button', { name: '设置' }).click()
    await page.locator('dialog.settings').waitFor()
    await shoot(page, '竖屏-设置')
    await page.getByRole('button', { name: '完成' }).click()
    await settle(page)
    assert.equal(await page.locator('dialog[open]').last().locator('h1').textContent(), '请横过来')
    await page.setViewportSize({ width: 844, height: 390 })
    await settle(page)
    assert.deepEqual(await page.locator('dialog[open] h1').allTextContents(), ['已暂停'])
    await page.getByRole('button', { name: '继续' }).click()
    await settle(page)
    assert.equal((await read(page)).dialog, null)
    await end()
  })

  test('手柄控制器开完三站全程', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1280, height: 720 }, settings: { difficulty: 'easy' } })
    await beginTrip(page)
    await setPad(page, {})
    await page.clock.fastForward(20)
    assert.equal((await driveOn(page, byPad(page), 58)).dialog, '徐家汇 → 常熟路')
    await end()
  })

  test('手柄控制器开完 11 号线短程；提示写手柄上的键', async () => {
    const { page, end } = await visit('?ride=11', { touch: false, size: { width: 1280, height: 720 } })
    await enterRide(page)
    await setPad(page, {})
    await page.clock.fastForward(20)
    await setPad(page, { 11: 1 })
    await page.clock.fastForward(20)
    await setPad(page, {})
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.ok(await zoomOf(page) > 0)
    await setPad(page, { 11: 1 })
    await page.clock.fastForward(20)
    await setPad(page, {})
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.equal((await read(page)).message, '按十字键下关门。')
    await shoot(page, '11号线-手柄')
    assert.match((await driveOn(page, byPad(page), 70)).dialog ?? '', /到了$/)
    await end()
  })

  test('断开就暂停并回零，说明原因；接好后用十字键选、A 继续；压着的扳机不算', async () => {
    for (const query of ['', '?ride=3']) {
      const { page, end } = await visit(query, { touch: false, size: { width: 1280, height: 720 }, settings: { difficulty: 'easy' } })
      await (query ? enterRide(page) : beginTrip(page))
      await setPad(page, {})
      await page.clock.fastForward(20)
      await setPad(page, { 7: 1 })
      for (let i = 0; i < 10; i++) await page.clock.fastForward(100)
      assert.ok((await read(page)).handle > 20)
      await setPad(page, null)
      for (let i = 0; i < 3; i++) await page.clock.fastForward(100)
      assert.equal((await read(page)).dialog, '已暂停')
      assert.match(await page.locator('.pause').innerText(), /手柄控制器断开了/)
      await shoot(page, query ? '断开-全网' : '断开-三站')
      await setPad(page, { 7: 1 })
      await page.clock.fastForward(100)
      await page.clock.fastForward(100)
      await setPad(page, { 7: 1, 0: 1 }) // 焦点在「继续」上
      await page.clock.fastForward(100)
      for (let i = 0; i < 5; i++) await page.clock.fastForward(100)
      const now = await read(page)
      assert.deepEqual([now.dialog, now.handle], [null, 0])
      await end()
    }
  })

  for (const [name, size] of [['手机横屏', { width: 844, height: 390 }], ['1024', { width: 1024, height: 640 }]] as const) {
    test(`触屏 ${name}：选按限速开，限速牌不挡触屏按钮；开完有成绩`, async () => {
      const { page, finger, end } = await visit('', { size })
      await enterMetro(page)
      await pick(page, LIMIT_TRIP)
      await settle(page)
      await shoot(page, `限速-选车-${name}`)
      await page.locator('.metro-mode').getByRole('button', { name: '按限速开' }).tap()
      assert.equal(await page.locator('.metro-mode [aria-pressed="true"]').textContent(), '按限速开')
      assert.ok((await page.locator('.atlas-stops').boundingBox() ?? assert.fail()).height >= 88, '车站列表至少看得到两行')
      assert.ok(await page.evaluate(() => (document.querySelector('.atlas-stops')?.getBoundingClientRect().bottom ?? Infinity) <= (document.querySelector('.metro-go')?.getBoundingClientRect().top ?? 0)), '选开法的一栏压着车站')
      await begin(page)
      await settle(page)
      assert.deepEqual([await page.evaluate(FAULTS), await page.evaluate(SIGN_FAULTS)], [[], []])
      await shoot(page, `限速-驾驶-${name}`)
      await finger.tap('.strip-key')
      await settle(page)
      await shoot(page, `资料条-${name}`)
      assert.deepEqual(await page.evaluate(STRIP_FAULTS), [])
      await finger.tap('.strip-key')
      await settle(page)
      assert.equal(await page.locator('.strip-list').isVisible(), false)
      await page.getByRole('button', { name: /^看车外/ }).tap()
      for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
      await shoot(page, `车外-${name}`)
      assert.deepEqual([await page.evaluate(FAULTS), await page.evaluate(SIGN_FAULTS), await page.evaluate(TOOL_FAULTS)], [[], [], []])
      await finger.tap('.sight-names')
      assert.equal(await page.locator('.sight-names:visible').getAttribute('aria-pressed'), 'true')
      await page.locator('.zoom-tool.is-main:visible').tap()
      for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
      assert.equal(await zoomOf(page), 0)
      assert.equal((await driveOn(page, byFinger(page, finger), 60)).dialog, '铁力路到了')
      await page.locator('.metro-over .result-items').waitFor()
      await shoot(page, `限速-到站-${name}`)
      await end()
    })
  }

  test('手柄控制器：选线页用十字键选按限速开，再走到开车；开完有成绩', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1024, height: 640 } }), tap = async (button: number) => {
      await setPad(page, { [button]: 1 })
      await page.clock.fastForward(20)
      await setPad(page, {})
      await page.clock.fastForward(20)
    }, focused = () => page.evaluate(() => document.activeElement?.textContent ?? '')
    await enterMetro(page)
    await pick(page, LIMIT_TRIP)
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    await setPad(page, {})
    await page.clock.fastForward(20)
    await tap(13)
    assert.equal(await focused(), '轻松开')
    await tap(13)
    await tap(0)
    assert.equal(await page.locator('.metro-mode [aria-pressed="true"]').textContent(), '按限速开')
    await shoot(page, '限速-选车-手柄')
    for (let i = 0; i < 4 && !(await focused()).startsWith('开这趟车'); i++) await tap(12)
    assert.match(await focused(), /^开这趟车/)
    await tap(0)
    await page.waitForTimeout(60)
    for (let i = 0; i < 25; i++) await page.clock.fastForward(100)
    assert.deepEqual(await page.evaluate(SIGN_FAULTS), [])
    await shoot(page, '限速-驾驶-手柄')
    await tap(12)
    assert.equal(await page.locator('.strip-list').isVisible(), true, '十字键上看资料条')
    await tap(12)
    await tap(11)
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    await tap(12)
    assert.equal(await page.locator('.sight-names:visible').getAttribute('aria-pressed'), 'true')
    await tap(11)
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.equal((await driveOn(page, byPad(page), 60)).dialog, '铁力路到了')
    await page.locator('.metro-over .result-items').waitFor()
    await end()
  })

  test('手柄控制器：首页到漫游页，关地标名，点进驾驶室开这条线，直接坐进去', async () => {
    const { page, end } = await visit('', { touch: false, size: { width: 1024, height: 640 } }), focused = () => page.evaluate(() => document.activeElement?.className ?? '')
    const tap = async (button: number) => { for (const held of [{ [button]: 1 }, {}]) { await setPad(page, held); await page.clock.fastForward(40) } }
    const reach = async (name: string, button = 13) => { for (let i = 0; i < 90 && !(await focused()).split(' ').includes(name); i++) await tap(button); assert.ok((await focused()).includes(name), `走不到 ${name}`) }
    const wait = async (selector: string) => { for (let i = 0; i < 600 && !await page.locator(selector).count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) } await settle(page) }
    await setPad(page, {})
    await page.clock.fastForward(40)
    await reach('start-atlas', 12)
    await tap(0)
    await wait('.atlas canvas')
    await tap(13)
    assert.ok((await focused()).includes('atlas-metro'))
    await reach('sight-names', 12)
    await tap(0)
    assert.equal(await page.locator('.sight-names').getAttribute('aria-pressed'), 'true')
    await reach('atlas-metro')
    await tap(0)
    await wait('.metro canvas')
    assert.equal(await page.locator('.metro-panel').isVisible(), false, '不停在选线页')
    assert.equal(await page.locator('.metro-next').textContent(), '汶水路', '首页 1 号线那一格的同一趟车')
    await end()
  })

  for (const [name, size] of [['手机横屏', { width: 844, height: 390 }], ['1024', { width: 1024, height: 640 }]] as const) {
    test(`触屏 ${name}：首页的设置和资料来源不挤；漫游页点得到隐藏地标名和进驾驶室开这条线`, async () => {
      const { page, end } = await visit('', { size })
      const boxes = await page.locator('.start-foot .menu-link').evaluateAll((nodes) => nodes.map((node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { left, top, right, bottom } }))
      assert.equal(boxes.length, 2)
      const [a, b] = boxes
      assert.ok(a && b && a.right + 8 <= b.left && [a, b].every(({ left, top, right, bottom }) => left >= 0 && right <= size.width && bottom - top >= 43.5), JSON.stringify(boxes))
      await shoot(page, `首页-上-${name}`)
      await page.locator('.start-foot').scrollIntoViewIfNeeded()
      await shoot(page, `首页-下-${name}`)
      await page.locator('.start-atlas').tap()
      for (let i = 0; i < 600 && !await page.locator('.atlas canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
      await settle(page)
      await shoot(page, `漫游-${name}`)
      await page.locator('.sight-names').tap()
      assert.equal(await page.locator('.sight-names').getAttribute('aria-pressed'), 'true')
      await page.locator('.atlas-metro').tap()
      for (let i = 0; i < 600 && !await page.locator('.metro canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
      assert.equal(await page.locator('.metro-panel').isVisible(), false, '不停在选线页')
      assert.equal(await page.locator('.metro-next').textContent(), '汶水路', '首页 1 号线那一格的同一趟车')
      await end()
    })
  }
})
