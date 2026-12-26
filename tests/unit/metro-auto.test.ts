import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AUTO_OFF, aimOf, autoAsk, stepAuto, switchOn, type AutoLevel, type AutoLimit, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim, type MetroRules } from '../../src/core/metro.ts'
import { AUTO_PLAY, autoLevelOf, trainsOf } from '../../src/line/metro-cabs.ts'
import { sidesOf, type DoorSide } from '../../src/line/metro-doors.ts'
import { planTrip, type TripPlan } from '../../src/line/metro-drive.ts'
import { rulesOf, servicesOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 「照这条线平时的方式开」：44 条交路自己开得完，停得准、门开得对，每次都一样；接手和交还时手柄不跳。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = new Set(network.lines.map(({ id }) => id)), routes = createShanghaiRoutes(network), drivable = network.routes.filter(({ line }) => lineIds.has(line))

interface Trip { readonly hash: string; readonly opened: readonly number[]; readonly asks: readonly string[]; readonly worstM: number; readonly seconds: number; readonly topKmh: number; readonly worstStep: number; readonly worstDrive: number; readonly brakeMs2: number }
interface Given { readonly level: AutoLevel; readonly rules: MetroRules; readonly sides?: readonly (DoorSide | null)[]; readonly limits?: readonly AutoLimit[]; readonly lengthM?: number }
/** 玩家看到要他做什么，隔 waitTicks 步就做 */
function rideAll({ stopsM }: Pick<TripPlan, 'stopsM'>, { level, rules, sides, limits, lengthM }: Given, waitTicks = 40): Trip {
  const sim = createMetroSim(stopsM, rules, undefined, sides), plan: AutoPlan = { level, rules, play: AUTO_PLAY, stops: stopsM.length, ...(limits && { limits, lengthM: lengthM ?? 0 }) }
  let state: AutoState = switchOn(AUTO_OFF, sim.snapshot(), 0), waited = 0, worstM = 0, topKmh = 0, worstStep = 0, worstDrive = 0, brakeMs2 = 0
  const opened: number[] = [], asks: string[] = []
  for (let i = 0; i < 1_500_000; i++) {
    const now = sim.snapshot(), { drive } = sim.save()
    if (now.finished) return { hash: sim.hash(), opened, asks, worstM, seconds: now.timeS, topKmh, worstStep, worstDrive, brakeMs2 }
    const ask = autoAsk(state, now, plan)
    waited = ask ? waited + 1 : 0
    const isPressed = waited >= waitTicks
    if (ask && isPressed) { asks.push(ask); waited = 0 }
    const { state: next, command } = stepAuto(state, now, drive, isPressed, plan)
    worstStep = Math.max(worstStep, Math.abs(next.handle - state.handle))
    state = next
    for (const event of sim.step(command)) {
      assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(event.type), `${event.type} 在第 ${event.stop} 站`)
      if (event.type === 'arrived') worstM = Math.max(worstM, Math.abs(event.errorM))
      if (event.type === 'doorOpened') opened.push(event.stop)
    }
    const after = sim.snapshot()
    if (after.v > 0) { worstDrive = Math.max(worstDrive, Math.abs(sim.save().drive - drive)); brakeMs2 = Math.max(brakeMs2, -sim.save().drive) }
    topKmh = Math.max(topKmh, after.v * 3.6)
  }
  return assert.fail('一直没开完')
}

