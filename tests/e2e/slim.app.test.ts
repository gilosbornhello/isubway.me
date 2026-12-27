import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 挪出脚本的表和文字读不到时：自己多试一次，还不行就停下来，说清缺哪一份，重新读能好。生产构建、真 Chrome。

const { visit } = useSite(4173, 'slim')
interface Watched { /** 页面报的错 */ readonly errors: string[]; /** 这份文件被要了几次 */ asked: number }
function watch(page: Page, file: string, seen: Watched): void {
  page.on('console', (m) => { if (m.type() === 'error') seen.errors.push(m.text()) })
  page.on('request', (own) => { if (own.url().includes(`/assets/${file}-`)) seen.asked++ })
}

describe('挪出脚本的资料读不到', { concurrency: 2 }, () => {
  test('断网：画面用的表读不到，不开进去，说清缺哪一份；通了再读一次就能开', async () => {
    let isBroken = true
    const seen: Watched = { errors: [], asked: 0 }
    const { page } = await visit('?ride=3', { prepare: (own) => { watch(own, 'world-tables', seen); return own.route('**/assets/world-tables-*.json', (route) => (isBroken ? route.abort('internetdisconnected') : route.continue())) } })
    await page.getByText('全网资料没有读到。').waitFor()
    assert.equal(await page.locator('.metro canvas').count(), 0, '缺着表还是开进去了')
    assert.ok(seen.errors.some((line) => line.includes('画面用的表没有读到（world-tables.json）')), seen.errors.join('\n'))
    assert.ok(seen.asked >= 2, '没有自己多试一次')
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')])
    await arriveInCab(page)
    await page.context().close()
  })

  test('文件 404：司机手册的文字没有，说明没有载入和缺哪一份；文件回来后重新打开就好', async () => {
    let isBroken = true
    const seen: Watched = { errors: [], asked: 0 }
    const { page } = await visit('', { prepare: (own) => { watch(own, 'text-handbook', seen); return own.route('**/assets/text-handbook-*.json', (route) => (isBroken ? route.fulfill({ status: 404, contentType: 'text/html', body: '<p>没有这个文件</p>' }) : route.continue())) } })
    await click(page, '司机手册')
    const failed = page.getByRole('heading', { name: '司机手册没有载入。请检查网络，再试一次。' })
    await failed.waitFor()
    assert.ok(seen.errors.some((line) => line.includes('司机手册的文字没有读到（text-handbook.json）')), seen.errors.join('\n'))
    assert.ok(seen.asked >= 2, '没有自己多试一次')
    isBroken = false
    await click(page, '重试')
    // 读失败的脚本浏览器会记着，重试一次还不行，就给出重新打开
    await Promise.all([page.waitForEvent('load'), click(page, /^重新打开/)])
    await click(page, '司机手册')
    await page.locator('.book-head').waitFor()
    assert.equal(await failed.count(), 0)
    await page.context().close()
  })
})
