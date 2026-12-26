import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright'
import { look, type MetroSeen, type Pick } from '../e2e/metro.app.ts'
import { METER, startSampling, stopSampling, type FrameSample } from './meter.ts'
import { ORIGIN, SAMPLE_S, SIZE, WARM_UP_S, type Quality } from './ride.ts'

// 全网驾驶和漫游，按真实时间在正式页面上走：真键盘、真鼠标、浏览器自己的时钟，只读界面上的字。

export const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
const numberIn = (words: string) => Number.parseFloat(words.replace('−', '-'))

/** 一次绘制画的是什么：着色器收哪些数据、一次几份、一份多少三角形。只在被问到的那一帧记 */
export interface Drawn { readonly takes: string; readonly times: number; readonly triangles: number }
/** 显卡和声音里还留着的东西，按还活着的画布数 */
export interface Held { readonly contexts: number; readonly geometries: number; readonly buffers: number; readonly textures: number; readonly programs: number; readonly framebuffers: number }

/** 接在 METER 后面装：点名某一帧画了什么，另外数还没还的东西。字符串的理由见 meter.ts */
const NET_METER = `(() => {
  const proto = WebGL2RenderingContext.prototype, G = WebGL2RenderingContext, held = new Map(), known = new WeakMap()
  const meter = window.netByTest = { tell: null, rows: [], held: () => {
    const live = [...held].filter(([gl]) => !gl.isContextLost()).map(([, own]) => own), sum = (key) => live.reduce((total, own) => total + own[key].size, 0)
    return { contexts: live.length, geometries: sum('VertexArray'), buffers: sum('Buffer'), textures: sum('Texture'), programs: sum('Program'), framebuffers: sum('Framebuffer') }
  } }
  for (const kind of ['VertexArray', 'Buffer', 'Texture', 'Program', 'Framebuffer']) {
    const create = proto['create' + kind], drop = proto['delete' + kind]
    proto['create' + kind] = function () {
      const item = create.call(this)
      if (!held.has(this)) held.set(this, { VertexArray: new Set(), Buffer: new Set(), Texture: new Set(), Program: new Set(), Framebuffer: new Set() })
      if (item) held.get(this)[kind].add(item)
      return item
    }
    proto['delete' + kind] = function (item) { held.get(this)?.[kind].delete(item); return drop.call(this, item) }
  }
  // 丢掉的画布不再拦着回收，不然量的东西自己就是泄漏
  setInterval(() => { for (const gl of [...held.keys()]) if (gl.isContextLost()) held.delete(gl) }, 1000)
  const takesOf = (gl) => {
    const program = gl.getParameter(G.CURRENT_PROGRAM)
    if (!known.has(program)) known.set(program, Array.from({ length: gl.getProgramParameter(program, G.ACTIVE_ATTRIBUTES) }, (_, i) => gl.getActiveAttrib(program, i).name).sort().join() + '|' + Array.from({ length: gl.getProgramParameter(program, G.ACTIVE_UNIFORMS) }, (_, i) => gl.getActiveUniform(program, i).name).filter((name) => !/Matrix|^camera|toneMapping/.test(name)).sort().join())
    return known.get(program)
  }
  const wrap = (name, read) => { const real = proto[name]; proto[name] = function (...args) { if (meter.tell) { const [mode, count, times] = read(args); meter.rows.push({ takes: takesOf(this), times, triangles: mode === G.TRIANGLES ? count / 3 * times : 0 }) } return real.apply(this, args) } }
  wrap('drawElements', ([mode, count]) => [mode, count, 1]); wrap('drawArrays', ([mode, , count]) => [mode, count, 1])
  wrap('drawElementsInstanced', ([mode, count, , , times]) => [mode, count, times]); wrap('drawArraysInstanced', ([mode, , count, times]) => [mode, count, times])
  const real = window.requestAnimationFrame
  window.requestAnimationFrame = (callback) => real((at) => {
    meter.rows = []
    callback(at)
    if (meter.tell && meter.rows.length > 0) { meter.tell(meter.rows); meter.tell = null }
  })
})()`
/** 下一帧画的每一样。不要在采样当中问 */
export const drawnNow = (page: Page): Promise<Drawn[]> => page.evaluate('new Promise((resolve) => { window.netByTest.tell = resolve })')
export const heldNow = (page: Page): Promise<Held> => page.evaluate('window.netByTest.held()')