test('44 条交路照平时的方式开完，含可换的车和 16 号线的快慢车；停得准，不拒绝开门，不过站', (t) => {
  for (const { id, line } of drivable) for (const { fleet } of trainsOf(id)) for (const service of servicesOf(id).length ? servicesOf(id) : [null]) {
    const plan = planTrip(routes.route(id), undefined, undefined, service?.stops), rules = rulesOf(fleet), level = autoLevelOf(line)
    const trip = rideAll(plan, { level, rules, sides: sidesOf(id, plan.stations, service?.id) }), name = `${id} ${fleet.id} ${service?.id ?? ''}`
    assert.deepEqual(trip.opened, plan.stations.slice(1).map((_, i) => i + 1), name)
    assert.ok(trip.worstM <= 0.5, `${name} 差 ${trip.worstM}`)
    assert.ok(trip.topKmh < fleet.topKmh, `${name} 到了 ${trip.topKmh}`)
    assert.ok(trip.brakeMs2 <= rules.serviceBrakeMs2 * 0.95, `${name} 刹到 ${trip.brakeMs2}`)
    assert.ok(trip.worstStep <= AUTO_PLAY.handlePerStep)
    t.diagnostic(`${name} ${level}：${trip.opened.length} 站，${Math.round(trip.seconds / 60)} 分，最快 ${trip.topKmh.toFixed(0)}，最大误差 ${trip.worstM.toFixed(2)} m，制动 ${trip.brakeMs2.toFixed(2)}`)
  }
})

test('同一趟每次结果都一样，最后的状态逐位相同', () => {
  const plan = planTrip(routes.route('4-inner')), [train] = trainsOf('4-inner'), rules = rulesOf(train?.fleet ?? assert.fail())
  assert.deepEqual(rideAll(plan, { level: 'GoA2', rules }), rideAll(plan, { level: 'GoA2', rules }))
})

const SHORT = { stopsM: [0, 1500, 3200, 4600] }, RULES = rulesOf(trainsOf('2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute')[0]?.fleet ?? assert.fail())
test('三种方式里玩家各做什么：司机值守四步，有人值守管门和一次提示，无人值守什么都不用做', () => {
  assert.deepEqual(rideAll(SHORT, { level: 'GoA2', rules: RULES }).asks, [...Array<string[]>(3).fill(['close', 'confirm', 'depart', 'open']).flat()])
  assert.deepEqual(rideAll(SHORT, { level: 'GoA3', rules: RULES }).asks, ['close', 'open', 'close', 'check', 'open', 'close', 'open'])
  assert.deepEqual(rideAll(SHORT, { level: 'GoA4', rules: RULES }).asks, [])
})

test('司机没按发车就一直停着；没确认时按发车的键只算确认', () => {
  const sim = createMetroSim(SHORT.stopsM, RULES), plan: AutoPlan = { level: 'GoA2', rules: RULES, play: AUTO_PLAY, stops: 4 }
  let state = switchOn(AUTO_OFF, sim.snapshot(), 0)
  const run = (steps: number, isPressed = false): void => { for (let i = 0; i < steps; i++) { const next = stepAuto(state, sim.snapshot(), sim.save().drive, isPressed && i === 0, plan); state = next.state; sim.step(next.command) } }
  run(500)
  assert.equal(sim.snapshot().door.state, 'open')
  run(300, true)
  assert.equal(autoAsk(state, sim.snapshot(), plan), 'confirm')
  run(500, true)
  assert.deepEqual([autoAsk(state, sim.snapshot(), plan), sim.snapshot().v], ['depart', 0])
  run(200, true)
  assert.ok(sim.snapshot().v > 1)
})

test('紧急制动停下后：有人值守要按继续，无人值守等一会儿自己走', () => {
  for (const [level, expected] of [['GoA2', 'resume'], ['GoA3', 'resume'], ['GoA4', null]] as const) {
    const sim = createMetroSim(SHORT.stopsM, RULES), plan: AutoPlan = { level, rules: RULES, play: AUTO_PLAY, stops: 4 }
    let state = switchOn(AUTO_OFF, sim.snapshot(), 0), held: string | null = null
    for (let i = 0; i < 20_000; i++) {
      const now = sim.snapshot(), next = stepAuto(state, now, sim.save().drive, i % 60 === 0 && autoAsk(state, now, plan) !== 'resume', plan)
      state = next.state
      sim.step({ ...next.command, emergency: now.x > 600 && now.x < 700 && now.v > 5 })
      if (state.isHeld) held = autoAsk(state, sim.snapshot(), plan)
    }
    assert.equal(held, expected, level)
    assert.equal(sim.snapshot().stop.index > 1, level === 'GoA4', level)
  }
})

