import assert from 'node:assert/strict'
import os from 'node:os'
import type { Browser, Page } from 'playwright'
import { line } from '../helpers/autodriver.ts'
import { look, setHandle, waitFor, type Seen } from '../e2e/loop.pilot.ts'
import { crowdNow, METER, startSampling, stopSampling, type FrameSample } from './meter.ts'
import { CLIPS, type Scene } from './scene.ts'

// 按真实时间开正式页面：真键盘、浏览器自己的时钟和刷新，只读仪表上的字。选体验档是因为那一档一直显示距离。

export const ORIGIN = 'http://127.0.0.1:4183'
export const SIZE = { width: 1920, height: 1080 } as const
export const WARM_UP_S = 5
export const SAMPLE_S = 20

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

export async function openPage(browser: Browser, meter = METER) {
  // 新的上下文没有任何缓存，每次都是冷的
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1 }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('request', (request) => { if (!/^(http:\/\/127\.0\.0\.1:4183\/|data:|blob:)/.test(request.url())) problems.push(`外部请求 ${request.url()}`) })
  await page.addInitScript({ content: meter })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  return { context, page, problems }
}

/** 点开始，返回到画出第一帧、又收下第一个按键为止各用了多久 */
export async function begin(page: Page): Promise<{ readonly firstFrameMs: number; readonly operableMs: number }> {
  await page.getByRole('radio', { name: '体验' }).check()
  await page.evaluate(`document.querySelector('.start-begin').addEventListener('click', () => { window.meterByTest.clickedAt = performance.now() }, { capture: true, once: true })`)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  // 页面的安全策略不许现场求值，所以在这边一遍遍问，不用 waitForFunction
  const until = async (condition: string) => {
    for (const deadline = Date.now() + 15_000; !await page.evaluate<boolean>(`Boolean(${condition})`);) {
      assert.ok(Date.now() < deadline, `等不到 ${condition}`)
      await wait(5)
    }
  }
  await until('window.meterByTest.firstDrawnAt > 0 && document.querySelector(".hud")')
  // 门开着时手柄照样能动。推一格再拉回来，读数变了才算能操作
  await page.keyboard.press('KeyS')
  await until('Number.parseFloat((document.querySelector(".handle-percent")?.textContent ?? "0").replace("−", "-")) !== 0')
  const times = await page.evaluate('({ firstFrameMs: window.meterByTest.firstDrawnAt - window.meterByTest.clickedAt, operableMs: performance.now() - window.meterByTest.clickedAt })') as { firstFrameMs: number; operableMs: number }
  await page.keyboard.press('KeyW')
  return times
}

export type Quality = '自动' | '低' | '中' | '高'
/** 在暂停页上换画质，和玩家一样点。老版本没有这一项时返回 null，只有量基准时会遇到 */
export async function chooseQuality(page: Page, quality: Quality): Promise<Quality | null> {
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
  const choice = page.getByRole('radio', { name: quality, exact: true }), hasChoice = await choice.count() > 0
  if (hasChoice) {
    await choice.check()
    assert.ok(await choice.isChecked())
  }
  await page.getByRole('button', { name: '继续' }).click()
  await waitFor(page, ({ dialog }) => dialog === null, '继续')
  return hasChoice ? quality : null
}

/** 车头里程由站名和剩余距离推出来，和玩家看到的一样 */
export function chainageOf({ station, distanceM }: Seen): number {
  const next = line.stations.find(({ name }) => station.includes(name.zh))
  return next && distanceM !== null ? next.stopM - distanceM : NaN
}

const BRAKE_MS2 = 0.6
/** 比允许速度低这么多。80 码区开 76，满速又不触发超速 */
const BELOW_LIMIT_KMH = 4
const FAST_KMH = 80
const SLOW_KMH = 65
const SLOW_FROM_M = 12800

/** 开到 done 成立。采样期间少看几眼，读界面本身也占主线程 */
export async function driveUntil(page: Page, done: (seen: Seen) => boolean, { everyMs = 120, timeoutS = 240 } = {}): Promise<Seen> {
  const deadline = Date.now() + timeoutS * 1000
  let isBraking = false
  const trail: string[] = [], startMs = Date.now()
  for (;;) {
    const seen = await look(page), { message, distanceM, kmh, handle, lamps, canClose, dialog } = seen
    if (done(seen)) return seen
    trail.push(`${((Date.now() - startMs) / 1000).toFixed(2)}s ${distanceM}m ${kmh}km/h ${handle}% ${isBraking ? '制动' : ''} ${message.slice(0, 6)}`)
    if (trail.length > 60) trail.shift()
    assert.equal(dialog, null, `中途弹出「${dialog}」，之前是：\n${trail.join('\n')}`)
    assert.ok(Date.now() < deadline, `${timeoutS} 秒内没有到：${JSON.stringify(seen)}`)
    if (!lamps.includes('门关好')) {
      if (canClose) await page.keyboard.press('KeyR')
    } else if (message.startsWith('停短')) {
      isBraking = false
      if (handle > -100) await setHandle(page, handle, -100)
      else await page.keyboard.press('KeyF')
    } else if (message.startsWith('停过')) await page.getByRole('button', { name: /^授权开门/ }).click()
    else if (message.startsWith('停准了')) isBraking = false
    else {
      const v = kmh / 3.6, neededMs2 = v * v / 2 / Math.max(0.1, distanceM ?? Infinity), isCreeping = message.startsWith('慢速前行')
      isBraking ||= v > 0 && neededMs2 >= (isCreeping ? 0.1 : BRAKE_MS2)
      // 65 码前 150 m 就开始收，免得降码时超速
      const limitKmh = chainageOf(seen) > SLOW_FROM_M - 150 ? SLOW_KMH : FAST_KMH, cruise = isCreeping ? 10 : Math.max(-50, Math.min(100, (limitKmh - BELOW_LIMIT_KMH - kmh) * 10))
      await setHandle(page, handle, isBraking ? -Math.min(100, Math.ceil(neededMs2 * 20) * 5) : Math.round(cruise / 5) * 5)
    }
    await wait(everyMs)
  }
}

