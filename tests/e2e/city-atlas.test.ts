import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { enterAtlas as enter, FAR_ENDS, labelFaults, openHome, used } from './city.app.ts'

// 正式页面上的全网漫游：从开始页进去，选线选站、坐车、换看法、换线，再去开已有的那一段。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city-atlas` : null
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
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click()
const frames = async (page: Page, count: number, ms = 100) => { for (let i = 0; i < count; i++) await page.clock.fastForward(ms) }
const place = (page: Page) => page.locator('.atlas-place').innerText()
const detail = (page: Page) => page.locator('.atlas-detail').innerText()
const zoomOf = async (page: Page) => Number(await page.getByRole('slider', { name: '镜头远近' }).getAttribute('aria-valuenow'))
const pressed = (page: Page, selector: string) => page.locator(`${selector}[aria-pressed=true]`).allInnerTexts()

async function pick(page: Page, line: string, route?: string, station?: string): Promise<void> {
  await page.locator('.atlas-lines').getByRole('button', { name: line, exact: false }).first().click()
  await frames(page, 1)
  if (route) { await click(page, route); await frames(page, 1) }
  if (station) await click(page, station)
  await frames(page, 2)
}
/** 站牌画在画布上，读不出字。每块画布各记各的（路名牌、店招另有画布），只取写着「示意站台」的那一块；按牌子上从上到下、从左到右念，与先画哪行无关 */
const BOARDS = `(() => {
  const { fillText } = CanvasRenderingContext2D.prototype, written = new Map(); let board = null
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) { let words = written.get(this.canvas); if (!words || words.length === 3) written.set(this.canvas, words = []); words.push({ text, x, y }); if (text === '示意站台') board = this.canvas; return fillText.call(this, text, x, y, ...rest) }
  Object.defineProperty(window, 'boardsByTest', { get: () => [...(written.get(board) ?? [])].sort((a, b) => a.y - b.y || a.x - b.x).map(({ text }) => text) })
})()`
/** 三维画面有多少种颜色，全黑或全白时只有一种 */
const tones = (page: Page) => page.locator('.atlas-window canvas').screenshot().then((shot) => page.evaluate(`(async (data) => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: 'image/png' })), c = new OffscreenCanvas(image.width, image.height).getContext('2d')
  c.drawImage(image, 0, 0); const { data: px } = c.getImageData(0, 0, image.width, image.height), seen = new Set()
  for (let i = 0; i < px.length; i += 400) seen.add((px[i] >> 4) * 256 + (px[i + 1] >> 4) * 16 + (px[i + 2] >> 4))
  return seen.size
})(${JSON.stringify(shot.toString('base64'))})`) as Promise<number>)

/** 三维画面里很暗和很亮的像素各占多少 */
const shades = (page: Page) => page.locator('.atlas-window canvas').screenshot().then((shot) => page.evaluate(`(async (data) => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: 'image/png' })), c = new OffscreenCanvas(image.width, image.height).getContext('2d')
  c.drawImage(image, 0, 0); const { data: px } = c.getImageData(0, 0, image.width, image.height); let dark = 0, bright = 0, sum = 0, count = 0
  for (let i = 0; i < px.length; i += 40) { const light = px[i] * 0.3 + px[i + 1] * 0.6 + px[i + 2] * 0.1; count++; sum += light; if (light < 45) dark++; if (light > 200) bright++ }
  return { dark: dark / count, bright: bright / count, mean: sum / count }
})(${JSON.stringify(shot.toString('base64'))})`) as Promise<{ dark: number; bright: number; mean: number }>)

