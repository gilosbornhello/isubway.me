import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSim, restartFromDeparture, type Command, type SimEvent, type SimState } from '../../src/core/index.ts'
import { hashState } from '../../src/core/hash.ts'
import { commandsFrom, createRecorder, replayMismatches, runReplay, type Replay } from '../../src/core/replay.ts'
import { createDriver, drive, IDLE, line, options, vehicle } from '../helpers/autodriver.ts'

// 录制与回放：docs/02 第 9 节

const SOURCE = { build: 'test', line, vehicle, options }
const start = (state?: SimState) => createSim(line, vehicle, options, state)
const isOver = ({ phase }: { phase: string }) => phase === 'finished' || phase === 'failed'
const viaJson = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function record(commands: readonly Partial<Command>[], sim = start()) {
  const recorder = createRecorder(SOURCE, sim)
  const events = commands.flatMap((command) => recorder.step({ ...IDLE, ...command }))
  return { recorder, events, replay: recorder.finish() }
}

/** 整趟停短补对标，另存每一步的状态 */
function fullRun() {
  const sim = start(), recorder = createRecorder(SOURCE, sim), driver = createDriver({ aimM: -1 })
  const events: (readonly SimEvent[])[] = [], states = [sim.save()], commands: Command[] = []
  while (!isOver(sim.snapshot())) {
    const command = driver(sim.snapshot())
    commands.push(command)
    events.push(recorder.step(command))
    states.push(sim.save())
  }
  return { sim, recorder, events, states, commands, replay: viaJson(recorder.finish()) }
}
const FULL = fullRun()

test('只记变化：不变的步不写，第一步没有动作也不写', () => {
  const { replay } = record([{}, {}, { handle: 50 }, { handle: 50 }, { handle: 50, horn: true }, { handle: 50 }, {}])
  assert.deepEqual(replay.commands, [[2, { handle: 50 }], [4, { horn: true }], [5, { horn: false }], [6, { handle: 0 }]])
  assert.equal(replay.finalTick, 7)
})

test('抬头写明版本、数据和选项', () => {
  const { finalHash, commands: _commands, ...head } = record([{}]).replay
  assert.deepEqual(head, {
    format: 'itrain.replay/1', build: 'test', lineId: 'cn-shanghai-1', lineHash: line.hash,
    vehicleId: vehicle.id, vehicleHash: vehicle.hash, options, finalTick: 1,
  })
  assert.match(finalHash, /^[0-9a-f]{16}$/)
})

test('录下的指令逐步还原，和当时给的完全相同', () => {
  assert.ok(FULL.commands.length > 10_000)
  assert.deepEqual([...commandsFrom(FULL.replay)], FULL.commands.map((command) => ({ ...command, handle: command.handle + 0 })))
})

test('整趟回放：每一步的事件和状态都与录制时相同', () => {
  const sim = start()
  let step = 0
  const result = runReplay(FULL.replay, sim, (events) => {
    assert.deepEqual(events, FULL.events[step++])
    if (hashState(sim.save()) !== hashState(FULL.states[step]!)) assert.fail(`第 ${step} 步不同`) // 步数相同
  })
  assert.equal(step, FULL.commands.length)
  assert.deepEqual(result, { isSame: true, finalTick: step, finalHash: FULL.replay.finalHash })
  assert.deepEqual(sim.save(), FULL.sim.save())
})

test('中途保存再恢复，接着回放：发车前、运行中、停站时，发车存档也一致', () => {
  const { states, replay } = FULL
  const pick = (test: (state: SimState) => boolean) => states.findIndex(test)
  const points = [
    pick(({ doors }) => doors.state === 'closing'), pick(({ phase }) => phase === 'readyToDepart'),
    pick(({ train }) => train.v > 15), pick(({ creepActive }) => creepActive),
    pick(({ phase, departure }) => phase === 'dwell' && departure !== null),
    pick(({ stationIndex, train }) => stationIndex === 2 && train.v > 15),
  ]
  for (const from of points) {
    assert.ok(from > 0)
    const sim = start(viaJson(states[from]!)) // 上一行保证存在
    assert.equal(runReplay(replay, sim).isSame, true, `从第 ${from} 步恢复`)
    assert.deepEqual(sim.save().departure, FULL.sim.save().departure)
  }
})

test('重开本区间后单独录一份，从同一发车存档能回放', () => {
  const again = restartFromDeparture(FULL.sim.save())
  assert.ok(again)
  const sim = start(again), recorder = createRecorder(SOURCE, sim), driver = createDriver()
  while (!isOver(sim.snapshot())) recorder.step(driver(sim.snapshot()))
  const replay = viaJson(recorder.finish())
  assert.ok((replay.commands[0]?.[0] ?? -1) >= again.tick)
  assert.equal(recorder.samples[0]?.tick, again.tick)
  assert.equal(runReplay(replay, start(again)).isSame, true)
  assert.equal(runReplay(replay, start()).isSame, false) // 起点不同就对不上
})