export async function openNet(browser: Browser, query = '') {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1 }), page = await context.newPage(), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('request', (request) => { if (!/^(http:\/\/127\.0\.0\.1:4183\/|data:|blob:)/.test(request.url())) problems.push(`外部请求 ${request.url()}`) })
  await page.addInitScript({ content: METER })
  await page.addInitScript({ content: NET_METER })
  await page.goto(`${ORIGIN}/${query}`)
  return { context, page, problems }
}
export const home = (page: Page): Promise<void> => page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()

/** 在首页的设置里选画质，和玩家一样点。全网驾驶和漫游都照它来 */
export async function setQuality(page: Page, quality: Quality): Promise<void> {
  await page.locator('.start-settings').click()
  const choice = page.getByRole('radio', { name: quality, exact: true })
  await choice.check()
  assert.ok(await choice.isChecked())
  await page.locator('.settings-done').click()
  await home(page)
}

const canvas = '.metro canvas'
export async function toChooser(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^全网驾驶/ }).click()
  await page.locator(canvas).waitFor({ timeout: 60_000 })
}
/** 选线页上点好起讫就发车 */
export async function depart(page: Page, { line, route, from, to }: Pick): Promise<void> {
  await page.locator('.metro-pick').getByRole('button', { name: line, exact: true }).click()
  if (route) await page.locator('.atlas-routes').getByRole('button', { name: route, exact: true }).click()
  for (const [side, station] of [['起点', from], ['终点', to]] as const) {
    if (!station) continue
    await page.locator('.metro-ends button', { hasText: side }).first().click()
    await page.locator('.atlas-stops').getByRole('button', { name: new RegExp(`^${station}(起点|终点|$)`) }).click()
  }
  await page.getByRole('button', { name: '开这趟车' }).click()
  await until(page, async () => await zoomOf(page) === 0 && (await look(page)).label !== '', '进驾驶室')
}

export async function until(page: Page, isDone: () => Promise<boolean>, what: string, timeoutMs = 30_000): Promise<void> {
  for (const deadline = Date.now() + timeoutMs; !await isDone();) {
    assert.ok(Date.now() < deadline, `等不到${what}：${JSON.stringify(await look(page))}`)
    await wait(50)
  }
}
export const zoomOf = async (page: Page): Promise<number> => Number(await page.getByRole('slider', { name: '镜头远近' }).getAttribute('aria-valuenow'))

async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}
export interface DriveOptions { readonly cruiseKmh?: number; readonly everyMs?: number; readonly timeoutS?: number; /** 停好开门以后不关，等着上下车 */ readonly isHolding?: boolean }
/** 看读数开车，一直开到 done 成立或到终点弹出对话框 */
export async function driveNet(page: Page, done: (seen: MetroSeen) => boolean, { cruiseKmh = 76, everyMs = 100, timeoutS = 300, isHolding = false }: DriveOptions = {}): Promise<MetroSeen> {
  const deadline = Date.now() + timeoutS * 1000
  let isBraking = false, isCreeping = false
  for (;;) {
    const seen = await look(page), { message, distanceM, kmh, handle, canClose, dialog } = seen
    if (dialog !== null || done(seen)) {
      if (isCreeping) await page.keyboard.up('KeyF')
      return seen
    }
    assert.ok(Date.now() < deadline, `${timeoutS} 秒内没有到：${JSON.stringify(seen)}`)
    const shouldCreep = /停车点还有|停过了/.test(message)
    if (shouldCreep !== isCreeping) { await page.keyboard[shouldCreep ? 'down' : 'up']('KeyF'); isCreeping = shouldCreep }
    if (message.startsWith('停准了')) { isBraking = false; await setHandle(page, handle, 0); await page.keyboard.press('KeyQ') } else if (canClose) { if (!isHolding) await page.keyboard.press('KeyR') } else if (shouldCreep) isBraking = false
    else if (!/开门|关门|上下车/.test(message) && distanceM !== null) {
      const v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM)
      if (kmh === 0 && distanceM > 60) isBraking = false
      isBraking ||= v > 0 && distanceM > 0 && needMs2 >= 0.6
      await setHandle(page, handle, isBraking ? -Math.max(5, Math.min(100, needMs2 * 100)) : Math.max(0, Math.min(100, (cruiseKmh - kmh) * 10)))
    }
    await wait(everyMs)
  }
}