/** 按钮都看得见、不相叠、够高、没被盖住；整页不出滚动条。站名表自己会滚，不算 */
async function layoutFaults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const faults: string[] = [], root = document.documentElement
    if (root.scrollHeight > innerHeight || root.scrollWidth > innerWidth) faults.push('出滚动条')
    const panel = document.querySelector('.atlas-panel'), list = document.querySelector('.atlas-stops')
    if (panel && panel.scrollHeight > panel.clientHeight + 1) faults.push('左栏装不下')
    if (list && list.clientHeight < 88) faults.push(`站名表只剩 ${list.clientHeight}`)
    const boxes = [...document.querySelectorAll('.atlas button, .atlas-place, .atlas-detail, .zoom-credit')].filter((node) => !node.closest('.atlas-stops') && node.getClientRects().length > 0).map((node) => ({ node, box: node.getBoundingClientRect() }))
    boxes.forEach(({ node, box }, i) => {
      const name = node.textContent ?? ''
      if (box.left < 0 || box.top < 0 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) faults.push(`出画面：${name}`)
      if (node instanceof HTMLButtonElement) {
        if (box.height < 44) faults.push(`太矮：${name}`)
        if (node.scrollWidth > node.clientWidth + 1) faults.push(`字装不下：${name}`)
        const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
        if (!hit || !node.contains(hit)) faults.push(`被盖住：${name}`)
      }
      for (const other of boxes.slice(i + 1)) if (box.left < other.box.right - 1 && other.box.left < box.right - 1 && box.top < other.box.bottom - 1 && other.box.top < box.bottom - 1) faults.push(`相叠：${name} / ${other.node.textContent}`)
    })
    return faults
  })
}

