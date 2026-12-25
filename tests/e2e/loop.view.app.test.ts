import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import { createRide, type Ride } from './drive.trip.ts'
import { untilCab } from './loop.pilot.ts'

// T07 衔接：生产构建、默认入口，用真的键盘和鼠标切视角。只看画面和界面上的字，不碰应用内部。
// 场景里有没有车站、列车和人，靠数显卡实际收到的绘制和画面本身来判断。

const ORIGIN = 'http://127.0.0.1:4183'
const SIZE = { width: 1920, height: 1080 }
const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT.includes('/evidence/T10') ? ROOT : `${ROOT}/itrain/evidence/T10/steps`}/app-shots` : null
/** 灯色不同，全程各站都要留图 */
const STATIONS = ['徐家汇', '衡山路', '常熟路'] as const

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

/** 赶在页面脚本之前装上：数绘制次数、显存里的东西和丢失的上下文 */
const COUNTERS = `(() => {
  const seen = window.glByTest = { draws: 0, buffers: 0, textures: 0, contexts: 0 }
  const gl = WebGL2RenderingContext.prototype
  const wrap = (name, change) => { const real = gl[name]; gl[name] = function (...args) { change(args[0]); return real.apply(this, args) } }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) wrap(name, () => { seen.draws++ })
  wrap('createBuffer', () => { seen.buffers++ })
  wrap('deleteBuffer', (item) => { if (item) seen.buffers-- })
  wrap('createTexture', () => { seen.textures++ })
  wrap('deleteTexture', (item) => { if (item) seen.textures-- })
})()`
interface Used { readonly draws: number; readonly buffers: number; readonly textures: number }
const used = (page: Page): Promise<Used> => page.evaluate('({ ...window.glByTest })')

async function open(prepare?: (page: Page) => Promise<unknown>) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: SIZE }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
  await page.addInitScript({ content: COUNTERS })
  await prepare?.(page)
  await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await page.clock.pauseAt(60_000)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  await untilCab(page)
  const ride = createRide(page)
  await ride.frame()
  return { context, page, problems, ride }
}

const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const viewOf = async (page: Page) => (await page.locator('.key-view span').innerText()) === '看前方' ? 'left' : 'front'
const canvas = (page: Page) => page.locator('.hud canvas').screenshot()
/** 按一次 C，再走一帧 */
async function look(page: Page, ride: Ride): Promise<void> {
  await page.keyboard.press('KeyC')
  await ride.frame(20)
}
/** 这一帧实际画了多少次 */
async function drawsPerFrame(page: Page, ride: Ride): Promise<number> {
  const { draws } = await used(page)
  await ride.frame(20)
  return (await used(page)).draws - draws
}

describe('左侧视角', { concurrency: 2 }, () => {
  test('开完全程：每站驶入和左侧停站各留图；C 键和按钮切换，到 5 km/h 自己回前视；门和人在动，绘制不超过 110 次', async (t) => {
    const { context, page, problems, ride } = await open()
    const most = { front: 0, left: 0 }
    for (const [index, zh] of STATIONS.entries()) {
      if (index > 0) {
        await ride.drive(createDriver(), ({ train, stop }) => stop.stationIndex === index && stop.distanceM < 199 && train.v > 3)
        assert.equal(await viewOf(page), 'front')
        await shoot(page, `${zh}-驶入`)
        most.front = Math.max(most.front, await drawsPerFrame(page, ride))
        await page.keyboard.press('KeyC')
        await ride.frame(20)
        assert.equal(await viewOf(page), 'front', '开得快时按 C 不切')
        assert.equal(await page.locator('.hud-message').innerText(), '车速低于 5 km/h 才能看左侧站台。')
        await ride.drive(createDriver(), ({ phase }) => phase === 'stopped')
        await look(page, ride)
        assert.equal(await viewOf(page), 'left')
        await shoot(page, `${zh}-左侧-门未开`)
        const shut = await canvas(page)
        // 正式司机要自己开门
        await ride.key('openLeft')
        await ride.wait(1.4)
        assert.ok(!shut.equals(await canvas(page)), '门没有动')
        await shoot(page, `${zh}-左侧-门开到一半`)
        await ride.wait(1.8)
      } else {
        await shoot(page, `${zh}-前视`)
        await page.locator('.key-view').click()
        await ride.frame(20)
        assert.equal(await viewOf(page), 'left')
        await shoot(page, `${zh}-左侧-门开着`)
      }
      most.left = Math.max(most.left, await drawsPerFrame(page, ride))
      if (index === STATIONS.length - 1) break
      for (const second of [2, 4, 6]) {
        const before = await canvas(page)
        await ride.wait(2)
        assert.ok(!before.equals(await canvas(page)), '人没有动')
        await shoot(page, `${zh}-左侧-上车第${second}秒`)
      }
      await ride.drive(createDriver(), ({ phase }) => phase === 'readyToDepart')
      await shoot(page, `${zh}-左侧-门关好`)
      assert.equal(await viewOf(page), 'left', '门关好还没动，仍看左侧')
      // 动起来、还不到 5 km/h 时仍在左侧；到了 5 自己回来
      await ride.drive(createDriver(), ({ train }) => train.v * 3.6 > 2, 20)
      assert.equal(await viewOf(page), 'left')
      await ride.drive(createDriver(), ({ train }) => train.v * 3.6 >= 5, 20)
      await ride.frame(20)
      assert.equal(await viewOf(page), 'front', '到 5 km/h 没有回前视')
      await shoot(page, `${zh}-离站`)
    }
    t.diagnostic(`正式页面每帧绘制：驶入 ${most.front}，左侧 ${most.left}`)
    assert.ok(most.front > 20 && most.left > 20 && Math.max(most.front, most.left) <= 110, JSON.stringify(most))
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('暂停时按 C 不切；失焦、继续后视角和画面不变；重开区间和从头再开都回前视，人回到原处；反复重开显存不涨', async () => {
    const { context, page, problems, ride } = await open()
    await look(page, ride)
    const start = await canvas(page)
    await ride.wait(3)
    const boarding = await canvas(page)
    assert.ok(!start.equals(boarding))
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    await page.clock.fastForward(200) // 暂停时不足一步的余数归整，下一帧才画出停住的样子
    const paused = await canvas(page)
    await page.keyboard.press('KeyC')
    for (let i = 0; i < 30; i++) await page.clock.fastForward(100)
    assert.equal(await viewOf(page), 'left', '暂停时切了视角')
    assert.ok(paused.equals(await canvas(page)), '暂停时人还在动')
    await page.getByRole('button', { name: '继续' }).click()
    await page.clock.fastForward(20)
    assert.equal(await viewOf(page), 'left')

    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.getByText('刚才离开了页面').waitFor()
    await page.keyboard.press('KeyC')
    await page.clock.fastForward(200)
    assert.equal(await viewOf(page), 'left')

    await page.getByRole('button', { name: '从头再开' }).click()
    for (let i = 0; i < 2; i++) await page.clock.fastForward(20)
    assert.equal(await viewOf(page), 'front', '重开后没有回前视')
    await page.keyboard.press('KeyC')
    await page.clock.fastForward(20)
    assert.equal(await viewOf(page), 'left')

    // 发车后重开区间：已上车的人在车里，视角回前面
    await page.keyboard.press('KeyR')
    for (let i = 0; i < 60; i++) await page.clock.fastForward(100)
    await page.keyboard.down('KeyW')
    for (let i = 0; i < 30; i++) await page.clock.fastForward(100)
    await page.keyboard.up('KeyW')
    let settled: Used | undefined
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: i === 0 ? '重开这一区间' : '从头再开' }).click()
      for (let k = 0; k < 3; k++) await page.clock.fastForward(20)
      assert.equal(await viewOf(page), 'front')
      await page.keyboard.press('KeyC')
      await page.clock.fastForward(20)
      assert.equal(await viewOf(page), 'left', `第 ${i + 1} 次`)
      const { buffers, textures } = await used(page)
      if (i < 2) settled = { draws: 0, buffers, textures }
      else assert.deepEqual({ draws: 0, buffers, textures }, settled, `第 ${i + 1} 次重开多占了显存`)
    }
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '退出' }).click()
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    assert.equal(await page.locator('canvas').count(), 0)
    const left = await used(page)
    assert.equal(left.buffers, 0, '退出后显存里还有缓冲')
    assert.ok(left.textures <= 6, `退出后还有 ${left.textures} 张贴图`)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('鼠标拖动转头，松手 1.5 秒后回正；换视角和重开时回正；拖动不影响按键', async () => {
    // 画质定成「中」：这条量的是镜头，不是画质自动降档。「自动」也用中档，只是机器慢时会把整幅画小变糊；降档有自己的用例，见 visual-light.pace 和 loop.pause.app
    const { context, page, problems, ride } = await open((fresh) => fresh.addInitScript(() => localStorage.setItem('itrain:v1:settings', '{"quality":"medium"}')))
    const wait = async (ms: number) => { for (let at = 0; at < ms; at += 100) await page.clock.fastForward(100) }
    // 始发站的人会走动，画面不会完全一样；先关门、等人站定，只比隧道口方向
    await ride.key('close')
    await ride.wait(8)
    // 发车前的报站字幕要留 8.2 秒，盖在画布上会一起截进来，等它收走再取原样
    for (let i = 0; i < 50 && await page.locator('.hud-caption').innerText() !== ''; i++) await ride.frame()
    const differ = async (a: Buffer, b: Buffer) => page.evaluate(`(async ([a, b]) => {
      const read = async (data) => { const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: 'image/png' })); const c = new OffscreenCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0); return c.getImageData(0, 0, image.width, image.height).data }
      const [x, y] = [await read(a), await read(b)]; let sum = 0; for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]); return sum / x.length
    })(${JSON.stringify([a.toString('base64'), b.toString('base64')])})`) as Promise<number>
    const ahead = await canvas(page)
    await page.mouse.move(900, 300)
    await page.mouse.down()
    await page.mouse.move(700, 260, { steps: 4 })
    await wait(3000)
    const turned = await canvas(page)
    await shoot(page, '前视-转头看左前方')
    assert.ok(await differ(ahead, turned) > 8, '拖动没有转头')
    assert.ok(await differ(turned, await canvas(page)) < 1, '按着不放就不回正')
    await page.mouse.up()
    await wait(1400)
    assert.ok(await differ(turned, await canvas(page)) < 1, '不到 1.5 秒就动了')
    await wait(1000)
    assert.ok(await differ(ahead, await canvas(page)) < 1, '没有回正')

    await page.mouse.down()
    await page.mouse.move(1100, 300, { steps: 4 })
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    await page.mouse.up()
    await page.getByRole('button', { name: '继续' }).click()
    await page.mouse.move(500, 200, { steps: 4 })
    await wait(2500)
    assert.ok(await differ(ahead, await canvas(page)) < 1, '暂停打断的拖动没有结束')

    // 右键和仪表板上的拖动都不算
    await page.mouse.move(900, 300)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(600, 300)
    await wait(100)
    assert.ok(await differ(ahead, await canvas(page)) < 1)
    await page.mouse.up({ button: 'right' })
    await page.mouse.move(900, 300)
    await page.mouse.down()
    await page.mouse.move(700, 300)
    await page.keyboard.press('KeyC')
    await wait(100)
    assert.equal(await viewOf(page), 'left', '拖着也能按键')
    await page.mouse.up()
    assert.deepEqual(problems, [])
    await context.close()
  })
})

test('停在两站之间：左侧没有站台，按 C 说明原因，不把镜头放进管片里', async () => {
  const { context, page, problems, ride } = await open()
  await ride.drive(createDriver(), ({ phase, train }) => phase === 'running' && train.x > 11100)
  await ride.setHandle(-100)
  await ride.drive(() => ({ ...IDLE, handle: -1000 }), ({ train }) => train.v === 0)
  await look(page, ride)
  assert.equal(await viewOf(page), 'front')
  assert.equal(await page.locator('.hud-message').innerText(), '这里没有站台，进站停下后才能看左侧。')
  assert.deepEqual(problems, [])
  await context.close()
})

test('不再走步之后按 C 也不动：结算页盖着时视角不变', async () => {
  const { context, page, problems, ride } = await open()
  await ride.drive(() => IDLE, ({ clockS }) => clockS > 1)
  await ride.key('close')
  await ride.wait(6)
  // 三次紧急制动最快走到结算页
  for (let i = 0; i < 3; i++) {
    await ride.setHandle(100)
    await ride.wait(4)
    await ride.hold('emergency', 0.5)
    if (i === 2) break
    await ride.wait(8)
    await ride.setHandle(-100)
    await ride.wait(0.2)
    await ride.click('releaseEmergency')
    await ride.wait(0.2)
    await ride.key('neutral')
  }
  await page.getByRole('heading', { name: '本趟停止' }).waitFor()
  await page.keyboard.press('KeyC')
  await page.clock.fastForward(200)
  assert.equal(await viewOf(page), 'front')
  assert.deepEqual(problems, [])
  await context.close()
})
