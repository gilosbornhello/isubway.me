import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

// 磁浮线：首页点得开，两个方向从头开到尾，表上到 450，页面写明手动开是游戏约定，手机横屏铺满。生产构建、真 Chrome。

const { visit, shoot } = useSite(4186, 'maglev')
const TRIPS = [['龙阳路 → 浦东1号2号航站楼', '龙阳路'], ['浦东1号2号航站楼 → 龙阳路', '浦东1号2号航站楼']] as const
interface Sign { readonly words: readonly { readonly rows: number; readonly right: number; readonly text: string }[]; readonly wide: number; readonly right: number; readonly apart: readonly boolean[]; readonly isWide: boolean }
const LONG = { timeout: 240_000 }
const usual = (page: Page) => page.getByRole('button', { name: /^照平时的方式开/ }).first().click()

describe('磁浮线', { concurrency: 2 }, () => {
  test('网慢时选磁浮：画法没下好以前不显示上一条线的方向，也开不了；改选机场线马上有方向；下好了磁浮的两个方向才出来', async () => {
    let release = (): void => undefined
    const held = new Promise<void>((done) => { release = done })
    const { page, end } = await visit('', { prepare: (own) => own.route('**/assets/maglev-kit-*', async (route) => { await held; await route.continue() }) })
    await enterMetro(page)
    const line = (name: string) => page.locator('.metro-pick').getByRole('button', { name, exact: true }), ways = page.locator('.atlas-routes button'), go = page.getByRole('button', { name: '开这趟车' })
    const old = await ways.allInnerTexts()
    assert.ok(old.length > 0)
    await line('磁浮线').click()
    await frames(page, 3)
    assert.equal(await ways.count(), 0)
    assert.match(await page.locator('.atlas-routes').innerText(), /正在下载/)
    assert.equal(await page.locator('.metro-pick .atlas-title').innerText(), '磁浮线')
    assert.ok(!await go.isVisible() && !await page.locator('.metro-ends').isVisible())
    await shoot(page, '慢网-还没装好')
    await line('市域机场线').click()
    await frames(page, 3)
    assert.match((await ways.allInnerTexts()).join(), /虹桥2号航站楼 → 浦东1号2号航站楼/)
    assert.ok(await go.isVisible())
    await line('磁浮线').click()
    await frames(page, 3)
    assert.equal(await ways.count(), 0)
    release()
    await ways.first().waitFor()
    assert.deepEqual(await ways.allInnerTexts(), TRIPS.map(([route]) => route))
    assert.ok(await go.isVisible())
    await end()
  })

  test('磁浮的画法没下成：说一声，方向回到原来选的那条线，照样能开', async () => {
    const { page } = await visit('', { prepare: (own) => own.route('**/assets/maglev-kit-*', (route) => route.abort()) })
    await enterMetro(page)
    const ways = page.locator('.atlas-routes button'), old = await ways.allInnerTexts(), title = await page.locator('.metro-pick .atlas-title').innerText()
    await page.locator('.metro-pick').getByRole('button', { name: '磁浮线', exact: true }).click()
    await page.getByText('磁浮线的画面没有读到').waitFor()
    assert.deepEqual(await ways.allInnerTexts(), old)
    assert.equal(await page.locator('.metro-pick .atlas-title').innerText(), title)
    assert.ok(await page.getByRole('button', { name: '开这趟车' }).isVisible())
    await page.context().close()
  })

  for (const [route, from] of TRIPS) test(`${route}：照平时的方式开到底，最高 300 km/h 上下，停准`, LONG, async (t) => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '磁浮线', route })
    await usual(page)
    await begin(page)
    let most = 0, done = false
    const said = new Set<string>()
    for (let i = 0; i < 4000 && !done; i++) {
      const seen = await look(page)
      said.add(seen.message)
      most = Math.max(most, seen.kmh || 0)
      if (seen.dialog !== null) { done = true; break }
      if (/按“/.test(seen.message)) await page.keyboard.press('Enter')
      await page.clock.fastForward(400)
    }
    assert.ok(done, `没有开到底：${JSON.stringify(await look(page))}`)
    t.diagnostic(`最高 ${most} km/h`)
    assert.ok(most >= 290 && most <= 300, `最高 ${most}`)
    // 离站还远的八分钟里，走到哪一步说哪一步
    const all = [...said].join('\n')
    // 往龙阳路的弯道在站前，过弯时已经在减速，说的是减速那句
    for (const words of [/列车自己加速，最高开到 300/, ...(from === '龙阳路' ? [/正在过弯道，这里限速 225/] : []), /到 300 了，约 \d+ 公里后开始减速/, /开始减速了，离.+还有 \d\.\d 公里/]) assert.match(all, words)
    t.diagnostic(/对面来车/.test(all) ? '这一趟会了车' : '这一趟没有会车')
    await shoot(page, `${route[0]}-到底`)
    await end()
  })

  for (const [route, from] of TRIPS) test(`手动从${from}开到底：只按键盘，开到 215 km/h，停准开门`, LONG, async () => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '磁浮线', route })
    await page.getByRole('button', { name: /^手动驾驶/ }).first().click()
    await begin(page)
    let most = 0
    const last = await pilot(page, ({ kmh }) => { most = Math.max(most, kmh || 0); return false }, { cruiseKmh: 215, fullBrakeMs2: 0.6 })
    assert.ok(last.dialog !== null, JSON.stringify(last))
    assert.ok(most > 205 && most < 225, `最高 ${most}`)
    await end()
  })

  for (const [route, from, isRain] of [[...TRIPS[0], false], [...TRIPS[1], true]] as const) test(`只照屏幕上的字从${from}开到底${isRain ? '，下雨' : ''}：一路推着保持 300，叫刹之前先说，不停在半路，停准`, LONG, async (t) => {
    const { page, end } = await visit()
    await enterMetro(page)
    await pick(page, { line: '磁浮线', route })
    if (isRain) for (let i = 0; i < 2; i++) await page.locator('.metro-trip .metro-cycle').nth(1).click()
    assert.match(await page.locator('.metro-trip .metro-cycle').nth(1).getAttribute('aria-label') ?? '', isRain ? /天气：雨/ : /天气：晴/)
    await page.getByRole('button', { name: /^手动驾驶/ }).first().click()
    await page.getByRole('button', { name: /^按限速开/ }).click()
    await begin(page)
    const said: string[] = []
    let was = '', ms = 0, goneMs = 0, stopMs = 0, most = 0, done = false
    for (let i = 0; i < 6000 && !done; i++) {
      const { message, kmh, handle, distanceM, canClose, dialog } = await look(page), told = /约 ([+−])(\d+)%/.exec(message)
      done = dialog !== null
      most = Math.max(most, kmh || 0)
      if (kmh > 0 && goneMs === 0) goneMs = ms
      if (kmh === 0 && goneMs > 0 && stopMs === 0) { stopMs = ms; assert.ok((distanceM ?? 0) < 60, `停在半路，离站 ${distanceM}`) }
      if (message !== was) { was = message; said.push(`${(ms / 1000).toFixed(1)} ${kmh} km/h ${handle}% 离站 ${distanceM}「${message}」`) }
      const to = message.startsWith('停准了') || /按 X/.test(message) ? 0 : told ? Number(told[2]) * (told[1] === '+' ? 1 : -1) : /按住 W 起动/.test(message) ? 100 : handle
      for (let n = Math.round((to - handle) / 5); n !== 0; n -= Math.sign(n)) await page.keyboard.press(n > 0 ? 'KeyW' : 'KeyS')
      if (message.startsWith('停准了')) await page.keyboard.press('KeyQ')
      else if (canClose) await page.keyboard.press('KeyR')
      else if (/按住 F/.test(message)) { await page.keyboard.down('KeyF'); await frames(page, 60); await page.keyboard.up('KeyF'); ms += 6000 }
      const step = (distanceM ?? 0) > 9000 && kmh > 200 ? 240 : 200
      await page.clock.fastForward(step)
      ms += step
    }
    assert.ok(done, said.slice(-5).join('\n'))
    t.diagnostic(`最高 ${most} km/h，走了 ${((stopMs - goneMs) / 1000).toFixed(0)} 秒\n${said.filter((line) => !/推着保持/.test(line)).join('\n')}`)
    assert.ok(most >= 293 && most <= 300, `最高 ${most}`)
    // 系统自己开，起步到停稳是 504 到 507 秒
    assert.ok(Math.abs((stopMs - goneMs) / 1000 - 505) <= 30, `${(stopMs - goneMs) / 1000} 秒`)
    const at = said.findIndex((line) => /该刹车了/.test(line)), words = said.join('\n')
    assert.ok(at > 0 && said.slice(0, at).some((line) => /准备刹车/.test(line)), words)
    assert.doesNotMatch(words, /自己滑|自动制动|紧急制动/)
    await end()
  })

  // 开头说的和路上说的是一回事，照着做就达到练习的目标
  const DRILLS = [
    { name: '按时到站', opens: /推满，再照提示的车速开/, says: /推着保持 \d+，正好准点/, never: /省电|手柄少动/, isGood: (score: number) => score <= 5, unit: /^差 (\d+\.\d) 秒$/ },
    { name: '最省电', opens: /先开到提示的车速，叫松手时再滑/, says: /推着保持 2[0-7]\d，省电又赶得上[^]*滑得到站了。按 X 收回牵引[^]*让车滑，不用推/, never: /保持 (29|30)\d|准点/, isGood: (score: number) => score < 400, unit: /^(\d+\.\d\d) 度$/ },
    { name: '最平稳', opens: /轻轻推到约 \+60%，稳住/, says: /推着保持 \d+，手柄少动/, never: /准点|省电|\+(6[5-9]|[7-9]\d|100)%/, isGood: (score: number) => score < 3, unit: /^颠簸 (\d+\.\d\d)$/ },
  ] as const
  for (const { name, opens, says, never, isGood, unit } of DRILLS) test(`练习「${name}」：照字开，开头和路上不矛盾，成绩达到目标`, LONG, async (t) => {
    const { page, end } = await visit()
    await page.getByRole('button', { name: /^练习和值守/ }).click()
    await page.getByLabel('在哪条线').selectOption('maglev')
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
    await arriveInCab(page)
    for (let i = 0; i < 40 && (await look(page)).message === ''; i++) await frames(page, 1)
    const first = (await look(page)).message, said: string[] = [], pushTo = Number(/约 \+(\d+)%/.exec(first)?.[1] ?? 100)
    assert.match(first, opens)
    let done = false, was = ''
    for (let i = 0; i < 6000 && !done; i++) {
      const { message, kmh, handle, distanceM, dialog } = await look(page), told = /约 ([+−])(\d+)%/.exec(message)
      done = dialog !== null
      if (message !== was) { was = message; if (message !== first) said.push(`${kmh} km/h ${handle}% 离站 ${distanceM}「${message}」`) }
      const to = message === first || /按住 W 起动/.test(message) ? pushTo : message.startsWith('停准了') || /按 X/.test(message) ? 0 : told ? Number(told[2]) * (told[1] === '+' ? 1 : -1) : handle
      for (let n = Math.round((to - handle) / 5); n !== 0; n -= Math.sign(n)) await page.keyboard.press(n > 0 ? 'KeyW' : 'KeyS')
      if (/按住 F/.test(message)) { await page.keyboard.down('KeyF'); await frames(page, 60); await page.keyboard.up('KeyF') }
      await page.clock.fastForward((distanceM ?? 0) > 9000 && kmh > 200 ? 240 : 200)
    }
    const words = said.join('\n'), score = await page.locator('.practice-score').innerText()
    t.diagnostic(`${score}；${await page.locator('.practice-end').innerText()}\n${said.filter((line, i) => line.slice(-12) !== said[i - 1]?.slice(-12) && !/保持 \d+/.test(said[i - 1] ?? '')).join('\n')}`)
    assert.ok(done, words)
    assert.match(words, says)
    assert.doesNotMatch(words, never)
    assert.ok(isGood(Number(unit.exec(score)?.[1] ?? NaN)), score)
    await end()
  })

  test('首页点一下就进驾驶室，选线页写明手动开是游戏约定、没有接触网', async () => {
    const { page, end } = await visit('?ride=maglev')
    await arriveInCab(page)
    assert.equal((await look(page)).station, '龙阳路')
    assert.match(await page.locator('.metro').innerText(), /现在最高 300 km\/h（公开）/)
    await end()
    const second = await visit()
    await enterMetro(second.page)
    await pick(second.page, { line: '磁浮线' })
    const words = await second.page.locator('.metro').innerText()
    assert.match(words, /手动开是游戏约定/)
    assert.match(words, /没有接触网/)
    assert.match(words, /限速 300 是公开的.*弯道 225 按半径推定/)
    assert.doesNotMatch(words, /各线真实的限速|限速按弯道推定/)
    const wet = second.page.locator('.metro-trip-note.is-basis').first()
    assert.match(await wet.textContent() ?? '', /磁浮车没有轮子，雨天不打滑/)
    // 换回地铁，说明也换回去
    await pick(second.page, { line: '2 号线' })
    assert.match(await wet.textContent() ?? '', /黏着系数/)
    assert.match(await second.page.locator('.metro').innerText(), /各线真实的限速、坡度和信号没有资料/)
    assert.match(words, /现在最高 300 km\/h，车的设计最高 430/)
    await second.end()
  })

  for (const [width, height] of [[568, 320], [667, 331], [734, 340], [844, 390], [1180, 746]] as const) test(`${width}×${height} 横屏：三位数的限速一行放得下，不压着别的；两位数的线照旧`, async () => {
    const measure = async (query: string) => {
      const { page, end } = await visit(query, { size: { width, height }, touch: true })
      await arriveInCab(page)
      // 写成字符串：转译器会往具名函数里塞页面上没有的帮手
      const seen = await page.evaluate<Sign>(`(() => {
        const box = (q) => document.querySelector(q)?.getBoundingClientRect(), sign = box('.metro-limit')
        const words = [...document.querySelector('.metro-limit-now').children].map((own) => { const range = document.createRange(); range.selectNodeContents(own); return { rows: range.getClientRects().length, right: own.getBoundingClientRect().right, text: own.textContent } })
        const apart = ['.touch-lever', '.hud-message', '.metro-pilot', '.metro-top'].map((q) => { const own = box(q); return !own || own.width === 0 || own.right <= sign.left + 1 || own.left >= sign.right - 1 || own.bottom <= sign.top + 1 || own.top >= sign.bottom - 1 })
        return { words, wide: sign.width, right: sign.right, apart, isWide: Boolean(document.querySelector('.metro-limit.is-wide')) }
      })()`)
      await shoot(page, `限速牌-${query.slice(6)}-${width}`)
      await end()
      return seen
    }
    const fast = await measure('?ride=maglev'), usualLine = await measure('?ride=3')
    assert.equal(fast.words[1]?.text, '300')
    assert.deepEqual(fast.words.map(({ rows }) => rows), [1, 1, 1], JSON.stringify(fast))
    assert.ok(fast.words.every(({ right }) => right <= fast.right - 4), JSON.stringify(fast))
    assert.deepEqual(fast.apart, [true, true, true, true], JSON.stringify(fast))
    assert.equal(usualLine.words[1]?.text.length, 2)
    assert.deepEqual([usualLine.isWide, Math.round(usualLine.wide)], [false, height < 500 ? 128 : 172], '两位数的线变样了')
  })

  for (const size of [{ width: 844, height: 390 }, { width: 1180, height: 746 }]) test(`${size.width}×${size.height} 横屏：画面铺满，手动能推起来`, async () => {
    const { page, end } = await visit('?ride=maglev', { size, touch: true })
    await arriveInCab(page)
    const box = await page.locator('.metro canvas').boundingBox()
    assert.deepEqual(box && [box.x, box.y, box.width, box.height].map(Math.round), [0, 0, size.width, size.height])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight))
    // 上下完客才关得上门，门关好才推得动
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
