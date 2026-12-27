import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import { FAR_ENDS, labelFaults, openHome, used, type Used } from './city.app.ts'
import { createRide, type Ride } from './drive.trip.ts'
import { untilCab } from './loop.pilot.ts'

// 正式页面上从驾驶室拉到全上海再回来：生产构建、默认入口，真的滚轮、键盘和鼠标。
// 影子内核一路跟跑（见 drive.trip.ts），缩放若动了里程、手柄或时间，读数就对不上。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city-drive` : null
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

const open = (size?: { width: number; height: number }, prepare?: (page: Page) => Promise<unknown>) => openHome(browser, size, prepare)
async function begin(page: Page): Promise<Ride> {
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  await untilCab(page)
  const ride = createRide(page)
  await ride.frame()
  return ride
}
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click()
/** 0 是驾驶室，100 是全上海 */
const zoomOf = async (page: Page) => Number(await page.getByRole('slider', { name: '镜头远近' }).getAttribute('aria-valuenow'))
/** 城市搭好之前镜头停在驾驶室里等。资料真的要读，所以真等 */
async function untilReady(page: Page, ride: Ride): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await page.locator('.zoom[data-state=ready]').count()) return
    await page.waitForTimeout(30)
    await ride.frame(20)
  }
  assert.fail('城市一直没有搭好')
}
/** 一格一格滚到 target 附近，再等镜头停下 */
async function wheelTo(page: Page, ride: Ride, target: number): Promise<void> {
  const { width, height } = page.viewportSize() ?? assert.fail()
  await page.mouse.move(width / 2, height * 0.35)
  for (let i = 0; i < 200; i++) {
    const left = target - await zoomOf(page)
    if (Math.abs(left) < 1.2) break
    await page.mouse.wheel(0, Math.sign(left) * Math.min(100, Math.abs(left) * 16))
    await ride.frame()
  }
  for (let i = 0; i < 12; i++) await ride.frame()
}
/** 只比三维画面，不比叠在上面的控件 */
async function picture(page: Page): Promise<Buffer> {
  const show = (value: string) => page.locator('.zoom, .hud-desk').evaluateAll((nodes, visibility) => { for (const node of nodes) if (node instanceof HTMLElement) node.style.visibility = visibility }, value)
  await show('hidden')
  const shot = await page.locator('.hud canvas').screenshot()
  await show('')
  return shot
}

/** 从驾驶室到全城的一路，每一处留图 */
const STAGES = [['室内揭顶', 4], ['车外跟车', 16], ['看整列车', 24], ['街区', 42], ['市区', 68], ['全上海', 100]] as const

