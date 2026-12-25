import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchInterruptions } from '../../src/app/interruptions.ts'
import { createLoop, interpolate, type FrameView } from '../../src/app/loop.ts'
import { createSim, type Command } from '../../src/core/index.ts'
import { createMapper } from '../../src/input/mapper.ts'
import { createDriver, drive, IDLE, line, options, vehicle } from '../helpers/autodriver.ts'

function rig({ isRunning = false } = {}) {
  const sim = createSim(line, vehicle, options)
  if (isRunning) drive(sim, createDriver(), ({ train }) => train.v > 15)
  const mapper = createMapper({ onShellAction: () => {} })
  const commands: Command[] = [], stepTimes: number[] = [], views: FrameView[] = []
  const loop = createLoop({
    drive: { step: (command) => { commands.push(command); return sim.step(command) }, snapshot: () => sim.snapshot() },
    input: { ...mapper, next: (timeMs) => { stepTimes.push(timeMs); return mapper.next(timeMs) } },
    onFrame: (view) => views.push(view),
  })
  const view = () => views.at(-1) ?? assert.fail('还没有画过')
  return { sim, mapper, loop, commands, stepTimes, views, view }
}

test('第一帧只定时刻，之后每满 20 毫秒走一步，余数留到下一帧', () => {
  const { loop, commands, stepTimes, view } = rig()
  loop.frame(5000)
  assert.equal(commands.length, 0)
  loop.frame(5019)
  assert.deepEqual([commands.length, view().alpha], [0, 0.95])
  loop.frame(5050)
  assert.deepEqual([commands.length, view().alpha], [2, 0.5])
  assert.deepEqual(stepTimes, [5020, 5040], '每一步都知道自己的时刻')
  assert.deepEqual([view().previous.tick, view().current.tick], [1, 2])
})

test('单帧最多补 250 毫秒，连同余数不超过 13 步，多出的时间丢掉', () => {
  const { loop, commands, stepTimes } = rig()
  loop.frame(0)
  loop.frame(19)
  loop.frame(10_019)
  assert.equal(commands.length, 13)
  assert.equal(stepTimes.at(-1), 10_010, '余 9 毫秒')
  loop.frame(10_030)
  assert.equal(commands.length, 14)
})

test('时刻倒退时不走步，也不欠账', () => {
  const { loop, commands } = rig()
  loop.frame(1000)
  loop.frame(900)
  assert.equal(commands.length, 0)
  loop.frame(920)
  assert.equal(commands.length, 1)
})

test('画面按余数在前后两个快照之间插值', () => {
  const { loop, view } = rig({ isRunning: true })
  loop.frame(0)
  loop.frame(45)
  const { previous, current, alpha } = view()
  assert.ok(current.train.x > previous.train.x)
  assert.equal(alpha, 0.25)
  const between = interpolate(view())
  assert.ok(Math.abs(between.x - (previous.train.x + (current.train.x - previous.train.x) / 4)) < 1e-9)
  assert.ok(Math.abs(between.v - (previous.train.v + (current.train.v - previous.train.v) / 4)) < 1e-12)
  assert.equal(interpolate({ previous, current, alpha: 0 }).x, previous.train.x)
})

test('暂停：不走步，画面每秒 10 帧；要手动继续，暂停多久都不补步', () => {
  const { loop, commands, views } = rig()
  loop.frame(0)
  loop.frame(30)
  loop.pause('player')
  const before = views.length
  for (let ms = 40; ms < 1040; ms += 10) loop.frame(ms)
  assert.equal(commands.length, 1)
  assert.equal(views.length - before, 10)
  assert.equal(views.at(-1)?.pausedBy, 'player')
  loop.resume()
  loop.frame(60_000)
  assert.equal(commands.length, 1)
  loop.frame(60_020)
  assert.equal(commands.length, 2, '暂停前剩的 10 毫秒已清掉')
  assert.equal(views.at(-1)?.pausedBy, null)
})

test('暂停时画面不往回跳', () => {
  const { loop, view } = rig({ isRunning: true })
  loop.frame(0)
  loop.frame(39)
  const shownM = interpolate(view()).x
  loop.pause('player')
  loop.frame(200)
  assert.ok(interpolate(view()).x >= shownM)
})

test('玩家暂停保留手柄；失焦清零，已经暂停时失焦也清零', () => {
  const { loop, mapper } = rig()
  loop.frame(0)
  mapper.press('traction', 'test', 1)
  loop.frame(20)
  loop.pause('player')
  assert.equal(mapper.handle, 50)
  loop.pause('interrupted')
  assert.equal(mapper.handle, 0)
  assert.equal(loop.pausedBy, 'interrupted')
  loop.pause('player')
  assert.equal(loop.pausedBy, 'interrupted', '原因不被后来的覆盖')
})

test('在事件回调里暂停，同一帧剩下的步不再走', () => {
  const sim = createSim(line, vehicle, options)
  const mapper = createMapper({ onShellAction: () => {} })
  const seen: string[] = []
  const loop = createLoop({
    drive: sim, input: mapper,
    onEvents: (events) => { seen.push(...events.map(({ type }) => type)); loop.pause('player') },
    onFrame: () => {},
  })
  loop.frame(0)
  mapper.press('close', 'test', 1)
  loop.frame(200)
  assert.deepEqual([seen, sim.snapshot().tick], [['doorClosing'], 1])
})

test('X05 X06：行驶中按住 W 时失焦 10 秒，里程不变、手柄归零，继续后不再牵引', () => {
  const { sim, loop, mapper, commands } = rig({ isRunning: true })
  const page = Object.assign(new EventTarget(), { hidden: false })
  const stop = watchInterruptions(new EventTarget(), page, () => loop.pause('interrupted'))
  loop.frame(0)
  mapper.press('traction', 'KeyW', 1)
  for (let ms = 100; ms <= 1000; ms += 100) loop.frame(ms)
  assert.ok((commands.at(-1)?.handle ?? 0) > 400)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  const { tick, train } = sim.snapshot()
  for (let ms = 1100; ms <= 11_000; ms += 100) loop.frame(ms)
  assert.deepEqual([sim.snapshot().tick, sim.snapshot().train.x, mapper.handle], [tick, train.x, 0])
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  loop.frame(11_100)
  assert.equal(sim.snapshot().tick, tick, '回到页面不会自己继续')
  loop.resume()
  const from = commands.length
  for (let ms = 11_200; ms <= 14_000; ms += 100) loop.frame(ms)
  assert.ok(commands.length - from > 100)
  assert.ok(commands.slice(from).every((command) => JSON.stringify(command) === JSON.stringify(IDLE)))
  assert.ok(sim.snapshot().train.a <= 0, '不再加速')
  stop()
})

test('失焦、切到后台、离开页面都会通知；变回可见不通知；拆下后不通知', () => {
  const view = new EventTarget()
  const page = Object.assign(new EventTarget(), { hidden: false })
  let count = 0
  const stop = watchInterruptions(view, page, () => count++)
  view.dispatchEvent(new Event('blur'))
  view.dispatchEvent(new Event('pagehide'))
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(count, 2)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(count, 3)
  stop()
  view.dispatchEvent(new Event('blur'))
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(count, 3)
})
