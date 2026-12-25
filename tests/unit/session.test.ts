import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSim, restartFromDeparture, type Command, type Sim, type SimEvent, type SimState } from '../../src/core/index.ts'
import { createDriver, drive, IDLE, line, options, vehicle } from '../helpers/autodriver.ts'

// 停站、车门和阶段的逐条规则：docs/02 第 7 节，docs/01 第 4.2 至 4.4 节

const HENGSHAN = 1
const LAST = 2
const start = (state?: SimState, route = line) => createSim(route, vehicle, options, state)
const stopM = (station: number) => line.stations[station]!.stopM // 固定三站
const types = (events: readonly SimEvent[]) => events.map((event) => event.type)

function repeat(sim: Sim, steps: number, command: Partial<Command> = {}): SimEvent[] {
  const events: SimEvent[] = []
  for (let i = 0; i < steps; i++) events.push(...sim.step({ ...IDLE, ...command }))
  return events
}

const departed = start()
drive(departed, createDriver(), ({ phase }) => phase === 'running')
const RUNNING = departed.save()

/** 区间运行中的状态，只换车头位置和速度，用来精确摆出边界 */
function runningAt(errorM: number, v: number, station = HENGSHAN): Sim {
  return start({ ...RUNNING, stationIndex: station, train: { x: stopM(station) + errorM, v, a: 0, forceKN: 0 } })
}
/** 以极低速度真正停下一次，位移不到 1e-9 m */
function stopAt(errorM: number, station = HENGSHAN): { sim: Sim; events: readonly SimEvent[] } {
  const sim = runningAt(errorM, 1e-6, station)
  return { sim, events: sim.step({ ...IDLE, handle: -1000 }) }
}

test('起始：徐家汇，车头在停车点，门开着，可立即关门且不算提前', () => {
  const sim = start()
  const now = sim.snapshot()
  assert.equal(now.phase, 'dwell')
  assert.deepEqual(now.doors, { state: 'open', progress: 1, locked: false, closeReady: true })
  assert.deepEqual(now.stop, { stationIndex: 0, distanceM: 0, marker: null, alignment: 'ok', errorM: 0 })
  assert.deepEqual([now.tick, now.clockS, now.scheduleDeltaS, now.train.handle], [0, 0, null, 0])
  assert.deepEqual(sim.step({ ...IDLE, door: 'close' }), [{ type: 'doorClosing', tick: 0, station: 0, early: false }])
})

test('起始站不能是终点站或不存在的站', () => {
  for (const fromStation of [-1, 0.5, LAST, 9]) {
    assert.throws(() => createSim(line, vehicle, { ...options, fromStation }), RangeError)
  }
})

test('关门：先响 100 步，再关 175 步；锁闭之前牵引无效', () => {
  const sim = start()
  const push = { handle: 1000 }
  sim.step({ ...IDLE, ...push, door: 'close' })
  repeat(sim, 99, push)
  assert.deepEqual([sim.snapshot().doors.state, sim.snapshot().doors.progress], ['closing', 1])
  repeat(sim, 1, push)
  assert.ok(sim.snapshot().doors.progress < 1)
  assert.deepEqual(repeat(sim, 173, push), [])
  const before = sim.snapshot()
  assert.deepEqual([before.tick, before.phase, before.doors.locked, before.train.forceKN], [274, 'dwell', false, 0])
  assert.deepEqual(repeat(sim, 1, push), [{ type: 'doorClosed', tick: 274, station: 0 }])
  assert.deepEqual([sim.snapshot().phase, sim.snapshot().doors.locked], ['readyToDepart', true])
  assert.deepEqual(types(repeat(sim, 50, push)), ['departed'])
  assert.equal(sim.snapshot().stop.stationIndex, HENGSHAN)
})

for (const [errorM, alignment] of [[-0.26, 'short'], [-0.25, 'ok'], [0.25, 'ok'], [0.26, 'over'], [1.5, 'over'], [1.51, 'missed'], [-187, 'short'], [-187.01, 'none']] as const) {
  test(`停在 ${errorM} m：${alignment}`, () => {
    const { sim, events } = stopAt(errorM)
    assert.equal(sim.snapshot().stop.alignment, alignment)
    const phase = { missed: 'failed', none: 'running' }[alignment as string] ?? 'stopped'
    assert.equal(sim.snapshot().phase, phase)
    const expected = { missed: ['missed', 'failed'], none: [] }[alignment as string] ?? ['arrived']
    assert.deepEqual(types(events), expected)
    if (phase !== 'stopped') return
    const left = types(sim.step({ ...IDLE, handle: -1000, door: 'openLeft' }))
    assert.deepEqual(left, alignment === 'ok' ? [] : ['doorRefused'])
    if (alignment === 'ok') return assert.equal(sim.snapshot().doors.state, 'opening')
    // 只有停过头能请求授权
    sim.step({ ...IDLE, handle: -1000, door: 'requestOverride' })
    assert.equal(sim.snapshot().doors.state, alignment === 'over' ? 'opening' : 'closed')
  })
}

