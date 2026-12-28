import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { frames, look, pick } from './metro.app.ts'
import { stragglers } from '../../src/core/metro-watch.ts'
import { arriveInCab, click } from './metro-rides.app.ts'
import { useTouchSite } from './touch.app.ts'

// 第一次来的人只照字做：限速降下来有人说、正在减速时不叫人松；值守看得出按哪个键、什么时候按；按时练习路上就知道早晚。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useTouchSite(4241, 'first-play')
const DESK = { width: 1440, height: 900 }, PHONE = { width: 844, height: 390 }, SMALL = { width: 740, height: 360 }, PAD = { width: 1024, height: 768 }
const CARD = '.metro-limit .metro-event:not([hidden]) .metro-event-now'
const textOf = (page: Page, selector: string): Promise<string> => page.evaluate((own) => document.querySelector(own)?.textContent ?? '', selector)

describe('第一次来', () => {
  test('轻松开：前面限速降下来先说；正在为它减速、已经超了都不叫人松闸', { timeout: 120_000 }, async () => {
    const { page, end } = await visit('', { size: DESK, touch: false })
    await click(page, /^全网驾驶/)
    await arriveInCab(page)
    await pick(page, { line: '浦江线' })
    await click(page, '开这趟车')
    await page.waitForTimeout(60)
    await frames(page, 25)
    await page.keyboard.press('KeyR')
    await frames(page, 40)
    const said: string[] = [], slowing: string[] = []
    let isBraking = false, isDone = false
    for (let i = 0; i < 2000 && !isDone; i++) {
      const { message, kmh, handle } = await look(page)
      if (message !== said.at(-1)) said.push(message)
      // 看限速牌上还有多远，要减得不轻不重时才拉
      const next = /前方 (\d+) m 降到 35/.exec(await textOf(page, '.metro-limit-next')), need = ((kmh / 3.6) ** 2 - (32 / 3.6) ** 2) / 2 / Math.max(1, Number(next?.[1] ?? Infinity) - 10)
      isBraking ||= next !== null && need > 0.55
      if (isBraking && handle < 0 && kmh > 35 && message !== slowing.at(-1)) { slowing.push(message); if (slowing.length === 1) await shoot(page, '为限速减速') }
      isDone = isBraking && kmh <= 33
      const want = isBraking ? -60 : kmh < 73 ? 100 : 0
      if (Math.abs(want - handle) >= 5) for (let n = 0; n < Math.abs(want - handle) / 5; n++) await page.keyboard.press(want > handle ? 'KeyW' : 'KeyS')
      await frames(page, 1)
    }
    assert.ok(isDone, said.join('\n'))
    assert.ok(said.some((line) => /限速 35，到之前先减速/.test(line)), said.join('\n'))
    assert.ok(said.some((line) => /^正在加速/.test(line)), said.join('\n'))
    assert.ok(slowing.some((line) => /正在为前方限速 35 减速/.test(line)), slowing.join('\n'))
    assert.doesNotMatch(slowing.join('\n'), /刹得有点多|松一点/)
    await end()
  })

  test('手机值守：还有人赶车时关门键不亮；没有人了键亮起来，话里写着点哪个键，点了就走', { timeout: 120_000 }, async () => {
    const { page, finger, end } = await visit('', { size: PHONE })
    // 有没有人赶车是随机的，挑一个第一站就有人赶的
    const seed = Array.from({ length: 50 }, (_, i) => i + 1).find((own) => (stragglers(own, 5)[0] ?? 0) > 150) ?? assert.fail('没有这样的种子')
    await page.evaluate((own) => { crypto.getRandomValues = (box) => { if (box instanceof Uint32Array) box.fill(own); return box } }, seed)
    await click(page, /^练习和值守/)
    await page.getByRole('button', { name: /^浦江线/ }).last().click()
    await arriveInCab(page)
    const isLit = (): Promise<boolean> => page.evaluate(() => document.querySelector('.touch-close')?.classList.contains('is-ready') ?? false)
    const main = (): Promise<string> => page.locator('.metro-pilot-main').evaluate((node) => getComputedStyle(node).backgroundColor)
    let early = 0
    for (let i = 0; i < 600; i++) {
      const { message } = await look(page)
      if (/可以关门/.test(message)) break
      if (/赶着上车/.test(message)) { early++; assert.equal(await isLit(), false, message); if (early === 1) { assert.equal(await main(), 'rgba(0, 0, 0, 0)'); await shoot(page, '值守-等一等') } }
      await frames(page, 1)
    }
    assert.ok(early > 0, '没有人赶车')
    await frames(page, 2)
    assert.equal((await look(page)).message, '没有人赶车了，可以关门。点「关门」。')
    assert.ok(await isLit())
    assert.notEqual(await main(), 'rgba(0, 0, 0, 0)')
    await shoot(page, '值守-可以关门')
    await finger.tap('.touch-close')
    await frames(page, 60)
    assert.doesNotMatch((await look(page)).message, /可以关门/)
    await end()
  })

  test('按时到站：路上写着照这样开早还是晚；手机、平板都放得下', { timeout: 120_000 }, async () => {
    const { page, finger, end } = await visit('', { size: PHONE })
    await click(page, /^练习和值守/)
    await page.getByLabel('在哪条线').selectOption('9')
    await click(page, /^按时到站/)
    await arriveInCab(page)
    await frames(page, 10)
    assert.match(await textOf(page, CARD), /还剩 \d+ 秒$/)
    await finger.pull(0, 100)
    await finger.to()
    for (let i = 0; i < 600 && (await look(page)).kmh < 70; i++) await frames(page, 2)
    assert.match(await textOf(page, CARD), /还剩 \d+ 秒$/, '还在提速，先不说早晚')
    await finger.pull(100, 0)
    await finger.to()
    await frames(page, 5)
    assert.match(await textOf(page, CARD), /还剩 \d+ 秒，照这样开(正好|约[早晚] \d+ 秒)/)
    for (const size of [PHONE, SMALL, PAD]) {
      await page.setViewportSize(size)
      await page.waitForTimeout(60)
      await frames(page, 3)
      const box = await page.locator('.metro-limit').boundingBox(), lever = await page.locator('.touch-lever').boundingBox(), stop = await page.locator('.touch-emergency').boundingBox()
      assert.ok(box && lever && stop && box.x >= 0 && box.x + box.width <= lever.x + 1 && box.y + box.height <= stop.y, `${size.width} ${JSON.stringify([box, lever, stop])}`)
      await shoot(page, `按时-${size.width}`)
    }
    await end()
  })
})
