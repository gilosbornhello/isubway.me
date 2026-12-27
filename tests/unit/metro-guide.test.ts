import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { createMetroSim, type MetroCommand } from '../../src/core/metro.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { deskOf, guideOf, passAhead } from '../../src/ui/metro-guide.ts'

// 提示、台面小窗和手柄都照这列车自己的参数说话；路过不停的站只说通过，不说开门。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), TO_LAKE = '16-longyang-road-to-dishui-lake'
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }

test('大站车从罗山路开到新场：三座小站只提示通过；小站上不说开门、不算过站；到新场才让开门', () => {
  const rules = rulesOf(fleetOf(TO_LAKE)), plan = planTrip(routes.route(TO_LAKE), '16/luoshan-road', '16/xinchang', serviceOf(TO_LAKE, 'express')?.stops), sim = createMetroSim(plan.stopsM, rules)
  const said = new Set<string>(), windows: number[] = []
  let atPlatform = 0, isBraking = false
  sim.step({ ...IDLE, door: 'close' })
  for (let i = 0; i < 60_000; i++) {
    const now = sim.snapshot(), pass = passAhead(plan.passes, now.x), handle = !now.door.locked ? 0 : isBraking ? -Math.min(1000, Math.round(now.needMs2 / rules.serviceBrakeMs2 * 1000)) : 1000
    isBraking ||= now.v > 0 && now.needMs2 >= 0.6
    const [, line] = guideOf(now, handle, '新场', null, rules, pass && { station: pass.station, distanceM: pass.m - now.x }), { ready, next } = deskOf(now, handle, false, rules)
    said.add(line)
    if (next) windows.push(next.codeKmh)
    if (plan.passes.some(({ m }) => Math.abs(m - now.x) < 100)) {
      atPlatform++
      assert.ok(!/开门|停过|没有停/.test(line) && !ready.includes('openLeft'), line)
    }
    for (const { type } of sim.step({ ...IDLE, handle })) assert.notEqual(type, 'skipped')
    if (now.v === 0 && now.stop.alignment === 'ok' && now.door.locked) break
  }
  assert.ok(atPlatform > 0)
  for (const { station } of plan.passes) assert.ok([...said].some((line) => line.includes(station) && line.includes('不停')), `没有说通过 ${station}`)
  assert.ok([...said].some((line) => line.startsWith('停准了')))
  assert.ok(Math.max(...windows) > 100 && Math.max(...windows) <= 120, `小窗最多 ${Math.max(...windows)}`)
})

test('该拉多少制动，按这列车的常用制动算；不给参数时与原来相同', () => {
  const plan = planTrip(routes.route(TO_LAKE)), at = { ...createMetroSim(plan.stopsM, rulesOf(fleetOf(TO_LAKE))).save(), door: 'closed' as const, stop: 1, v: 20, x: (plan.stopsM[1] ?? 0) - 250 }
  const now = createMetroSim(plan.stopsM, rulesOf(fleetOf(TO_LAKE)), at).snapshot(), pull = (id: string) => guideOf(now, 0, '', null, rulesOf(fleetOf(id)))[1]
  assert.match(guideOf(now, 0, '', null)[1], /−80%/)
  assert.match(pull('1-xinzhuang-to-fujin-road'), /−75%/)
})

