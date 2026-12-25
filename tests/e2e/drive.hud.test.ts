import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright'
import type { GameView } from '../../src/app/game.ts'
import type { Snapshot } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import type { HudView } from '../../src/ui/hud.ts'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import type { measureGauge } from './drive.hud.page.ts'
import { checkLayout, DESKTOP } from './drive.layout.ts'
import { alter, createStage, openBench, running, settings, type Bench, type Difficulty } from './drive.stage.ts'

// T08 第三步：驾驶仪表。快照由内核真算出来，画面是真的三维场景。

let bench: Bench
let page: Page

before(async () => {
  bench = await openBench()
  page = bench.page
})
after(() => bench?.close())

const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => bench.call<T>(name, ...args)
const show = (view: HudView) => call('show', view)
const button = (name: string | RegExp) => page.locator('.hud').getByRole('button', { name })
const content = (selector: string) => page.locator(selector).innerText()
/** SVG 里的字没有 innerText */
const drawn = async (selector: string) => await page.locator(selector).textContent() ?? ''

/** 应用可以直接把 GameView 交给仪表，形状不合就过不了类型检查 */
export const hudViewFrom = (view: GameView): HudView => view

/** 只换几个数，用来核对刻度 */
function reading(kmh: number, codeKmh: Snapshot['atc']['codeKmh'], handle = 0): HudView {
  const view = createStage().view(), { train, atc } = view.frame.current
  return { ...alter(view, { train: { ...train, v: kmh / 3.6 }, atc: { ...atc, codeKmh, overspeed: kmh > codeKmh } }), handle }
}

const lit = async () => page.locator('.lamp.is-on').allInnerTexts()

test('双针：指在对应刻度上，误差不超过 0.5°；红针在外、黄针在内，重合时仍分得开', async () => {
  await call('open', settings)
  for (const [kmh, codeKmh] of [[0, 80], [45, 65], [65, 65], [80, 80], [20, 0], [30, 20]] as const) {
    await show(reading(kmh, codeKmh))
    const { limit, speed, ticks } = await call<ReturnType<typeof measureGauge>>('measureGauge')
    const at = (value: number) => ticks[value]?.angle ?? NaN
    assert.ok(Math.abs(speed.angle - at(kmh)) <= 0.5, `黄针 ${kmh}：${speed.angle}，刻度 ${at(kmh)}`)
    assert.ok(Math.abs(limit.angle - at(codeKmh)) <= 0.5, `红针 ${codeKmh}：${limit.angle}，刻度 ${at(codeKmh)}`)
    assert.ok(limit.radius > speed.radius + 10, '两针占不同的半径')
    assert.equal(await drawn('.gauge-kmh'), String(kmh))
    assert.equal(await drawn('.gauge-code'), `限速 ${codeKmh}`)
  }
  const { ticks } = await call<ReturnType<typeof measureGauge>>('measureGauge')
  const angles = Object.entries(ticks).sort(([a], [b]) => Number(a) - Number(b)).map(([, { angle }]) => angle)
  assert.equal(angles.length, 19, '0 至 90，每 5 一格')
  angles.slice(1).forEach((angle, i) => assert.ok(Math.abs(angle - (angles[i] ?? NaN) - 240 / 18) < 0.05, '刻度均匀'))
  const colour = (selector: string) => page.locator(selector).evaluate((node) => getComputedStyle(node).fill.match(/\d+/g)?.map(Number) ?? [])
  const [red = 0, redGreen = 0] = await colour('.gauge-limit'), [yellow = 0, yellowGreen = 0] = await colour('.gauge-speed')
  assert.ok(red > 200 && redGreen < 120 && yellow > 200 && yellowGreen > 180, '限速红、实际黄')
})

test('手柄：用实时值，不等内核；百分比和刻度位置一致，三个卡位有字', async () => {
  await call('open', settings)
  const middleOf = (selector: string) => page.locator(selector).evaluate((node) => { const box = node.getBoundingClientRect(); return (box.top + box.bottom) / 2 })
  for (const [handle, label] of [[1000, '+100%'], [0, '0%'], [-450, '−45%'], [-1000, '−100%']] as const) {
    await show(reading(0, 80, handle))
    assert.equal(await content('.handle-percent'), label)
    const knob = await middleOf('.handle-knob'), top = await middleOf('.handle-tick[data-value="100"]'), bottom = await middleOf('.handle-tick[data-value="-100"]')
    const expected = (top + bottom) / 2 + (bottom - top) / 2 * (-handle / 1000)
    assert.ok(bottom - top > 80 && Math.abs(knob - expected) < 1, `${label}：${knob}，应为 ${expected}`)
  }
  assert.match(await drawn('.handle'), /全牵引[^]*惰行[^]*全制动/)
})

