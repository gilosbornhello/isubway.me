import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eddyStopM, emergencyOf, powerOf, resistOf, tableAt, type Glide } from '../../src/core/metro-glide.ts'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroRules, type MetroSim, type MetroState } from '../../src/core/metro.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'

// 磁浮的动力：这里的数是为了好算编的，不是资料。真的数由 maglev-data.test.ts 核对。
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const GLIDE: Glide = { resist: [[0, 0], [20, 0.02], [60, 0.05], [120, 0.15]], eddy: [[0, 0.8], [3, 0.8], [10, 0.6], [60, 1.2], [120, 1]], liftS: 3, landS: 1.5 }
const TOP_MS = 120
const RULES: MetroRules = { ...METRO_RULES, topSpeedMs: TOP_MS, startAccelMs2: 0.9, fullForceToMs: 60, serviceBrakeMs2: 0.8, glide: GLIDE }
const STOPS = [0, 40_000]
function run(sim: MetroSim, command: Partial<MetroCommand>, seconds: number): MetroEvent[] {
  return Array.from({ length: Math.round(seconds * 50) }, () => sim.step({ ...IDLE, ...command })).flat()
}
function departed(): MetroSim {
  const sim = createMetroSim(STOPS, RULES)
  sim.step({ ...IDLE, door: 'close' })
  run(sim, {}, RULES.doorCloseS + 0.1)
  return sim
}
/** 正以这个车速滑行 */
const at = (v: number): MetroState => ({ ...createMetroSim(STOPS, RULES).save(), x: 1000, v, stop: 1, door: 'closed', lift: 1 })

test('查表：中间按直线取，两头照头尾；没有表的车照原来的式子', () => {
  assert.ok(Math.abs(tableAt(GLIDE.resist, 40) - 0.035) < 1e-12)
  assert.equal(tableAt(GLIDE.resist, 500), 0.15)
  assert.equal(tableAt(GLIDE.resist, 0), 0)
  assert.equal(tableAt([], 5), 0)
  const v = 13.7, speed = v / METRO_RULES.topSpeedMs
  assert.equal(resistOf(METRO_RULES, v), METRO_RULES.rollingMs2 + METRO_RULES.dragAtTopMs2 * speed * speed)
  assert.equal(emergencyOf(METRO_RULES, v), METRO_RULES.emergencyBrakeMs2)
  assert.equal(powerOf(RULES, 120), 0.5)
})

test('先浮起来才走得动；停稳了落下去，落稳以前门不开', () => {
  const sim = departed()
  assert.equal(sim.snapshot().lift, 0)
  run(sim, { handle: 1000 }, GLIDE.liftS - 0.1)
  assert.equal(sim.snapshot().v, 0, '没浮到位就走了')
  run(sim, { handle: 1000 }, 1)
  assert.ok(sim.snapshot().v > 0 && sim.snapshot().lift === 1)
  while (sim.snapshot().v > 0) sim.step({ ...IDLE, handle: -1000 })
  const stopped = sim.snapshot().lift ?? 0
  assert.ok(stopped > 0.9)
  run(sim, {}, GLIDE.landS + 0.1)
  assert.equal(sim.snapshot().lift, 0)

  const near = createMetroSim(STOPS, RULES, { ...at(0), x: 40_000 })
  near.step({ ...IDLE, door: 'open' })
  run(near, {}, GLIDE.landS / 2)
  assert.equal(near.snapshot().door.progress, 0, '还没落稳，门就动了')
  assert.ok(run(near, {}, GLIDE.landS + RULES.doorOpenS).some(({ type }) => type === 'doorOpened'))
})

test('推着手柄再松开，没浮到位就落回去，不会自己溜走', () => {
  const sim = departed()
  run(sim, { handle: 500 }, 1)
  assert.ok((sim.snapshot().lift ?? 0) > 0.3)
  run(sim, {}, 5)
  assert.deepEqual([sim.snapshot().lift, sim.snapshot().v], [0, 0])
})

/** 手算：先用一段时间把制动力加上来，再照 dv/dt = −(制动 + 阻力) 用小步的梯形积分走到停 */
function byHand(v0: number, brakeOf: (v: number) => number, rampS: number): number {
  let v = v0, x = 0, t = 0
  const dt = 0.001
  while (v > 0) {
    const a = brakeOf(v) * Math.min(1, rampS === 0 ? 1 : t / rampS) + tableAt(GLIDE.resist, v), next = Math.max(0, v - a * dt)
    x += (v + next) / 2 * dt
    v = next
    t += dt
  }
  return x
}
for (const v0 of [10, 40, 83.3, TOP_MS]) test(`从 ${Math.round(v0 * 3.6)} km/h 停下，常用和紧急制动都和手算差不到 1%`, (t) => {
  for (const [name, command, expected] of [
    ['常用', { handle: -1000 }, byHand(v0, () => RULES.serviceBrakeMs2, RULES.serviceBrakeMs2 / RULES.jerkMs3)],
    ['紧急', { emergency: true }, byHand(v0, (v) => tableAt(GLIDE.eddy, v), 0)],
  ] as const) {
    const sim = createMetroSim(STOPS, RULES, at(v0))
    while (sim.snapshot().v > 0) sim.step({ ...IDLE, ...command })
    const tookM = sim.snapshot().x - 1000
    t.diagnostic(`${name}：${tookM.toFixed(1)} m，手算 ${expected.toFixed(1)} m`)
    assert.ok(Math.abs(tookM / expected - 1) < 0.01, `${name} ${tookM} 与 ${expected}`)
  }
})

test('终点前刹不住会自己紧急制动，用的是涡流制动的距离，停在余量以内', () => {
  const sim = createMetroSim(STOPS, RULES, { ...at(TOP_MS), x: 40_000 - eddyStopM(GLIDE, TOP_MS) - 500 }), events = run(sim, { handle: 300 }, 200)
  assert.ok(events.some(({ type }) => type === 'endBrake'))
  assert.ok(sim.snapshot().v === 0 && sim.snapshot().x <= 40_000 + RULES.endMarginM, `停在 ${sim.snapshot().x}`)
})

test('同样的指令结果逐位相同，中途存下再接着走也一样；没有磁浮的车，状态里没有多出来的一项', () => {
  const drive = (sim: MetroSim, seconds: number): MetroSim => { for (let i = 0; i < seconds * 50; i++) sim.step({ ...IDLE, handle: i % 700 < 500 ? 1000 : -400 }); return sim }
  const whole = drive(drive(departed(), 56), 56), first = drive(departed(), 56), second = drive(createMetroSim(STOPS, RULES, JSON.parse(JSON.stringify(first.save())) as MetroState), 56)
  assert.equal(whole.hash(), second.hash())
  const usual = createMetroSim([0, 900], METRO_RULES)
  run(usual, { door: 'close' }, 5)
  assert.ok(!('lift' in usual.save()) && !('lift' in usual.snapshot()))
})
