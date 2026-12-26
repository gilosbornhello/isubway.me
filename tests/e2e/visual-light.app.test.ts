import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { createDriver } from '../helpers/autodriver.ts'
import { AUTO } from '../../src/world/quality.ts'
import { enterAtlas } from './city.app.ts'
import { checkLayout } from './drive.layout.ts'
import { createRide,type Ride } from './drive.trip.ts'
import { look } from './loop.pilot.ts'

// T12 在正式页面上：生产构建、默认入口，在暂停页上真的点。画质和减闪马上生效，进度和操作不变；显卡丢了画面也能接着开。

const ORIGIN = 'http://127.0.0.1:4183'
const SIZE = { width: 1920, height: 1080 }
const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT}/light-app-shots` : null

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

async function open(options: BrowserContextOptions = {}) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: SIZE, ...options }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  const start = async (): Promise<Ride> => {
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    await page.clock.pauseAt(60_000 + await page.evaluate(() => Date.now()))
    await page.getByRole('radio', { name: '体验' }).check() // 这一档一直显示距离
    await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
    const ride = createRide(page)
    await ride.frame()
    return ride
  }
  return { context, page, problems, start }
}
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const flashing = (page: Page) => page.getByRole('checkbox', { name: /减少闪烁/ })
const canvasSize = (page: Page) => page.locator('.hud canvas').evaluate((node) => [(node as HTMLCanvasElement).width, (node as HTMLCanvasElement).height, node.clientWidth, node.clientHeight] as const)
/** 只要画布。对话框盖在上面，先藏起来，不然比的是勾没勾上 */
async function picture(page: Page): Promise<Buffer> {
  const show = (visibility: string) => page.evaluate((value) => { for (const node of document.querySelectorAll('dialog')) node.style.visibility = value }, visibility)
  await show('hidden')
  const shot = await page.locator('.hud canvas').screenshot()
  await show('')
  return shot
}
/** 页面时钟停着，三维画面不会重画，但浏览器合成界面层要一点真时间，早了会有一两个像素差一级。连着两张一样才算合成好 */
async function settled(page: Page): Promise<Buffer> {
  for (let last = await picture(page), i = 0; i < 20; i++) {
    await page.waitForTimeout(100)
    const next = await picture(page)
    if (next.equals(last)) return next
    last = next
  }
  return assert.fail('页面时钟停着，画面却一直在变')
}
const pause = async (page: Page) => {
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
}
const resume = (page: Page) => page.getByRole('button', { name: '继续' }).click()
/** 开到两站之间，手柄回零滑行 */
async function toTunnel(ride: Ride): Promise<void> {
  await ride.drive(createDriver(), ({ phase, train }) => phase === 'running' && train.v * 3.6 > 40)
  await ride.key('neutral')
  await ride.wait(1)
}

describe('车外和全网', { concurrency: 2 }, () => {
  /** 丢一次画面，由页面自己的时钟在 1.5 秒后还回来 */
  const loseFor = (page: Page, selector: string) => page.evaluate((where) => {
    const kill = document.querySelector<HTMLCanvasElement>(where)?.getContext('webgl2')?.getExtension('WEBGL_lose_context')
    kill?.loseContext()
    window.setTimeout(() => kill?.restoreContext(), 1500)
  }, selector)

  test('镜头在车外时丢了画面：城市不用重读，恢复后还在原处，画面和丢之前一样', async () => {
    const { context, page, problems, start } = await open(), ride = await start()
    await page.mouse.move(960, 380)
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 100); await ride.frame() }
    for (let i = 0; i < 300 && !await page.locator('.zoom[data-state=ready]').count(); i++) { await page.waitForTimeout(30); await ride.frame(20) }
    await ride.wait(2)
    await pause(page)
    await radio(page, '中').check() // 固定比例，前后才比得了
    // 暂停时镜头照样滑到位，等它停稳
    const settle = async () => { for (let i = 0; i < 40; i++) await page.clock.fastForward(100) }
    await settle()
    const before = await settled(page)
    await settle()
    assert.ok(before.equals(await settled(page)), '还没丢，画面自己就在变')
    await shoot(page, '车外-丢之前')
    await loseFor(page, '.hud canvas')
    await page.getByText('画面中断了，正在恢复。').waitFor()
    await page.clock.fastForward(1600)
    await page.getByText('画面恢复了').waitFor()
    await page.clock.fastForward(200)
    assert.ok(before.equals(await settled(page)), '恢复后和原来不一样')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('全网漫游：高密度屏的画布有上限；丢了画面会停车说明，恢复后接着看，退出不留东西', async (t) => {
    const { context, page, problems } = await open({ deviceScaleFactor: 2 })
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    await page.clock.pauseAt(60_000 + await page.evaluate(() => Date.now()))
    await enterAtlas(page)
    const area = async () => page.locator('.atlas-window canvas').evaluate((node) => { const { width, height, clientWidth, clientHeight } = node as HTMLCanvasElement; return { pixels: width * height, ratio: width / clientWidth, clientWidth, clientHeight } })
    const { pixels, ratio } = await area()
    t.diagnostic(`像素比 2 的屏上画 ${ratio.toFixed(2)} 倍，${(pixels / 1e6).toFixed(2)} 百万像素`)
    assert.ok(ratio > 1.2 && ratio < 2 && pixels <= AUTO.mostPixels, `${ratio}`)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await page.clock.fastForward(100)
    await loseFor(page, '.atlas-window canvas')
    await page.getByRole('alert').getByText('画面中断了，正在恢复。').waitFor()
    await page.clock.fastForward(100)
    assert.ok(await page.getByRole('button', { name: '播放', exact: true }).isVisible(), '没有停车')
    await page.clock.fastForward(1600)
    await page.getByRole('alert').waitFor({ state: 'detached' })
    for (let i = 0; i < 3; i++) await page.clock.fastForward(100)
    assert.equal(await page.locator('.atlas-window canvas').count(), 1)
    const shot = await page.locator('.atlas-window canvas').screenshot()
    assert.ok(shot.length > 100_000, '恢复后是一片空白')
    await shoot(page, '全网-恢复后')
    await page.getByRole('button', { name: '回开始页' }).click()
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    assert.equal(await page.locator('canvas').count(), 0)
    assert.deepEqual(problems, [])
    await context.close()
  })
})

describe('没有显卡计时扩展的浏览器', () => {
  test('全网漫游的自动：静止 15 秒不变糊；播放变慢就降；暂停不动；快了会升回来', async (t) => {
    const { context, page, problems } = await open()
    // 只藏掉扩展，并定死显卡一帧花多久；页面怎么量、怎么调都是真的
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype, { getExtension, fenceSync, getSyncParameter } = gl, own = { gpuMs: 4 }, readyAt = new WeakMap<WebGLSync, number>()
      let freeAt = 0 // 显卡一帧接一帧地做
      Object.assign(window, { gpuByTest: own })
      gl.getExtension = function (this: WebGL2RenderingContext, name: string) { return name === 'EXT_disjoint_timer_query_webgl2' ? null : (getExtension as (name: string) => unknown).call(this, name) } as typeof getExtension
      gl.fenceSync = function (...args) { const sync = fenceSync.apply(this, args); freeAt = Math.max(freeAt, performance.now()) + own.gpuMs; if (sync) readyAt.set(sync, freeAt); return sync }
      gl.getSyncParameter = function (sync, name) { return name !== gl.SYNC_STATUS ? getSyncParameter.call(this, sync, name) as unknown : performance.now() >= (readyAt.get(sync) ?? Infinity) ? gl.SIGNALED : gl.UNSIGNALED }
    })
    await page.reload()
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    await page.clock.pauseAt(60_000 + await page.evaluate(() => Date.now()))
    await enterAtlas(page)
    const canvas = page.locator('.atlas-window canvas'), scale = () => canvas.evaluate((node) => Math.round((node as HTMLCanvasElement).width / node.clientWidth * 10) / 10)
    const play = () => page.getByRole('button', { name: '播放', exact: true }).click(), rest = () => page.getByRole('button', { name: '暂停', exact: true }).click()
    const gpu = (ms: number) => page.evaluate((value) => { (window as unknown as { gpuByTest: { gpuMs: number } }).gpuByTest.gpuMs = value }, ms)
    const seen: [string, number][] = [], changes: string[] = []
    const roll = async (name: string, seconds: number) => {
      let last = await scale()
      for (let i = 1; i <= seconds * 2; i++) {
        await page.clock.runFor(500)
        const now = await scale()
        if (now !== last) changes.push(`${name}第 ${i / 2} 秒 ${last}→${now}`)
        last = now
      }
      seen.push([name, last])
    }
    await page.getByRole('button', { name: '回到车头' }).click()
    await roll('镜头落定', 5)
    await gpu(40)
    await roll('静止 15 秒', 15)
    await play()
    await roll('停站 4 秒，再慢放 4 秒', 8)
    await rest()
    await roll('再停 15 秒', 15)
    await gpu(4)
    await play()
    await roll('快放 12 秒', 12)
    await rest()
    t.diagnostic(seen.map(([name, value]) => `${name} ${value}`).join('，'))
    t.diagnostic(changes.join('，'))
    assert.deepEqual(seen.map(([, value]) => value), [1, 1, 0.9, 0.9, 1], seen.map(([name, value]) => `${name} ${value}`).join('，'))
    assert.deepEqual(problems, [])
    await context.close()
  })
})

describe('正式页面', { concurrency: 2 }, () => {
  test('开着车暂停换画质：四项都在，当场生效；车速、距离不变，继续后照常能开；重开和刷新后还记得', async () => {
    const { context, page, problems, start } = await open(), ride = await start()
    const full = await canvasSize(page)
    assert.deepEqual(full.slice(0, 2), full.slice(2), '自动从原尺寸开始')
    await toTunnel(ride)
    await pause(page)
    assert.ok(await radio(page, '自动').isChecked(), '默认是自动')
    // 开了几十秒，机器忙的话自动已经降过；降也只能落在 0.6 至 1 的整档上
    const before = await look(page), [autoWidth] = await canvasSize(page)
    assert.ok([0.6, 0.7, 0.8, 0.9, 1].some((scale) => autoWidth === Math.floor(full[2] * scale)), `自动的宽度 ${autoWidth}`)
    const shots: Record<string, Buffer> = {}
    for (const name of ['低', '中', '高'] as const) {
      await radio(page, name).check()
      const [width, height, shownWidth, shownHeight] = await canvasSize(page), scale = name === '低' ? 0.7 : 1
      assert.deepEqual([width, height], [Math.floor(shownWidth * scale), Math.floor(shownHeight * scale)], `${name}：没有当场换尺寸`)
      shots[name] = await picture(page)
      await shoot(page, `暂停-${name}`)
      const { kmh, distanceM, station } = await look(page)
      assert.deepEqual([kmh, distanceM, station], [before.kmh, before.distanceM, before.station], `${name}：进度变了`)
    }
    assert.ok(!shots['低']?.equals(shots['中'] ?? Buffer.alloc(0)), '低档和中档画得一样')
    await radio(page, '低').check()
    await resume(page)
    await page.clock.fastForward(20)
    await page.keyboard.press('KeyW')
    await page.clock.fastForward(100)
    const now = await look(page)
    assert.ok(now.handle > 0, '继续后手柄推不动')
    assert.ok(Math.abs(now.kmh - before.kmh) <= 1, `车速 ${before.kmh} → ${now.kmh}`)

    await pause(page)
    await page.getByRole('button', { name: '从头再开' }).click()
    await page.clock.fastForward(20)
    assert.equal((await canvasSize(page))[0], Math.floor(full[2] * 0.7), '重开后变回去了')
    await page.reload()
    await start()
    assert.equal((await canvasSize(page))[0], Math.floor(full[2] * 0.7), '刷新后没有记住')
    await pause(page)
    assert.ok(await radio(page, '低').isChecked())
    await checkLayout(page, 'light-pause', 'dialog')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('自动：显卡慢就一格格降；暂停时画面不动，尺寸也不动；去车外一趟，回来驾驶室还是原来的清晰度', async (t) => {
    const { context, page, problems, start } = await open()
    // 显卡忙不忙由不得测试：计时结果一律马上就有、固定 40 ms、没被打断。别的程序占满显卡时，真结果会迟到或作废。其余都是真的
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype, real = gl.getQueryParameter, { getParameter } = gl
      gl.getQueryParameter = function (query, name) { return name === gl.QUERY_RESULT ? 40e6 : name === gl.QUERY_RESULT_AVAILABLE ? true : real.call(this, query, name) as unknown }
      gl.getParameter = function (name) { return name === 0x8fbb ? false : getParameter.call(this, name) as unknown }
    })
    await page.reload()
    const ride = await start(), width = async () => (await canvasSize(page))[0], full = await width()
    // 时钟是假的，显卡是真的：每帧留一点真时间，让计时结果出得来
    const settle = () => page.waitForTimeout(40)
    const roll = async (seconds: number) => { for (let i = 0; i < seconds * 5; i++) { await ride.wait(0.2); await settle() } }
    let slowS = 0
    while (await width() === full && slowS < 8) { await roll(0.2); slowS += 0.2 }
    const slower = await width()
    assert.equal(slower, Math.floor(full * 0.9), '连续慢，应当降一格')
    assert.ok(slowS >= 3, `才慢了 ${slowS.toFixed(1)} 秒就降了`)
    await pause(page)
    await page.clock.fastForward(200)
    const still = await picture(page)
    for (let i = 0; i < 25; i++) { await page.clock.fastForward(200); await settle() }
    assert.equal(await width(), slower, '暂停时尺寸变了')
    assert.ok(still.equals(await picture(page)), '暂停时画面变了')
    await resume(page)
    await page.clock.fastForward(20)

    await page.mouse.move(960, 380)
    const home = await width(), outside: number[] = []
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 100); await ride.frame() }
    for (let i = 0; i < 300 && !await page.locator('.zoom[data-state=ready]').count(); i++) { await page.waitForTimeout(30); await ride.frame(20) }
    for (let i = 0; i < 3; i++) { await roll(4); outside.push(await width()) }
    assert.ok((outside.at(-1) ?? full) < home, `车外应当自己接着降：${outside.join()}`)
    await page.keyboard.press('Digit0')
    for (let i = 0; i < 25; i++) await ride.frame(80)
    t.diagnostic(`驾驶室 ${full} → ${home}，车外 ${outside.join(' → ')}，回来 ${await width()}`)
    assert.equal(await width(), home, '车外的快慢算到驾驶室头上了')
    // 从头再开是新的一趟：上一趟的快慢不带过来，从原尺寸重新量
    await pause(page)
    await page.getByRole('button', { name: '从头再开' }).click()
    for (let i = 0; i < 3; i++) await ride.frame(20)
    assert.equal(await width(), full, '从头再开以后还是糊的')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('减少闪烁：勾上当场变，灯影变匀，取消就恢复原样；系统要求减少动态效果时自动打开', async () => {
    const { context, page, problems, start } = await open(), ride = await start()
    await toTunnel(ride)
    await pause(page)
    await radio(page, '中').check() // 固定比例，前后才能逐像素比
    await page.clock.fastForward(200)
    assert.ok(!await flashing(page).isChecked())
    const usual = await settled(page)
    await flashing(page).check()
    assert.equal(await page.locator('.hud.is-steady').count(), 1)
    const calm = await settled(page)
    assert.ok(!usual.equals(calm), '画面没有变')
    await shoot(page, '暂停-减少闪烁')
    await flashing(page).uncheck()
    assert.equal(await page.locator('.hud.is-steady').count(), 0)
    assert.ok(usual.equals(await settled(page)), '取消后没有恢复原样')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('.hud.is-steady').waitFor()
    assert.ok(calm.equals(await settled(page)), '跟随系统和手动勾上应当一样')
    await resume(page)
    await pause(page)
    assert.ok(await flashing(page).isChecked() && await flashing(page).isDisabled(), '系统要求时不能关')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('显卡丢了画面：马上暂停并说明，恢复后自己重建，从原处接着开；不重开、不丢进度', async () => {
    const { context, page, problems, start } = await open(), ride = await start()
    await toTunnel(ride)
    const before = await look(page)
    const lose = () => page.evaluate(() => {
      const gl = document.querySelector<HTMLCanvasElement>('.hud canvas')?.getContext('webgl2'), kill = gl?.getExtension('WEBGL_lose_context')
      Object.assign(window, { killedByTest: kill })
      kill?.loseContext()
    })
    const restore = () => page.evaluate(() => { (window as unknown as { killedByTest: WEBGL_lose_context }).killedByTest.restoreContext() })
    for (const round of [1, 2]) {
      await lose()
      await page.getByText('画面中断了，正在恢复。').waitFor()
      assert.ok(await page.getByRole('button', { name: '继续' }).isDisabled(), '没有画面时不能继续')
      await page.keyboard.press('Escape')
      await page.clock.fastForward(1000)
      const stuck = await look(page)
      assert.deepEqual([stuck.kmh, stuck.distanceM], [before.kmh, before.distanceM], '没有画面时车还在走')
      if (round === 2) {
        await page.clock.fastForward(10_000)
        await page.getByRole('button', { name: '刷新页面' }).waitFor()
      }
      await restore()
      await page.getByText('画面恢复了').waitFor()
      assert.equal(await page.locator('.hud canvas').count(), 1)
      await shoot(page, `恢复-${round}`)
    }
    const after = await look(page)
    assert.deepEqual([after.kmh, after.distanceM, after.station], [before.kmh, before.distanceM, before.station])
    await resume(page)
    for (let i = 0; i < 5; i++) await page.clock.fastForward(100)
    const moving = await look(page)
    assert.ok(moving.distanceM !== null && before.distanceM !== null && moving.distanceM < before.distanceM, '继续后车不动')
    const first = await picture(page)
    await page.clock.fastForward(200)
    assert.ok(!first.equals(await picture(page)), '恢复后画面不动')
    // 三个新建的上下文都还清了，才退得干净
    await pause(page)
    await page.getByRole('button', { name: '退出' }).click()
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    assert.equal(await page.locator('canvas').count(), 0)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('没有画面时从头再开：先停着等，恢复后画的是新的一趟', async () => {
    const { context, page, problems, start } = await open({ reducedMotion: 'reduce' }), ride = await start()
    await toTunnel(ride)
    await page.evaluate(() => {
      const kill = document.querySelector<HTMLCanvasElement>('.hud canvas')?.getContext('webgl2')?.getExtension('WEBGL_lose_context')
      kill?.loseContext()
      window.setTimeout(() => kill?.restoreContext(), 1500)
    })
    await page.getByText('画面中断了，正在恢复。').waitFor()
    await page.getByRole('button', { name: '从头再开' }).click()
    await page.getByText('画面中断了，正在恢复。').waitFor()
    await page.getByText('还没发过车').waitFor()
    await checkLayout(page, 'light-pause-lost', 'dialog') // 字最多的一种
    await page.clock.fastForward(1600)
    await page.getByText('画面恢复了').waitFor()
    await resume(page)
    for (let i = 0; i < 3; i++) await page.clock.fastForward(20)
    const { station, kmh } = await look(page)
    assert.ok(station.includes('徐家汇') && kmh === 0)
    assert.deepEqual(problems, [])
    await context.close()
  })
})
