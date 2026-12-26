import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { look, pilot, setHandle, waitFor } from './loop.pilot.ts'

// 在生产构建上用真键盘、真鼠标走正式界面。只读画面上的字；另在浏览器一侧数声音、画布和监听的个数，应用里没有给测试留口子

const ORIGIN = 'http://127.0.0.1:4183'
const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T08/step6-shots` : null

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
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click()
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name, level: 1 })

/** 赶在页面脚本之前装上，数浏览器里开着的东西 */
const COUNTERS = `(() => {
  const seen = window.seenByTest = { sounds: [], gl: 0, listeners: 0 }
  window.AudioContext = class extends AudioContext { constructor(...args) { super(...args); seen.sounds.push(this) } }
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && kind.startsWith('webgl') && !this.countedByTest) { this.countedByTest = true; seen.gl++ }
    return context
  }
  for (const target of [window, document]) {
    const { addEventListener, removeEventListener } = target
    // 只数应用脚本挂的，Playwright 自己也会往页面上挂
    const isOurs = () => new Error().stack.includes('/assets/')
    target.addEventListener = function (...args) { if (isOurs()) seen.listeners++; return addEventListener.apply(this, args) }
    target.removeEventListener = function (...args) { if (isOurs()) seen.listeners--; return removeEventListener.apply(this, args) }
  }
  const { requestAnimationFrame, cancelAnimationFrame } = window
  const waiting = new Set()
  window.requestAnimationFrame = (callback) => {
    const id = requestAnimationFrame.call(window, (now) => { waiting.delete(id); callback(now) })
    waiting.add(id)
    return id
  }
  window.cancelAnimationFrame = (id) => { waiting.delete(id); cancelAnimationFrame.call(window, id) }
  Object.defineProperty(seen, 'loops', { get: () => waiting.size })
})()`
interface Counts { readonly sounds: readonly string[]; readonly gl: number; readonly listeners: number; readonly loops: number; readonly canvases: number }
const count = (page: Page): Promise<Counts> => page.evaluate(`({
  sounds: window.seenByTest.sounds.map(({ state }) => state), gl: window.seenByTest.gl, listeners: window.seenByTest.listeners, loops: window.seenByTest.loops,
  canvases: document.querySelectorAll('canvas').length })`)
const openSounds = ({ sounds }: Counts) => sounds.filter((state) => state !== 'closed')

async function open(prepare?: (page: Page) => Promise<unknown>) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
  await page.addInitScript({ content: COUNTERS })
  await prepare?.(page)
  await page.goto(ORIGIN)
  return { context, page, problems }
}
const withClock = (page: Page) => page.clock.install({ time: 0 })

async function begin(page: Page, difficulty?: '体验' | '正式司机' | '规章'): Promise<void> {
  await heading(page, '徐家汇 → 常熟路').waitFor()
  if (difficulty) await page.getByRole('radio', { name: difficulty }).check()
  await click(page, '开始驾驶')
  // 驾驶室的脚本可能还没读完，接上键盘之前按的键页面收不到。没有三维画面时出的是说明
  await page.locator('.hud canvas').or(heading(page, '出了点问题。')).waitFor()
}
/** 放声音由浏览器另外去做，点完要过几十毫秒才报 running，机器忙时更久。一直不响就在这里超时。要给函数：给字符串的话，头一次没等到就得在页面里 eval，会被内容安全策略拦下 */
const untilHeard = (page: Page) => page.waitForFunction(() => (window as unknown as { seenByTest: { sounds: { state: string }[] } }).seenByTest.sounds.at(-1)?.state === 'running')
/** 真实时间：关门，等灯亮 */
async function lockDoors(page: Page): Promise<void> {
  await page.keyboard.press('KeyR')
  await waitFor(page, ({ lamps }) => lamps.includes('门关好'), '门关好')
}

describe('正式界面', { concurrency: 4 }, () => {
  test('默认打开就是开始页：三站、难度、推定说明；没点开始前没有声音和三维画面', async () => {
    const { context, page, problems } = await open()
    await heading(page, '徐家汇 → 常熟路').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-app'), 'ready')
    for (const words of ['衡山路', '往富锦路', '还没有开过', '坡度、弯道半径、各段限速为推定']) assert.ok(await page.getByText(words).first().isVisible(), words)
    assert.equal(await page.getByRole('radio', { name: '正式司机' }).isChecked(), true)
    assert.equal(await page.locator('pre, .hud').count(), 0)
    const before = await count(page)
    assert.deepEqual([before.sounds, before.gl, before.canvases], [[], 0, 0])
    await shoot(page, 'start')
    // 选过的难度下次还在
    await page.getByRole('radio', { name: '体验' }).check()
    await page.reload()
    assert.equal(await page.getByRole('radio', { name: '体验' }).isChecked(), true)
    assert.deepEqual(problems, [])
    await context.close()
  })

  for (const difficulty of ['体验', '正式司机', '规章'] as const) {
    test(`${difficulty}：起步、按键和按钮、暂停、重开区间、从头再开、退出、再开`, async () => {
      const { context, page, problems } = await open()
      await begin(page, difficulty)
      await page.locator('.hud').waitFor()
      const first = await waitFor(page, ({ message }) => message !== '', '第一句提示')
      assert.deepEqual([first.station, first.message, first.kmh], ['停在徐家汇', '按 R 关门。', 0])
      assert.equal(await page.locator('.start').count(), 0)
      await untilHeard(page)
      const started = await count(page)
      assert.deepEqual([started.sounds, started.gl, started.canvases], [['running'], 1, 1])
      await page.locator('canvas').evaluate((node) => { node.dataset.mark = 'first' })
      for (const size of [{ width: 1024, height: 640 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(size)
        await page.waitForTimeout(200)
        const [canvas, view] = await Promise.all([page.locator('canvas').boundingBox(), page.locator('.hud-window').boundingBox()])
        assert.deepEqual([canvas?.x, canvas?.y, canvas?.width, canvas?.height].map((n) => Math.round(n ?? -1)), [view?.x, view?.y, view?.width, view?.height].map((n) => Math.round(n ?? -2)))
        assert.equal(Math.round(canvas?.width ?? 0), size.width)
      }
      await shoot(page, `drive-${difficulty}-depart`)

      // 关门前就按住牵引不放
      await page.keyboard.press('KeyR')
      await page.keyboard.down('KeyW')
      await waitFor(page, ({ lamps }) => lamps.includes('门关好'), '门关好')
      if (difficulty === '规章') {
        await page.waitForTimeout(1500)
        const held = await look(page)
        assert.deepEqual([held.kmh, held.message], [0, '还没确认「门关好」，牵引不起作用。点「确认门关好」。'])
        await shoot(page, 'drive-规章-confirm')
        await click(page, '确认门关好')
      }
      await waitFor(page, ({ kmh }) => kmh >= 6, '车动起来')
      await page.keyboard.up('KeyW')
      await click(page, /^回零/)
      await waitFor(page, ({ handle }) => handle === 0, '回零')
      await click(page, /^制动/)
      await waitFor(page, ({ handle }) => handle === -5, '按钮制动一格')
      await click(page, /^牵引/)
      await waitFor(page, ({ handle }) => handle === 0, '按钮牵引一格')
      await page.keyboard.press('KeyW')
      await waitFor(page, ({ handle }) => handle === 5, '键盘和按钮管同一根手柄')
      await shoot(page, `drive-${difficulty}-running`)

      await page.keyboard.press('Escape')
      await heading(page, '已暂停').waitFor()
      await page.waitForTimeout(150)
      assert.deepEqual((await count(page)).sounds, ['suspended'], '暂停后声音挂起')
      const clock = await page.locator('.hud-time').innerText()
      await page.waitForTimeout(1200)
      assert.equal(await page.locator('.hud-time').innerText(), clock, '暂停时时间不走')
      await click(page, '继续')
      await page.waitForFunction((was) => document.querySelector<HTMLElement>('.hud-time')?.innerText !== was, clock)
      await untilHeard(page)
      assert.deepEqual([(await look(page)).dialog, (await count(page)).sounds], [null, ['running']])

      await page.keyboard.press('KeyP')
      await click(page, '重开这一区间')
      const section = await waitFor(page, ({ dialog, kmh }) => dialog === null && kmh === 0, '重开区间')
      assert.deepEqual([section.station, section.handle, section.lamps.includes('门关好')], ['停在徐家汇', 0, true])
      await page.keyboard.down('KeyW')
      if (difficulty === '规章') {
        await page.waitForTimeout(800)
        assert.equal((await look(page)).kmh, 0, '重开后要重新确认')
        await click(page, '确认门关好')
      }
      await waitFor(page, ({ kmh }) => kmh >= 3, '重开后能开')
      await page.keyboard.up('KeyW')

      await click(page, /^暂停/)
      await click(page, '从头再开')
      const again = await waitFor(page, ({ dialog, lamps }) => dialog === null && !lamps.includes('门关好'), '从头再开')
      assert.deepEqual([again.station, again.kmh, again.handle], ['停在徐家汇', 0, 0])
      await untilHeard(page)
      const restarted = await count(page)
      assert.deepEqual([restarted.sounds, restarted.gl, restarted.loops, restarted.listeners], [['running'], 1, 1, started.listeners], '重开不新建声音、画面、循环和监听')
      assert.equal(await page.locator('canvas').getAttribute('data-mark'), 'first', '还是同一块画布')

      await page.keyboard.press('Escape')
      await click(page, '退出')
      await heading(page, '徐家汇 → 常熟路').waitFor()
      await page.waitForTimeout(200)
      const left = await count(page)
      assert.deepEqual([openSounds(left), left.canvases, left.loops, await page.locator('.hud, dialog').count()], [[], 0, 0, 0])
      assert.equal(await page.getByRole('radio', { name: difficulty }).isChecked(), true)
      assert.ok(left.listeners < started.listeners, '键盘和失焦监听已拆下')
      await begin(page)
      await page.locator('.hud').waitFor()
      await untilHeard(page)
      const second = await count(page)
      assert.deepEqual([openSounds(second), second.canvases, second.loops, second.listeners], [['running'], 1, 1, started.listeners])
      assert.notEqual((await waitFor(page, ({ message }) => message !== '', '状态')).message, '按 R 关门。', '看过的首次提示不再出现')
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('切到别的标签页：自动暂停、声音挂起、手柄归零；回来后不会自己开，要点继续', async () => {
    const { context, page, problems } = await open()
    await begin(page)
    await lockDoors(page)
    await page.keyboard.down('KeyW')
    await waitFor(page, ({ kmh }) => kmh >= 5, '开起来')
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const other = await context.newPage()
    await other.bringToFront()
    await other.waitForTimeout(500)
    assert.deepEqual((await count(page)).sounds, ['suspended'])
    await page.bringToFront()
    await page.getByText('刚才离开了页面').waitFor()
    const back = await waitFor(page, ({ handle }) => handle === 0, '手柄归零')
    await page.waitForTimeout(500)
    assert.deepEqual(await look(page), back, '停在原处')
    await shoot(page, 'interrupted')
    await click(page, '继续')
    await page.waitForTimeout(500)
    assert.equal((await look(page)).handle, 0, '一直按着的 W 不算数')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('三次紧急制动：空格和按钮都能触发，停稳后用按钮缓解；第三次出说明，可重开', async () => {
    const { context, page, problems } = await open(withClock)
    await heading(page, '徐家汇 → 常熟路').waitFor()
    // 不停住的话，机器忙时两次快进之间页面时钟会自己走，51 秒能变成 58 秒
    await page.clock.pauseAt(60_000)
    const nowMs = () => page.evaluate<number>('performance.now()')
    const pausedMs = await nowMs()
    let pushedMs = 0
    await begin(page, '正式司机')
    const run = async (ms: number) => {
      for (let at = 0; at < ms; at += 100) await page.clock.fastForward(100)
      pushedMs += ms
      assert.equal(Math.round(await nowMs() - pausedMs), pushedMs, '页面时钟只能由测试推着走')
    }
    await run(300)
    await page.keyboard.press('KeyR')
    await run(6000)
    for (let i = 1; i <= 3; i++) {
      await setHandle(page, (await look(page)).handle, 0)
      await setHandle(page, 0, 60)
      await run(6000)
      assert.ok((await look(page)).kmh > 5, `第 ${i} 次前要先开起来`)
      if (i === 2) {
        const box = await page.getByRole('button', { name: /^紧急制动/ }).boundingBox()
        assert.ok(box)
        await page.mouse.move(box.x + 20, box.y + 20)
        await page.mouse.down()
        await run(500)
        await page.mouse.up()
      } else {
        await page.keyboard.down('Space')
        await run(500)
        await page.keyboard.up('Space')
      }
      if (i === 3) break
      assert.equal((await look(page)).message, '紧急制动，停稳前不能缓解。')
      await click(page, /^缓解紧急/)
      await run(300)
      assert.equal((await look(page)).message, '紧急制动，停稳前不能缓解。')
      await run(8000)
      await setHandle(page, (await look(page)).handle, -100)
      await run(200)
      assert.match((await look(page)).message, /松开空格，再点「缓解紧急」/)
      await click(page, /^缓解紧急/)
      await run(200)
      // 已经解除：红灯熄、按钮不再亮，说的是怎么起动；停了不到 60 秒，不说停在两站之间
      assert.equal(await page.locator('.lamp.is-emergency, .key-releaseEmergency.is-ready').count(), 0)
      assert.match((await look(page)).message, /^按住 W 起动。/)
      // 上面到这里最多停了 8.4 秒，再过 51 秒仍不满 60
      await run(51_000)
      const waiting = await look(page)
      assert.deepEqual([waiting.kmh, /^按住 W 起动。/.test(waiting.message)], [0, true], waiting.message)
      await run(9000)
      assert.equal((await look(page)).message, '停在两站之间。按住 W 继续开。')
    }
    await run(300)
    await heading(page, '本趟停止').waitFor()
    assert.equal(await page.locator('.result-places li').count(), 3)
    await shoot(page, 'emergency')
    await click(page, '重开 徐家汇 → 衡山路')
    await run(300)
    const again = await look(page)
    assert.deepEqual([again.dialog, again.station, again.kmh, again.handle], [null, '停在徐家汇', 0, 0])
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('越站、重开、开完全程：说明冲过多少；重开后不带作废段；结算、上次成绩和提示都存下', async () => {
    const { context, page, problems } = await open(withClock)
    await begin(page, '体验')
    await page.clock.fastForward(100)
    const missed = await pilot(page, () => false, { skipBraking: true })
    assert.equal(missed.dialog, '越过了衡山路')
    assert.ok(await page.getByText('进站时没有制动。').isVisible())
    await shoot(page, 'missed')
    await page.keyboard.press('Escape')
    assert.equal((await look(page)).dialog, '越过了衡山路', 'Esc 关不掉')
    await click(page, '重开 徐家汇 → 衡山路')
    await page.clock.fastForward(100)
    assert.equal((await look(page)).dialog, null)

    const arrived = await pilot(page, ({ message }) => message.startsWith('衡山路到了'))
    assert.ok(arrived.message.startsWith('衡山路到了'), JSON.stringify(arrived))
    await shoot(page, 'arrived')
    const finished = await pilot(page, () => false)
    assert.equal(finished.dialog, '徐家汇 → 常熟路')
    const total = await page.locator('.result-total').innerText()
    assert.match(total, /^\d+ 分$/)
    assert.ok(!(await page.locator('.result-body').innerText()).includes('冲过'), '作废的越站不算进来')
    const points = await page.locator('.result-points').allInnerTexts()
    assert.equal(points.reduce((sum, text) => sum + Number.parseInt(text, 10), 0), Number.parseInt(total, 10), '五项相加等于总分')
    await shoot(page, 'finished')
    await click(page, '退出')
    await heading(page, '徐家汇 → 常熟路').waitFor()
    assert.equal(await page.getByText('还没有开过').count(), 0)
    await page.reload()
    await heading(page, '徐家汇 → 常熟路').waitFor()
    assert.equal(await page.getByText('还没有开过').count(), 0, '重新打开后上次成绩还在')
    await begin(page)
    await page.clock.fastForward(100)
    assert.equal((await look(page)).message, '门开着。按 R 关门。', '三条提示都看过了')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('存储用不了或内容损坏：开始页说明，照样能开；看过的「损坏」不再重复', async () => {
    const denied = await open((page) => page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError') } })
    }))
    await denied.page.getByText('浏览器不让本页存数据').first().waitFor()
    await shoot(denied.page, 'storage-denied')
    await begin(denied.page, '规章')
    await lockDoors(denied.page)
    assert.deepEqual(denied.problems, [])
    await denied.context.close()

    const { context, page, problems } = await open()
    await heading(page, '徐家汇 → 常熟路').waitFor()
    await page.evaluate(() => { for (const key of ['settings', 'runs', 'hints']) localStorage.setItem(`itrain:v1:${key}`, '{坏') })
    await page.reload()
    for (const area of ['设置', '成绩', '提示记录']) await page.getByText(`${area}里有读不出的内容，已跳过。`).waitFor()
    await begin(page)
    await page.locator('.hud').waitFor()
    await page.keyboard.press('Escape')
    await click(page, '退出')
    await heading(page, '徐家汇 → 常熟路').waitFor()
    assert.equal(await page.getByText('有读不出的内容').count(), 0)
    // 选难度时存不下，当场就说
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException('写满了', 'QuotaExceededError') }
    })
    await page.getByRole('radio', { name: '规章' }).check()
    await page.getByText('设置没有保存：本机存储已满。').waitFor()
    assert.equal(await page.getByRole('radio', { name: '规章' }).evaluate((node: HTMLInputElement) => node.checked && node === document.activeElement), true, '选择和焦点都还在')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('资料读不到：说明是哪个文件，重试后进开始页；没有三维画面：说明出了问题，不白屏，声音已关', async () => {
    const { context, page } = await open((fresh) => fresh.route(/line.*\.json/, (route) => route.abort()))
    await heading(page, /没有读到 .*line.*\.json/).waitFor()
    await shoot(page, 'load-failed')
    await page.unroute(/line.*\.json/)
    await click(page, '重试')
    await heading(page, '徐家汇 → 常熟路').waitFor()
    assert.equal(await page.locator('dialog').count(), 0)
    await context.close()

    const broken = await open((fresh) => fresh.addInitScript({ content: `{
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...rest) }
    }` }))
    await begin(broken.page)
    await heading(broken.page, '出了点问题。').waitFor()
    await broken.page.waitForTimeout(200)
    const left = await count(broken.page)
    assert.deepEqual([openSounds(left), left.canvases, await broken.page.locator('.hud').count()], [[], 0, 0])
    assert.equal(await broken.page.getByRole('button', { name: '重试' }).isVisible(), true)
    await shoot(broken.page, 'crashed')
    await broken.context.close()
  })
})
