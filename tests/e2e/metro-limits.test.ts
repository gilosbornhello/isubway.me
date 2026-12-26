import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, type Pick } from './metro.app.ts'

// 正式页面上的「按限速开」：限速牌、超速自动制动、到终点的成绩。司机只看画面上的字，只按键盘。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-limits` : null
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const choose = (page: Page, mode: string) => page.locator('.metro-mode').getByRole('button', { name: mode, exact: true }).click()

interface Sign { readonly limitKmh: number; readonly level: string; readonly next: string; readonly mode: string; readonly tone: string }
// 写成字符串：tsx 会给具名函数加上页面里没有的辅助函数
const sign = (page: Page): Promise<Sign> => page.evaluate(`(() => {
  const read = (name) => document.querySelector('.metro-limit-' + name)?.textContent ?? ''
  return { limitKmh: Number.parseFloat(read('kmh')), level: read('level'), next: read('next'), mode: read('mode'), tone: document.querySelector('.metro-limit')?.dataset.tone ?? '' }
})()`)

async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}

/** 看着限速牌开到终点。返回一路上见过的提示 */
async function drive(page: Page, onMoment?: (now: Sign & { kmh: number }) => Promise<void>): Promise<Set<string>> {
  const said = new Set<string>()
  let isBraking = false
  for (let i = 0; i < 4000; i++) {
    const seen = await look(page), { message, distanceM, kmh, handle, canClose } = seen
    if (seen.dialog !== null) return said
    said.add(message)
    let stepMs = 100
    if (message.startsWith('停准了')) { isBraking = false; await setHandle(page, handle, 0); await page.keyboard.press('KeyQ') } else if (canClose) await page.keyboard.press('KeyR')
    else if (/开门|关门|上下车/.test(message)) stepMs = 240
    else if (/停车点还有|停过了/.test(message)) {
      isBraking = false
      await page.keyboard.down('KeyF')
      await frames(page, 60)
      await page.keyboard.up('KeyF')
    } else if (distanceM !== null) {
      const now = await sign(page), v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM)
      await onMoment?.({ ...now, kmh })
      const [, far, unit, drop] = /^前方 ([\d.]+) (k?m) 降到 (\d+)$/.exec(now.next) ?? [], aheadM = Number(far) * (unit === 'km' ? 1000 : 1)
      // 离降速还远就照现在的限速开，近了按 0.5 m/s² 收
      const slowKmh = drop ? Math.sqrt((Number(drop) - 4) ** 2 + 2 * 0.5 * Math.max(0, aheadM - 30) * 12.96) : Infinity, targetKmh = Math.min(now.limitKmh - 4, slowKmh)
      isBraking ||= v > 0 && distanceM > 0 && needMs2 >= 0.6
      await setHandle(page, handle, isBraking ? -Math.max(5, Math.min(100, needMs2 * 100)) : Math.max(-70, Math.min(100, (targetKmh - kmh) * 10)))
    }
    await page.clock.fastForward(stepMs)
  }
  return assert.fail(`一直没有到：${JSON.stringify(await look(page))}`)
}

const RIDES: readonly (Pick & { readonly name: string; readonly lowKmh: number; /** 最低之外还要经过的限速 */ readonly alsoKmh?: readonly number[] })[] = [
  { name: '1号线', line: '1 号线', route: '富锦路 → 莘庄', from: '人民广场', to: '一大会址·黄陂南路', lowKmh: 50 },
  { name: '3号线', line: '3 号线', route: '江杨北路 → 上海南站', from: '江杨北路', to: '铁力路', lowKmh: 70 },
  // 40 是越行站侧线道岔的推定限速：普通车停侧线，从惠南东开出就在里面。后面弯道的 90、75 另外核
  { name: '16号线', line: '16 号线', route: '滴水湖 → 龙阳路', from: '惠南东', to: '惠南', lowKmh: 40, alsoKmh: [90, 75] },
  { name: '浦江线', line: '浦江线', route: '汇臻路 → 沈杜公路', from: '汇臻路', to: '东城一路', lowKmh: 35 },
]