describe('上海全网漫游', { concurrency: 3 }, () => {
  for (const size of [{ width: 1920, height: 1080 }, { width: 1024, height: 640 }]) {
    const name = `${size.width}x${size.height}`
    test(`${name}：开始页一眼看到入口；全网、分支、高架、环线、地下、车头前方都看得到`, async (t) => {
      const { context, page, problems } = await openHome(browser, size, (fresh) => fresh.addInitScript({ content: BOARDS }))
      const entry = page.getByRole('button', { name: /上海全网/ })
      assert.ok(await entry.isVisible())
      await shoot(page, `${name}-0-开始页`)
      await enter(page)
      assert.equal(await page.locator('.atlas-lines button').count(), 21, '19 条地铁和轻轨，另有磁浮线和市域机场线')
      assert.ok(await page.locator('.zoom-label:visible').count() >= 5)
      assert.ok(await page.getByRole('link', { name: /OpenStreetMap/ }).isVisible())
      assert.deepEqual(await layoutFaults(page), [])
      await shoot(page, `${name}-1-全网`)
      const labels = await page.locator('.zoom-label:visible').allInnerTexts()
      for (const text of ['漫游列车', ...FAR_ENDS]) assert.ok(labels.includes(text), `全网没标 ${text}：${labels.join()}`)

      const stage = async (label: string, look: string, structure: string | null): Promise<void> => {
        await click(page, look)
        await frames(page, 25)
        const { draws } = await used(page)
        await frames(page, 1, 200)
        t.diagnostic(`${label}：每帧绘制 ${(await used(page)).draws - draws} 次，颜色 ${await tones(page)} 种，${await detail(page)}`)
        if (structure) assert.match(await detail(page), new RegExp(structure), label)
        assert.ok(await tones(page) > 12, `${label} 画面是空的`)
        assert.deepEqual(await layoutFaults(page), [], label)
        assert.deepEqual(await labelFaults(page), [], `${label}：标签被界面盖住`)
        await shoot(page, `${name}-${label}`)
      }
      await pick(page, '11 号线', '迪士尼 → 花桥')
      assert.equal(await page.locator('.atlas-route').count(), 4)
      await stage('2-11号线花桥支线', '全网', null)
      await pick(page, '3 号线', '上海南站 → 江杨北路', '虹口足球场')
      assert.equal(await place(page), '停在 虹口足球场')
      assert.ok(await page.locator('.atlas-stops').evaluate((list) => {
        const row = list.querySelector('[aria-current]')?.getBoundingClientRect(), box = list.getBoundingClientRect()
        return row !== undefined && row.top >= box.top && row.bottom <= box.bottom
      }), '站名表没有滚到当前站')
      const hidden = await page.evaluate(() => [...document.querySelectorAll('.zoom-label')].filter((label) => {
        const a = label.getBoundingClientRect(), b = document.querySelector('.zoom-tools')?.lastElementChild?.getBoundingClientRect()
        return a.width > 0 && b !== undefined && a.top < b.bottom
      }).map((label) => label.textContent))
      assert.deepEqual(hidden, [], '地名钻到按钮下面')
      await stage('3-3号线高架', '回到车头', '高架')
      await stage('4-3号线车头前方', '车头前方', '高架')
      assert.equal(await zoomOf(page), 0)
      await stage('5-3号线街区', '看街区', '高架')
      await pick(page, '1 号线', '莘庄 → 富锦路', '徐家汇')
      await stage('6-1号线地下', '回到车头', '地下')
      await stage('7-1号线地下车头前方', '车头前方', '地下')
      // 原来是一根灰管子，亮处只占 0.008；站厅该是亮的，出了站的隧道才该是暗的
      const hall = await shades(page)
      assert.ok(hall.bright > 0.05, `站厅亮处占 ${hall.bright.toFixed(3)}`)
      assert.deepEqual(await page.evaluate('window.boardsByTest'), ['徐家汇', '往 富锦路', '示意站台'], '站台上没有站名和方向')
      await click(page, '播放')
      await frames(page, 160)
      await click(page, '暂停')
      await frames(page, 2)
      assert.match(await place(page), /下一站 衡山路/)
      await shoot(page, `${name}-7-1号线隧道里`)
      const tunnel = await shades(page)
      const said = `隧道平均亮度 ${tunnel.mean.toFixed(0)}，站厅 ${hall.mean.toFixed(0)}；隧道暗处占 ${tunnel.dark.toFixed(3)}，亮处占 ${tunnel.bright.toFixed(3)}`
      t.diagnostic(said)
      // 比站厅暗得多，近处管壁不能照白，灯和钢轨仍要亮
      assert.ok(tunnel.mean < hall.mean * 0.65 && tunnel.dark > 0.12 && tunnel.bright > 0.002 && tunnel.bright < 0.03, said)
      await pick(page, '4 号线', '内圈')
      await stage('8-4号线环线', '全网', null)
      await pick(page, '10 号线', '虹桥火车站 → 基隆路')
      await stage('9-10号线支线', '全网', null)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('坐车：播放、停站、倍速、前后站、暂停、失焦停住；键盘和滚轮都管用', async () => {
    const { context, page, problems } = await openHome(browser)
    await enter(page)
    assert.equal(await place(page), '停在 徐家汇')
    await click(page, '回到车头')
    await frames(page, 20)
    await click(page, '播放')
    for (let i = 0; i < 100 && !/漫游车速 [1-9]/.test(await detail(page)); i++) await frames(page, 1)
    assert.equal(await place(page), '下一站 衡山路')
    const early = await detail(page)
    await frames(page, 20)
    assert.notEqual(await detail(page), early, '车没有动')
    await click(page, '16 倍')
    for (let i = 0; i < 200 && await place(page) !== '停在 衡山路'; i++) await frames(page, 1)
    assert.equal(await place(page), '停在 衡山路')
    assert.equal(await page.locator('.atlas-stop[aria-current]').innerText(), '衡山路')

    await page.keyboard.press('Space')
    await frames(page, 2)
    assert.ok(await page.getByRole('button', { name: '播放', exact: true }).isVisible())
    await page.keyboard.press('ArrowRight')
    await frames(page, 1)
    assert.equal(await place(page), '停在 常熟路')
    await click(page, '上一站')
    await frames(page, 1)
    assert.equal(await place(page), '停在 衡山路')

    const zoom = await zoomOf(page)
    await page.mouse.move(1200, 500)
    await page.mouse.wheel(0, 300)
    await frames(page, 15)
    assert.ok(await zoomOf(page) > zoom + 3)
    await page.keyboard.press('Minus')
    await frames(page, 15)
    assert.ok(await zoomOf(page) > zoom + 9)
    await page.keyboard.press('Digit0')
    await frames(page, 30)
    assert.equal(await zoomOf(page), 0)

    await click(page, '播放')
    await frames(page, 5)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await frames(page, 2)
    assert.ok(await page.getByRole('button', { name: '播放', exact: true }).isVisible(), '离开页面后还在走')
    const still = await detail(page)
    await frames(page, 20)
    assert.equal(await detail(page), still)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('拖动环绕、等轴、单独看一条线、终点折返、在换乘站换线', async () => {
    const { context, page, problems } = await openHome(browser)
    await enter(page)
    const canvas = page.locator('.atlas-window canvas')
    await click(page, '只看这条线')
    await frames(page, 2)
    assert.ok(await page.locator('.zoom-label:visible', { hasText: '富锦路' }).count() === 1)
    await click(page, '只看这条线')
    await click(page, '回到车头')
    await frames(page, 25)
    const before = await canvas.screenshot()
    await page.mouse.move(1100, 400)
    await page.mouse.down()
    await page.mouse.move(1400, 430, { steps: 3 })
    await page.mouse.up()
    await frames(page, 2)
    assert.ok(!before.equals(await canvas.screenshot()), '拖动没有环绕')
    await shoot(page, '环绕后')
    await click(page, '等轴')
    await frames(page, 20)
    assert.deepEqual(await pressed(page, '.zoom-tool'), ['等轴'])

    await click(page, '富锦路')
    await click(page, '16 倍')
    await click(page, '播放')
    for (let i = 0; i < 40 && (await pressed(page, '.atlas-route'))[0] !== '富锦路 → 莘庄'; i++) await frames(page, 1)
    assert.deepEqual(await pressed(page, '.atlas-route'), ['富锦路 → 莘庄'], '到终点没有折返')
    await click(page, '暂停')
    await click(page, '徐家汇')
    await frames(page, 2)
    await page.getByRole('button', { name: '换到11 号线' }).click()
    await frames(page, 2)
    assert.equal(await page.locator('.atlas-title').innerText(), '11 号线')
    assert.equal(await place(page), '停在 徐家汇')
    assert.match(await page.locator('.atlas-grade').innerText(), /从康新公路开到迪士尼/)
    assert.equal(await page.getByRole('button', { name: '进驾驶室开这条线，11 号线', exact: true }).isVisible(), true)
    assert.equal(await page.getByRole('button', { name: /去开/ }).isVisible(), false)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('从全网去开徐家汇 → 常熟路：就是原来的驾驶；漫游不留成绩；反复进出显存和监听不涨', async () => {
    const { context, page, problems } = await openHome(browser)
    const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))
    const kept = await saved()
    let listeners: number | undefined
    for (let round = 0; round < 3; round++) {
      await enter(page)
      const now = await used(page)
      listeners ??= now.listeners
      assert.equal(now.listeners, listeners, '监听越来越多')
      for (const look of ['回到车头', '全网', '车头前方']) { await click(page, look); await frames(page, 20) }
      await pick(page, `${round + 6} 号线`)
      await click(page, '回开始页')
      await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
      const left = await used(page)
      assert.ok(left.buffers === 0 && left.textures <= 6 * (round + 1) && left.contexts === round + 1, JSON.stringify(left))
      assert.equal(await page.locator('canvas').count(), 0)
    }
    assert.equal(await saved(), kept, '漫游动了存档')
    await enter(page)
    await click(page, /去开徐家汇/)
    await frames(page, 2, 20)
    assert.ok(await page.locator('.key-traction').isVisible())
    assert.equal(await page.locator('canvas').count() >= 1, true)
    assert.equal(await page.locator('.atlas').count(), 0)
    assert.match(await page.locator('.hud').innerText(), /徐家汇/)
    await shoot(page, '去开以后')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('资料读不到：说明原因，可以再读，也能回开始页', async () => {
    const { context, page } = await openHome(browser, undefined, (fresh) => fresh.route(/network.*\.json/, (route) => route.abort()))
    await click(page, /上海全网/)
    await page.getByText('全网资料没有读到').waitFor()
    await shoot(page, '没读到')
    await page.unroute(/network.*\.json/)
    await click(page, '再读一次')
    for (let i = 0; i < 400 && !await page.locator('.atlas-window canvas').count(); i++) { await page.waitForTimeout(15); await frames(page, 1, 20) }
    assert.ok(await page.locator('.atlas-window canvas').isVisible())
    await click(page, '回开始页')
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    await context.close()
  })
})