test('正在开的这一趟用这列车的参数；从上一站重开、从头再开都不变', () => {
  const plan = planTrip(routes.route(TO_LAKE), undefined, undefined, serviceOf(TO_LAKE, 'direct')?.stops)
  const run = createMetroRun({ plan, rules: rulesOf(fleetOf(TO_LAKE)), assist: false, onEvent: () => undefined, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  let nowMs = 0
  const frames = (count: number) => { for (let i = 0; i < count; i++) run.frame(nowMs += 100) }
  const fastest = (): number => {
    frames(1)
    run.press('traction', 'test', nowMs)
    frames(1200)
    run.release('traction', 'test', nowMs)
    return run.now.v * 3.6
  }
  run.press('close', 'door', nowMs)
  run.release('close', 'door', nowMs)
  frames(40)
  assert.ok(fastest() > 110)
  run.restartSection()
  assert.ok(fastest() > 110)
  assert.equal(run.tally.served, 0)
  assert.deepEqual(run.tally.skipped, [])
})

test('到站前先有降速：代替「离站多少米开始刹车」；该为进站刹车时仍先说进站，不给就照旧', () => {
  const rules = rulesOf(fleetOf('1-fujin-road-to-xinzhuang')), start = createMetroSim([0, 2000], rules).snapshot(), plan = '前方 400 m 限速 50，到之前先减速。'
  const now = { ...start, v: 20, needNeutral: false, door: { ...start.door, state: 'closed' as const, locked: true }, stop: { ...start.stop, index: 1, distanceM: 1500, alignment: 'away' as const } }
  const say = (own: typeof now, words: string | null) => guideOf(own, 0, '', null, rules, null, null, words)[1]
  assert.equal(say(now, plan), plan)
  assert.match(say(now, null), /离站约 \d+ m 开始刹车/)
  assert.match(say({ ...now, shouldBrake: true, needMs2: 0.7 }, plan), /按住 S/)
})

test('按时刻表自己开：到点前只说还剩几秒，关门键不亮；提前关了门也先等；不按时刻表和从前一样', () => {
  const rules = rulesOf(fleetOf(TO_LAKE)), plan = planTrip(routes.route(TO_LAKE)), sim = createMetroSim(plan.stopsM, rules), open = sim.snapshot()
  assert.equal(open.door.state, 'open')
  const boarded = { ...open, door: { ...open.door, boarded: 1 } }, soon = { closeS: 25.4, departS: 28.4, kmh: null }, due = { closeS: 0, departS: 3, kmh: null }
  const say = (now: typeof open, pace: typeof soon | null) => guideOf(now, 0, '新场', null, rules, null, null, null, true, pace)
  const ready = (pace: typeof soon | null) => deskOf(boarded, 0, false, rules, null, null, pace).ready.includes('close')
  assert.deepEqual(say(boarded, soon), ['plain', '上下客好了。还有 29 秒发车，到时会提示关门。'])
  assert.match(say(boarded, due)[1], /按 R 关门/)
  assert.deepEqual([soon, due, null].map(ready), [false, true, true])
  assert.deepEqual(say(boarded, null), say(boarded, due))
  // 停偏了、站台门不开：马上叫关门，键也马上亮，不等到点；关好以后照样先等
  const off = { ...boarded, stop: { ...boarded.stop, alignment: 'ok' as const, distanceM: 0.4, isLast: false } }, doors = { side: 'left' as const, chooses: false, gateM: 0.3 }
  assert.match(guideOf(off, 0, '新场', null, rules, null, doors, null, true, soon)[1], /站台门没对准.*按 R 关门/)
  assert.ok(deskOf(off, 0, false, rules, doors, null, soon).ready.includes('close'))
  sim.step({ ...IDLE, door: 'close' })
  for (let i = 0; i < 1000 && !sim.snapshot().door.locked; i++) sim.step(IDLE)
  const shut = sim.snapshot()
  assert.ok(shut.door.locked)
  assert.deepEqual(say(shut, { closeS: 9, departS: 12, kmh: null }), ['plain', '门关好了。还有 12 秒发车，先等一等。'])
  assert.match(say(shut, { closeS: 0, departS: 0, kmh: null })[1], /按住 W/)
  assert.deepEqual(say(shut, null), say(shut, { closeS: 0, departS: 0, kmh: null }))
})

test('按时刻表自己开：走着时说开到多快；推着已经够快就叫收，快出一截才叫慢下来；晚了不催；进站刹着车不叫人推', () => {
  const rules = rulesOf(fleetOf(TO_LAKE)), sim = createMetroSim(planTrip(routes.route(TO_LAKE)).stopsM, rules), now = { ...sim.snapshot(), v: 60 / 3.6, needNeutral: false, shouldBrake: false, needMs2: 0.1, door: { ...sim.snapshot().door, state: 'closed' as const, locked: true }, stop: { ...sim.snapshot().stop, distanceM: 900, alignment: 'away' as const } }
  const say = (handle: number, kmh: number | null, own: Partial<typeof now> = {}): string => guideOf({ ...now, ...own }, handle, '新场', null, rules, null, null, null, true, { closeS: 0, departS: 0, kmh })[1]
  assert.match(say(0, 60), /^开到 60 km\/h 左右就准点。/)
  assert.match(say(1000, 60), /^够快了。按 X 收回牵引/)
  assert.match(say(0, 50), /^早了一点。点几下 S，慢到 50 km\/h/)
  assert.match(say(0, null), /^照现在的车速/)
  assert.doesNotMatch([say(0, 60), say(0, 80), say(0, null)].join(), /快点|赶|晚/)
  assert.doesNotMatch(say(-300, null, { v: 1.2, needMs2: 0.4, stop: { ...now.stop, distanceM: 2 } }), /加速/)
})