test('开门被拒：行驶中、没对标、错侧、不适用，都有原因且门不动', () => {
  const refuse = (sim: Sim, door: Command['door']) => {
    const events = sim.step({ ...IDLE, handle: -1000, door }).filter((event) => event.type === 'doorRefused')
    assert.deepEqual([sim.snapshot().doors.state, sim.snapshot().doors.locked], ['closed', true])
    return events.map(({ reason, request }) => [reason, request])
  }
  for (const door of ['openLeft', 'openRight', 'requestOverride'] as const) {
    assert.deepEqual(refuse(runningAt(-100, 10), door), [['moving', door]])
    assert.deepEqual(refuse(stopAt(-500).sim, door), [['notAligned', door]]) // 站间停车
  }
  assert.deepEqual(refuse(stopAt(-1).sim, 'openLeft'), [['notAligned', 'openLeft']])
  assert.deepEqual(refuse(stopAt(0).sim, 'openRight'), [['wrongSide', 'openRight']])
  assert.deepEqual(refuse(stopAt(0).sim, 'requestOverride'), [['notAvailable', 'requestOverride']])
  const ready = start()
  repeat(ready, 275, { door: 'close' })
  assert.deepEqual(refuse(ready, 'openLeft'), [['notAvailable', 'openLeft']]) // 锁闭后只能发车
})

test('授权开门：事件注明授权；开门 150 步后进入停站', () => {
  const { sim } = stopAt(0.8)
  assert.deepEqual(sim.step({ ...IDLE, door: 'requestOverride' }), [])
  repeat(sim, 148)
  assert.equal(sim.snapshot().phase, 'stopped')
  const [opened] = sim.step(IDLE)
  assert.deepEqual(opened, { type: 'doorOpened', tick: RUNNING.tick + 150, station: HENGSHAN, override: true })
  assert.equal(sim.snapshot().phase, 'dwell')
})

for (const [steps, early] of [[1749, true], [1750, false]] as const) {
  test(`门开满 ${steps} 步时关门：${early ? '算' : '不算'}提前`, () => {
    const { sim } = stopAt(0)
    sim.step({ ...IDLE, door: 'openLeft' })
    repeat(sim, 149 + steps)
    assert.equal(sim.snapshot().doors.closeReady, !early)
    const [closing] = sim.step({ ...IDLE, door: 'close' })
    assert.deepEqual(closing, { type: 'doorClosing', tick: RUNNING.tick + 151 + steps, station: HENGSHAN, early })
  })
}

test('越站不等停稳：越过 1.5 m 的那一步就判，之后不再推进', () => {
  const sim = runningAt(1.4, 10)
  const [missed, failed] = sim.step({ ...IDLE, handle: -1000 })
  assert.ok(missed?.type === 'missed' && missed.errorM > 1.5 && missed.kmh > 35)
  assert.deepEqual(failed, { type: 'failed', tick: RUNNING.tick, reason: 'missed' })
  const frozen = sim.save()
  assert.deepEqual(repeat(sim, 10, { handle: 1000, door: 'openLeft', emergency: true }), [])
  assert.deepEqual(sim.save(), frozen)
})

test('停短：普通牵引不动；慢速前行须全常用制动位，限 20，停稳即结束', () => {
  const { sim } = stopAt(-100)
  repeat(sim, 200, { handle: 1000 })
  repeat(sim, 1, { handle: -999, creep: true })
  repeat(sim, 200, { handle: 1000 })
  assert.deepEqual([sim.snapshot().phase, sim.snapshot().train.v], ['stopped', 0])
  repeat(sim, 1, { handle: -1000, creep: true })
  assert.equal(sim.snapshot().atc.codeKmh, 20)
  const events = repeat(sim, 600, { handle: 1000 })
  const over = events.find((event) => event.type === 'overspeed')
  assert.ok(over?.type === 'overspeed' && over.codeKmh === 20 && over.kmh < 20.1)
  const stopped = drive(sim, () => ({ ...IDLE, handle: -1000 }), ({ train }) => train.v === 0)
  assert.ok(stopped.some((event) => event.type === 'arrived' && event.realigned))
  assert.equal(sim.snapshot().atc.codeKmh, 80)
})

test('停准或停过头时不能慢速前行', () => {
  for (const errorM of [0, 0.8]) {
    const { sim } = stopAt(errorM)
    repeat(sim, 1, { handle: -1000, creep: true })
    repeat(sim, 200, { handle: 1000 })
    assert.equal(sim.snapshot().train.v, 0)
  }
})