export interface Clip extends Scene { readonly fromKmh: number; readonly toKmh: number; readonly frames: readonly FrameSample[]; /** 这一段里贴图和离屏同时存活最多的时候 */ readonly peakBytes: number }

const areDoorsOpen = ({ lamps }: Seen) => !lamps.includes('门关好')
/** 先热身 5 秒，再采 20 秒。期间车照常开，按键照常按 */
export async function sample(page: Page, name: string, warmUpS = WARM_UP_S, sampleS = SAMPLE_S): Promise<Clip> {
  const speedsKmh: number[] = []
  const run = async (seconds: number, note?: (seen: Seen) => void) => { const until = Date.now() + seconds * 1000; return driveUntil(page, (seen) => { note?.(seen); return Date.now() >= until }, { everyMs: 250 }) }
  await run(warmUpS)
  const first = await look(page)
  await startSampling(page)
  const last = await run(sampleS, ({ kmh }) => { speedsKmh.push(kmh) }), sampled = await stopSampling(page)
  return {
    name, fromM: chainageOf(first), toM: chainageOf(last), fromKmh: first.kmh, toKmh: last.kmh, speedsKmh: [first.kmh, ...speedsKmh],
    stations: [first.station, last.station], areDoorsOpen: [areDoorsOpen(first), areDoorsOpen(last)], people: null, ...sampled,
  }
}
/** 停在站台上量，不碰任何键：门一直开着，人在上下车。乘客在采样前后各数一帧，采样当中不数 */
export async function sampleStill(page: Page, name: string, warmUpS = WARM_UP_S, sampleS = SAMPLE_S): Promise<Clip> {
  await wait(warmUpS * 1000)
  const before = await crowdNow(page), first = await look(page)
  await startSampling(page)
  await wait(sampleS * 1000)
  const sampled = await stopSampling(page), last = await look(page), after = await crowdNow(page), stopM = line.stations[1]?.stopM ?? NaN
  return {
    name, fromM: stopM, toM: stopM, fromKmh: first.kmh, toKmh: last.kmh, speedsKmh: [first.kmh, last.kmh],
    stations: [first.station, last.station], areDoorsOpen: [areDoorsOpen(first), areDoorsOpen(last)], people: [before, after], ...sampled,
  }
}

/** 弯道 3 从 13056 到 13486。25 秒走约 430 m，从这里开始热身，采样正好从弯前几米起 */
const CURVE_WARM_UP_FROM_M = 12965

/** 一整趟里依次取三段。shoot 在每段采完以后留图，不算在样本里 */
export async function rideThrough(page: Page, shoot?: (name: string) => Promise<unknown>): Promise<Clip[]> {
  await waitFor(page, ({ canClose }) => canClose, '可以关门', 60_000)
  await driveUntil(page, ({ kmh }) => kmh >= 74)
  const tunnel = await sample(page, CLIPS.tunnel)
  await shoot?.(CLIPS.tunnel)
  await driveUntil(page, ({ message }) => message.startsWith('衡山路到了') || message.startsWith('停准了'))
  await page.keyboard.press('KeyC')
  await page.locator('.key-view span', { hasText: '看前方' }).waitFor()
  const platform = await sampleStill(page, CLIPS.platform)
  await shoot?.(CLIPS.platform)
  await page.keyboard.press('KeyC')
  await waitFor(page, ({ canClose }) => canClose, '可以关门', 60_000)
  await driveUntil(page, (seen) => seen.station.includes('常熟路') && chainageOf(seen) >= CURVE_WARM_UP_FROM_M)
  const curve = await sample(page, CLIPS.curve)
  await shoot?.(CLIPS.curve)
  return [tunnel, platform, curve]
}

/** 机器当时有多忙。只记负载数字，不列进程名 */
export const loadNow = () => ({ at: new Date().toISOString(), load1: os.loadavg()[0], load5: os.loadavg()[1], freeMB: Math.round(os.freemem() / 1024 / 1024) })
export const machine = () => ({ model: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 1024 ** 3), macOS: os.release(), node: process.version })