describe('全网按限速开', { concurrency: 1 }, () => {
  for (const { name, lowKmh, alsoKmh = [], ...trip } of RIDES) {
    test(`${name}：看着限速牌开完一段，不触发防护，到终点有成绩和曲线`, async () => {
      const { context, page, problems } = await openHome(browser, { width: 1440, height: 900 })
      await enterMetro(page)
      await pick(page, trip)
      await choose(page, '按限速开')
      await frames(page, 2)
      await shoot(page, `${name}-1-选车`)
      await begin(page)
      const start = await sign(page)
      assert.deepEqual([start.level, start.mode], ['推定', '按限速开'])
      let isDropShot = false, isLowShot = false, lowestKmh = Infinity
      const seenKmh = new Set<number>()
      const said = await drive(page, async ({ limitKmh, next, kmh }) => {
        lowestKmh = Math.min(lowestKmh, limitKmh)
        seenKmh.add(limitKmh)
        if (!isDropShot && kmh > 25 && /^前方 \d+ m 降到/.test(next)) { isDropShot = true; await shoot(page, `${name}-2-前方降速`) }
        if (!isLowShot && limitKmh === lowKmh) { isLowShot = true; await shoot(page, `${name}-3-低限速段`) }
      })
      assert.equal(lowestKmh, lowKmh)
      assert.deepEqual(alsoKmh.filter((kmh) => !seenKmh.has(kmh)), [], `经过的限速：${[...seenKmh].join('、')}`)
      assert.ok(isDropShot)
      assert.deepEqual([...said].filter((words) => /正在自动制动|紧急制动/.test(words)), [])
      assert.ok([...said].some((words) => /^前方 .+ 限速 \d+，到之前先减速/.test(words)), [...said].join(' / '))
      assert.ok([...said].some((words) => /^(正在为前方限速|前方 .+ 限速 \d+。按住 S)/.test(words)), [...said].join(' / '))
      const review = page.locator('.metro-over .journey')
      await review.waitFor()
      assert.match(await review.locator('.result-total').innerText(), /\d+/)
      assert.match((await review.locator('.result-items').innerText()).replace(/\s+/g, ' '), /守限速 25\/25/)
      assert.match(await review.locator('.chart-legend').innerText(), /允许速度（推定）/)
      assert.match(await review.locator('path.chart-limit').getAttribute('d') ?? '', /^M/)
      assert.doesNotMatch(await page.locator('.metro-over').innerText(), /不计成绩/)
      await shoot(page, `${name}-4-到终点`)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('故意一直推：自动制动，降下来后回零就缓解；从上一站重开后限速牌照旧', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1024, height: 640 })
    await enterMetro(page)
    await pick(page, { line: '1 号线', route: '富锦路 → 莘庄', from: '人民广场', to: '一大会址·黄陂南路' })
    await choose(page, '按限速开')
    await frames(page, 2)
    await shoot(page, '小屏-1-选车')
    await begin(page)
    await page.keyboard.press('KeyR')
    await frames(page, 35)
    await setHandle(page, 0, 100)
    let isBraked = false
    for (let i = 0; i < 900 && !isBraked; i++) { await frames(page, 1); isBraked = (await look(page)).message.includes('正在自动制动') }
    assert.ok(isBraked)
    assert.equal((await sign(page)).tone, 'over')
    await shoot(page, '小屏-2-自动制动')
    const topKmh = (await look(page)).kmh
    await frames(page, 25)
    assert.ok((await look(page)).kmh < topKmh, '手柄还推着，车也在减速')
    await page.keyboard.press('KeyX')
    let isReleased = false
    for (let i = 0; i < 300 && !isReleased; i++) { await frames(page, 1); isReleased = (await sign(page)).tone !== 'over' }
    assert.ok(isReleased)
    const freed = await look(page)
    assert.ok(freed.kmh > 10, '缓解后还在走，不是刹停')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '从上一站重新发车' }).click()
    await frames(page, 3)
    assert.deepEqual([(await look(page)).kmh, (await sign(page)).limitKmh, (await sign(page)).tone], [0, 80, 'plain'])
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('轻松开：默认就是它，只显示限速；推过头也不自动制动，到终点没有成绩', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1440, height: 900 })
    await enterMetro(page)
    await pick(page, { line: '1 号线', route: '富锦路 → 莘庄', from: '人民广场', to: '一大会址·黄陂南路' })
    assert.equal(await page.locator('.metro-mode').getByRole('button', { name: '轻松开', exact: true }).getAttribute('aria-pressed'), 'true')
    await begin(page)
    await page.keyboard.press('KeyR')
    await frames(page, 35)
    await setHandle(page, 0, 100)
    let isFast = false
    for (let i = 0; i < 600 && !isFast; i++) { await frames(page, 1); const now = await sign(page); isFast = now.limitKmh === 50 && (await look(page)).kmh > 60 }
    assert.ok(isFast)
    const over = await look(page), now = await sign(page)
    assert.deepEqual([now.mode, now.level, now.tone], ['轻松开', '推定', 'plain'])
    assert.doesNotMatch(over.message, /限速|制动/)
    await shoot(page, '轻松开-超过推定限速')
    await drive(page)
    await page.locator('.metro-over .journey').waitFor()
    assert.equal(await page.locator('.metro-over .result-items').count(), 0)
    assert.match(await page.locator('.metro-over').innerText(), /不计成绩/)
    assert.deepEqual(problems, [])
    await context.close()
  })
})