test('站间停车：仍算运行中，可以再开；没有速度码时只能慢速前行', () => {
  const { sim } = stopAt(-600)
  assert.deepEqual([sim.snapshot().phase, sim.snapshot().stop.errorM], ['running', null])
  repeat(sim, 100, { handle: 1000 })
  assert.ok(sim.snapshot().train.v > 0)

  const noCode = { ...line, blocks: line.blocks.map((block) => ({ ...block, clearCodeKmh: 0 })) }
  const dark = start(stopAt(-600).sim.save(), noCode)
  assert.ok(types(repeat(dark, 100, { handle: 1000 })).includes('overspeed'))
  drive(dark, () => ({ ...IDLE, handle: -1000 }), ({ train, atc }) => train.v === 0 && atc.intervention === 'none')
  repeat(dark, 1, { handle: -1000, creep: true })
  assert.deepEqual(repeat(dark, 200, { handle: 1000 }), [])
  assert.ok(dark.snapshot().train.v > 0)
})

test('一趟内第三次紧急制动时停止；前两次停稳后可以缓解再开', () => {
  const sim = start(RUNNING)
  const events: SimEvent[] = []
  for (let i = 0; i < 3; i++) {
    repeat(sim, 100, { handle: 1000 })
    events.push(...repeat(sim, 1, { emergency: true }))
    if (i === 2) break
    repeat(sim, 1, { handle: -1000, releaseEmergency: true })
    assert.equal(sim.snapshot().atc.intervention, 'emergency') // 没停稳不能缓解
    drive(sim, () => ({ ...IDLE, handle: -1000 }), ({ train }) => train.v === 0)
    repeat(sim, 1, { handle: -1000, releaseEmergency: true })
    assert.equal(sim.snapshot().atc.intervention, 'none')
  }
  assert.deepEqual(types(events), ['intervention', 'intervention', 'intervention', 'failed'])
  assert.ok(events.every((event) => event.type !== 'failed' || event.reason === 'emergencyLimit'))
  assert.equal(sim.snapshot().phase, 'failed')
})

test('常熟路开门完成即结束', () => {
  const { sim } = stopAt(0.1, LAST)
  sim.step({ ...IDLE, door: 'openLeft' })
  assert.deepEqual(types(repeat(sim, 149)), ['doorOpened', 'finished'])
  assert.equal(sim.snapshot().phase, 'finished')
})

test('重开：回到上一站发车时刻，门已锁、静止、手柄 0，计数还原，且能再开', () => {
  assert.equal(restartFromDeparture(start().save()), null) // 还没发过车
  const sim = start(RUNNING)
  repeat(sim, 300, { handle: 1000 })
  repeat(sim, 1, { emergency: true })
  const state = restartFromDeparture(sim.save())
  assert.ok(state)
  const again = start(state)
  const now = again.snapshot()
  assert.deepEqual([now.phase, now.doors.locked, now.stop.stationIndex, now.stop.errorM], ['readyToDepart', true, 0, 0])
  assert.deepEqual([now.train.v, now.train.a, now.train.forceKN, now.train.handle], [0, 0, 0, 0])
  assert.deepEqual([now.tick, state.emergencyCount, now.atc.intervention], [RUNNING.departedTick, 0, 'none'])
  assert.deepEqual(restartFromDeparture(again.save()), state) // 没动就再重开，结果一样
  assert.deepEqual(repeat(again, 200), []) // 不推手柄就不会走
  assert.deepEqual(types(repeat(again, 50, { handle: 1000 })), ['departed'])
})

test('快照：牵引、制动比例和电制动占比', () => {
  const sim = start(RUNNING)
  repeat(sim, 1500, { handle: 500 })
  const { train } = sim.snapshot()
  assert.ok(Math.abs(train.tractionRatio - 0.5) < 0.01 && train.brakeRatio === 0)
  repeat(sim, 200, { handle: -400 })
  assert.ok(Math.abs(sim.snapshot().train.brakeRatio - 0.4) < 1e-9)
  assert.deepEqual([sim.snapshot().train.tractionRatio, sim.snapshot().train.electricBrakeShare], [0, 1])
  repeat(sim, 1, { emergency: true })
  assert.deepEqual([sim.snapshot().train.brakeRatio, sim.snapshot().train.electricBrakeShare], [1, 0])
})

test('改动快照或存下的状态，不影响内核', () => {
  const sim = start(RUNNING)
  const saved = JSON.parse(JSON.stringify(sim.save()))
  Object.assign(sim.snapshot().train, { x: 0 })
  Object.assign(sim.save().train, { x: 0 })
  assert.deepEqual(sim.save(), saved)
})