test('跑到一半交给系统：从现在的手柄接着走，一步不超过规定的量，仍停准', () => {
  for (const handle of [-1000, -300, 0, 650, 1000]) {
    const sim = createMetroSim([0, 2500, 4000], RULES), plan: AutoPlan = { level: 'GoA2', rules: RULES, play: AUTO_PLAY, stops: 3 }
    sim.step({ handle: 0, emergency: false, creep: false, door: 'close', assist: false })
    for (let i = 0; i < 1250; i++) sim.step({ handle: i < 160 ? 0 : i < 1100 ? 1000 : handle, emergency: false, creep: false, door: 'none', assist: false })
    let state = switchOn(AUTO_OFF, sim.snapshot(), handle), before = sim.save().drive, errorM = NaN
    assert.equal(state.handle, handle)
    for (let i = 0; i < 20_000 && Number.isNaN(errorM); i++) {
      const next = stepAuto(state, sim.snapshot(), before, false, plan)
      assert.ok(Math.abs(next.state.handle - state.handle) <= AUTO_PLAY.handlePerStep)
      state = next.state
      for (const event of sim.step(next.command)) if (event.type === 'arrived') ({ errorM } = event)
      const { drive } = sim.save()
      if (sim.snapshot().v > 0) assert.ok(Math.abs(drive - before) <= RULES.jerkMs3 * 0.02 + 1e-9)
      before = drive
    }
    assert.ok(Math.abs(errorM) <= 0.5, `手柄 ${handle} 差 ${errorM}`)
  }
})

test('给了限速就照着开：整列车离开低限速区才加速，不给就只看车速上限', () => {
  const limits: AutoLimit[] = [{ fromM: -200, toM: 700, kmh: 80 }, { fromM: 700, toM: 1000, kmh: 45 }, { fromM: 1000, toM: 5000, kmh: 60 }], lengthM = 140
  const sim = createMetroSim([0, 3000], RULES), plan: AutoPlan = { level: 'GoA4', rules: RULES, play: AUTO_PLAY, stops: 2, limits, lengthM }
  let state = switchOn(AUTO_OFF, sim.snapshot(), 0), slowest = 99
  for (let i = 0; i < 30_000 && !sim.snapshot().finished; i++) {
    const next = stepAuto(state, sim.snapshot(), sim.save().drive, false, plan)
    state = next.state
    sim.step(next.command)
    const { x, v } = sim.snapshot(), over = limits.filter(({ fromM, toM }) => fromM <= x && toM > x - lengthM).map(({ kmh }) => kmh)
    assert.ok(v * 3.6 <= Math.min(...over), `${x.toFixed(0)} m 开到 ${(v * 3.6).toFixed(1)}`)
    if (x > 700 && x < 1140) slowest = Math.min(slowest, v * 3.6)
  }
  assert.ok(sim.snapshot().finished && slowest > 35, `最慢 ${slowest}`)
})

test('停在站上时屏幕没有目标；离站后目标是下一个停车点或前方更低的限速', () => {
  const limits: AutoLimit[] = [{ fromM: -200, toM: 700, kmh: 80 }, { fromM: 700, toM: 5000, kmh: 45 }], plan: AutoPlan = { level: 'GoA4', rules: RULES, play: AUTO_PLAY, stops: 2, limits: [], lengthM: 140 }
  const now = createMetroSim([0, 3000], RULES).snapshot(), at = (distanceM: number) => ({ ...now, stop: { ...now.stop, distanceM } })
  for (const distanceM of [0, -0.1]) assert.equal(aimOf(at(distanceM), plan).target, null)
  assert.ok(aimOf(at(0), plan).kmh > 60)
  assert.deepEqual(aimOf(at(3000), plan).target, { kmh: 0, aheadM: 3000 })
  assert.equal(aimOf(at(3000), { ...plan, limits }).target?.aheadM, 700)
})
