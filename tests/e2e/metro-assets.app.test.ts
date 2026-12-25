import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { look } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 生产构建里单独输出的资料：读不到要说明，能再来一次；断一下不影响。

const { visit } = useSite(4193, 'metro-assets')

describe('单独输出的开门资料', { concurrency: 2 }, () => {
  test('一直读不到：说明原因，再读一次回到同一趟', async () => {
    let isBroken = true
    const { page } = await visit('?ride=3', { prepare: (own) => own.route('**/metro-doors-*.json', (route) => (isBroken ? route.abort() : route.continue())) })
    await page.getByText('全网资料没有读到。').waitFor()
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')]) // 脚本没装上，要重开这一页
    assert.match(page.url(), /\?ride=3$/)
    await arriveInCab(page)
    assert.equal((await look(page)).station, '虹口足球场')
    await page.context().close()
  })

  test('只断一次：自己多试一次，照常进去', async () => {
    let asked = 0
    const { page } = await visit('?ride=3', { prepare: (own) => own.route('**/metro-doors-*.json', (route) => (asked++ === 0 ? route.abort() : route.continue())) })
    await arriveInCab(page)
    assert.equal(asked, 2)
    await page.context().close()
  })
})
