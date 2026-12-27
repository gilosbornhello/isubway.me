import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { begin, frames, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// 生产构建里真的把 5 号线开过闵浦二桥，两个方向各留驾驶室和车外画面。

const { visit, shoot } = useSite(4192, 'river-bridge')
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const south = createShanghaiRoutes(read('network') as ShanghaiNetwork).route('5-xinzhuang-to-fengxian-xincheng')
const { drawn } = read('minpu-bridge') as { drawn: { startM: { value: number } } }
const spanM = south.stop('5/xidu').m - south.stop('5/jiangchuan-road').m, startM = drawn.startM.value

/** 开到车头离下一站 leftM 米。kmh 要大于 0，免得把刚发车时的读数当成到了 */
async function driveTo(page: Page, station: string, leftM: number): Promise<void> {
  const seen = await pilot(page, (now) => now.station === station && now.kmh > 0 && now.distanceM !== null && now.distanceM <= leftM)
  assert.deepEqual([seen.station, seen.dialog], [station, null])
  assert.ok(seen.distanceM !== null && seen.distanceM > leftM - 60, `要 ${leftM.toFixed(0)}，到了 ${seen.distanceM}`)
}
const outside = async (page: Page) => { await page.keyboard.press('KeyC'); await frames(page, 12) }

describe('5 号线过闵浦二桥', { concurrency: 2 }, () => {
  test('首页可选的一段 ?ride=5-bridge：江川路往西渡', async () => {
    const { page, end } = await visit('?ride=5-bridge')
    await arriveInCab(page)
    for (const [s, name] of [[-90, '往西渡-上桥前'], [80, '往西渡-桥里']] as const) { await driveTo(page, '西渡', spanM - startM - s); await shoot(page, name) }
    await outside(page)
    await driveTo(page, '西渡', spanM - startM - 250)
    await shoot(page, '往西渡-车外')
    await end()
  })

  test('全网选线：西渡往江川路', async () => {
    const { page, end } = await visit('?ride=5')
    await arriveInCab(page)
    await page.keyboard.press('Escape')
    await click(page, '选线')
    await pick(page, { line: '5 号线', route: '奉贤新城 → 莘庄', from: '西渡', to: '江川路' })
    await begin(page)
    await driveTo(page, '江川路', startM + 380)
    await shoot(page, '往江川路-桥里')
    await outside(page)
    await driveTo(page, '江川路', startM + 150)
    await shoot(page, '往江川路-车外')
    await end()
  })
})
