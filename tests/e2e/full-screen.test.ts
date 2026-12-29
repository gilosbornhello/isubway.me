import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { arriveInCab } from './metro-rides.app.ts'
import { beginTrip, enterRide, read, settle, useTouchSite } from './touch.app.ts'

// 手指玩时画面铺满屏幕；点开始顺手进全屏，不给也照常玩，玩家退出后不再强拉。真机的刘海、地址栏和 iPhone 主屏幕这里测不到。

const { visit, shoot } = useTouchSite(4189, 'full-screen')
const PHONES = [[667, 331], [734, 340], [844, 390], [932, 430], [1024, 698], [1180, 746], [1366, 954]] as const
const fit = (page: Page) => page.evaluate(() => {
  const box = document.querySelector('canvas')?.getBoundingClientRect()
  return { canvas: box && [box.x, box.y, box.width, box.height].map(Math.round), view: [0, 0, innerWidth, innerHeight] }
})
const isFull = (page: Page) => page.evaluate(() => document.fullscreenElement === document.documentElement)
const waitFull = (page: Page, isOn: boolean) => page.waitForFunction((want) => (document.fullscreenElement !== null) === want, isOn, { polling: 50 })
const run = async (page: Page, frames: number) => { for (let i = 0; i < frames; i++) await page.clock.fastForward(100) }
async function beginRoam(page: Page): Promise<void> {
  await page.locator('.start-atlas').tap()
  for (let i = 0; i < 1000 && !await page.locator('.atlas canvas').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
  await settle(page)
}
/** 数请求了几次；refuse 时像浏览器那样拒绝 */
const count = (page: Page, refuse: boolean) => page.addInitScript({ content: `(() => {
  const own = Element.prototype.requestFullscreen; window.asked = 0
  Element.prototype.requestFullscreen = function (options) { window.asked++; return ${refuse} ? Promise.reject(new TypeError('refused')) : own.call(this, options) }
})()` })
const asked = (page: Page) => page.evaluate('window.asked')
const reload = async (page: Page, query = '') => { await page.goto(new URL(`/${query}`, page.url()).href) }
const dialogs = (page: Page) => page.locator('dialog[open]').count()
const unsupported = (page: Page) => page.addInitScript({ content: `Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); Object.defineProperty(Document.prototype, 'webkitFullscreenEnabled', { get: () => false })` })

// 直达选线页没有点过首页的「全网驾驶」。画布铺满不能证明发车键申请过浏览器全屏。
const network = '?ride=network'
async function depart(page: Page, timed: boolean, touch = true): Promise<void> {
  const button = page.locator(timed ? '.duty-begin' : '.metro-begin')
  if (touch) await button.tap()
  else await button.click()
  await page.locator('.metro.is-driving').waitFor()
  await settle(page)
  const station = page.locator('.metro-next')
  for (let i = 0; i < 100 && !await station.textContent(); i++) await run(page, 1)
  assert.ok(await station.textContent())
  assert.equal(await page.locator('.duty-strip').isVisible(), timed)
  assert.equal(await dialogs(page), 0)
  if (touch) {
    const { canvas, view } = await fit(page)
    assert.deepEqual(canvas, view)
  }
}

describe('全网发车的全屏请求', () => {
  for (const [width, height] of [[740, 360], [844, 390], [1024, 698]]) {
    for (const home of [false, true]) for (const timed of [true, false]) {
      test(`${width}×${height} ${home ? '首页进入' : '直达选线'} · ${timed ? '按时刻表开' : '开这趟车'}只请求一次`, async () => {
        const { page, end } = await visit('', { size: { width, height } })
        try {
          await count(page, false)
          await reload(page, home ? '' : network)
          if (home) {
            await page.locator('.start-metro').tap()
            await waitFull(page, true)
          }
          await arriveInCab(page)
          assert.deepEqual([await asked(page), await isFull(page)], [home ? 1 : 0, home])
          await depart(page, timed)
          assert.equal(await asked(page), 1)
          await waitFull(page, true)
          assert.equal(await isFull(page), true)
          await shoot(page, `发车-${width}-${home ? '首页' : '直达'}-${timed ? '计时' : '普通'}`)
        } finally { await end() }
      })
    }
  }

  test('退出全屏后回选线和重载再按时刻表开都不强拉，仍能手动进入', async () => {
    const { page, end } = await visit()
    try {
      await count(page, false)
      await reload(page, network)
      await arriveInCab(page)
      await depart(page, false)
      await waitFull(page, true)
      const key = page.locator('.hud-guide .key-full')
      await key.tap()
      await waitFull(page, false)
      await settle(page)
      await page.locator('.key-pause').tap()
      await page.getByRole('dialog').getByRole('button', { name: '选线', exact: true }).tap()
      await depart(page, true)
      assert.deepEqual([await asked(page), await isFull(page)], [1, false])
      await reload(page, network)
      await arriveInCab(page)
      await depart(page, true)
      assert.deepEqual([await asked(page), await isFull(page)], [0, false])
      await key.tap()
      await waitFull(page, true)
      assert.equal(await asked(page), 1)
    } finally { await end() }
  })

  for (const mode of ['电脑', '浏览器拒绝', '不支持全屏']) test(`按时刻表开 · ${mode}也能发车`, async () => {
    const touch = mode !== '电脑'
    const { page, end } = await visit('', { touch, size: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } })
    try {
      await count(page, mode === '浏览器拒绝')
      if (mode === '不支持全屏') await unsupported(page)
      await reload(page, network)
      await arriveInCab(page)
      await depart(page, true, touch)
      assert.deepEqual([await asked(page), await isFull(page)], [mode === '浏览器拒绝' ? 1 : 0, false])
      const key = page.locator('.hud-guide .key-full')
      if (mode === '不支持全屏') {
        assert.equal(await key.count(), 0)
        await page.locator('.key-pause').tap()
        const hint = page.locator('dialog.pause .full-hint')
        await hint.scrollIntoViewIfNeeded()
        assert.match(await hint.innerText(), /加到主屏幕/)
      } else assert.equal(await key.innerText(), '全屏')
    } finally { await end() }
  })
})

