import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardCommand, limitAt, METRO_ATC_START, readLimits, stepMetroAtc, type SpeedLimit } from '../../src/core/metro-atc.ts'
import type { MetroRules } from '../../src/core/metro.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { rulesOf, fleetOf } from '../../src/line/metro-fleet.ts'
import { IDLE, tripFrom, tripOf, type Trip } from './metro-limits.shared.ts'

const LENGTH_M = 140
const LIMITS: readonly SpeedLimit[] = [{ fromM: -200, toM: 1000, kmh: 80 }, { fromM: 1000, toM: 1400, kmh: 55 }, { fromM: 1400, toM: 4200, kmh: 80 }]
const plan = { stations: ['a', 'b'], stopsM: [0, 4000], passes: [] }
const trip = (rules: MetroRules = METRO_RULES, limits = LIMITS): Trip => {
  const own = tripFrom(plan, limits, LENGTH_M, rules)
  own.step({ door: 'close' })
  for (let i = 0; i < 200; i++) own.step({})
  assert.ok(own.sim.snapshot().door.locked)
  return own
}
/** 一直按同一条指令，直到条件成立 */
function until(own: Trip, command: Parameters<Trip['step']>[0], done: () => boolean): void {
  for (let i = 0; i < 30_000; i++) { if (done()) return; own.step(command) }
  assert.fail(JSON.stringify(own.sim.snapshot()))
}

test('允许速度看整列车：车头进低限速区立刻降，车尾出来才升；没有资料的地方是 0', () => {
  assert.deepEqual([999.9, 1000, 1400, 1539.9, 1540].map((x) => limitAt(LIMITS, x, LENGTH_M)), [80, 55, 55, 55, 80])
  assert.equal(limitAt(LIMITS, 5000, LENGTH_M), 0)
  const sight = (x: number, v = 0) => readLimits(LIMITS, { x, v, a: 0 }, LENGTH_M, METRO_RULES).next
  assert.deepEqual(sight(700), { aheadM: 300, kmh: 55, isTail: false })
  const tail = sight(1300)
  assert.ok(tail?.isTail && tail.kmh === 80 && Math.abs(tail.aheadM - 240) < 0.01, JSON.stringify(tail))
  assert.equal(sight(1600), null)
})

test('一直推满不管限速：过分界自动制动，降到允许速度以下缓解，手柄先回零才能再牵引', () => {
  const own = trip(), sight = () => own.watch.sight(own.sim.snapshot())
  until(own, { handle: 1000 }, () => sight().intervention === 'service')
  const at = own.sim.snapshot()
  assert.ok(at.x >= 1000 && at.x < 1001 && at.v * 3.6 > 70)
  until(own, { handle: 1000 }, () => sight().intervention === 'none')
  assert.ok(own.sim.snapshot().v * 3.6 <= 55)
  assert.ok(sight().needHandleNeutral)
  for (let i = 0; i < 200; i++) own.step({ handle: 1000 })
  assert.ok(own.sim.snapshot().v * 3.6 < 55, '没回零就没有牵引')
  own.step({ handle: 0 })
  assert.equal(sight().needHandleNeutral, false)
  until(own, { handle: 300 }, () => own.sim.snapshot().v * 3.6 > 50)
  const { score } = own.watch.report()
  assert.equal(score?.reasons.find(({ code }) => code === 'serviceBrake')?.points, 8)
})

test('制动力不够：4 秒后转紧急制动，停稳前不缓解，停稳后回零能再开', () => {
  const own = trip({ ...METRO_RULES, serviceBrakeMs2: 0.3 }), sight = () => own.watch.sight(own.sim.snapshot())
  until(own, { handle: 1000 }, () => sight().intervention === 'service')
  const since = own.sim.snapshot().timeS
  until(own, { handle: 1000 }, () => sight().intervention === 'emergency')
  assert.ok(Math.abs(own.sim.snapshot().timeS - since - 4) < 0.05)
  until(own, { handle: 1000 }, () => own.sim.snapshot().v === 0)
  for (let i = 0; i < 50; i++) own.step({ handle: 1000 })
  assert.equal(own.sim.snapshot().v, 0)
  own.step({})
  until(own, { handle: 500 }, () => own.sim.snapshot().v > 2)
  const codes = own.watch.report().score?.reasons.map(({ code }) => code)
  assert.ok(codes?.includes('overspeedEmergency') && !codes.includes('manualEmergency'), codes?.join())
})

