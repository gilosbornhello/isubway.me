import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { enterAtlas } from './city.app.ts'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 「自动」画质嫌慢时会把画面画小一点。全网驾驶和全网漫游停住以后，画面要一直一样，再动起来才换。三站的见 loop.pause.app。

const { visit } = useSite(4231, 'metro-pause-size')
const size = { width: 1200, height: 750 }

/** 显卡一帧多少毫秒、结果什么时候到，都由用例定，不靠机器真的忙。报的单位是纳秒 */
const GPU = `(() => {
  const gl = WebGL2RenderingContext.prototype, { getQueryParameter, getParameter } = gl, GPU_DISJOINT = 0x8fbb, own = window.gpuByTest = { ms: 15, isHeld: false }
  gl.getQueryParameter = function (query, what) {
    if (what === this.QUERY_RESULT_AVAILABLE) return !own.isHeld
    return what === this.QUERY_RESULT ? own.ms * 1e6 : getQueryParameter.call(this, query, what)
  }
  gl.getParameter = function (what) { return what === GPU_DISJOINT ? false : getParameter.call(this, what) }
})()`
const prepare = (page: Page) => page.addInitScript({ content: GPU })
const gpu = (page: Page, ms: number, isHeld: boolean) => page.evaluate(`Object.assign(window.gpuByTest, { ms: ${ms}, isHeld: ${isHeld} })`)
const scaleOf = (page: Page, canvas: string) => page.locator(canvas).evaluate((node) => Math.round((node as HTMLCanvasElement).width / node.clientWidth * 100) / 100)
/** 一帧一帧走，记下每帧画多大 */
async function scales(page: Page, canvas: string, count: number): Promise<number[]> {
  const seen: number[] = []
  for (let i = 0; i < count; i++) { await frames(page, 1); seen.push(await scaleOf(page, canvas)) }
  return seen
}

describe('停住的画面不自己变小', { concurrency: 2 }, () => {
  test('全网驾驶：暂停后晚到的结果不算，暂停 6 秒也不变小；继续以后照常会降', async (t) => {
    const { page, end } = await visit('?ride=3', { size, prepare }), canvas = '.metro canvas'
    await arriveInCab(page)
    assert.equal((await pilot(page, ({ kmh }) => kmh > 30)).dialog, null)
    await frames(page, 35)
    await gpu(page, 25, true)
    await frames(page, 3)
    assert.equal(await scaleOf(page, canvas), 1)
    await page.keyboard.press('Escape')
    assert.equal((await look(page)).dialog, '已暂停')
    await gpu(page, 25, false)
    const paused = await scales(page, canvas, 60)
    await click(page, '继续')
    const resumed = await scales(page, canvas, 40)
    t.diagnostic(`暂停：${paused.join(' ')}；继续：${resumed.join(' ')}`)
    assert.deepEqual([...new Set(paused)], [1], '停住的画面变了大小')
    assert.equal(resumed.at(-1), 0.9, '继续以后没有画小，这个用例没有测到东西')
    await end()
  })

  test('全网漫游：按暂停前刚嫌慢，停住以后不变小，再播放才变', async (t) => {
    const { page, end } = await visit('', { size, prepare }), canvas = '.atlas-window canvas'
    await enterAtlas(page)
    await click(page, '回到车头')
    await frames(page, 50) // 镜头落定
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await frames(page, 90) // 先停站 4 秒，再走 5 秒
    await gpu(page, 25, true)
    await frames(page, 3)
    await gpu(page, 25, false)
    await frames(page, 1) // 这一帧里嫌慢，下一帧才该画小
    assert.equal(await scaleOf(page, canvas), 1)
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    const paused = await scales(page, canvas, 20)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    const resumed = await scales(page, canvas, 3)
    t.diagnostic(`暂停：${paused.join(' ')}；再播放：${resumed.join(' ')}`)
    assert.deepEqual([...new Set(paused)], [1], '停住的画面变了大小')
    assert.equal(resumed.at(-1), 0.9, '再播放没有画小，这个用例没有测到东西')
    await end()
  })
})
