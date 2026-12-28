import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, frames, pick, pilot } from './metro.app.ts'
import { click, useSite } from './metro-rides.app.ts'
import { turnRound } from './metro-shift.app.ts'

// 小交路：选线页写明时段，选了就开到折返站，结算、折返都接得上。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4239, 'itrain/evidence/上海核对/小交路/shots')
const read = async (page: Page, selector: string): Promise<string> => await page.locator(selector).first().innerText()
const ends = async (page: Page): Promise<string> => (await page.locator('.metro-ends button strong').allInnerTexts()).join(' → ')
const pressed = (page: Page): Promise<string[]> => page.locator('.metro-services [aria-pressed=true]').allInnerTexts()

describe('小交路', () => {
  test('选线页：默认全程；选小交路两头一起换，写清时段；换方向还是它；自己改了起点就不算', { timeout: 180_000 }, async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '6 号线', route: '港城路 → 东方体育中心' })
    assert.deepEqual([await ends(page), await pressed(page)], ['港城路 → 东方体育中心', ['全程']])
    assert.deepEqual(await page.locator('.metro-services button').allInnerTexts(), ['全程', '港城路—高青路（工作日早高峰）', '巨峰路—高青路（早高峰以外）'])
    await click(page, '巨峰路—高青路（早高峰以外）')
    assert.equal(await ends(page), '巨峰路 → 高青路')
    assert.match(await read(page, '.metro-service-note'), /平时早高峰以外开，别的时候也能选。[^]*巨峰路、高青路折返停哪一侧是推定/)
    for (const [width, height] of [[1440, 900], [1024, 640], [844, 390]] as const) { await page.setViewportSize({ width, height }); await frames(page, 4); await shoot(page, `选线页-6号线-${width}`) }
    await page.setViewportSize({ width: 1440, height: 900 })
    // pick 会先点一次线路，选择就从头来了，所以这里直接点
    await click(page, '东方体育中心 → 港城路')
    await frames(page, 2)
    assert.deepEqual([await ends(page), await pressed(page)], ['高青路 → 巨峰路', ['巨峰路—高青路（早高峰以外）']])
    await page.locator('.atlas-stops').getByRole('button', { name: /^云山路/ }).click()
    await frames(page, 2)
    assert.deepEqual([await ends(page), await pressed(page)], ['云山路 → 巨峰路', []])
    await click(page, '全程')
    assert.equal(await ends(page), '东方体育中心 → 港城路')
    await pick(page, { line: '4 号线' })
    assert.equal(await page.locator('.metro-service').isVisible(), false)
    await end()
  })

  test('17 号线：虹桥火车站开到淀山湖大道，结算、换端，再往虹桥火车站开', { timeout: 400_000 }, async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '17 号线', route: '虹桥火车站 → 西岑' })
    await click(page, '虹桥火车站—淀山湖大道（工作日早晚高峰）')
    await begin(page)
    assert.match(await read(page, '.metro-toward'), /往 淀山湖大道/)
    // 到点才关门以后，十一站一口气开完要超过 pilot 的步数上限，所以分两段开
    assert.equal((await pilot(page, ({ station }) => station === '汇金路', { cruiseKmh: 95 })).dialog, null)
    assert.match((await pilot(page, () => false, { cruiseKmh: 95 })).dialog ?? '', /淀山湖大道到了/)
    await frames(page, 4)
    await shoot(page, '17号线-到站结算')
    await click(page, '折返，往回开')
    await turnRound(page)
    await frames(page, 25)
    assert.match(await read(page, '.metro-toward'), /往 虹桥火车站/)
    await end()
  })
})