test('四个灯照实际状态亮：始发停准、门关好、超速、制动；紧急制动时闪，减少闪烁时常亮', async () => {
  await call('open', settings)
  const stage = createStage()
  await show(stage.view())
  assert.deepEqual(await page.locator('.lamp').allInnerTexts(), ['超速', '停准', '门关好', '制动'])
  assert.deepEqual(await lit(), ['停准'])
  stage.until(createDriver(), ({ phase }) => phase === 'readyToDepart')
  await show(stage.view())
  assert.deepEqual(await lit(), ['停准', '门关好'])
  stage.until(() => ({ ...IDLE, handle: 1000 }), ({ atc }) => atc.overspeed)
  await show(stage.view())
  assert.deepEqual((await lit()).slice(0, 2), ['超速', '门关好'])
  stage.until(() => IDLE, ({ atc, train }) => !atc.overspeed && train.brakeRatio > 0)
  await show(stage.view())
  assert.deepEqual(await lit(), ['门关好', '制动'])
  stage.step({ emergency: true })
  await show(stage.view())
  const animation = () => page.locator('.lamp.is-emergency').evaluate((node) => getComputedStyle(node).animationName)
  assert.notEqual(await animation(), 'none')
  await call('open', { ...settings, reduceFlashing: true })
  await show(stage.view())
  assert.equal(await animation(), 'none')
})

test('站名、距离和误差：三档按各自范围显示，停稳后误差到厘米', async () => {
  for (const [difficulty, far, close] of [['easy', '412 m', '38.0 m'], ['driver', '—', '38.0 m'], ['rules', '—', '—']] as const) {
    await call('open', settings)
    const stage = createStage(difficulty), driver = createDriver({ aimM: -0.12 })
    const at = (distanceM: number) => alter(stage.view(), { stop: { ...stage.now().stop, distanceM } })
    stage.until(driver, running(412))
    await show(at(412))
    assert.match(await content('.hud-station'), /下一站\s*衡山路/)
    assert.equal(await content('.hud-distance dd'), far, difficulty)
    await show(at(50.1))
    assert.equal(await content('.hud-distance dd'), difficulty === 'easy' ? '50 m' : '—', difficulty)
    await show(at(38))
    assert.equal(await content('.hud-distance dd'), close, difficulty)
    stage.until(driver, ({ phase }) => phase === 'stopped')
    await show(stage.view())
    const errorM = stage.now().stop.errorM ?? NaN
    assert.ok(errorM < -0.05, `要停短一点才看得出正负号：${errorM}`)
    assert.match(await content('.hud-distance'), new RegExp(`误差\\s*−${Math.abs(errorM).toFixed(2)} m`), difficulty)
    assert.match(await content('.hud-station'), /停在\s*衡山路/)
  }
})

test('时间与前方限速：到计划还有几秒、晚几秒；降码在体验档提前 300 m、正式档 200 m，规章档和关掉时不显示', async () => {
  await call('open', settings)
  const stage = createStage()
  await show(stage.view())
  assert.match(await content('.hud-time'), /0:00[^]*—/)
  stage.until(createDriver(), running(700))
  const view = stage.view(), { clockS, scheduleDeltaS, train, atc } = stage.now()
  assert.ok(scheduleDeltaS !== null && scheduleDeltaS < 0)
  await show(view)
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  assert.match(await content('.hud-time'), new RegExp(`${clock(clockS)}[^]*${clock(clockS - scheduleDeltaS)}[^]*还有 ${Math.ceil(-scheduleDeltaS)} 秒`))
  await show(alter(view, { scheduleDeltaS: 7.2 }))
  assert.match(await content('.hud-time'), /晚 7 秒/)

  const ahead = (difficulty: Difficulty, metres: number): HudView => ({ ...alter(view, { atc: { ...atc, next: { atM: train.x + metres, codeKmh: 65 } } }), difficulty })
  for (const [difficulty, metres, isShown] of [['easy', 299, true], ['easy', 301, false], ['driver', 199, true], ['driver', 201, false], ['rules', 50, false]] as const) {
    await show(ahead(difficulty, metres))
    assert.equal(await page.locator('.hud-next').isVisible(), isShown, `${difficulty} ${metres}`)
    if (isShown) assert.match(await content('.hud-next'), new RegExp(`${metres} m[^]*65`))
  }
  await call('open', { ...settings, showNextCode: false, showTopBar: false })
  await show(ahead('easy', 50))
  assert.equal(await page.locator('.hud-next').isVisible(), false)
  assert.equal(await page.locator('.hud-top').isVisible(), false)
})

