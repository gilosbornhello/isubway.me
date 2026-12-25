import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import type { GameView } from '../../src/app/game.ts'
import type { SimEvent, Snapshot } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { createDriver } from '../helpers/autodriver.ts'
import { tapsFor } from '../unit/loop-driver.ts'

// 在生产构建上用真键盘开调试页。每条测试各用一个浏览器环境，互不共享本机存储，所以可以同时跑

const URL = 'http://127.0.0.1:4183/?debug=1'
const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T07/step5-shots` : null

type Shown = Omit<GameView, 'frame' | 'history'> & {
  readonly state: string; readonly file?: string; readonly pausedBy: string | null; readonly nextDifficulty: string
  readonly runTotals: readonly number[]; readonly bestTotal: number | null
  readonly snapshot: Snapshot; readonly recentEvents: readonly SimEvent[]
}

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

const read = async (page: Page): Promise<Shown> => JSON.parse(await page.locator('pre').textContent() ?? '') as Shown // 由 debug-page.ts 写出
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

async function waitFor(page: Page, done: (shown: Shown) => boolean, timeoutMs = 15_000): Promise<Shown> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const shown = await read(page)
    if (done(shown)) return shown
    if (Date.now() > deadline) assert.fail(`等不到：${JSON.stringify(shown)}`)
    await page.waitForTimeout(50)
  }
}

async function open(prepare?: (page: Page) => Promise<unknown>) {
  assert.ok(browser)
  const context = await browser.newContext()
  const page = await context.newPage()
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await prepare?.(page)
  await page.goto(URL)
  await page.locator('pre').waitFor()
  return { context, page, problems }
}

/** 真实时间：关门、按住 W，开到有点速度 */
async function getMoving(page: Page): Promise<void> {
  await waitFor(page, ({ state }) => state === 'driving')
  await page.keyboard.press('KeyR')
  await waitFor(page, ({ snapshot }) => snapshot.doors.locked)
  await page.keyboard.down('KeyW')
  await waitFor(page, ({ snapshot }) => snapshot.train.v > 1)
}

/** 真的切到另一个标签页，记下浏览器发来的事件。先关掉焦点模拟，否则连 blur 都不会有 */
async function switchAway(page: Page): Promise<Page> {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  await recordEvents(page)
  const other = await page.context().newPage()
  await other.bringToFront()
  return other
}
const recordEvents = (page: Page) => page.evaluate(() => {
  const seen: string[] = []
  Object.assign(window, { seenByTest: seen })
  window.addEventListener('blur', (e) => seen.push(`blur trusted=${e.isTrusted}`))
  document.addEventListener('visibilitychange', (e) => seen.push(`${document.visibilityState} trusted=${e.isTrusted}`))
})
const seenBy = (page: Page) => page.evaluate(() => (window as unknown as { seenByTest: string[] }).seenByTest) // 上面放进去的

// Playwright 控制的页面永远自称可见，所以这一条绕开它，直接用 Chrome 自带的调试接口开标签页、按键、切换

async function launchBare(): Promise<{ origin: string; launched: Browser }> {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = probe.address()
  assert.ok(address && typeof address === 'object')
  probe.close()
  await once(probe, 'close')
  const launched = await chromium.launch({ channel: 'chrome', args: [`--remote-debugging-port=${address.port}`] })
  return { origin: `http://127.0.0.1:${address.port}`, launched }
}

