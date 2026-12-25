import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before } from 'node:test'
import { chromium, type Browser, type CDPSession, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { arriveInCab } from './metro-rides.app.ts'

// 触屏、手柄控制器和设置共用：生产构建、真 Chrome，手指走浏览器的真触摸事件，手柄控制器是假的一只。时钟由测试推。

export interface TouchVisit { readonly page: Page; readonly finger: Fingers; end(): Promise<void> }
export interface Fingers {
  /** 每根手指的位置，少了的就是抬起 */
  to(...points: readonly (readonly [number, number])[]): Promise<void>
  tap(selector: string): Promise<void>
  /** 把拉杆从现在拉到 percent，不松手 */
  pull(from: number, percent: number): Promise<void>
}
const PAD = `(() => {
  window.padByTest = null
  navigator.getGamepads = () => [window.padByTest]
})()`

export function useTouchSite(port: number, shotsName: string) {
  const origin = `http://127.0.0.1:${port}`, shots = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T17/${shotsName}` : null
  let server: PreviewServer | undefined, browser: Browser | undefined
  before(async () => {
    if (shots) mkdirSync(shots, { recursive: true })
    server = await preview({ preview: { port } })
    browser = await chromium.launch({ channel: 'chrome' })
  })
  after(async () => {
    await browser?.close()
    await server?.close()
  })
  return {
    shoot: async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) },
    async visit(query = '', { size = { width: 844, height: 390 }, touch = true, settings = {} }: { size?: { width: number; height: number }; touch?: boolean; settings?: Record<string, unknown> } = {}): Promise<TouchVisit> {
      assert.ok(browser)
      const context = await browser.newContext({ viewport: size, hasTouch: touch, isMobile: touch }), page = await context.newPage(), problems: string[] = []
      page.setDefaultTimeout(6000)
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
      page.on('pageerror', (e) => problems.push(String(e)))
      page.on('request', (r) => { if (!r.url().startsWith(`${origin}/`)) problems.push(`外部请求 ${r.url()}`) })
      await page.addInitScript({ content: `${PAD};if (!localStorage.getItem('itrain:v1:settings')) localStorage.setItem('itrain:v1:settings', ${JSON.stringify(JSON.stringify(settings))})` })
      await page.clock.install({ time: 0 })
      await page.goto(`${origin}/${query}`)
      await page.clock.pauseAt(60_000)
      return { page, finger: createFingers(page, await context.newCDPSession(page)), async end() { assert.deepEqual(problems, []); await context.close() } }
    },
  }
}

function createFingers(page: Page, cdp: CDPSession): Fingers {
  let down = 0
  const own: Fingers = {
    async to(...points) {
      const type = points.length === 0 ? 'touchEnd' : points.length > down ? 'touchStart' : 'touchMove'
      down = points.length
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
    },
    async tap(selector) {
      const box = await page.locator(selector).boundingBox() ?? assert.fail(`${selector} 看不见`)
      await own.to([box.x + box.width / 2, box.y + box.height / 2])
      await own.to()
    },
    async pull(from, percent) {
      const box = await page.locator('.touch-lever').boundingBox() ?? assert.fail('没有拉杆'), track = await page.locator('.touch-track').boundingBox() ?? assert.fail('没有行程')
      const at = (value: number): number => (value === 0 ? 0 : Math.sign(value) * (0.12 + Math.abs(value) / 100 * 0.88)), x = box.x + 12
      // 从能走完这一段的地方按下
      const move = (at(percent) - at(from)) * track.height / 2, y = box.y + box.height / 2 + move / 2
      await own.to([x, y])
      await own.to([x, y - move])
    },
  }
  return own
}

export async function beginTrip(page: Page): Promise<void> {
  await page.getByRole('button', { name: '开始驾驶' }).click()
  for (let i = 0; i < 300 && !await page.locator('.hud-window canvas').count(); i++) { await page.waitForTimeout(10); await page.clock.fastForward(20) }
  await settle(page)
}
export async function enterRide(page: Page): Promise<void> {
  await arriveInCab(page)
  await settle(page)
}
/** 等触屏按钮载入、尺寸变化报上来 */
export async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(40); await page.clock.fastForward(100) }
}

/** 假手柄按着的按钮和压着的深浅。null 是拔掉 */
export const setPad = (page: Page, buttons: Readonly<Record<number, number>> | null): Promise<unknown> => page.evaluate((held) => {
  Object.assign(window, { padByTest: held && { connected: true, mapping: 'standard', buttons: Array.from({ length: 17 }, (_, i) => ({ value: held[i] ?? 0, pressed: (held[i] ?? 0) > 0.5 })) } })
  if (held) window.dispatchEvent(new Event('gamepadconnected')) // 浏览器接上手柄时会发
}, buttons)

/** 三站和全网都看得懂的读数 */
export interface Reading { readonly distanceM: number | null; readonly kmh: number; readonly handle: number; readonly message: string; readonly locked: boolean; readonly canClose: boolean; readonly dialog: string | null }
const READ = `(() => {
  const read = (selector) => document.querySelector(selector)?.textContent ?? '', number = (words) => Number.parseFloat(words.replace('−', '-')), metro = document.querySelector('.metro')
  const far = metro ? read('.metro-distance') : read('.hud-distance dt') === '距离' ? read('.hud-distance dd') : '', m = number(far) * (far.endsWith('km') ? 1000 : 1), message = read('.hud-message')
  return {
    distanceM: Number.isNaN(m) ? null : m, kmh: number(read('.gauge-kmh')), handle: number(read('.handle-percent')), message,
    locked: !/开门|关门|上下车|到了，/.test(message), canClose: document.querySelector('.key-close')?.classList.contains('is-ready') ?? false,
    dialog: document.querySelector('dialog[open] h1')?.textContent ?? null,
  }
})()`
export const read = (page: Page): Promise<Reading> => page.evaluate(READ)

export interface Driver {
  /** 走一帧，把手柄送往 percent。扳机要压一段时间，拉杆一下到位 */
  frame(now: Reading, percent: number, ms: number): Promise<void>
  door(kind: 'open' | 'close'): Promise<void>
  /** 按住慢速前行这么久 */
  creep(): Promise<void>
}

/** 只看读数开到弹出对话框。三站和全网共用，cruiseKmh 要低于这一段的限速 */
export async function driveOn(page: Page, driver: Driver, cruiseKmh: number): Promise<Reading> {
  let isBraking = false
  for (let i = 0; i < 6000; i++) {
    const now = await read(page), { message, distanceM, kmh } = now
    if (now.dialog !== null) return now
    const v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM ?? Infinity)
    if (now.canClose) { isBraking = false; await driver.door('close'); await driver.frame(now, 0, 100) } else if (message.startsWith('停准了')) {
      isBraking = false
      await driver.door('open')
      await driver.frame(now, 0, 200)
    } else if (/停短|停车点还有|停过了/.test(message)) {
      isBraking = false
      // 三站要先拉到全制动再接通，全网要先回零
      if (message.includes('停短') && now.handle > -100) await driver.frame(now, -100, 100)
      else if (!message.includes('停短') && now.handle !== 0) await driver.frame(now, 0, 100)
      else await driver.creep()
    } else if (!now.locked) await driver.frame(now, 0, 200)
    else {
      const isCreeping = message.startsWith('慢速前行')
      if (kmh === 0 && (distanceM ?? 0) > 60) isBraking = false
      isBraking ||= v > 0 && (distanceM ?? 0) > 0 && needMs2 >= (isCreeping ? 0.1 : 0.6)
      const want = isBraking ? -Math.max(5, Math.min(100, needMs2 * 100)) : isCreeping ? 10 : Math.max(0, Math.min(100, (cruiseKmh - kmh) * 10))
      await driver.frame(now, Math.round(want / 5) * 5, (distanceM ?? 0) > 450 ? 200 : 100)
    }
  }
  return assert.fail(`一直没有到：${JSON.stringify(await read(page))}`)
}
