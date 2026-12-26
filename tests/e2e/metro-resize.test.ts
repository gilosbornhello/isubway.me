import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { blankOf, watchBlank } from './blank.probe.ts'
import { enterAtlas } from './city.app.ts'
import { frames, look } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

// 窗口变大变小、转屏：尺寸变化由浏览器在画完这一帧以后才报，到下一次画之前，旧画面要一直留着，不能先清成黑的。
// 时钟停着，“到下一次画之前”就想停多久停多久。

const { visit, shoot } = useSite(4232, 'metro-resize')
const SIZES = [{ width: 1200, height: 690 }, { width: 1000, height: 750 }, { width: 750, height: 1000 }, { width: 1200, height: 750 }] as const

async function resizeAll(page: Page, name: string, canvas: string, wrap: string): Promise<void> {
  for (const size of SIZES) {
    const before = await blankOf(page)
    await page.setViewportSize(size)
    await page.waitForTimeout(120) // 尺寸变化由浏览器自己报
    assert.equal((await blankOf(page)).isBlank, false, `${name} ${size.width}×${size.height}：画布清空了，还没有重画`)
    await frames(page, 2)
    const [own, host, after] = await Promise.all([page.locator(canvas).boundingBox(), page.locator(wrap).boundingBox(), blankOf(page)])
    assert.ok(after.clears > before.clears && !after.isBlank, `${name}：没有换尺寸，这个用例没有测到东西`)
    assert.ok(own && host && Math.abs(own.width - host.width) < 1 && Math.abs(own.height - host.height) < 1, `${name}：下一次画就要是新尺寸`)
    await shoot(page, `${name}-${size.width}×${size.height}`)
  }
}

describe('改窗口大小不黑', { concurrency: 2 }, () => {
  test('全网驾驶：开着和暂停着', async () => {
    const { page, end } = await visit('?ride=3', { size: { width: 1200, height: 750 }, prepare: (own) => watchBlank(own) })
    await arriveInCab(page)
    await resizeAll(page, '开着', '.metro canvas', '.metro .hud-window')
    await page.keyboard.press('Escape')
    await frames(page, 2)
    assert.equal((await look(page)).dialog, '已暂停')
    await resizeAll(page, '暂停', '.metro canvas', '.metro .hud-window')
    await end()
  })

  test('全网漫游', async () => {
    const { page, end } = await visit('', { size: { width: 1200, height: 750 }, prepare: (own) => watchBlank(own) })
    await enterAtlas(page)
    await resizeAll(page, '漫游', '.atlas-window canvas', '.atlas-window')
    await end()
  })
})