test('照提示降速，不会触发自动制动；提示来得不会太早', () => {
  for (const kmh of [20, 35, 55, 75]) {
    const own = trip(METRO_RULES, LIMITS.map((limit) => (limit.kmh === 80 ? limit : { ...limit, kmh }))), sight = () => own.watch.sight(own.sim.snapshot())
    until(own, { handle: 1000 }, () => own.sim.snapshot().v * 3.6 > 78)
    until(own, {}, () => sight().shouldBrake)
    const v = own.sim.snapshot().v, target = kmh / 3.6, leftM = 1000 - own.sim.snapshot().x
    assert.ok(leftM < (v * v - target * target) / (2 * 0.4) + v * 4, `${kmh}：早了 ${leftM} m`)
    // 过 1 秒才动手，拉到提示的力度
    for (let i = 0; i < 50; i++) own.step({})
    until(own, { get handle() { return -Math.min(1000, Math.round(sight().needMs2 * 1000)) } }, () => own.sim.snapshot().x > 1000)
    assert.equal(sight().intervention, 'none', `${kmh}`)
  }
})

test('制动距离与手算相差不超过 1%：自动制动降到限速，紧急制动停车', () => {
  for (const route of ['1-xinzhuang-to-fujin-road', '16-longyang-road-to-dishui-lake', 'pujiang-shendu-highway-to-huizhen-road']) {
    const rules = rulesOf(fleetOf(route)), { rollingMs2: r, dragAtTopMs2, topSpeedMs, jerkMs3: j, serviceBrakeMs2: b, emergencyBrakeMs2: e } = rules, k = dragAtTopMs2 / (topSpeedMs * topSpeedMs)
    /** 减速度 c + kv² 时从 v 降到 w 要走多远 */
    const slowing = (c: number, v: number, w: number) => Math.log((c + r + k * v * v) / (c + r + k * w * w)) / (2 * k)
    const limits = LIMITS.map((limit) => ({ ...limit, kmh: limit.kmh === 80 ? topSpeedMs * 3.6 : 30 })), own = trip(rules, limits), now = () => own.sim.snapshot()
    until(own, { handle: 1000 }, () => now().x > 800)
    until(own, {}, () => own.watch.sight(now()).intervention === 'service')
    const { x, v } = now(), w = 30 / 3.6
    // 先按冲击率加到全常用制动，这一段阻力当不变
    const ramp = b / j, drag = r + k * v * v, v1 = v - b * b / (2 * j) - drag * ramp, rampM = v * ramp - b * b * b / (6 * j * j) - drag * ramp * ramp / 2
    until(own, {}, () => own.watch.sight(now()).intervention === 'none')
    const took = now().x - x, hand = rampM + slowing(b, v1, w)
    assert.ok(Math.abs(took / hand - 1) < 0.01, `${route} 自动制动 ${took.toFixed(2)}，手算 ${hand.toFixed(2)}`)
    const from = now()
    until(own, { emergency: true }, () => now().v === 0)
    const stopped = now().x - from.x, handStop = slowing(e, from.v, 0)
    assert.ok(Math.abs(stopped / handStop - 1) < 0.01, `${route} 紧急制动 ${stopped.toFixed(2)}，手算 ${handStop.toFixed(2)}`)
  }
})

test('同样输入逐位相同；轻松开与没有限速时逐位相同，超了也不拦、不评分', () => {
  const run = (mode: 'easy' | 'limits') => {
    const own = tripOf('4-inner', { mode }), handles = [1000, 300, 0, -400, 1000, 1000, 0, -1000]
    own.step({ door: 'close' })
    for (let i = 0; i < 20_000; i++) own.step({ handle: handles[Math.floor(i / 500) % handles.length] ?? 0 })
    return own
  }
  const [a, b, easy] = [run('limits'), run('limits'), run('easy')]
  assert.equal(a.sim.hash(), b.sim.hash())
  assert.deepEqual(a.watch.report(), b.watch.report())
  assert.equal(easy.watch.report().score, null)
  assert.ok(easy.watch.report().samples.every(({ limitKmh }) => limitKmh !== null))
  assert.equal(guardCommand(METRO_ATC_START, IDLE), IDLE)
  const over = tripFrom(plan, LIMITS, LENGTH_M, METRO_RULES, 'easy')
  over.step({ door: 'close' })
  for (let i = 0; i < 4000; i++) over.step({ handle: i < 200 ? 0 : 1000 })
  assert.ok(over.sim.snapshot().v * 3.6 > 70 && over.sim.snapshot().x > 1000)
})

test('不改动传入的状态，状态能 JSON 往返', () => {
  const input = { tick: 1, x: 0, v: 20, a: 0, handle: 1000 }, { state, events } = stepMetroAtc(METRO_ATC_START, input, 50)
  assert.deepEqual(METRO_ATC_START, { intervention: 'none', overspeedTick: null, needHandleNeutral: false })
  assert.deepEqual(events.map(({ type }) => type), ['overspeed', 'intervention'])
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
})
