import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'

// 按侧开门和车站：生产构建、真 Chrome、真键盘和真鼠标。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/metro-doors` : null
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
const read = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''
const click = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\s*(C|Esc)?$`) }).first().click({ timeout: 5000 })
async function open(size = { width: 1440, height: 900 }) {
  const opened = await openHome(browser, size)
  await enterMetro(opened.page)
  return { ...opened, async end() { assert.deepEqual(opened.problems, []); await opened.context.close() } }
}
const chooseSide = (page: Page) => page.getByRole('checkbox', { name: /自己选开门侧/ }).check()
/** 离了起点，行程条上写的才是下一站 */
const underWay = (page: Page) => pilot(page, ({ kmh }) => kmh > 20)
/** 开到停准、还没开门的时候 */
const arrive = (page: Page, station: string) => pilot(page, (seen) => seen.station === station && seen.kmh === 0 && seen.message.startsWith('停准了'))
/** 跟车镜头平时在右后方，拖到左后方看左边的门 */
async function turnLeft(page: Page): Promise<void> {
  await page.mouse.move(900, 480)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(900 - i * 30, 480)
  await page.mouse.up()
  await frames(page, 3)
}
/** 车外的门键 */
const doorKey = (page: Page, name: '左门' | '右门') => page.locator('.hud-desk').getByRole('button', { name: new RegExp(`^${name}`) })

describe('按侧开门', { concurrency: 4 }, () => {
  for (const { circle, from, side, good, bad, shot } of [
    { circle: '内圈', from: '上海火车站', side: '右', good: '右门', bad: '左门', shot: '内圈' },
    { circle: '外圈', from: '海伦路', side: '左', good: '左门', bad: '右门', shot: '外圈' },
  ] as const) test(`宝山路${circle}：自己选开门侧，按错不开并说清楚，按对才开${side}门`, async () => {
    const { page, end } = await open()
    await pick(page, { line: '4 号线', route: circle, from, to: '宝山路' })
    await chooseSide(page)
    assert.match(await read(page, '.metro-doors'), new RegExp(`下一站开${side}门`))
    await shoot(page, `宝山路${shot}-1选车`)
    await begin(page)
    await underWay(page)
    assert.match(await read(page, '.metro-door'), new RegExp(`开${good} · 按 ${side === '左' ? 'Q' : 'E'} · 依据中文维基百科（二手）`))
    const there = await arrive(page, '宝山路')
    assert.match(there.message, new RegExp(`站台在${side}边`))
    await shoot(page, `宝山路${shot}-2停准`)
    // 先用键盘按错
    await page.keyboard.press(side === '左' ? 'KeyE' : 'KeyQ')
    await frames(page, 3)
    const wrong = await look(page)
    assert.match(wrong.message, new RegExp(`这边没有站台，门没开。站台在${side}边`))
    await shoot(page, `宝山路${shot}-3按错`)
    // 再到车外用鼠标：错的还是不开，对的打开
    await click(page, '看车外')
    await frames(page, 14)
    await doorKey(page, bad).click()
    await frames(page, 3)
    assert.match((await look(page)).message, /门没开/)
    await doorKey(page, good).click()
    await frames(page, 4)
    assert.equal((await look(page)).message, '正在开门。')
    await frames(page, 20)
    if (side === '左') await turnLeft(page)
    await shoot(page, `宝山路${shot}-4车外开门`)
    const over = await pilot(page, () => false)
    assert.equal(over.dialog, '宝山路到了')
    await end()
  })

  test('默认一键开门：站台在右边，点台面上左边的开门键也开对', async () => {
    const { page, end } = await open()
    await pick(page, { line: '4 号线', route: '内圈', from: '上海火车站', to: '宝山路' })
    await begin(page)
    await arrive(page, '宝山路')
    await page.locator('.key-openLeft').click()
    await frames(page, 4)
    assert.equal((await look(page)).message, '正在开门。')
    await end()
  })

  for (const { name, trip, station, side } of [
    { name: '港城路', trip: { line: '6 号线', route: '东方体育中心 → 港城路', from: '外高桥保税区北' }, station: '港城路', side: '右' },
    { name: '港城路10号线', trip: { line: '10 号线', route: '虹桥火车站 → 基隆路', from: '高桥', to: '港城路' }, station: '港城路', side: '右' },
    { name: '西岑', trip: { line: '17 号线', route: '虹桥火车站 → 西岑', from: '东方绿舟' }, station: '西岑', side: '左' },
    { name: '徐家汇', trip: { line: '1 号线', route: '莘庄 → 富锦路', from: '上海体育馆', to: '徐家汇' }, station: '徐家汇', side: '' },
  ] as const) test(`${name}：进站途中和停准以后都认得出，留下截图`, async () => {
    const { page, end } = await open()
    await pick(page, trip)
    await begin(page)
    const near = await pilot(page, (seen) => seen.station === station && seen.kmh > 0 && (seen.distanceM ?? Infinity) < 170)
    assert.equal(near.station, station)
    await shoot(page, `车站-${name}-1进站`)
    await arrive(page, station)
    if (side) assert.match(await read(page, '.metro-door'), new RegExp(`开${side}门`))
    await shoot(page, `车站-${name}-2停准`)
    await page.keyboard.press('KeyQ')
    await click(page, '看车外')
    await frames(page, 14)
    await shoot(page, `车站-${name}-3车外`)
    if (side === '左') {
      await turnLeft(page)
      await shoot(page, `车站-${name}-4车外左侧`)
    }
    await end()
  })

  test('没有资料的站：选车页、依据和行车条都说清楚，按哪个键都开', async () => {
    const { page, end } = await open()
    await pick(page, { line: '16 号线', route: '滴水湖 → 龙阳路', from: '华夏中路' })
    await chooseSide(page)
    assert.match(await read(page, '.metro-doors'), /下一站开门侧未知/)
    await click(page, '开门依据')
    assert.match(await read(page, 'dialog[open]'), /龙阳路.*未知/)
    await shoot(page, '开门依据')
    await page.keyboard.press('Escape')
    await begin(page)
    await underWay(page)
    assert.match(await read(page, '.metro-door'), /开门侧未知（看停哪个站台） · 按 Q 或 E/)
    const there = await arrive(page, '龙阳路')
    assert.match(there.message, /没有资料/)
    await page.keyboard.press('KeyE')
    await frames(page, 4)
    assert.equal((await look(page)).message, '正在开门。')
    await shoot(page, '龙阳路-未知')
    await end()
  })

  test('小窗口：选车、驾驶室、车外都放得下，不互相压着', async () => {
    const { page, end } = await open({ width: 1024, height: 640 })
    const faults = () => page.evaluate(`(() => {
      const shown = [...document.querySelectorAll('.metro button, .metro .hud-message, .metro-top > *, .metro-extra > *, .metro-summary, .metro-assist')].filter((node) => node.getClientRects().length > 0 && !node.closest('.atlas-stops, .metro-pick'))
      const box = (node) => node.getBoundingClientRect(), name = (node) => node.className + ' ' + node.textContent.slice(0, 12)
      const out = shown.filter((node) => { const b = box(node); return b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1 }).map((node) => name(node) + ' 出屏幕')
      const hits = shown.flatMap((one, i) => shown.slice(i + 1).filter((two) => { const a = box(one), b = box(two); return !one.contains(two) && !two.contains(one) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1 }).map((two) => name(one) + ' 压着 ' + name(two)))
      return [...out, ...hits]
    })()`)
    await pick(page, { line: '16 号线', route: '滴水湖 → 龙阳路' })
    await click(page, '大站车')
    await chooseSide(page)
    await frames(page, 5)
    await shoot(page, '小窗口-1选车')
    assert.deepEqual(await faults(), [])
    assert.ok(await page.locator('.atlas-stops').evaluate((node) => node.clientHeight) > 200, '站名至少看得到五行')
    await begin(page)
    await shoot(page, '小窗口-2驾驶室')
    assert.deepEqual(await faults(), [])
    await click(page, '看车外')
    await frames(page, 14)
    await shoot(page, '小窗口-3车外')
    assert.deepEqual(await faults(), [])
    assert.ok(await doorKey(page, '左门').isVisible() && await doorKey(page, '右门').isVisible())
    await end()
  })
})
