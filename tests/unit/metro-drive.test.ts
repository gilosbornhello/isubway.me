import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroSim } from '../../src/core/metro.ts'
import { configProblems, METRO_CONFIG, METRO_RULES, opposite, planTrip, startsOf } from '../../src/line/metro-drive.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = new Set(network.lines.map(({ id }) => id)), routes = createShanghaiRoutes(network), drivable = network.routes.filter(({ line }) => lineIds.has(line))
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const NORTH = '1-xinzhuang-to-fujin-road'
const simOf = (route = NORTH, from?: string, to?: string): MetroSim => createMetroSim(planTrip(routes.route(route), from, to).stopsM, METRO_RULES)
/** 同一条指令走若干秒，收下事件 */
function run(sim: MetroSim, command: Partial<MetroCommand>, seconds: number): MetroEvent[] {
  return Array.from({ length: Math.round(seconds * 50) }, () => sim.step({ ...IDLE, ...command })).flat()
}
function depart(sim: MetroSim): void {
  sim.step({ ...IDLE, door: 'close' })
  run(sim, {}, METRO_RULES.doorCloseS + 0.1)
  assert.ok(sim.snapshot().door.locked)
}

/** 只用手柄开完一趟：推满，看还要多大减速度再拉。不用辅助进站，也不用对位 */
function driveAll(sim: MetroSim): { readonly arrived: { stop: number; errorM: number }[]; readonly skipped: number; readonly seconds: number } {
  const arrived: { stop: number; errorM: number }[] = []
  let skipped = 0, isBraking = false
  for (let i = 0; i < 1_000_000; i++) {
    const { v, door, stop, needMs2, finished, timeS } = sim.snapshot()
    if (finished) return { arrived, skipped, seconds: timeS }
    if (v === 0) isBraking = false
    else if (needMs2 >= 0.7) isBraking = true
    const handle = !door.locked ? 0 : isBraking ? -Math.min(1000, Math.round(needMs2 / METRO_RULES.serviceBrakeMs2 * 1000)) : stop.alignment === 'ok' ? 0 : 1000
    const wants = v !== 0 ? 'none' : door.state === 'closed' && stop.alignment === 'ok' ? 'open' : door.state === 'open' && door.boarded === 1 ? 'close' : 'none'
    for (const event of sim.step({ ...IDLE, handle, door: wants })) {
      if (event.type === 'arrived') arrived.push({ stop: event.stop, errorM: event.errorM })
      if (event.type === 'skipped') skipped++
      assert.notEqual(event.type, 'doorRefused')
    }
  }
  return assert.fail('一直没开完')
}

test('游戏配置：每个数都有等级和来源；没有来源、数值离谱会被拒绝', () => {
  assert.deepEqual(configProblems(METRO_CONFIG), [])
  const broken = structuredClone(METRO_CONFIG) as { params: Record<string, { value: number; source: string }> }
  broken.params.topSpeedKmh = { ...broken.params.topSpeedKmh, value: -1, source: '没有这个来源' }
  assert.equal(configProblems(broken).length, 2)
})

test('44 条有向交路逐站手动开完：一站不少、次序相同、不靠辅助就能停准', (t) => {
  assert.equal(drivable.length, 44)
  assert.equal(lineIds.size, 19)
  let stops = 0
  for (const { id, stops: own, loop } of drivable) {
    const trip = planTrip(routes.route(id)), wanted = own.map(({ station }) => station)
    assert.deepEqual(trip.stations, loop ? [...wanted, wanted[0]] : wanted, id)
    const { arrived, skipped, seconds } = driveAll(createMetroSim(trip.stopsM, METRO_RULES))
    assert.equal(skipped, 0, id)
    assert.deepEqual(arrived.map(({ stop }) => stop), trip.stations.slice(1).map((_, i) => i + 1), id)
    for (const { stop, errorM } of arrived) assert.ok(Math.abs(errorM) <= METRO_RULES.alignM, `${id} 第 ${stop} 站差 ${errorM} m`)
    stops += arrived.length
    t.diagnostic(`${id}：${arrived.length} 站，游戏时间 ${Math.round(seconds / 60)} 分，最大误差 ${Math.max(...arrived.map(({ errorM }) => Math.abs(errorM))).toFixed(2)} m`)
  }
  t.diagnostic(`共到站 ${stops} 次`)
})

test('从中间站开、开到中间站；环线从任一站绕一圈回来；末站掉头接着开', () => {
  const some = planTrip(routes.route(NORTH), '1/xujiahui', '1/peoples-square')
  assert.equal(some.stations[0], '1/xujiahui')
  assert.equal(some.stations.at(-1), '1/peoples-square')
  for (const id of ['4-inner', '4-outer']) {
    const route = routes.route(id), start = route.info.stops[9]?.station ?? '', lap = planTrip(route, start)
    assert.equal(lap.stations.length, route.info.stops.length + 1)
    assert.deepEqual([lap.stations[0], lap.stations.at(-1)], [start, start])
    assert.ok(Math.abs((lap.stopsM.at(-1) ?? 0) - (lap.stopsM[0] ?? 0) - route.lengthM) < 1e-6)
  }
  for (const { id } of drivable) {
    const route = routes.route(id), end = planTrip(route).stations.at(-1) ?? '', back = opposite(routes, id, end)
    assert.equal(back.route.id, route.info.opposite)
    assert.equal(back.from, end, `${id} 掉头后不在原来的站`)
  }
  assert.ok(!startsOf(routes.route(NORTH)).includes('1/fujin-road'), '末站不能当起点')
})

