import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import type { GameView } from '../../src/app/game.ts'
import { createSim, MAX_POINTS, score, type Sample, type ScoreReason, type SimEvent, type Snapshot } from '../../src/core/index.ts'
import { createRecorder } from '../../src/core/replay.ts'
import type { ReasonDetail } from '../../src/core/score.ts'
import type { PauseData } from '../../src/ui/pause.ts'
import type { ResultData } from '../../src/ui/result.ts'
import { createDriver, IDLE, line, options, vehicle, type Driver } from '../helpers/autodriver.ts'
import { driveTrip } from '../reference/replays/trips.ts'
import { checkLayout, DESKTOP, shoot } from './drive.layout.ts'

// T08 第二步：暂停、越站、紧急制动三次和文字结算。行程都由自动司机真开出来。

let server: ViteDevServer | undefined
let browser: Browser | undefined
let page: Page
const problems: string[] = []

before(async () => {
  server = await createServer({ logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: DESKTOP })
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183/?debug=1', { waitUntil: 'networkidle' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

/** 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码 */
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate<T>(`import('/tests/e2e/drive.end.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
const button = (name: string | RegExp) => page.getByRole('button', { name })
const shown = () => page.locator('dialog').innerText()
const pausedBy = async () => (JSON.parse(await page.locator('pre').textContent() ?? '') as { pausedBy: string | null }).pausedBy

/** 应用可以直接把 GameView 里的东西交给界面，形状不合就过不了类型检查 */
export const pauseDataFrom = ({ frame, canRestartSection }: GameView): Omit<PauseData, 'line'> => ({ pausedBy: frame.pausedBy ?? 'player', current: frame.current, canRestartSection })
export const resultDataFrom = ({ card, difficulty, saved, canRestartSection, history, problems: list }: GameView, events: readonly SimEvent[], samples: readonly Sample[]): Omit<ResultData, 'line'> | null =>
  card && { card, difficulty, saved, canRestartSection, runs: history.runs, vehicleHash: vehicle.hash, problems: list, events, samples }

type Trip = Pick<ResultData, 'events' | 'samples'>
const resultOf = ({ events, samples }: Trip, more: Partial<ResultData> = {}) =>
  ({ card: score(events, samples, line), difficulty: 'driver', saved: true, canRestartSection: true, runs: [], vehicleHash: vehicle.hash, problems: [], events, samples, ...more })
const run = (total: number, lineHash = line.hash) => ({ lineHash, vehicleHash: vehicle.hash, card: { total } })

function driveWith(driver: Driver): Trip {
  const sim = createSim(line, vehicle, options), recorder = createRecorder({ build: 'T08', line, vehicle, options }, sim)
  const events: SimEvent[] = []
  for (let now = sim.snapshot(); now.phase !== 'finished' && now.phase !== 'failed'; now = sim.snapshot()) {
    assert.ok(now.tick < 45_000)
    events.push(...recorder.step(driver(now)))
  }
  return { events, samples: recorder.samples }
}

/** 一有速度就拍紧急制动，停稳缓解再来，三次后本趟停止 */
function emergencies(): Driver {
  const base = createDriver()
  return (now) => {
    if (now.atc.intervention === 'emergency') return { ...IDLE, handle: -1000, releaseEmergency: now.train.v === 0 }
    return now.phase === 'running' && now.train.v > 5 ? { ...IDLE, emergency: true } : base(now)
  }
}

/** 离衡山路 fromM 米才拉到 handle */
function lateBraking(fromM: number, handle: number): Driver {
  const base = createDriver()
  return (now) => {
    const command = base(now)
    if (now.phase !== 'running') return command
    return { ...command, handle: now.stop.distanceM < fromM ? handle : Math.max(0, command.handle) }
  }
}

function snapshotWhen(done: (now: Snapshot) => boolean): Snapshot {
  const sim = createSim(line, vehicle, options), driver = createDriver()
  while (!done(sim.snapshot())) sim.step(driver(sim.snapshot()))
  return sim.snapshot()
}
const running = snapshotWhen(({ stop, phase }) => phase === 'running' && stop.distanceM < 412)

test('暂停：说明在哪里，四个动作都通；焦点在「继续」，空格可按，Esc 照常传给应用', async () => {
  await call('pause', { pausedBy: 'player', current: running, canRestartSection: true })
  assert.match(await shown(), /已暂停[^]*衡山路[^]*41[12] m/)
  assert.ok(await button('继续').evaluate((node) => node === document.activeElement))
  await page.keyboard.press('Space')
  for (const name of ['重开这一区间', '从头再开', '退出']) await button(name).click()
  assert.deepEqual(await call('takeCalls'), ['resume', 'restartSection', 'restartTrip', 'exit'])
  assert.equal(await button('设置').count(), 0, '还没做的功能不放按钮')
  const before = await pausedBy()
  await page.keyboard.press('Escape')
  await page.waitForFunction((was) => (JSON.parse(document.querySelector('pre')?.textContent ?? '') as { pausedBy: string | null }).pausedBy !== was, before)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('dialog').count(), 1, '由应用决定何时关')
  await checkLayout(page, 'pause', 'dialog')
})

test('暂停：失焦引起的要说明手柄已回零；没发过车不能重开区间，重开没成要说', async () => {
  await call('pause', { pausedBy: 'interrupted', current: snapshotWhen(() => true), canRestartSection: false })
  assert.match(await shown(), /离开了页面[^]*手柄已回零/)
  assert.match(await shown(), /停在徐家汇/)
  assert.ok(await button('重开这一区间').isDisabled())
  await call('pause', { pausedBy: 'player', current: running, canRestartSection: true }, false)
  await button('重开这一区间').click()
  assert.match(await page.getByRole('status').innerText(), /还没发过车/)
})

test('F10：结算五项相加等于总分，每站误差、奖章和比上次都对', async () => {
  const trip = driveWith(createDriver({ aimM: -0.2 })) // 故意停短 0.2 m，分数不满
  const data = resultOf(trip, { runs: [run(50), run(score(trip.events, trip.samples, line).total)] })
  assert.ok(data.card.total > 50 && data.card.total < 100 && data.card.medal)
  await call('result', data)
  const got = await page.locator('.result-points').allTextContents()
  const pairs = got.map((value) => value.split('/').map(Number))
  assert.deepEqual(pairs.map(([, full]) => full), Object.values(MAX_POINTS))
  assert.equal(pairs.reduce((sum, [points = NaN]) => sum + points, 0), data.card.total)
  assert.equal(await page.locator('.result-total').innerText(), `${data.card.total} 分`)
  const errors = trip.events.flatMap((event) => event.type === 'arrived' ? [`${event.errorM < 0 ? '−' : '+'}${Math.abs(event.errorM).toFixed(2)} m`] : [])
  assert.equal(errors.length, 2)
  for (const error of errors) assert.ok((await shown()).includes(error), error)
  assert.match(await shown(), new RegExp(`${{ gold: '金章', silver: '银章', bronze: '铜章' }[data.card.medal]}[^]*比上次 \\+${data.card.total - 50}`))
  const tops = await page.locator('.result-items').evaluate((list) => [...list.children].map((cell) => cell.getBoundingClientRect().top))
  for (let i = 0; i < tops.length; i += 3) assert.equal(new Set(tops.slice(i, i + 3)).size, 1, '每行三格要对齐')
  await checkLayout(page, 'result', 'dialog')
  await call('result', resultOf(driveTrip('ideal')))
  assert.match(await shown(), /衡山路 0\.00 m/, '不到半厘米就写 0，不带正负号')
})

test('比上次：没存下的这趟不在记录里，取最后一条；资料换过的不比', async () => {
  const trip = driveTrip('short-realign'), { total } = score(trip.events, trip.samples, line)
  await call('result', resultOf(trip, { saved: false, runs: [run(10), run(total + 3)], problems: [{ area: 'runs', reason: 'full' }] }))
  assert.match(await shown(), /比上次 −3/)
  assert.match(await page.getByRole('status').innerText(), /成绩没有保存/)
  assert.match(await shown(), /补到/)
  await checkLayout(page, 'result-unsaved', 'dialog')
  await call('result', resultOf(trip, { runs: [run(10, 'old'), run(total)] }))
  assert.doesNotMatch(await shown(), /比上次/)
})

test('F11：结算可以重开后段、从头再开、退出；Esc 关不掉；体验档给星', async () => {
  await call('result', resultOf(driveTrip('ideal'), { difficulty: 'easy' }))
  assert.match(await shown(), /★★★/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('dialog').count(), 1)
  for (const name of ['重开 衡山路 → 常熟路', '从头再开', '退出']) await button(name).click()
  assert.deepEqual(await call('takeCalls'), ['restartSection', 'restartTrip', 'exit'])
  assert.equal(await button('车站介绍').count(), 0, '还没做的功能不放按钮')
})

/** 凑齐每一种原因，人工造的，只用来看文案和最长的排版 */
const EVERY_DETAIL: readonly ReasonDetail[] = [
  { code: 'stoppedOver', values: { errorM: 0.2 } }, { code: 'stoppedShort', values: { errorM: -0.2 } }, { code: 'missed', values: { errorM: 1.6 } },
  { code: 'overrideOpened', values: { errorM: 0.8 } }, { code: 'realigned', values: { errorM: 0.05, firstErrorM: -1.02 } }, { code: 'notReached', values: {} },
  { code: 'harshStop', values: { decelMs2: 0.72 } }, { code: 'rebraking', values: { count: 4 } }, { code: 'noCoast', values: { count: 2 } },
  { code: 'serviceBrake', values: { count: 1, atM: 12800, codeKmh: 65 } }, { code: 'overspeedEmergency', values: { count: 1, atM: 12800 } },
  { code: 'manualEmergency', values: { count: 1, atM: 12000 } }, { code: 'overspeedLamp', values: { seconds: 3 } },
  { code: 'late', values: { deltaS: 11, topKmh: 60 } }, { code: 'early', values: { deltaS: -12 } },
  { code: 'wrongSide', values: { count: 1 } }, { code: 'openedMoving', values: { count: 2 } }, { code: 'closedEarly', values: { count: 1 } },
]
const EVERY_REASON = EVERY_DETAIL.map((detail): ScoreReason => ({ ...detail, item: 'doors', station: 2, points: 1 }))

test('每种失分原因都有中文；内容最长时按钮也始终够得着', async () => {
  const data = resultOf(driveTrip('restless'), { difficulty: 'rules' })
  await call('result', { ...data, card: { ...data.card, reasons: EVERY_REASON } })
  const reasons = await page.locator('.result-why').last().locator('p').allTextContents()
  assert.equal(new Set(reasons).size, EVERY_REASON.length)
  for (const reason of reasons) assert.match(reason, /^常熟路[^a-zA-Z]*(?:(?:m|m\/s²|km\/h)[^a-zA-Z]*)*$/)
  assert.doesNotMatch(await shown(), /undefined|NaN/)
  assert.match(await shown(), /按错侧[^]*失分最多/)
  for (const size of [DESKTOP, { width: 1024, height: 640 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size)
    for (const name of [/^重开/, '从头再开', '退出']) {
      const box = await button(name).boundingBox()
      assert.ok(box && box.y >= 0 && box.y + box.height <= size.height, `${size.width}：${String(name)}`)
    }
  }
  await page.setViewportSize(DESKTOP)
  await shoot(page, 'result-worst')
})

test('X01：完全不制动冲过衡山路，说明冲过多少、晚了多少米，可以重开', async () => {
  const trip = driveTrip('overrun')
  const missed = trip.events.find((event) => event.type === 'missed')
  assert.ok(missed?.type === 'missed')
  await call('result', resultOf(trip, { saved: null }))
  const speedMs = missed.kmh / 3.6
  const said = Number(/晚了约 (\d+) 米/.exec(await shown())?.[1])
  assert.ok(Math.abs(said - (speedMs * speedMs / 1.4 + missed.errorM)) <= 5, `说晚了 ${said} 米`)
  assert.match(await shown(), new RegExp(`衡山路[^]*${missed.errorM.toFixed(2)} 米[^]*没有制动`))
  assert.equal(await page.locator('.result-total').count(), 0, '失败的不给分')
  await button('重开 徐家汇 → 衡山路').click()
  assert.deepEqual(await call('takeCalls'), ['restartSection'])
  await checkLayout(page, 'missed', 'dialog')
})

test('越站：制动晚了说从多远开始；开始得早但太轻，说力度不够', async () => {
  await call('result', resultOf(driveWith(lateBraking(200, -1000)), { saved: null }))
  const from = Number(/离停车点 (\d+) 米/.exec(await shown())?.[1])
  assert.ok(from > 150 && from <= 200, `从 ${from} 米开始`)
  assert.match(await shown(), /晚了约 \d+ 米/)
  await call('result', resultOf(driveWith(lateBraking(450, -400)), { saved: null }))
  assert.match(await shown(), /力度不够/)
  assert.doesNotMatch(await shown(), /晚了/)
})

test('一趟三次紧急制动：说明停止原因，列出三次各在哪里', async () => {
  const trip = driveWith(emergencies())
  const places = trip.events.flatMap((event) => event.type === 'intervention' && event.level === 'emergency' ? [event.x] : [])
  assert.equal(places.length, 3)
  await call('result', resultOf(trip, { saved: null }))
  const stopM = line.stations[1]?.stopM ?? NaN
  assert.match(await shown(), /紧急制动 3 次/)
  assert.deepEqual(await page.locator('.result-places li').allTextContents(), places.map((x) => `徐家汇 → 衡山路，离衡山路 ${Math.round(stopM - x)} 米`))
  await checkLayout(page, 'emergency', 'dialog')
})

test('关掉后不留东西，全程没有错误和警告', async () => {
  await call('closeMenu')
  assert.equal(await page.locator('dialog').count(), 0)
  assert.deepEqual(problems, [])
})
