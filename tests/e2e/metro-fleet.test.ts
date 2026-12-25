import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome, used } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'

// 各线的车和 16 号线的三种开法：生产构建、真 Chrome、真键盘。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-fleet` : null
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
const click = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\s*(C|Esc)?$`) }).first().click({ timeout: 5000 })
const read = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''
async function open(size = { width: 1440, height: 900 }) {
  const opened = await openHome(browser, size)
  await enterMetro(opened.page)
  return { ...opened, async end() { assert.deepEqual(opened.problems, []); await opened.context.close() } }
}
const driveTo = (page: Page, distanceM: number, cruiseKmh?: number) => pilot(page, (seen) => seen.kmh > 0 && seen.distanceM !== null && seen.distanceM <= distanceM, cruiseKmh === undefined ? {} : { cruiseKmh })
async function outside(page: Page, name: string): Promise<void> {
  await click(page, '看车外')
  await frames(page, 14)
  await shoot(page, name)
}

describe('各线车辆和特色交路', { concurrency: 3 }, () => {
  test('5 号线两支：选车页和行车条写明 4 节、6 节；来回换线不越占越多', async () => {
    const { page, end } = await open()
    for (const [route, cars, shot] of [['莘庄 → 闵行开发区', '4 节 C 型车', '闵行支线'], ['莘庄 → 奉贤新城', '6 节 C 型车', '奉贤支线'], ['闵行开发区 → 莘庄', '4 节 C 型车', '闵行支线回程'], ['奉贤新城 → 莘庄', '6 节 C 型车', '奉贤支线回程']] as const) {
      await pick(page, { line: '5 号线', route, from: '春申路' })
      assert.ok((await read(page, '.metro-fleet')).includes(cars))
      await shoot(page, `5号线-${shot}-1选车`)
      await begin(page)
      assert.ok((await read(page, '.metro-top')).includes(cars))
      await outside(page, `5号线-${shot}-2车外`)
      await page.keyboard.press('Escape')
      await click(page, '选线')
      await frames(page, 3)
    }
    const round = async () => {
      for (const [line, route] of [['5 号线', '莘庄 → 闵行开发区'], ['浦江线', '沈杜公路 → 汇臻路'], ['16 号线', '龙阳路 → 滴水湖'], ['5 号线', '奉贤新城 → 莘庄']] as const) { await pick(page, { line, route }); await begin(page); await page.keyboard.press('Escape'); await click(page, '选线'); await frames(page, 3) }
      const { buffers, textures, contexts, listeners } = await used(page)
      return { buffers, textures, contexts, listeners }
    }
    await round()
    const once = await round()
    assert.deepEqual(await round(), once)
    await end()
  })

  test('浦江线：4 节胶轮小车、导向梁、高架站；写明平时没有司机，照样能开能停', async () => {
    const { page, end } = await open()
    await pick(page, { line: '浦江线', route: '沈杜公路 → 汇臻路' })
    const card = await read(page, '.metro-fleet')
    assert.ok(card.includes('4 节胶轮小车') && card.includes('51 m') && /全自动/.test(card), card)
    await click(page, '车辆依据')
    const dialog = page.getByRole('dialog')
    assert.ok(await dialog.getByText('80 km/h').count() > 0)
    assert.ok(await dialog.getByRole('link').count() >= 3)
    await shoot(page, '浦江线-1依据')
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await begin(page)
    assert.match(await read(page, '.metro-top'), /手动体验/)
    await shoot(page, '浦江线-2虚拟台')
    await driveTo(page, 600)
    await shoot(page, '浦江线-3行驶')
    const next = await pilot(page, ({ canClose, station }) => canClose && station === '三鲁公路')
    assert.match(next.count, /^第 2 \/ 6 站/)
    await outside(page, '浦江线-4车外')
    await end()
  })

  test('16 号线大站车：高速通过三座小站，不催开门；停在新场；到终点能反方向开', async () => {
    const { page, end } = await open()
    await pick(page, { line: '16 号线', route: '龙阳路 → 滴水湖' })
    await click(page, '大站车')
    for (const [side, station] of [['起点', '罗山路'], ['终点', '新场']] as const) {
      await page.locator('.metro-ends button', { hasText: side }).first().click()
      await page.locator('.atlas-stops').getByRole('button', { name: new RegExp(`^${station}`) }).click()
    }
    assert.ok(await page.locator('.atlas-stops').getByRole('button', { name: /^周浦东/ }).isDisabled())
    await shoot(page, '16号线-1大站车选车')
    await begin(page)
    assert.deepEqual([(await look(page)).count.startsWith('第 1 / 2 站'), (await read(page, '.metro-passing')).includes('周浦东')], [true, true])
    // 开到离新场 9.2 km：周浦东就在前面几百米
    const near = await driveTo(page, 10_300, 116)
    assert.ok(near.kmh > 100, `只有 ${near.kmh}`)
    await shoot(page, '16号线-2驾驶室高速')
    let fastPass = 0
    const messages = new Set<string>(), done = await pilot(page, (seen) => {
      if (/不停/.test(seen.message) && seen.kmh > 100) fastPass++
      messages.add(seen.message)
      return seen.canClose
    }, { cruiseKmh: 116 })
    assert.ok(done.dialog === '新场到了' || done.station === '新场')
    assert.ok(fastPass > 0 && ![...messages].some((message) => message.includes('没有停')), [...messages].join('|'))
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '新场到了')
    assert.match(await read(page, 'dialog[open]'), /停了 1 站/)
    await click(page, '反方向开')
    await frames(page, 5)
    const back = await look(page)
    assert.deepEqual([back.station, back.count.startsWith('第 1 / 3 站')], ['新场', true])
    await end()
  })

  test('16 号线直达车：起讫只有龙阳路和滴水湖；全速通过华夏中路，车外看得到这座站', async () => {
    const { page, end } = await open()
    await pick(page, { line: '16 号线', route: '龙阳路 → 滴水湖' })
    await click(page, '直达车')
    assert.equal(await page.locator('.atlas-stops button:enabled').count(), 1)
    await shoot(page, '16号线-3直达车选车')
    await begin(page)
    assert.match((await look(page)).count, /^第 1 \/ 2 站/)
    // 华夏中路离滴水湖 54.38 km
    const near = await driveTo(page, 54_700, 116)
    assert.ok(near.kmh > 100 && near.message.includes('华夏中路'), JSON.stringify(near))
    await shoot(page, '16号线-4通过华夏中路')
    await click(page, '看车外')
    for (let i = 0; i < 60 && ((await look(page)).distanceM ?? 0) > 54_390; i++) await frames(page, 1)
    await shoot(page, '16号线-5车外过站')
    const after = await driveTo(page, 54_000, 116)
    assert.ok(after.kmh > 100 && after.station === '滴水湖' && !/没有停|停过/.test(after.message), JSON.stringify(after))
    assert.ok(!(await read(page, '.metro-passing')).includes('华夏中路'))
    await end()
  })

  test('直达车停在华夏中路按开门：说这趟不停这里，门不开；接着还能开走', async () => {
    const { page, end } = await open()
    await pick(page, { line: '16 号线', route: '龙阳路 → 滴水湖' })
    await click(page, '直达车')
    await begin(page)
    await driveTo(page, 54_460, 40)
    for (let i = 0; i < 40; i++) await page.keyboard.press('KeyS')
    for (let i = 0; i < 300 && (await look(page)).kmh > 0; i++) await frames(page, 1)
    await frames(page, 5)
    await page.keyboard.press('KeyQ')
    await frames(page, 2)
    const still = await look(page)
    assert.deepEqual([still.kmh, still.canClose, still.message], [0, false, '这趟车不停华夏中路，不能开门。'])
    await shoot(page, '16号线-6通过站不开门')
    const on = await pilot(page, ({ kmh }) => kmh > 30)
    assert.equal(on.station, '滴水湖')
    await end()
  })

  test('小窗口：选车页、依据和大站车的行车条都放得下', async () => {
    const { page, end } = await open({ width: 1024, height: 640 })
    const faults = () => page.evaluate(`(() => {
      const shown = [...document.querySelectorAll('.metro button, .metro .hud-message, .metro-top > *, .metro-summary')].filter((node) => node.getClientRects().length > 0 && !node.closest('.atlas-stops, .metro-pick'))
      const box = (node) => node.getBoundingClientRect(), name = (node) => node.className + ' ' + node.textContent.slice(0, 12)
      const out = shown.filter((node) => { const b = box(node); return b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1 }).map((node) => name(node) + ' 出屏幕')
      const hits = shown.flatMap((one, i) => shown.slice(i + 1).filter((two) => { const a = box(one), b = box(two); return !one.contains(two) && !two.contains(one) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1 }).map((two) => name(one) + ' 压着 ' + name(two)))
      return [...out, ...hits]
    })()`)
    await pick(page, { line: '16 号线', route: '滴水湖 → 龙阳路' })
    await click(page, '大站车')
    await frames(page, 5)
    await shoot(page, '小窗口-1选车')
    assert.deepEqual(await faults(), [])
    await begin(page)
    await shoot(page, '小窗口-2驾驶室')
    assert.deepEqual(await faults(), [])
    await outside(page, '小窗口-3车外')
    assert.deepEqual(await faults(), [])
    await end()
  })
})