/** 新标签页会到前台，原来那页随之隐藏 */
async function openTab(origin: string, url: string) {
  const { id, webSocketDebuggerUrl } = await (await fetch(`${origin}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json() as { id: string; webSocketDebuggerUrl: string }
  const socket = new WebSocket(webSocketDebuggerUrl)
  await once(socket, 'open')
  let lastId = 0
  const send = (method: string, params: object): Promise<{ result?: { value?: unknown } }> => new Promise((resolve, reject) => {
    const callId = ++lastId
    socket.addEventListener('message', function onMessage({ data }) {
      const reply = JSON.parse(String(data)) as { id?: number; error?: object; result: { result?: { value?: unknown } } }
      if (reply.id !== callId) return
      socket.removeEventListener('message', onMessage)
      if (reply.error) reject(new Error(`${method}：${JSON.stringify(reply.error)}`))
      else resolve(reply.result)
    })
    socket.send(JSON.stringify({ id: callId, method, params }))
  })
  return {
    send,
    evaluate: async (expression: string) => String((await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value),
    key: (type: 'keyDown' | 'keyUp', code: `Key${string}`) => send('Input.dispatchKeyEvent', { type, code, key: code.slice(3).toLowerCase() }),
    activate: () => fetch(`${origin}/json/activate/${id}`),
    close: () => socket.close(),
  }
}

/** 模拟时间：由测试推进浏览器的时钟，按键、页面和存储都是真的 */
async function driveToEnd(page: Page): Promise<Shown> {
  const driver = createDriver()
  for (let i = 0; i < 20_000; i++) {
    const shown = await read(page)
    const { snapshot, handle, card } = shown
    if (card) return shown
    for (const action of tapsFor(driver, snapshot, handle)) await page.keyboard.press(DEFAULT_BINDINGS[action][0] ?? assert.fail(`${action} 没有默认键`))
    const isFar = snapshot.phase === 'running' && snapshot.stop.distanceM > 80 && Math.abs(snapshot.train.v) > 1
    await page.clock.runFor(snapshot.phase === 'dwell' ? 500 : isFar ? 100 : 34)
  }
  return assert.fail('没有开到终点')
}

describe('调试页', { concurrency: true }, () => {
  test('真键盘开完全程，重新打开后成绩还在；重开后段；X09 写满时照常结算并告警', async () => {
    const { context, page, problems } = await open((fresh) => fresh.clock.install({ time: 0 }))
    await page.clock.runFor(5000)
    const first = await driveToEnd(page)
    assert.ok(first.card?.isFinished && first.saved, JSON.stringify(first.card))
    assert.deepEqual([first.runTotals, first.bestTotal, first.problems], [[first.card.total], first.card.total, []])
    await shoot(page, 'finished')

    // 同一环境另开一页，等于关掉再打开；原来那页留着，接着重开后段
    const again = await context.newPage()
    await again.goto(URL)
    await again.locator('pre').waitFor()
    const reopened = await waitFor(again, ({ state }) => state === 'driving')
    assert.deepEqual([reopened.runTotals, reopened.bestTotal, reopened.canRestartSection], [first.runTotals, first.bestTotal, false])
    await again.close()

    await page.bringToFront()
    await click(page, 'restartSection')
    await page.clock.runFor(100)
    const restarted = await read(page)
    assert.deepEqual([restarted.snapshot.phase, restarted.snapshot.stop.stationIndex, restarted.handle, restarted.card], ['readyToDepart', 1, 0, null])
    const filled = await page.evaluate(fillStorage)
    const last = await driveToEnd(page)
    assert.deepEqual([last.card?.isFinished, last.saved, last.problems], [true, false, [{ area: 'runs', reason: 'full' }, { area: 'best', reason: 'full' }]])
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('other:')).length), filled, '别的数据一条不少')
    await shoot(page, 'x09-full')
    console.log(`  全程 ${first.snapshot.tick} 步，${first.card.total} 分；写满前塞了 ${filled} 条`)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('X05：行驶中切到别的标签页 10 秒，已暂停、里程不变、手柄归零，要手动继续', async () => {
    const { context, page, problems } = await open()
    await getMoving(page)
    await page.keyboard.up('KeyW')
    const before = await read(page)
    assert.ok(before.handle > 0)
    const other = await switchAway(page)
    const paused = await waitFor(page, ({ pausedBy }) => pausedBy !== null)
    const seen = await seenBy(page)
    console.log(`  X05 浏览器事件：${seen.join('、') || '无'}`)
    // 整页文字逐字相同：里程、步号、车速、手柄都没动过。回前台之前、之后各比一次
    const pausedText = await page.locator('pre').textContent()
    await other.waitForTimeout(10_000)
    assert.equal(await page.locator('pre').textContent(), pausedText, '后台 10 秒里')
    await page.bringToFront()
    await page.waitForTimeout(200)
    assert.equal(await page.locator('pre').textContent(), pausedText, '刚回前台')
    console.log(`  X05 暂停时与 10 秒后：${paused.snapshot.tick} 步，${paused.snapshot.train.x} m`)
    const back = await read(page)
    await shoot(page, 'x05-back')
    assert.ok(seen.includes('blur trusted=true'), '失焦是浏览器自己发的')
    assert.deepEqual([back.pausedBy, back.handle], ['interrupted', 0])
    await page.waitForTimeout(500)
    const later = await read(page)
    assert.deepEqual([later.snapshot.tick, later.snapshot.train.x], [back.snapshot.tick, back.snapshot.train.x], '回来后不会自己继续')
    assert.ok(back.snapshot.clockS - before.snapshot.clockS < 1.5, `后台 10 秒没有补步：${back.snapshot.clockS - before.snapshot.clockS}`)
    await page.keyboard.press('Escape')
    const resumed = await waitFor(page, ({ snapshot }) => snapshot.tick > back.snapshot.tick + 25)
    assert.deepEqual([resumed.pausedBy, resumed.snapshot.train.handle], [null, 0])

    // 模拟：Playwright 控制的页面永远是 visible，这里换掉 hidden 再派发事件。真的隐藏见下一条
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(page, ({ pausedBy }) => pausedBy === 'interrupted')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('X05：浏览器自己把页面转入隐藏，只靠 visibilitychange 也会暂停清零', async () => {
    const { origin, launched } = await launchBare()
    try {
      const tab = await openTab(origin, 'about:blank')
      // 拦住失焦，不让它抢先暂停，这样只剩隐藏这一条路。window 上的监听按登记先后调用，必须赶在页面脚本之前装
      await tab.send('Page.enable', {})
      await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.seen = []
        window.addEventListener('blur', (e) => { window.seen.push('blur（已拦下） trusted=' + e.isTrusted); e.stopImmediatePropagation() })
        document.addEventListener('visibilitychange', (e) => window.seen.push(document.visibilityState + ' trusted=' + e.isTrusted))` })
      await tab.send('Page.navigate', { url: URL })
      const readTab = async () => JSON.parse(await tab.evaluate('document.querySelector("pre")?.textContent ?? "{}"')) as Shown
      const until = async (done: (shown: Shown) => boolean) => {
        for (let i = 0; i < 300; i++) {
          const shown = await readTab()
          if (done(shown)) return shown
          await sleep(50)
        }
        return assert.fail(`等不到：${JSON.stringify(await readTab())}`)
      }
      await until(({ state }) => state === 'driving')
      await tab.key('keyDown', 'KeyR')
      await tab.key('keyUp', 'KeyR')
      await until(({ snapshot }) => snapshot.doors.locked)
      await tab.key('keyDown', 'KeyW')
      await until(({ snapshot }) => snapshot.train.v > 1)
      // 先证明拦得住：派发一次失焦，车照开、手柄不动
      await tab.evaluate(`window.seen.length = 0; window.dispatchEvent(new Event('blur'))`)
      const blurred = await readTab()
      const moving = await until(({ snapshot }) => snapshot.tick > blurred.snapshot.tick + 25)
      assert.equal(moving.pausedBy, null)
      assert.ok(moving.handle > 0)
      assert.equal(await tab.evaluate('window.seen.splice(0).join()'), 'blur（已拦下） trusted=false')
      const other = await openTab(origin, 'about:blank')
      await sleep(500)
      const seen = JSON.parse(await tab.evaluate('JSON.stringify(window.seen)')) as string[]
      const hidden = await readTab()
      await sleep(1000)
      console.log(`  隐藏路径浏览器事件：${seen.join('、') || '无'}`)
      // 切标签页时浏览器不一定发失焦，发了也已拦下；隐藏必须有，而且是浏览器自己发的
      assert.deepEqual(seen.filter((event) => event !== 'blur（已拦下） trusted=true'), ['hidden trusted=true'])
      await tab.activate()
      const back = await until(({ pausedBy }) => pausedBy !== null)
      assert.deepEqual([back.pausedBy, back.handle], ['interrupted', 0])
      // 隐藏后不再出帧，文字停在最后一帧；回来后最多差那一帧没画出的几步
      assert.ok(back.snapshot.tick - hidden.snapshot.tick <= 13, `${hidden.snapshot.tick} → ${back.snapshot.tick}`)
      other.close()
      tab.close()
    } finally {
      await launched.close()
    }
  })

  test('X06：按住 W 时失焦，继续后不再牵引，松开重按才有', async () => {
    const { context, page, problems } = await open()
    await getMoving(page)
    const other = await switchAway(page)
    await other.waitForTimeout(500)
    console.log(`  X06 浏览器事件：${(await seenBy(page)).join('、') || '无'}`)
    await page.bringToFront()
    await waitFor(page, ({ pausedBy, handle }) => pausedBy === 'interrupted' && handle === 0)
    await page.keyboard.press('KeyP')
    await waitFor(page, ({ pausedBy }) => pausedBy === null)
    await page.keyboard.down('KeyW') // 一直没松开，浏览器发来的是自动重复
    // 牵引力按冲击率限制逐步退掉，要一两秒；这期间手柄必须一直是 0
    const held = await waitFor(page, ({ pausedBy, handle, snapshot }) => {
      assert.deepEqual([pausedBy, handle], [null, 0])
      return snapshot.train.handle === 0 && snapshot.train.forceKN === 0
    })
    await page.waitForTimeout(500)
    const later = await read(page)
    assert.ok(later.snapshot.tick > held.snapshot.tick, '车在走，不是还停着')
    assert.deepEqual([later.handle, later.snapshot.train.forceKN], [0, 0])
    await shoot(page, 'x06-held')
    await page.keyboard.up('KeyW')
    await page.keyboard.down('KeyW')
    await waitFor(page, ({ snapshot }) => snapshot.train.handle > 50)
    await page.keyboard.up('KeyW')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('X09：存储为空、损坏、写满都能开车，坏的和存不下的有告警', async () => {
    const { context, page, problems } = await open()
    const fresh = await waitFor(page, ({ state }) => state === 'driving')
    assert.deepEqual([fresh.problems, fresh.runTotals, fresh.difficulty], [[], [], 'driver'])

    await page.evaluate(() => { for (const key of ['settings', 'runs', 'best:cn-shanghai-1:0-2']) localStorage.setItem(`itrain:v1:${key}`, '{坏') })
    await page.reload()
    const damaged = await waitFor(page, ({ state }) => state === 'driving')
    assert.deepEqual(damaged.problems, ['settings', 'runs', 'best'].map((area) => ({ area, reason: 'damaged' })))
    await shoot(page, 'x09-damaged')

    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await page.evaluate(fillStorage)
    await click(page, 'nextDifficulty')
    const full = await waitFor(page, (shown) => shown.problems.length > 0)
    assert.deepEqual([full.problems, full.nextDifficulty], [[{ area: 'settings', reason: 'full' }], 'rules'])
    await getMoving(page)
    await page.keyboard.up('KeyW')
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('X09（模拟禁用：换掉 localStorage 的取值）：能开车，有告警', async () => {
    const { context, page, problems } = await open((fresh) => fresh.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError') } })
    }))
    const shown = await waitFor(page, ({ state }) => state === 'driving')
    assert.deepEqual(shown.problems.map(({ reason }) => reason), ['unavailable', 'unavailable', 'unavailable'])
    await getMoving(page)
    assert.deepEqual(problems, [])
    await context.close()
  })

  test('数据读不到时说明是哪个文件，重试后能开', async () => {
    const { context, page } = await open((fresh) => fresh.route(/line.*\.json/, (route) => route.abort()))
    const failed = await waitFor(page, ({ state }) => state === 'loadFailed')
    assert.match(failed.file ?? '', /line.*\.json/)
    await page.unroute(/line.*\.json/)
    await click(page, 'retry')
    await waitFor(page, ({ state }) => state === 'driving')
    await context.close()
  })
})

/** 在页面里运行：清掉成绩和最佳（留着旧的会盖写成功或不用写），再用别的键把配额塞到一个字都放不下，返回塞了几条 */
function fillStorage(): number {
  for (const key of Object.keys(localStorage)) if (/^itrain:v1:(runs|best:)/.test(key)) localStorage.removeItem(key)
  let count = 0
  for (let size = 1_000_000; size >= 1; size = Math.floor(size / 2)) {
    try {
      for (;;) {
        localStorage.setItem(`other:${count}`, 'x'.repeat(size))
        count++
      }
    } catch { /* 这个大小放不下了，换小的 */ }
  }
  return count
}
