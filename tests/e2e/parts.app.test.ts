import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { look } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// 按需载入：首页只下首页的，空下来预读驾驶室；读得慢、读不到都说清楚，重试能进去。生产构建、真 Chrome。

const { visit, shoot } = useSite(4203, 'parts')
const DRIVE = '**/assets/drive-*.js', METRO = '**/assets/metro-*.js', RESULT = '**/assets/result-*.js'
/** 空闲时刻由测试说了算。测试时钟随后也会来换这个函数，不让它换 */
const holdIdle = `Object.defineProperty(window, 'requestIdleCallback', { get: () => (work) => { window.idleByTest = work; return 1 }, set: () => undefined })`
const scripts = (asked: readonly string[]) => asked.filter((url) => url.endsWith('.js'))
const begin = (page: Page) => page.getByRole('button', { name: '开始驾驶', exact: true }).click()

describe('按需载入', { concurrency: 2 }, () => {
  test('首页：先只有首页的脚本，空下来自己读驾驶室，不读全网；点开始当场就在驾驶室', async () => {
    let letGo = (): void => undefined
    const gate = new Promise<void>((resolve) => { letGo = resolve })
    const { page, asked, end } = await visit('', { prepare: (own) => own.addInitScript(holdIdle) })
    await home(page).waitFor()
    await page.waitForTimeout(300)
    assert.deepEqual(scripts(asked).filter((url) => /\/(drive|quality|cab-common|metro|city|atlas|result)-(?!wait)/.test(url)), [])
    await page.route(DRIVE, async (route) => { await gate; await route.continue() })
    const drive = page.waitForResponse(DRIVE), result = page.waitForResponse(RESULT)
    await page.evaluate('window.idleByTest()')
    letGo()
    await Promise.all([drive, result])
    assert.deepEqual(asked.filter((url) => /\/(network|city|corridor|metro)-/.test(url)), [])
    await page.waitForTimeout(200)
    // 在同一次点击里就换好，不经过等待页
    assert.deepEqual(await page.evaluate(`(() => { document.querySelector('.start-begin').click(); return [document.querySelectorAll('.hud').length, document.querySelectorAll('.loading, .start').length] })()`), [1, 0])
    await end()
  })

  test('三站：读得慢时说正在打开，不是首页；断网说明原因，重试进驾驶室，也能返回', async () => {
    let isBroken = true, letGo = (): void => undefined
    const gate = new Promise<void>((resolve) => { letGo = resolve })
    const { page } = await visit('', { prepare: async (own) => {
      await own.addInitScript(holdIdle) // 不预读，才看得到等待
      await own.route(DRIVE, async (route) => { await gate; await (isBroken ? route.abort() : route.continue()) })
    } })
    await begin(page)
    await page.getByRole('status').filter({ hasText: '正在打开驾驶室…' }).waitFor()
    assert.equal(await page.locator('.start').count(), 0)
    await shoot(page, '正在打开')
    letGo()
    const failed = page.getByRole('heading', { name: '驾驶室没有载入。请检查网络，再试一次。' })
    await failed.waitFor()
    await shoot(page, '没有载入')
    await click(page, '返回')
    await home(page).waitFor()
    await begin(page)
    await failed.waitFor()
    isBroken = false
    await click(page, '重试')
    await page.locator('.hud canvas').waitFor()
    assert.equal(await page.locator('.loading, .start, dialog').count(), 0)
    await shoot(page, '重试进驾驶室')
    await page.context().close()
  })

  test('等着的时候就返回了首页：迟到的驾驶室不会再冒出来', async () => {
    let isBroken = true
    const { page, end } = await visit('?ride=5', { prepare: (own) => own.route(METRO, async (route) => { if (isBroken) await new Promise((resolve) => { setTimeout(resolve, 600) }); await route.continue() }) })
    await click(page, '返回首页')
    isBroken = false
    await home(page).waitFor()
    await page.waitForTimeout(900)
    assert.deepEqual([await page.locator('.metro, .atlas-wait').count(), await page.locator('.start').count()], [0, 1])
    await end()
  })

  test('?ride=5：直达 5 号线；脚本断网时说明，还断着点再读不会丢掉这一页，通了就回到同一趟', async () => {
    let isBroken = true
    const { page } = await visit('?ride=5', { prepare: (own) => own.route(METRO, (route) => (isBroken ? route.abort() : route.continue())) })
    const failed = page.getByText('全网资料没有读到。')
    await failed.waitFor()
    await page.context().setOffline(true)
    await click(page, '再读一次')
    await failed.waitFor()
    assert.equal(await page.locator('.atlas-wait').count(), 1)
    await page.context().setOffline(false)
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')])
    await arriveInCab(page)
    assert.match(page.url(), /\?ride=5$/)
    assert.ok((await look(page)).station)
    await shoot(page, '直达5号线')
    await page.context().close()
  })
})