describe('手机、平板横过来全屏玩', { concurrency: 3 }, () => {
  test('画布等于视口：三站、全网、漫游，七种大小；转屏和变高后一秒内跟上', async () => {
    for (const enter of [beginTrip, enterRide, beginRoam]) {
      const { page, end } = await visit(enter === enterRide ? '?ride=3' : '')
      await enter(page)
      for (const [width, height] of [...PHONES, [844, 340], [844, 390]] as const) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(100)
        await run(page, 5)
        const { canvas, view } = await fit(page)
        assert.deepEqual(canvas, view, `${width}×${height}`)
      }
      await end()
    }
  })

  test('点开始就进全屏，车照开；自己退出后，再点开始不再拉；按钮还能再进', async () => {
    const { page, end } = await visit('', { settings: { difficulty: 'easy' } })
    await count(page, false)
    await reload(page)
    await page.locator('.start-begin').tap()
    await waitFull(page, true)
    assert.equal(await isFull(page), true)
    await page.locator('.touch-lever').waitFor()
    await settle(page)
    const key = page.locator('.hud-guide .key-full')
    assert.equal(await key.textContent(), '退出全屏')
    await shoot(page, '全屏')
    await key.tap()
    await waitFull(page, false)
    await run(page, 15)
    assert.deepEqual([await dialogs(page), await key.textContent()], [0, '全屏'])
    await reload(page)
    await page.locator('.start-begin').tap()
    await page.locator('.touch-lever').waitFor()
    await settle(page)
    assert.deepEqual([await isFull(page), await asked(page)], [false, 0])
    await key.tap()
    await waitFull(page, true)
    await end()
  })

  test('浏览器不给全屏：不弹错误，照常开车', async () => {
    const { page, end } = await visit()
    await count(page, true)
    await reload(page)
    await beginTrip(page)
    assert.deepEqual([await asked(page), await isFull(page), await dialogs(page)], [1, false, 0])
    assert.equal((await read(page)).message, '点「关门」关门。')
    await end()
  })

  test('不支持全屏的手机：首页和暂停页有一句怎么办，关掉不再出现；没有全屏按钮', async () => {
    const { page, end } = await visit()
    await unsupported(page)
    await reload(page)
    const hint = page.locator('.full-hint')
    assert.match(await hint.textContent() ?? '', /^在 Safari 点分享，加到主屏幕，就能全屏玩/)
    await shoot(page, '首页提示')
    await beginTrip(page)
    assert.equal(await page.locator('.key-full').count(), 0)
    await page.locator('.key-pause').tap()
    await settle(page)
    await hint.scrollIntoViewIfNeeded()
    assert.equal(await hint.isVisible(), true)
    await shoot(page, '暂停提示')
    await hint.getByRole('button').tap()
    assert.equal(await hint.count(), 0)
    await reload(page)
    await page.locator('.start-begin').waitFor()
    assert.equal(await hint.count(), 0)
    await end()
  })

  test('全网开着时进出全屏：不暂停、不紧急制动，窗口晃一下失焦也不算；真离开了才停', async () => {
    const { page, end } = await visit('?ride=3')
    await enterRide(page)
    await page.locator('.touch-close').tap()
    await run(page, 60)
    await page.keyboard.down('w')
    await run(page, 40)
    await page.keyboard.up('w')
    for (const isOn of [true, false, true]) {
      await page.locator('.hud-guide .key-full').tap()
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await waitFull(page, isOn)
      const before = await read(page)
      await run(page, 15)
      const after = await read(page)
      assert.deepEqual([after.dialog, after.message.startsWith('紧急制动'), after.kmh > before.kmh], [null, false, true], JSON.stringify([before, after]))
    }
    await run(page, 15)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await settle(page)
    assert.equal((await read(page)).dialog, '已暂停')
    await end()
  })

  test('暂停页里进出全屏，弹窗一直在最上面；全屏时竖过来，提示也看得见', async () => {
    const { page, end } = await visit('?ride=3')
    await enterRide(page)
    const isOnTop = (selector: string) => page.locator(selector).evaluate((node) => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 8)) })
    await page.locator('.key-pause').tap()
    await settle(page)
    for (const isOn of [true, false, true]) {
      await page.locator('dialog.pause .key-full').tap()
      await waitFull(page, isOn)
      await run(page, 3)
      assert.equal(await isOnTop('dialog.pause'), true, `${isOn}`)
      await shoot(page, `暂停-${isOn ? '全屏' : '退出'}`)
    }
    await page.getByRole('button', { name: '继续', exact: true }).tap()
    await page.setViewportSize({ width: 390, height: 844 })
    await settle(page)
    assert.equal(await isOnTop('dialog.touch-turn'), true)
    await end()
  })

  test('带刘海的手机首页：背景画铺到屏幕两边，标题、按钮和字留在安全区里', async () => {
    for (const [width, height] of [[667, 331], [844, 390], [932, 430]] as const) {
      const { page, end } = await visit('', { size: { width, height } }), cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 59, right: 59, bottom: 21 } })
      await page.locator('.home-hero').waitFor()
      const { hero, wide, out } = await page.evaluate(() => {
        const box = document.querySelector('.home-hero')?.getBoundingClientRect(), nodes = [...document.querySelectorAll('.start :is(h1, h2, p, button, label, svg)')]
        return { hero: box && [box.left, box.right], wide: document.documentElement.scrollWidth, out: nodes.filter((node) => { const { left, right, width: own } = node.getBoundingClientRect(); return own > 0 && (left < 58.5 || right > innerWidth - 58.5) }).map((node) => node.textContent) }
      })
      assert.deepEqual([hero, wide, out], [[0, width], width, []], `${width}×${height}`)
      await shoot(page, `首页-${width}`)
      await end()
    }
  })

  test('网站清单和主屏幕图标都取得到：大小对得上，有留安全边的一张，合计不超过 40 KB', async () => {
    const { page, end } = await visit()
    const [manifest = '', apple = ''] = await page.locator('link[rel=manifest], link[rel=apple-touch-icon]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLLinkElement).href).sort())
    const icons = await page.evaluate(async ([list, touch]) => {
      const { icons: listed } = await (await fetch(list)).json() as { icons: { src: string; sizes: string; purpose: string }[] }
      return Promise.all([{ src: touch, sizes: '180x180', purpose: 'apple' }, ...listed].map(async ({ src, sizes, purpose }) => {
        const blob = await (await fetch(src)).blob(), { width, height } = await createImageBitmap(blob)
        return { purpose, sizes, real: `${width}x${height}`, bytes: blob.size }
      }))
    }, [manifest, apple] as const)
    assert.deepEqual(icons.map(({ purpose, real }) => `${purpose} ${real}`), ['apple 180x180', 'any 192x192', 'any 512x512', 'maskable 512x512'])
    assert.ok(icons.every(({ sizes, real }) => sizes === real) && icons.reduce((sum, { bytes }) => sum + bytes, 0) <= 40_000, JSON.stringify(icons))
    await end()
  })

  test('电脑：点开始不全屏，提示栏多一颗全屏按钮，点了才进', async () => {
    const { page, end } = await visit('?ride=3', { touch: false, size: { width: 1440, height: 900 } })
    await arriveInCab(page)
    assert.equal(await isFull(page), false)
    await shoot(page, '电脑')
    await page.locator('.hud-guide .key-full').click()
    await waitFull(page, true)
    await run(page, 15)
    assert.equal(await dialogs(page), 0)
    await end()
  })
})