test('关门按钮：开门后还没停够不亮，停够站才亮', async () => {
  await call('open', settings)
  const stage = createStage()
  const isLit = () => button(/^关门/).evaluate((node) => node.classList.contains('is-ready'))
  stage.until(createDriver(), ({ phase, stop }) => phase === 'dwell' && stop.stationIndex === 1)
  await show(stage.view())
  assert.equal(await isLit(), false)
  stage.until(() => IDLE, ({ doors }) => doors.closeReady)
  await show(stage.view())
  assert.equal(await isLit(), true)
})

test('按钮：按下、松开分开送出，拖出去松手也算松开；不抢焦点；键盘回车也能按；键名跟着键位表', async () => {
  await call('open', { ...settings, keys: { ...DEFAULT_BINDINGS, close: ['KeyT'] } })
  await show(createStage().view())
  for (const [name, action, key] of [['牵引', 'traction', 'W'], ['回零', 'neutral', 'X'], ['制动', 'brake', 'S'], ['左门', 'openLeft', 'Q'], ['关门', 'close', 'T'], ['右门', 'openRight', 'E'], ['慢速前行', 'creep', 'F'], ['紧急制动', 'emergency', '空格'], ['授权开门', 'requestOverride', ''], ['缓解紧急', 'releaseEmergency', ''], ['暂停', 'pause', 'Esc']] as const) {
    const target = button(new RegExp(`^${name}`))
    assert.equal((await target.locator('kbd').allInnerTexts()).join(), key, name)
    const box = await target.boundingBox()
    assert.ok(box)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    assert.deepEqual(await call('takeCalls'), [`press:${action}`])
    await page.mouse.move(5, 5)
    await page.mouse.up()
    assert.deepEqual(await call('takeCalls'), [`release:${action}`])
    // 原地松手会多出一次 click，不能又算一次
    await target.click()
    assert.deepEqual(await call('takeCalls'), [`press:${action}`, `release:${action}`])
  }
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.hud') ?? null), null)
  await button(/^缓解紧急/).focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await call('takeCalls'), ['press:releaseEmergency', 'release:releaseEmergency'])
})

test('驾驶窗：三维画面正好填满窗口，仪表不压在上面；两种尺寸不切边', async () => {
  await call('open', settings)
  const stage = createStage(), driver = createDriver()
  const moments: [string, (now: Snapshot) => boolean][] = [
    ['hud-depart', () => true],
    ['hud-running', running(700)],
    ['hud-approach', running(40)],
    ['hud-stopped', ({ phase }) => phase === 'stopped'],
  ]
  for (const [name, reached] of moments) {
    stage.until(driver, reached)
    await show(stage.view())
    await checkLayout(page, name, '.hud', 'step3')
  }
  // 最挤的样子：三位数百分比、超速、前方限速都在
  const crowded = reading(80, 65, -1000), { atc, train } = crowded.frame.current
  await show({ ...alter(crowded, { atc: { ...atc, next: { atM: train.x + 288, codeKmh: 45 } } }), difficulty: 'easy' })
  await checkLayout(page, 'hud-crowded', '.hud', 'step3')
  for (const size of [{ width: 1024, height: 640 }, DESKTOP]) {
    await page.setViewportSize(size)
    await page.waitForFunction(() => document.querySelector('.hud-window')?.clientHeight === document.querySelector('.hud canvas')?.clientHeight)
    const [canvas, top, panel] = await Promise.all(['.hud canvas', '.hud-top', '.hud-panel'].map((selector) => page.locator(selector).boundingBox()))
    assert.ok(canvas && top && panel)
    assert.ok(canvas.y >= top.y + top.height - 0.5 && canvas.y + canvas.height <= panel.y + 0.5, JSON.stringify({ canvas, top, panel }))
    assert.equal(Math.round(canvas.width), size.width)
    assert.ok(canvas.height > size.height * 0.5, `驾驶窗只有 ${canvas.height}`)
  }
})

test('按住时关掉会补上松开，关掉后不留东西，全程没有错误和警告', async () => {
  await call('open', settings)
  await show(createStage().view())
  const box = await button(/^牵引/).boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.down()
  await call('close')
  assert.deepEqual(await call('takeCalls'), ['press:traction', 'release:traction'])
  await page.mouse.up()
  assert.equal(await page.locator('.hud').count(), 0)
  assert.deepEqual(bench.problems, [])
})