/** 界面上读到的。漫游没有的留空 */
export interface NetSeen { readonly station: string; readonly kmh: number; readonly distanceM: number | null; readonly structure: string; readonly areDoorsOpen: boolean; readonly zoom: number }
const SEEN = `(() => {
  const read = (selector) => document.querySelector(selector)?.textContent ?? ''
  return { isRoaming: Boolean(document.querySelector('.atlas-window')), place: read('.atlas-place'), detail: read('.atlas-detail'), label: read('.metro-label'), count: read('.metro-count'), far: read('.metro-distance') }
})()`
export async function seeNet(page: Page): Promise<NetSeen> {
  const { isRoaming, place, detail, label, count, far } = await page.evaluate<{ isRoaming: boolean; place: string; detail: string; label: string; count: string; far: string }>(SEEN), zoom = await zoomOf(page)
  if (isRoaming) return { station: place, kmh: numberIn(/([\d.]+) km\/h/.exec(detail)?.[1] ?? 'NaN'), distanceM: null, structure: detail, areDoorsOpen: false, zoom }
  const { station, kmh, distanceM } = await look(page)
  // 停着开门时不写距离
  return { station: `${label} ${station}`, kmh, distanceM, structure: count, areDoorsOpen: far === '', zoom }
}

export interface NetClip {
  readonly name: string
  readonly seen: readonly NetSeen[]
  /** 采样前后各点名一帧 */
  readonly drawn: readonly [before: readonly Drawn[], after: readonly Drawn[]]
  readonly frames: readonly FrameSample[]
  readonly peakBytes: number
}
/** 热身 5 秒，再采 20 秒。drive 在这期间一直做，直到时间到 */
export async function sampleNet(page: Page, name: string, drive: (isOver: () => boolean) => Promise<unknown>, warmUpS = WARM_UP_S, sampleS = SAMPLE_S): Promise<NetClip> {
  const seen: NetSeen[] = [], run = async (seconds: number) => { const endMs = Date.now() + seconds * 1000; await drive(() => Date.now() >= endMs) }
  await run(warmUpS)
  const before = await drawnNow(page)
  seen.push(await seeNet(page))
  await startSampling(page)
  // 中间只看两眼，读界面也占主线程
  for (let part = 0; part < 3; part++) { await run(sampleS / 3); if (part < 2) seen.push(await seeNet(page)) }
  const sampled = await stopSampling(page)
  seen.push(await seeNet(page))
  return { name, seen, drawn: [before, await drawnNow(page)], ...sampled }
}
export const driving = (page: Page, options: DriveOptions = {}) => (isOver: () => boolean) => driveNet(page, isOver, { everyMs: 250, ...options })
export const watching = () => async (isOver: () => boolean) => { while (!isOver()) await wait(50) }

/** 停在站台上，把头转向开门的那侧并按住。返回松手的办法 */
export async function turnToPlatform(page: Page): Promise<() => Promise<void>> {
  const isRight = await page.locator('.metro-door').first().getAttribute('data-side') === 'right', { x, y } = { x: SIZE.width / 2, y: 420 }
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + (isRight ? -1 : 1) * 700, y, { steps: 20 })
  return () => page.mouse.up()
}

export async function toRoam(page: Page): Promise<void> {
  await page.getByRole('button', { name: /上海全网/ }).first().click()
  await page.locator('.atlas-window canvas').waitFor({ timeout: 60_000 })
}
export const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()
