import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// 提前下载和换版本。生产构建、真 Chrome。

const { visit, shoot, origin } = useSite(4204, 'warm')
const HEAVY = /\/(network|city|corridor)-[^/]*\.json$/
const heavy = (asked: readonly string[]) => asked.filter((url) => HEAVY.test(url))
const listed = (page: Page): Promise<string[]> => page.evaluate(`document.querySelector('meta[name="warm-metro"]').content.split(' ')`)
/** 首页空闲两次：先驾驶室，再全网 */
async function idle(page: Page, until: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !until(); i++) { await page.clock.fastForward(100); await page.waitForTimeout(10) }
}

describe('提前下载', { concurrency: 3 }, () => {
  test('首页空下来，把开全网要的文件都备好；点一条线照常进去', async () => {
    const { page, asked, end } = await visit()
    await home(page).waitFor()
    const files = await listed(page), missing = (): string[] => files.filter((file) => !asked.includes(`${origin}${file}`))
    assert.ok(files.length > 20 && files.some((file) => HEAVY.test(file)))
    await idle(page, () => missing().length === 0)
    assert.deepEqual(missing(), [])
    assert.equal(await page.locator('canvas').count(), 0, '只下载，不运行')
    await page.locator('.home-keys button').first().click()
    await arriveInCab(page)
    await end()
  })

  test('点了一条线：资料和脚本同时去要，不等脚本读完', async () => {
    let letGo = (): void => undefined
    const gate = new Promise<void>((resolve) => { letGo = resolve })
    const { page, asked, end } = await visit('?ride=3', { prepare: (own) => own.route('**/assets/metro-*.js', async (route) => { await gate; await route.continue() }) })
    for (let i = 0; i < 300 && heavy(asked).length < 3; i++) await page.waitForTimeout(10)
    assert.equal(new Set(heavy(asked)).size, 3)
    letGo()
    await arriveInCab(page)
    await end()
  })

  test('省流量模式和 2g：什么都不提前下载，点了照常', async () => {
    for (const connection of [{ saveData: true, effectiveType: '4g' }, { saveData: false, effectiveType: '2g' }]) {
      const { page, asked, end } = await visit('', { prepare: (own) => own.addInitScript(`Object.defineProperty(Navigator.prototype, 'connection', { get: () => (${JSON.stringify(connection)}) })`) })
      await home(page).waitFor()
      await page.waitForTimeout(100)
      await page.clock.fastForward(5000)
      await page.waitForTimeout(300)
      assert.deepEqual(asked.filter((url) => /\/(drive|quality|metro|city-load|settings|network|city|corridor)-/.test(url)), [])
      await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
      await page.locator('.hud canvas').waitFor()
      await end()
    }
  })

  test('后台线程的脚本一直读不到：主线程自己算，照样开进去', async () => {
    let refused = 0
    const { page } = await visit('?ride=3', { prepare: (own) => own.route('**/assets/*-worker-*.js', (route) => { refused++; return route.abort() }) })
    await arriveInCab(page)
    assert.ok(refused > 0)
    await page.context().close()
  })

  test('提前下载时断了网：首页不受影响，通了以后点一条线能进去', async () => {
    let isBroken = true, refused = 0
    const { page } = await visit('', { prepare: (own) => own.route(HEAVY, (route) => { if (!isBroken) return route.continue(); refused++; return route.abort() }) })
    await home(page).waitFor()
    await idle(page, () => refused >= 3)
    assert.equal(refused, 3)
    assert.equal(await page.locator('dialog, .update-note').count(), 0)
    isBroken = false
    await page.locator('.home-keys button').first().click()
    await arriveInCab(page)
    await page.context().close()
  })
})

describe('发了新版，旧网页还开着', { concurrency: 3 }, () => {
  /** 首页换成新版的，旧文件都没有了 */
  const upgrade = (page: Page) => page.route(/\/$|\/\?|\/assets\//, async (route) => {
    if (route.request().url().includes('/assets/')) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>新版</title><script type="module" src="/assets/index-NEWNEW00.js"></script>' })
  })
  const note = (page: Page) => page.getByRole('alert').filter({ hasText: '网页有新版本了' })

  test('点开始驾驶：说明要刷新，按钮在对话框开着时也点得到', async () => {
    const { page } = await visit('', { prepare: (own) => own.addInitScript(`Object.defineProperty(window, 'requestIdleCallback', { get: () => () => 1, set: () => undefined })`) })
    await home(page).waitFor()
    await upgrade(page)
    await click(page, '开始驾驶')
    await note(page).waitFor()
    await shoot(page, '换了版本-三站')
    await Promise.all([page.waitForEvent('load'), click(page, '刷新网页')])
    assert.equal(await page.title(), '新版')
    await page.context().close()
  })

  test('点一条线：等待页上说明要刷新；先不刷新也能返回首页', async () => {
    const { page } = await visit('', { size: { width: 390, height: 844 }, prepare: (own) => own.addInitScript(`Object.defineProperty(window, 'requestIdleCallback', { get: () => () => 1, set: () => undefined })`) })
    await home(page).waitFor()
    await upgrade(page)
    await page.locator('.home-keys button').first().click()
    await note(page).waitFor()
    await shoot(page, '换了版本-全网-手机')
    await click(page, '先不刷新')
    assert.equal(await note(page).count(), 0)
    await click(page, '返回首页')
    await home(page).waitFor()
    await page.context().close()
  })

  test('只是断网，不说换了版本', async () => {
    const { page } = await visit('', { prepare: (own) => own.addInitScript(`Object.defineProperty(window, 'requestIdleCallback', { get: () => () => 1, set: () => undefined })`) })
    await home(page).waitFor()
    await page.route('**/*', (route) => route.abort())
    await click(page, '开始驾驶')
    await page.getByRole('heading', { name: '驾驶室没有载入。请检查网络，再试一次。' }).waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.update-note').count(), 0)
    await page.context().close()
  })
})
