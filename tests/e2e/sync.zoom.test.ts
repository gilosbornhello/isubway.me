import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright'
import { frames } from './metro.app.ts'
import { arriveInCab, click, useSite, zoomOf } from './metro-rides.app.ts'

// T14 验收：从驾驶室拉到车外再回来。触控板慢慢滑时每次只有几个像素，也要拉得出去；滑回来正好停在驾驶室。

const { visit, shoot } = useSite(4204, 'sync-zoom')
/** 每次滚 px 像素，滚 times 次，每次之间走一帧 */
async function slide(page: Page, px: number, times: number): Promise<void> {
  await page.mouse.move(700, 400)
  for (let i = 0; i < times; i++) { await page.mouse.wheel(0, px); await frames(page, 1, 16) }
  await frames(page, 20)
}

for (const name of ['三站', '14 号线'] as const) {
  test(`${name}：触控板慢滑，拉得出车外，也回得到驾驶室`, async (t) => {
    const { page, end } = await visit(name === '三站' ? '' : '?ride=14')
    if (name === '三站') {
      await click(page, '开始驾驶')
      await page.locator('.hud canvas').waitFor()
      // 外面的城市要另外读，读好才拉得出去
      for (let i = 0; i < 600; i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
    } else await arriveInCab(page)
    assert.equal(await zoomOf(page), 0)
    await slide(page, 6, 90)
    const out = await zoomOf(page)
    t.diagnostic(`每次 6 像素、共 540 像素，拉到 ${out}`)
    await shoot(page, `${name}-拉出`)
    assert.ok(out >= 17, `只拉到 ${out}，还没出车外`)
    await slide(page, -6, 100)
    assert.equal(await zoomOf(page), 0)
    await shoot(page, `${name}-回来`)
    await end()
  })
}
