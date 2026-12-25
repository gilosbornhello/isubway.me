import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, click, home, ride, useSite, zoomOf } from './metro-rides.app.ts'

// 发给试玩者的本地链接，打开就在驾驶室里，用真键盘开完。

const { visit, shoot, origin } = useSite(4186, 'metro-rides')

describe('短程', { concurrency: 3 }, () => {
  for (const id of ['3', 'pujiang', '16']) test(`?ride=${id}：直接在驾驶室，门开着，辅助进站开着，说清楚按什么键`, async () => {
    const { page, end } = await visit(`?ride=${id}`), { stations, name } = ride(id)
    await arriveInCab(page)
    const seen = await look(page)
    assert.deepEqual([seen.station, seen.kmh, seen.dialog, await zoomOf(page)], [stations[0], 0, null, 0])
    assert.match(seen.count, new RegExp(`^第 1 / ${stations.length} 站`))
    assert.equal(seen.message, '按 R 关门。')
    assert.equal(await page.locator('.metro-chip').textContent(), name)
    assert.equal(await page.locator('.key-requestOverride').getAttribute('aria-pressed'), 'true')
    const keys = await page.locator('.metro-keys').innerText()
    for (const words of [/R\s*关门/, /W\s*起步/, /C\s*看车外/, /0\s*回驾驶室/]) assert.match(keys, words)
    await shoot(page, `直达-${id}`)
    // C 出去，0 回来；G 随时关掉辅助
    await page.keyboard.press('KeyC')
    await frames(page, 15)
    assert.ok(await zoomOf(page) > 0)
    await shoot(page, `直达-${id}-车外`)
    await page.keyboard.press('Digit0')
    await frames(page, 20)
    assert.equal(await zoomOf(page), 0)
    await page.keyboard.press('KeyG')
    await frames(page, 2)
    assert.equal(await page.locator('.key-requestOverride').getAttribute('aria-pressed'), 'false')
    await end()
  })

  test('3 号线短程开到底：能接着开、选线，返回首页后刷新仍在首页', async () => {
    const { page, end } = await visit('?ride=3')
    await arriveInCab(page)
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '大柏树到了')
    const words = await page.getByRole('dialog').innerText()
    for (const wanted of ['停了 2 站', '从这一站接着开', '反方向开', '这趟再开一次', '回全网选线', '返回首页']) assert.ok(words.includes(wanted), wanted)
    await shoot(page, '短程-终点')
    await click(page, '从这一站接着开')
    await frames(page, 5)
    const onward = await look(page)
    assert.deepEqual([onward.dialog, onward.station], [null, '大柏树'])
    assert.equal(await page.locator('.metro-keys').isVisible(), false, '接着开就不再教一遍')
    await page.keyboard.press('Escape')
    await click(page, '选线')
    await frames(page, 3)
    assert.equal(await page.locator('.atlas-title').textContent(), '3 号线')
    assert.equal(await page.getByRole('checkbox', { name: /辅助进站/ }).isChecked(), true)
    await click(page, '返回首页')
    await home(page).waitFor()
    assert.equal(page.url(), `${origin}/`)
    await page.reload()
    await home(page).waitFor()
    assert.equal(await page.locator('.metro, .atlas-wait').count(), 0)
    await end()
  })

  test('1024×640 开 2 号线短程：按键说明和驾驶台互不遮挡；到终点能换到 10 号线再发车', async () => {
    const { page, end } = await visit('?ride=2', { size: { width: 1024, height: 640 } })
    await arriveInCab(page)
    await shoot(page, '小窗口-短程')
    const faults = await page.locator('.metro').evaluate((root) => {
      const row = root.querySelector('.metro-keys'), a = row?.getBoundingClientRect()
      if (!a?.height) return ['没有按键说明']
      return [...root.querySelectorAll('button, .hud-message, .metro-keys')].filter((node) => node.getClientRects().length > 0).flatMap((node) => {
        const b = node.getBoundingClientRect()
        if (b.left < 0 || b.top < 0 || b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5) return [`出屏幕 ${node.textContent}`]
        return node !== row && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1 ? [`压着说明 ${node.textContent}`] : []
      })
    })
    assert.deepEqual(faults, [])
    assert.equal((await pilot(page, () => false)).dialog, '南京东路到了')
    await page.getByRole('dialog').getByRole('button', { name: '换到10 号线' }).click()
    await frames(page, 3)
    assert.equal(await page.locator('.atlas-title').textContent(), '10 号线')
    await click(page, '开这趟车')
    await frames(page, 5)
    const changed = await look(page)
    assert.deepEqual([changed.dialog, changed.station, await page.locator('.metro-chip').textContent()], [null, '南京东路', '10 号线'])
    assert.equal(await page.locator('.metro-keys').isVisible(), false)
    await end()
  })

  test('4 号线内圈短程：没绕完一圈能接着开，半路也能返回首页', async () => {
    const { page, end } = await visit('?ride=4')
    await arriveInCab(page)
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '宝山路到了')
    await click(page, '从这一站接着开')
    await frames(page, 5)
    const onward = await look(page)
    assert.deepEqual([onward.station, onward.count.startsWith('第 1 / 26 站')], ['宝山路', true])
    await page.keyboard.press('Escape')
    await click(page, '返回首页')
    await home(page).waitFor()
    await end()
  })
})
