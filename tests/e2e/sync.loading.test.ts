import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { look } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// 正在读资料和停在首页是两回事。以前两页都叫 .start：资料慢一点，直达的车次就被当成退回了首页。

const { visit, shoot } = useSite(4201, 'sync-loading')
const LINE_PACK = '**/line-*.json', NOTE = '正在读取线路资料…'

describe('资料读得慢', { concurrency: 2 }, () => {
  test('线路资料晚到：先说正在读取，不是首页；到了以后进的还是那一趟', async () => {
    let letGo = (): void => undefined
    const gate = new Promise<void>((resolve) => { letGo = resolve })
    const { page, end } = await visit('?ride=3', { prepare: (own) => own.route(LINE_PACK, async (route) => { await gate; await route.continue() }) })
    const note = page.getByRole('status').filter({ hasText: NOTE })
    await note.waitFor()
    assert.deepEqual([await page.locator('.start').count(), await home(page).count()], [0, 0], '还在读，不能算首页')
    // 位置和底色照旧：盖满窗口，字在左上角
    const place = await note.evaluate((node) => { const { x, y } = node.getBoundingClientRect(), page = node.parentElement?.getBoundingClientRect(); return [x, y, page?.width, page?.height] })
    assert.deepEqual(place, [56, 28, 1440, 900])
    await shoot(page, 'loading')
    letGo()
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    assert.match(page.url(), /\?ride=3$/)
    await end()
  })

  test('开门资料断了再读，线路资料又慢：仍回到同一趟', async () => {
    let isBroken = true
    const { page } = await visit('?ride=3', { prepare: async (own) => {
      await own.route('**/metro-doors-*.json', (route) => (isBroken ? route.abort() : route.continue()))
      await own.route(LINE_PACK, async (route) => { if (!isBroken) await new Promise((resolve) => { setTimeout(resolve, 700) }); await route.continue() })
    } })
    await page.getByText('全网资料没有读到。').waitFor()
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')])
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    await page.context().close()
  })

  test('没有指定车次：读完到首页，那时才有 .start', async () => {
    const { page, end } = await visit('')
    await home(page).waitFor()
    assert.equal(await page.locator('.start').count(), 1)
    await end()
  })
})