test('门没关好推不动；走动时开不了门；开关门时推着手柄，关好了也不会自己冲出去', () => {
  const sim = simOf()
  run(sim, { handle: 1000 }, 2)
  assert.equal(sim.snapshot().v, 0)
  sim.step({ ...IDLE, handle: 1000, door: 'close' })
  run(sim, { handle: 1000 }, 6)
  assert.deepEqual([sim.snapshot().v, sim.snapshot().door.locked, sim.snapshot().needNeutral], [0, true, true])
  run(sim, {}, 0.1)
  run(sim, { handle: 1000 }, 10)
  const { v } = sim.snapshot()
  assert.ok(v > 7 && v < 10, `10 秒到 ${v} m/s`)
  assert.deepEqual(sim.step({ ...IDLE, door: 'open' }).map((e) => e.type === 'doorRefused' && e.reason), ['moving'])
  run(sim, {}, 10)
  assert.ok(sim.snapshot().v > v * 0.9, '惰行有惯性')
  run(sim, { emergency: true }, 0.1)
  run(sim, { handle: 1000 }, 12)
  assert.deepEqual([sim.snapshot().v, sim.snapshot().emergency, sim.snapshot().needNeutral], [0, false, true])
})

test('停短、停过都能按住对位找回；松手就停；冲过太远算过站，接着开下一站', () => {
  for (const errorM of [-40, 35]) {
    const sim = simOf(), base = sim.save(), stopM = planTrip(routes.route(NORTH)).stopsM[1] ?? 0
    const near = createMetroSim(planTrip(routes.route(NORTH)).stopsM, METRO_RULES, { ...base, x: stopM + errorM, stop: 1, door: 'closed' })
    assert.deepEqual(near.step({ ...IDLE, door: 'open' }).map((e) => e.type === 'doorRefused' && e.reason), [errorM < 0 ? 'short' : 'over'])
    run(near, { creep: true }, 3)
    const { v } = near.snapshot()
    assert.ok(Math.sign(v) === -Math.sign(errorM) && Math.abs(v) <= METRO_RULES.creepMs + 1e-9)
    run(near, {}, 6)
    assert.equal(near.snapshot().v, 0)
    run(near, { creep: true }, 40)
    assert.ok(Math.abs(near.snapshot().stop.distanceM) < 0.1)
    near.step({ ...IDLE, door: 'open' })
    assert.equal(near.snapshot().door.state, 'opening')
  }
  const sim = simOf()
  depart(sim)
  const events = run(sim, { handle: 1000 }, 200)
  assert.ok(events.some(({ type }) => type === 'skipped'))
  assert.ok(sim.snapshot().stop.index >= 2 && sim.snapshot().v > 20)
})

test('辅助进站：手柄一直推着也停准，停下后要先回零；关掉就不管', () => {
  const sim = simOf()
  depart(sim)
  for (let i = 0; i < 20_000 && !(sim.snapshot().v === 0 && i > 100); i++) sim.step({ ...IDLE, handle: 1000, assist: true })
  assert.deepEqual([sim.snapshot().stop.index, sim.snapshot().stop.alignment, sim.snapshot().needNeutral], [1, 'ok', true])
  run(sim, { handle: 1000, assist: true }, 5)
  assert.equal(sim.snapshot().v, 0)
})

test('终点不刹车也开不出线路，冲过一点可以退回开门，开完门就结束', () => {
  const sim = simOf(NORTH, '1/xujiahui', '1/hengshan-road')
  depart(sim)
  const events = run(sim, { handle: 1000 }, 200)
  assert.ok(events.some(({ type }) => type === 'endBrake'))
  const { v, stop } = sim.snapshot()
  assert.equal(v, 0)
  assert.ok(-stop.distanceM > 0 && -stop.distanceM <= METRO_RULES.endMarginM + 1, `冲过 ${-stop.distanceM}`)
  run(sim, { creep: true }, 20)
  sim.step({ ...IDLE, door: 'open' })
  assert.ok(run(sim, {}, 12).some(({ type }) => type === 'finished'))
})

test('同样的操作结果逐位相同；中途存下再接着开也相同', () => {
  const plan = (i: number): MetroCommand => ({ ...IDLE, handle: i % 900 < 500 ? 800 : -300, door: i === 0 ? 'close' : 'none' })
  const a = simOf(), b = simOf()
  for (let i = 0; i < 3000; i++) { a.step(plan(i)); b.step(plan(i)) }
  const c = createMetroSim(planTrip(routes.route(NORTH)).stopsM, METRO_RULES, JSON.parse(JSON.stringify(a.save())))
  for (let i = 3000; i < 6000; i++) for (const sim of [a, b, c]) sim.step(plan(i))
  assert.equal(a.hash(), b.hash())
  assert.equal(a.hash(), c.hash())
  assert.notEqual(a.hash(), simOf().hash())
})