describe('驾驶室和城市之间来回', { concurrency: 3 }, () => {
  for (const size of [{ width: 1920, height: 1080 }, { width: 1024, height: 640 }]) {
    const name = `${size.width}x${size.height}`
    test(`${name}：一进来就看得到入口；边开边拉到全上海再回来，车、手柄和时间一步不差`, async (t) => {
      const { context, page, problems } = await open(size), ride = await begin(page)
      const strip = page.locator('.zoom-strip'), box = await strip.boundingBox() ?? assert.fail('没有缩放条')
      assert.ok(await page.getByText('滚轮往后').isVisible(), '没有提示')
      for (const key of await page.locator('.hud-desk .hud-key').all()) {
        const other = await key.boundingBox()
        assert.ok(!other || other.x > box.x + box.width || other.x + other.width < box.x || other.y > box.y + box.height || other.y + other.height < box.y, '盖住了驾驶台按钮')
      }
      await shoot(page, `${name}-0-驾驶室`)
      await ride.key('close')
      await ride.drive(() => IDLE, ({ doors }) => doors.locked)
      await ride.setHandle(60)
      await page.mouse.move(size.width / 2, size.height * 0.35)
      await page.mouse.wheel(0, 100)
      await ride.frame(20)
      await untilReady(page, ride)
      let last = 0
      for (const [i, [label, target]] of STAGES.entries()) {
        await wheelTo(page, ride, target)
        const { draws } = await used(page)
        await ride.frame(20)
        const drawn = (await used(page)).draws - draws
        t.diagnostic(`${label}：每帧绘制 ${drawn} 次，车速 ${(ride.now().train.v * 3.6).toFixed(0)} km/h`)
        assert.ok(drawn > 5 && drawn <= 220, `${label} ${drawn}`)
        const now = await zoomOf(page)
        assert.ok(now > last, '没有拉远')
        last = now
        await ride.check()
        await shoot(page, `${name}-${i + 1}-${label}`)
        assert.deepEqual(await labelFaults(page), [], `${label}：标签被界面盖住`)
      }
      const labels = await page.locator('.zoom-label:visible').allInnerTexts()
      for (const text of ['你的列车', ...FAR_ENDS]) assert.ok(labels.includes(text), `全上海没标 ${text}：${labels.join()}`)
      for (const key of await page.locator('.hud-desk .hud-key:visible, .zoom-tool:visible').all()) assert.ok(((await key.boundingBox())?.height ?? 0) >= 44, '按钮太矮')
      assert.ok(await page.locator('.zoom-card').isVisible())
      assert.match(await page.locator('.zoom-card').innerText(), /^衡山路 约 \d+ m\s+\d+ km\/h\s+限速 80\s+手柄 \+60%$/)
      assert.ok(await page.locator('.zoom-label').count() >= 5, '全城图上没有标注')
      assert.ok(await page.getByRole('link', { name: /OpenStreetMap/ }).isVisible())
      await page.keyboard.press('Digit0')
      for (let i = 0; i < 25; i++) await ride.frame(80)
      assert.equal(await zoomOf(page), 0)
      await shoot(page, `${name}-7-回到驾驶室`)
      await ride.check()
      await page.locator('.key-traction').waitFor()
      assert.equal(await page.locator('.zoom-card').isVisible(), false)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('停着的时候来回一趟，驾驶室画面和出去之前一样；半路改主意也不跳', async () => {
    // 「自动」在机器忙的时候会降低清晰度，两张图就不一样大了。这里比的是镜头回没回原处，所以固定用中档
    const { context, page, problems } = await open(undefined, (own) => own.addInitScript(() => localStorage.setItem('itrain:v1:settings', JSON.stringify({ quality: 'medium' })))), ride = await begin(page)
    await ride.key('close')
    await ride.wait(8)
    const home = await picture(page)
    await page.keyboard.press('Minus')
    await ride.frame(20)
    await untilReady(page, ride)
    await wheelTo(page, ride, 60)
    assert.ok(!home.equals(await picture(page)))
    await wheelTo(page, ride, 30)
    await wheelTo(page, ride, 50)
    await click(page, /回驾驶室/)
    for (let i = 0; i < 25; i++) await ride.frame(80)
    const back = await picture(page)
    const difference = await page.evaluate(`(async ([a, b]) => {
      const read = async (data) => { const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: 'image/png' })); const c = new OffscreenCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0); return c.getImageData(0, 0, image.width, image.height).data }
      const [x, y] = [await read(a), await read(b)]; let sum = 0; for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]); return sum / x.length
    })(${JSON.stringify([home.toString('base64'), back.toString('base64')])})`) as number
    assert.ok(difference < 0.5, `平均差 ${difference}`)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('在车外照样开车：按键、画面按钮、拖动环绕、C 键说明、暂停停住、失焦、重开回驾驶室', async () => {
    const { context, page, problems } = await open(), ride = await begin(page)
    await click(page, '拉远')
    await ride.frame(20)
    await untilReady(page, ride)
    await wheelTo(page, ride, 24)
    await ride.click('close')
    await ride.drive(() => IDLE, ({ doors }) => doors.locked)
    await ride.click('traction')
    await ride.click('traction')
    await ride.frame()
    await ride.click('brake')
    await ride.frame()
    await ride.check()
    await ride.setHandle(100)
    await ride.wait(3)
    assert.ok(ride.now().train.v > 1)

    const before = await picture(page)
    await page.mouse.move(960, 300)
    await page.mouse.down()
    await page.mouse.move(1260, 340, { steps: 4 })
    await ride.frame(20)
    await page.mouse.up()
    assert.ok(!before.equals(await picture(page)), '拖动没有环绕')
    await shoot(page, '环绕后')
    await page.keyboard.press('KeyC')
    await ride.frame(20)
    assert.equal(await page.locator('.hud-message').innerText(), '现在在车外看。先回驾驶室，再看左侧站台。')
    assert.equal(await page.locator('.key-view span').innerText(), '看左侧站台')

    const zoom = await zoomOf(page)
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    await page.clock.fastForward(200)
    const still = await picture(page)
    await page.keyboard.press('Minus')
    await page.mouse.wheel(0, 300)
    for (let i = 0; i < 20; i++) await page.clock.fastForward(100)
    assert.equal(await zoomOf(page), zoom, '暂停时还能缩放')
    assert.ok(still.equals(await picture(page)), '暂停时画面还在动')
    await click(page, '继续')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.getByText('刚才离开了页面').waitFor()
    assert.equal(await zoomOf(page), zoom)
    await click(page, '从头再开')
    for (let i = 0; i < 3; i++) await page.clock.fastForward(20)
    assert.equal(await zoomOf(page), 0, '重开后没有回驾驶室')
    assert.ok(await page.locator('.key-traction').isVisible())
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('左侧视角里也能拉远；反复来回和反复进出，显存和监听都不涨，始终一个上下文', async () => {
    const { context, page, problems } = await open()
    let settled: Partial<Used> | undefined, first: number | undefined
    for (let round = 0; round < 3; round++) {
      const ride = await begin(page)
      const { listeners } = await used(page)
      first ??= listeners
      assert.equal(listeners, first, '监听越来越多')
      await page.keyboard.press('KeyC')
      await ride.frame(20)
      await page.keyboard.press('Minus')
      await ride.frame(20)
      assert.equal(await page.locator('.key-view span').innerText(), '看左侧站台', '先回到前视再拉远')
      await untilReady(page, ride)
      settled = undefined
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Minus')
        for (let k = 0; k < 8; k++) await ride.frame()
        await click(page, '看全城')
        for (let k = 0; k < 25; k++) await ride.frame()
        assert.equal(await zoomOf(page), 100)
        await click(page, /回驾驶室/)
        for (let k = 0; k < 25; k++) await ride.frame()
        const { buffers, textures } = await used(page)
        if (i < 2) settled = { buffers, textures }
        else assert.deepEqual({ buffers, textures }, settled, `第 ${i + 1} 次来回多占了显存`)
      }
      await page.keyboard.press('Escape')
      await click(page, '退出')
      await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
      const left = await used(page)
      assert.ok(left.buffers === 0 && left.textures <= 6 * (round + 1) && left.contexts === round + 1, JSON.stringify(left))
      assert.equal(await page.locator('canvas, .zoom').count(), 0)
    }
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('城市资料读不到：说明原因，留在驾驶室照常开；再拉一次会重试', async () => {
    const { context, page } = await open(undefined, (fresh) => fresh.route(/corridor.*\.json/, (route) => route.abort())), ride = await begin(page)
    await page.keyboard.press('Minus')
    // 先要读完城市的脚本才轮到资料，机器忙时不止两秒，和 untilReady 等得一样久
    for (let i = 0; i < 200 && !await page.locator('.zoom[data-state=failed]').count(); i++) { await page.waitForTimeout(30); await ride.frame(20) }
    assert.ok(await page.getByText('城市资料没有读到').isVisible())
    await ride.wait(1)
    assert.equal(await zoomOf(page), 0)
    await ride.key('close')
    await ride.wait(1)
    await ride.check()
    await page.unroute(/corridor.*\.json/)
    await page.keyboard.press('Minus')
    await untilReady(page, ride)
    await context.close()
  })
})
