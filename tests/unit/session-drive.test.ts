import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSim, restartFromDeparture, type Command, type Phase, type Sim, type SimEvent } from '../../src/core/index.ts'
import { createDriver, drive, IDLE, line, options, vehicle, type Driver, type DriverPlan } from '../helpers/autodriver.ts'

// 整趟车：自动司机只用公开的指令和快照

const isOver = ({ phase }: { phase: Phase }) => phase === 'finished' || phase === 'failed'
const start = () => createSim(line, vehicle, options)

/** 可重复的伪随机数，0 至 1 */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

function fullRun(plan?: DriverPlan) {
  const sim = start()
  const events = drive(sim, createDriver(plan), isOver)
  const of = <T extends SimEvent['type']>(type: T) => events.filter((event): event is SimEvent & { type: T } => event.type === type)
  return { sim, events, of }
}

test('自动司机从徐家汇开到常熟路：两站误差不超过 0.25 m，没有自动制动', () => {
  const { sim, events, of } = fullRun()
  assert.equal(sim.snapshot().phase, 'finished')
  assert.deepEqual([...of('overspeed'), ...of('intervention'), ...of('doorRefused'), ...of('missed')], [])
  const flow = events.map((event) => event.type).filter((type) => type !== 'marker')
  const leave = ['doorClosing', 'doorClosed', 'departed'], arrive = ['arrived', 'doorOpened']
  assert.deepEqual(flow, [...leave, ...arrive, ...leave, ...arrive, 'finished'])
  assert.deepEqual(of('marker').map(({ station, distance }) => [station, distance]), [1, 2].flatMap((station) => [350, 150, 25, 8].map((m) => [station, m])))
  assert.ok(of('doorClosing').every(({ early }) => !early))
  for (const [i, arrived] of of('arrived').entries()) {
    const runS = (arrived.tick - of('departed')[i]!.tick) / 50 // 上面已核对过次序
    assert.equal(arrived.station, i + 1)
    assert.equal(arrived.realigned, false)
    assert.ok(Math.abs(arrived.errorM) <= 0.25)
    assert.ok(arrived.decelAtStop > 0)
    console.log(`  ${line.stations[i + 1]!.id}：误差 ${arrived.errorM.toExponential(2)} m，运行 ${runS.toFixed(2)} s，到站减速度 ${arrived.decelAtStop.toFixed(3)} m/s²`)
  }
  const last = of('arrived')[1]!, lastDeparted = of('departed')[1]! // 同上
  assert.ok(Math.abs((sim.snapshot().scheduleDeltaS ?? NaN) - ((last.tick - lastDeparted.tick) / 50 - 100)) < 1e-9)
  console.log(`  全程 ${sim.snapshot().clockS.toFixed(2)} s，自动制动 ${of('intervention').length} 次`)
})

test('停短 1 米：用慢速前行补到位，事件注明补过', () => {
  const { sim, of } = fullRun({ aimM: -1 })
  assert.equal(sim.snapshot().phase, 'finished')
  assert.deepEqual(of('intervention'), [])
  for (const station of [1, 2]) {
    const stops = of('arrived').filter((event) => event.station === station)
    assert.ok(stops[0]!.errorM < -0.25 && !stops[0]!.realigned) // 每站至少到过一次
    assert.ok(Math.abs(stops.at(-1)!.errorM) <= 0.25 && stops.at(-1)!.realigned)
    console.log(`  第 ${station} 站：${stops.map(({ errorM }) => errorM.toFixed(3)).join(' → ')} m`)
    assert.equal(of('marker').filter((event) => event.station === station).length, 4) // 补对标不重复触发
  }
})

test('结束后重开第二区间：回到衡山路发车时刻，能再开到终点', () => {
  const { sim, of } = fullRun()
  const state = restartFromDeparture(sim.save())
  assert.ok(state)
  const again = createSim(line, vehicle, options, state)
  const { tick, phase, stop, train, doors } = again.snapshot()
  assert.deepEqual([tick, phase, stop.stationIndex, train.v, train.handle, doors.locked], [of('departed')[1]!.tick, 'readyToDepart', 1, 0, 0, true]) // 整趟固定发车两次
  const events = drive(again, createDriver(), isOver)
  assert.equal(events[0]?.type, 'departed')
  assert.equal(again.snapshot().phase, 'finished')
})

test('任意 50 个随机步保存再恢复，后续事件和状态与未中断时完全相同', () => {
  const random = randomFrom(20261222)
  const whole = start(), driver = createDriver({ aimM: -1 })
  const commands: Command[] = [], events: (readonly SimEvent[])[] = [], states = [JSON.stringify(whole.save())]
  while (!isOver(whole.snapshot())) {
    const command = driver(whole.snapshot())
    commands.push(command)
    events.push(whole.step(command))
    states.push(JSON.stringify(whole.save()))
  }
  const phases = new Set<Phase>()
  for (let i = 0; i < 50; i++) {
    const from = Math.floor(random() * commands.length)
    const restored = createSim(line, vehicle, options, JSON.parse(states[from]!)) // from 在范围内
    phases.add(restored.snapshot().phase)
    for (let step = from; step < commands.length; step++) {
      assert.deepEqual(restored.step(commands[step]!), events[step])
      if (JSON.stringify(restored.save()) !== states[step + 1]) assert.fail(`从第 ${from} 步恢复，第 ${step} 步不同`)
    }
    assert.deepEqual(restored.snapshot(), whole.snapshot())
  }
  console.log(`  全程 ${commands.length} 步，50 个恢复点涉及阶段：${[...phases].join('、')}`)
})

test('难度不改变物理和信号', () => {
  const finals = (['easy', 'driver', 'rules'] as const).map((difficulty) => {
    const sim = createSim(line, vehicle, { ...options, difficulty })
    drive(sim, createDriver(), isOver)
    return sim.save()
  })
  assert.deepEqual(finals[0], finals[1])
  assert.deepEqual(finals[2], finals[1])
})

test('随机乱按：阶段只按转换表变化，门没锁时车不动', () => {
  const allowed = new Set(['dwell>readyToDepart', 'readyToDepart>running', 'running>stopped', 'stopped>running', 'stopped>dwell', 'stopped>finished', 'dwell>failed', 'readyToDepart>failed', 'running>failed', 'stopped>failed'])
  const random = randomFrom(7)
  const doors = ['openLeft', 'openRight', 'close', 'requestOverride'] as const
  const seen = new Set<string>()
  const check = (sim: Sim, driver: Driver, emergencyRate: number) => {
    for (let i = 0; i < 25_000 && !isOver(sim.snapshot()); i++) {
      const before = sim.snapshot()
      const command = driver(before)
      sim.step(random() < 0.02
        ? { ...IDLE, handle: Math.floor(random() * 2001) - 1000, creep: random() < 0.5, door: doors[Math.floor(random() * 4)]!, emergency: random() < emergencyRate, releaseEmergency: true }
        : command)
      const after = sim.snapshot()
      if (before.phase !== after.phase) seen.add(`${before.phase}>${after.phase}`)
      assert.ok(after.doors.locked || after.train.v === 0)
      assert.ok(after.train.x >= before.train.x)
    }
  }
  for (let run = 0; run < 12; run++) check(start(), createDriver({ aimM: run % 3 - 1 }), run % 2 * 0.05)
  assert.deepEqual([...seen].filter((change) => !allowed.has(change)), [])
  assert.ok(seen.has('running>failed') && seen.has('stopped>finished'), '两种结局都要走到')
  console.log(`  出现过的转换：${[...seen].join('、')}`)
})
