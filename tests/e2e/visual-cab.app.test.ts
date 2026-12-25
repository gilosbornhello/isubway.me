import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { needleAngle } from '../../src/world/gauges.ts'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import { createRide, readNeedles } from './drive.trip.ts'
import { look, setHandle } from './loop.pilot.ts'

// T11 正式页面：生产构建、默认入口，真的键盘和鼠标。两种窗口各留图，关掉顶栏开完全程，量实际用量。

const ORIGIN = 'http://127.0.0.1:4183'
const LARGE = { width: 1920, height: 1080 }, SMALL = { width: 1024, height: 640 }
const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT.includes('/evidence/T11') ? ROOT : `${ROOT}/itrain/evidence/T11`}/cab-app-shots` : null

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

/** 赶在页面脚本之前装上：数绘制、上下文和显存里的东西 */
const COUNTERS = `(() => {
  const seen = window.glByTest = { draws: 0, buffers: 0, textures: 0, contexts: 0 }, gl = WebGL2RenderingContext.prototype
  const wrap = (name, change) => { const real = gl[name]; gl[name] = function (...args) { change(args[0]); return real.apply(this, args) } }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) wrap(name, () => { seen.draws++ })
  wrap('createBuffer', () => { seen.buffers++ }); wrap('deleteBuffer', (item) => { if (item) seen.buffers-- })
  wrap('createTexture', () => { seen.textures++ }); wrap('deleteTexture', (item) => { if (item) seen.textures-- })
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && kind.startsWith('webgl') && !this.countedByTest) { this.countedByTest = true; seen.contexts++ }
    return context
  }
})()`
const used = (page: Page): Promise<Record<'draws' | 'buffers' | 'textures' | 'contexts', number>> => page.evaluate('({ ...window.glByTest })')

async function open(size: { readonly width: number; readonly height: number }, { isClockHeld = true, settings = {} } = {}) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: size }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
  await page.addInitScript({ content: COUNTERS })
  if (isClockHeld) await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  if (Object.keys(settings).length > 0) {
    // 设置页归 T16，先照存储的格式写好再打开
    await page.getByRole('radio', { name: '体验' }).check()
    await page.evaluate((changes) => {
      const saved = JSON.parse(localStorage.getItem('itrain:v1:settings') ?? '{}') as Record<string, unknown>
      localStorage.setItem('itrain:v1:settings', JSON.stringify('value' in saved ? { ...saved, value: { ...saved.value as object, ...changes } } : { ...saved, ...changes }))
    }, settings)
    await page.reload()
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  }
  if (isClockHeld) await page.clock.pauseAt(60_000)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  return { context, page, problems }
}
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

for (const size of [LARGE, SMALL]) {
  const name = `${size.width}x${size.height}`
  test(`${name}：静止、弯道、开门、转头、告警各留图；从画面像素量，两根针都对得上`, async () => {
    const { context, page, problems } = await open(size), ride = createRide(page)
    const checkNeedles = async () => {
      const { train, atc } = ride.now(), seen = await readNeedles(page), wanted = [train.v * 3.6, atc.codeKmh].map((kmh) => needleAngle(kmh) * 180 / Math.PI)
      assert.ok(Math.abs(seen.speed - (wanted[0] ?? NaN)) <= 1 && Math.abs(seen.limit - (wanted[1] ?? NaN)) <= 1, `${JSON.stringify(seen)} ${wanted.join(' ')}`)
    }
    await ride.frame()
    await ride.key('close')
    await ride.drive(() => IDLE, ({ doors }) => doors.locked)
    await checkNeedles()
    await shoot(page, `静止-${name}`)
    await ride.drive(createDriver(), ({ phase, stop }) => phase === 'running' && stop.distanceM < 199)
    await checkNeedles()
    await shoot(page, `进站-${name}`)
    await ride.drive(createDriver(), ({ phase }) => phase === 'stopped')
    await shoot(page, `停准-${name}`)
    // 停车线在车头旁边，往右下看侧窗
    const turn = async (rightPx: number, downPx: number, shot: string) => {
      await page.mouse.move(size.width / 2, size.height * 0.3)
      await page.mouse.down()
      await page.mouse.move(size.width / 2 + rightPx, size.height * 0.3 + downPx, { steps: 3 })
      await ride.frame(20)
      await shoot(page, `${shot}-${name}`)
      await page.mouse.up()
      await ride.wait(2.6)
    }
    await turn(230, 0, '停准后转头看右前')
    await turn(-260, 20, '停准后转头看左窗')
    await ride.key('openLeft')
    await ride.wait(2)
    await page.keyboard.press('KeyC')
    await ride.frame(20)
    await shoot(page, `开门看左侧-${name}`)
    await page.keyboard.press('KeyC')
    await ride.drive(createDriver(), ({ phase, stop }) => phase === 'running' && stop.stationIndex === 2 && stop.distanceM < 420)
    await checkNeedles()
    await shoot(page, `弯道-${name}`)
    await ride.hold('emergency', 0.5)
    await ride.drive(() => ({ ...IDLE }), ({ clockS }) => clockS % 1 > 0.2 && clockS % 1 < 0.3, 20) // 红灯亮着的半秒中间
    assert.equal((await look(page)).message, '紧急制动，停稳前不能缓解。')
    await shoot(page, `紧急制动-${name}`)
    assert.deepEqual(problems, [])
    await context.close()
  })
}

test('关掉顶栏开完全程：只凭台面上的车速、限速、灯和提示句，加一只表，后两站都停准开门', async (t) => {
  const { context, page, problems } = await open(LARGE, { settings: { showTopBar: false } })
  await page.clock.fastForward(100)
  assert.equal(await page.locator('.hud-top').isVisible(), false)
  // 顶栏的字也从页面上拿掉，司机想偷看都没有
  await page.locator('.hud-top').evaluate((node) => { new MutationObserver(() => { for (const cell of node.querySelectorAll('dt, dd')) if (cell.textContent) cell.textContent = '' }).observe(node, { childList: true, characterData: true, subtree: true }) })

  /** 自己估的离停车点多远，m。没到该减速时不知道 */
  let leftM: number | null = null
  let isCreeping = false, hasMoved = false, elapsedMs = 0
  /** 每次到站开门时亮着的灯 */
  const stops: string[] = [], creeps: string[] = []
  for (let i = 0; i < 6000; i++) {
    const { message, kmh, handle, lamps, canClose, dialog } = await look(page), v = kmh / 3.6
    if (dialog !== null) break
    let stepMs = 100
    const isParked = message.startsWith('停准了') || message.startsWith('停过')
    if (hasMoved && !lamps.includes('门关好')) stops.push(lamps.join('、'))
    hasMoved = lamps.includes('门关好') && (hasMoved || kmh > 0)
    if (message.startsWith('停短') && !isCreeping) creeps.push(message.slice(0, 9))
    if (!lamps.includes('门关好')) {
      leftM = null
      isCreeping = false
      if (canClose || message === '按 R 关门。') await page.keyboard.press('KeyR')
    } else if (message.startsWith('停短')) {
      leftM = Number.parseFloat(message.slice(2)) - 0.1
      isCreeping = true
      if (handle > -100) await setHandle(page, handle, -100)
      else await page.keyboard.press('KeyF')
    } else if (message.startsWith('停过')) await page.getByRole('button', { name: /^授权开门/ }).click()
    else if (!isParked) {
      // 提示在需要 0.7 m/s² 才停得住的那一刻出现，由当时的车速反推距离。看到它最多晚一步，这一步走过的先扣掉；
      // 车速只有整数，再留 3 m，宁可停短再慢速前行补上
      if (leftM === null && message === '现在拉到约七成。') leftM = v * v / 2 / 0.7 - v * 0.1 - 3
      const needed = leftM === null ? 0 : v * v / 2 / Math.max(0.05, leftM)
      const isBraking = leftM !== null && v > 0 && (isCreeping ? needed >= 0.12 : true)
      const limit = Number.parseInt((await page.locator('.gauge-code').textContent() ?? '').slice(3), 10), cruise = isCreeping ? 5 : Math.min(limit - 6, 58)
      await setHandle(page, handle, isBraking ? -Math.min(100, Math.max(15, needed * 100)) : Math.max(0, Math.min(isCreeping ? 25 : 100, (cruise - kmh) * 10)))
      if (leftM !== null) {
        stepMs = 40
        leftM -= v * stepMs / 1000
      }
    }
    await page.clock.fastForward(stepMs)
    elapsedMs += stepMs
  }
  const words = await page.locator('dialog[open]').innerText()
  t.diagnostic(`模拟 ${(elapsedMs / 1000).toFixed(0)} 秒；开门时亮着：${stops.join(' / ')}；先停短再补：${creeps.join(' / ') || '没有'}`)
  t.diagnostic(`结算：${words.replace(/\s+/g, ' ').slice(0, 260)}`)
  await shoot(page, '关掉顶栏开到常熟路')
  assert.match(words, /徐家汇 → 常熟路/)
  assert.equal(stops.length, 2)
  assert.ok(stops.every((lit) => lit.includes('停准')), stops.join())
  assert.ok(!words.includes('经授权开门'), words)
  assert.deepEqual(problems, [])
  await context.close()
})

test('真实时间：按住台面按钮拖出去再松开，键盘按着时实体按钮陷下去；一个上下文，绘制和帧时间，退出后显存清掉', async (t) => {
  const { context, page, problems } = await open(LARGE, { isClockHeld: false })
  await page.locator('.hud-message', { hasText: '关门' }).waitFor()
  const keyOf = async (name: string) => await page.locator(`.key-${name}`).boundingBox() ?? assert.fail(name)
  const settle = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)) }))
  // 键盘按着「慢速前行」，台面上那一块变样；松开复原
  const creep = await keyOf('creep'), snap = () => page.screenshot({ clip: creep })
  const up = await snap()
  await page.keyboard.down('KeyF')
  await settle()
  assert.ok(!up.equals(await snap()), '键盘按下时实体按钮没有动')
  await page.keyboard.up('KeyF')
  await settle()
  assert.ok(up.equals(await snap()), '松开后没有复原')

  await page.keyboard.press('KeyR')
  await page.locator('.lamp.is-on', { hasText: '门关好' }).waitFor({ state: 'attached' })
  const traction = await keyOf('traction'), x = traction.x + traction.width / 2, y = traction.y + traction.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(600)
  await page.mouse.move(x - 500, y - 500, { steps: 4 })
  await page.waitForTimeout(400)
  const held = (await look(page)).handle
  await page.mouse.up()
  await settle()
  const released = (await look(page)).handle
  await page.waitForTimeout(400)
  assert.ok(held > 5 && released >= held && (await look(page)).handle === released, `按住一直加，松开就停：${held} ${released}`)
  assert.ok(Math.abs((await keyOf('traction')).x - traction.x) < 1, '拖按钮带动了转头')

  const before = await used(page)
  const frames = await page.evaluate<number[]>(`new Promise((done) => { const times = []; const next = (now) => { times.push(now); times.length < 181 ? requestAnimationFrame(next) : done(times) }; requestAnimationFrame(next) })`)
  const drawn = ((await used(page)).draws - before.draws) / 180, gaps = frames.slice(1).map((at, i) => at - (frames[i] ?? at)).sort((a, b) => a - b)
  const quantile = (share: number) => (gaps[Math.floor(gaps.length * share)] ?? NaN).toFixed(1)
  t.diagnostic(`${LARGE.width}×${LARGE.height} 行驶中：每帧绘制约 ${drawn.toFixed(0)} 次；帧间隔中位 ${quantile(0.5)} ms，95% ${quantile(0.95)} ms；显存里 ${before.textures} 张贴图、${before.buffers} 个缓冲`)
  assert.ok(drawn <= 115, `${drawn}`)
  assert.deepEqual([before.contexts, await page.locator('canvas').count()], [1, 1])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  const left = await used(page)
  assert.ok(left.buffers === 0 && left.textures <= 6 && await page.locator('canvas, .hud').count() === 0, JSON.stringify(left))
  assert.deepEqual(problems, [])
  await context.close()
})