test('边沿指令只在按下的那一步生效；晚一步按，结果就不同', () => {
  // 停在关门途中：等门关好以后，早一步晚一步的状态就没有差别了
  const press = (at: number) => record(Array.from({ length: 200 },(_, i) => ({ door: i === at ? 'close' as const : 'none' as const })))
  const { replay, events } = press(5)
  assert.deepEqual(replay.commands, [[5, { door: 'close' }], [6, { door: 'none' }]])
  assert.equal(events[0]?.tick, 5)
  const late: Replay = { ...replay, commands: [[6, { door: 'close' }], [7, { door: 'none' }]] }
  const result = runReplay(late, start())
  assert.equal(result.isSame, false)
  assert.equal(result.finalHash, press(6).replay.finalHash)
})

test('连按两步、最后一步才按的边沿都不丢', () => {
  const twice = record([{ door: 'openRight' }, { door: 'openRight' }, { releaseEmergency: true }, {}, { door: 'close' }])
  assert.equal(twice.events.filter(({ type }) => type === 'doorRefused').length, 2)
  assert.equal(twice.replay.commands.at(-1)?.[0], 4)
  let refused = 0
  const result = runReplay(twice.replay, start(), (events) => { refused += events.filter(({ type }) => type === 'doorRefused').length })
  assert.deepEqual([result.isSame, refused], [true, 2])
})

test('手柄 −0 记成 0，传入的指令对象之后再改也不影响记录', () => {
  const shared = { ...IDLE, handle: -200 }
  const recorder = createRecorder(SOURCE, start())
  recorder.step(shared)
  shared.handle = -0
  recorder.step(shared)
  const replay = recorder.finish()
  assert.deepEqual(replay.commands, [[0, { handle: -200 }], [1, { handle: 0 }]])
  assert.ok(Object.is(replay.commands[1]?.[1].handle, 0))
  assert.equal(runReplay(viaJson(replay), start()).isSame, true)
})

test('结束后再给指令不记录，曲线也不再增加', () => {
  const { recorder, replay } = FULL
  const count = recorder.samples.length
  assert.deepEqual(recorder.step({ ...IDLE, handle: 700 }), [])
  assert.deepEqual(viaJson(recorder.finish()), replay)
  assert.equal(recorder.samples.length, count)
})

test('有一步绕过了录制器就报错，不产出对不上的记录', () => {
  const sim = start(), recorder = createRecorder(SOURCE, sim)
  sim.step(IDLE)
  assert.throws(() => recorder.step(IDLE), /没有经过录制器/)
})

test('曲线每 5 步一个采样，数值取自当步快照', () => {
  const { samples } = FULL.recorder
  assert.equal(samples.length, Math.floor(FULL.replay.finalTick / 5) + 1)
  for (const [i, sample] of samples.entries()) {
    const { train, handle } = FULL.states[i * 5]! // 上一行核对过数量
    const { codeKmh, ...rest } = sample
    assert.deepEqual(rest, { tick: i * 5, x: train.x, v: train.v, a: train.a, handle })
    assert.ok([20, 65, 80].includes(codeKmh))
  }
})

test('线路、车辆或格式不同能分别认出来，版本号不同不算', () => {
  const { replay } = record([{}])
  assert.deepEqual(replayMismatches(replay, SOURCE), [])
  assert.deepEqual(replayMismatches({ ...replay, build: 'older' }, SOURCE), [])
  assert.deepEqual(replayMismatches({ ...replay, lineHash: '0' }, SOURCE), ['line'])
  assert.deepEqual(replayMismatches({ ...replay, lineId: 'other' }, SOURCE), ['line'])
  assert.deepEqual(replayMismatches({ ...replay, vehicleHash: '0' }, SOURCE), ['vehicle'])
  assert.deepEqual(replayMismatches({ ...replay, vehicleId: 'other', lineHash: '0' }, SOURCE), ['line', 'vehicle'])
  assert.deepEqual(replayMismatches({ ...replay, format: 'itrain.replay/2' as Replay['format'] }, SOURCE), ['format'])
})

test('最终哈希或步数被改过，回放判为不同', () => {
  const { replay } = record([{ door: 'close' }, {}, {}])
  assert.equal(runReplay(replay, start()).isSame, true)
  assert.equal(runReplay({ ...replay, finalHash: '0'.repeat(16) }, start()).isSame, false)
  assert.equal(runReplay({ ...replay, finalTick: 4 }, start()).isSame, false)
})

test('记录里的步号乱序或超出终点就报错', () => {
  const { replay } = record([{}, {}, {}])
  for (const commands of [[[2, { handle: 1 }], [1, { handle: 2 }]], [[3, { handle: 1 }]]] as Replay['commands'][]) {
    assert.throws(() => runReplay({ ...replay, commands }, start()), RangeError)
  }
})

test('换一种难度，物理结果相同；换载重，结果不同', () => {
  const run = (change: object) => runReplay(FULL.replay, createSim(line, vehicle, { ...options, ...change })).isSame
  assert.deepEqual([run({ difficulty: 'easy' }), run({ load: 'AW0' })], [true, false])
})
