import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 供电、站台形式、天气、地标读不到，或者读回来的不是这一份：说明白，不开进去，再读一次能好。

const { visit } = useSite(4193, 'data-packs')
type Answer = 'abort' | 'html' | 'other'
const CASES: readonly (readonly [name: string, answer: Answer])[] = [['metro-power', 'abort'], ['metro-forms', 'other'], ['sights', 'html'], ['sight-shapes', 'other'], ['metro-weather', 'abort']]

describe('单独输出的五份资料', { concurrency: 2 }, () => {
  for (const [name, answer] of CASES) test(`${name}：${{ abort: '一直读不到', html: '回来的是网页', other: '回来的是别的资料' }[answer]}`, async () => {
    let isBroken = true
    const { page } = await visit('?ride=3', { prepare: (own) => own.route(`**/assets/${name}-*.json`, (route) => {
      if (!isBroken) return route.continue()
      if (answer === 'abort') return route.abort()
      return answer === 'html' ? route.fulfill({ contentType: 'text/html', body: '<p>请先登录</p>' }) : route.fulfill({ json: { schema: 'itrain.other/1', lines: {} } })
    }) })
    await page.getByText('全网资料没有读到。').waitFor()
    assert.equal(await page.locator('.metro canvas').count(), 0, '资料不对还是开进去了')
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')])
    await arriveInCab(page)
    await page.context().close()
  })
})
