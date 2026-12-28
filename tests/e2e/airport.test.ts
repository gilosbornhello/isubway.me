import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

// 市域机场线：首页点得开，两个方向从头开到尾，手动开得到 160，页面不把它说成地铁，手机横屏铺满。生产构建、真 Chrome。

const { visit, shoot } = useSite(4189, 'airport')
const ENDS = ['虹桥2号航站楼', '浦东1号2号航站楼'] as const, TRIPS = [ENDS, [...ENDS].reverse()].map((pair) => pair.join(' → '))
const LONG = { timeout: 400_000 }

describe('市域机场线', { concurrency: 2 }, () => {
  for (const route of TRIPS) test(`${route}：照平时的方式开到底，六站都停准，不超过 160 km/h`, LONG, async (t) => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '市域机场线', route })
    await page.getByRole('button', { name: /^照平时的方式开/ }).first().click()
    await begin(page)
    let most = 0, done = false
    for (let i = 0; i < 12_000 && !done; i++) {
      const seen = await look(page)
      most = Math.max(most, seen.kmh || 0)
      if (seen.dialog !== null) { done = true; break }
      if (/按“/.test(seen.message)) await page.keyboard.press('Enter')
      await page.clock.fastForward(400)
    }
    assert.ok(done, `没有开到底：${JSON.stringify(await look(page))}`)
    t.diagnostic(`最高 ${most} km/h`)
    assert.ok(most >= 130 && most <= 160, `最高 ${most}`)
    assert.match(await page.locator('dialog[open]').innerText(), /停了 6 站，开了 57\.9 km/)
    await shoot(page, `${route.slice(0, 2)}-到底`)
    await end()
  })

  test('首页点一下就开中春路到景洪路：手动开到 160 km/h，过洞口，停准开门', LONG, async () => {
    const { page, end } = await visit('?ride=airport')
    await arriveInCab(page)
    assert.equal((await look(page)).station, '中春路')
    let most = 0
    const last = await pilot(page, ({ kmh }) => { most = Math.max(most, kmh || 0); return false }, { cruiseKmh: 170, fullBrakeMs2: 0.8 })
    assert.ok(last.dialog !== null, JSON.stringify(last))
    assert.ok(most >= 155 && most <= 162, `最高 ${most}`)
    await end()
  })

  test('选线页：写明是市域铁路、哪些是游戏约定；站序和开门侧照资料', async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '市域机场线' })
    const words = await page.locator('.metro').innerText()
    assert.match(words, /这是市域铁路，靠左行车/)
    assert.match(words, /自己开关门是游戏约定/)
    assert.match(words, /要停 6 站，57\.9 km/)
    for (const name of ['虹桥2号航站楼', '中春路', '景洪路', '三林南', '康桥东', '上海国际旅游度假区', '浦东1号2号航站楼']) assert.ok(words.includes(name), name)
    await end()
  })

  for (const size of [{ width: 844, height: 390 }, { width: 1180, height: 746 }]) test(`${size.width}×${size.height} 横屏：画面铺满，手动能推起来`, async () => {
    const { page, end } = await visit('?ride=airport', { size, touch: true })
    await arriveInCab(page)
    const box = await page.locator('.metro canvas').boundingBox()
    assert.deepEqual(box && [box.x, box.y, box.width, box.height].map(Math.round), [0, 0, size.width, size.height])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight))
    for (let i = 0; i < 200 && !(await look(page)).canClose; i++) await frames(page, 2)
    await page.keyboard.press('KeyR')
    await frames(page, 60)
    for (let i = 0; i < 20; i++) await page.keyboard.press('KeyW')
    await frames(page, 250)
    assert.ok((await look(page)).kmh > 40, JSON.stringify(await look(page)))
    await shoot(page, `横屏-${size.width}`)
    await end()
  })
})
