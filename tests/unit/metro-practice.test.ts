import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDrillStore, DRILL_KEY } from '../../src/app/drill-store.ts'
import { blockingOf, createEventWatch } from '../../src/app/metro-events-run.ts'
import { bestName } from '../../src/app/metro-task.ts'
import { createDutyWatch, type DutyWatch } from '../../src/app/metro-watch-run.ts'
import { createStore, type StorageLike } from '../../src/app/store.ts'
import { approaches, DRILLS, judgeDrill, TRIES } from '../../src/core/metro-drill.ts'
import { planEvents } from '../../src/core/metro-events.ts'
import { createMeter, tractionJ, type MeterReading } from '../../src/core/metro-meter.ts'
import { DUTY_START, scoreDuty, stragglers } from '../../src/core/metro-watch.ts'
import { idealRunS, plannedRunS } from '../../src/core/metro-score.ts'
import { createMetroSim, startOf, type MetroCommand, type MetroSim } from '../../src/core/metro.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { METRO_RULES, planTrip } from '../../src/line/metro-drive.ts'
import { easesHere } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { drillLeg, drillRides, dutyLines, dutyStart, DUTY_STOPS, energyRuleOf, PRACTICE_CONFIG } from '../../src/line/metro-practice.ts'
import { open as network, routes } from './airport.shared.ts'
import { IDLE, pilotOf } from './metro-limits.shared.ts'

const RULE = { massT: 200, rotaryFactor: 0.08, efficiency: 0.95 }
const near = (own: number, wanted: number, share = 0.01): void => assert.ok(Math.abs(own - wanted) <= Math.abs(wanted) * share, `${own} 应该约为 ${wanted}`)

function memory(): StorageLike {
  const kept = new Map<string, string>()
  return { get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) }, removeItem: (key) => { kept.delete(key) } }
}

test('用电手算：200 t 从停着推到 10 m/s，没有阻力要 200000 × 1.08 × 10² ÷ 2 ÷ 0.95 J = 3.158 kWh', () => {
  const rules = { ...METRO_RULES, rollingMs2: 0, dragAtTopMs2: 0 }, sim = createMetroSim([0, 5000], rules, { ...startOf([0, 5000]), stop: 1, door: 'closed' }), meter = createMeter(RULE)
  const step = (handle: number): void => { const before = sim.snapshot(); sim.step({ ...IDLE, handle }); meter.add(before, sim.snapshot(), sim.save().drive) }
  while (sim.snapshot().v < 9.5) step(1000)
  while (sim.save().drive > 0) step(0)
  const { v } = sim.snapshot(), byHand = 200_000 * 1.08 * v * v / 2 / 0.95 / 3.6e6
  near(meter.read().kwh, byHand)
  near(200_000 * 1.08 * 100 / 2 / 0.95 / 3.6e6, 3.158)
  const { kwh } = meter.read()
  for (let i = 0; i < 500; i++) step(0)
  assert.equal(meter.read().kwh, kwh, '滑行不用电')
  for (let i = 0; i < 200; i++) step(-500)
  assert.equal(meter.read().kwh, kwh, '制动不用电，也不算送回去的')
  assert.equal(tractionJ(RULE, -1, 1), 0)
})

test('算用电的重量：三站列车 188.42 m，空车 290 t，加一半人约 364.4 t', () => {
  near(energyRuleOf({ lengthM: 188.42 }).massT, 290 + 2480 * 0.06 / 2, 0.001)
  for (const { level, note } of Object.values(PRACTICE_CONFIG.energy)) assert.ok(level === 'inferred' && note.length > 5)
})

test('颠簸：稳稳地停，数字比猛停小；停下那一刻的减速度照实记', () => {
  const run = (lastHandle: number): MeterReading => {
    const sim = createMetroSim([0, 5000], METRO_RULES, { ...startOf([0, 5000]), stop: 1, door: 'closed', v: 10 }), meter = createMeter(RULE)
    for (let i = 0; i < 5000 && sim.snapshot().v > 0; i++) { const before = sim.snapshot(); sim.step({ ...IDLE, handle: before.v > 2 ? -600 : lastHandle }); meter.add(before, sim.snapshot(), sim.save().drive) }
    assert.equal(sim.snapshot().v, 0)
    return meter.read()
  }
  const soft = run(-200), hard = run(-1000)
  assert.ok(soft.rough < hard.rough && soft.stopMs2 < 0.35 && hard.stopMs2 > 0.8, JSON.stringify([soft, hard]))
})

test('对标从哪里开始：同一个种子一样，每次不一样，都来得及停', () => {
  assert.deepEqual(approaches(7, 10), approaches(7, 10))
  assert.notDeepEqual(approaches(7, 10), approaches(8, 10))
  for (let seed = 0; seed < 200; seed++) for (const { aheadM, speedMs } of approaches(seed, TRIES.align)) assert.ok(aheadM >= 190 && aheadM <= 250 && speedMs * speedMs / 2 / aheadM < METRO_RULES.adviseMs2, `${aheadM} ${speedMs}`)
})

test('每项都有分数和一条建议；冲过站、慢慢蹭不算数', () => {
  const reading: MeterReading = { kwh: 12, rough: 3, runS: 100, topMs: 20, coastShare: 0.4, stopMs2: 0.2 }, facts = { reading, plannedS: 100, mostS: 115, tries: [{ errorM: 0.1 }] }
  const align = (...errors: (number | null)[]) => judgeDrill('align', { ...facts, tries: errors.map((errorM) => ({ errorM })) })
  assert.deepEqual([align(0.1, -0.1), align(1, 1), align(-1, -1), align(1, -1)].map(({ advice }) => advice), ['fine', 'over', 'short', 'spread'])
  assert.equal(align(null, 1).score, 3, '停过头太多按 5 米算')
  assert.deepEqual(DRILLS.slice(2).map((id) => judgeDrill(id, facts)), [{ score: 12, miss: null, advice: 'ecoFine' }, { score: 3, miss: null, advice: 'smoothFine' }, { score: 0, miss: null, advice: 'onTime' }])
  for (const id of ['eco', 'smooth', 'ontime'] as const) assert.deepEqual(judgeDrill(id, { ...facts, tries: [{ errorM: null }] }), { score: null, miss: 'overrun', advice: 'overrun' })
  assert.equal(judgeDrill('eco', { ...facts, reading: { ...reading, runS: 116 } }).miss, 'slow')
  assert.deepEqual([106, 94].map((runS) => judgeDrill('ontime', { ...facts, reading: { ...reading, runS } })), [{ score: 6, miss: null, advice: 'late' }, { score: 6, miss: null, advice: 'early' }])
})

test('最好成绩：更好才存，坏的当没有，存不下也不出错，「清除本机数据」一起清掉', () => {
  const storage = memory(), drills = createDrillStore(storage), name = bestName('eco', '1', 'clear')
  assert.deepEqual([drills.offer(name, 12), drills.offer(name, 13), drills.offer(name, 11)].map(({ isBest }) => isBest), [true, false, true])
  assert.equal(drills.best(name), 11)
  assert.equal(drills.best(bestName('eco', '1', 'rain')), null, '雨天另算')
  for (const { ride } of dutyLines()) assert.ok(drills.offer(bestName('duty', ride.line, 'rain'), 90, true).isSaved)
  assert.ok(createStore(() => storage).clear())
  assert.equal(storage.getItem(DRILL_KEY), null)
  storage.setItem(DRILL_KEY, '{"eco:1":"x","bad name":3,')
  assert.equal(drills.best(name), null)
  assert.deepEqual(createDrillStore(null).offer(name, 1), { isBest: true, isSaved: false })
})

test('练习的站段都存在；值守的线都不是二级自动化', () => {
  for (const { route, from } of [...drillRides(), ...dutyLines().map(({ ride }) => ride)]) assert.ok(planTrip(routes.route(route), from).stopsM.length > 1)
  assert.ok(dutyLines().length > 0)
  for (const { ride, level } of dutyLines()) assert.ok(lineCabOf(ride.line).way.value !== 'GoA2' && level)
})

test('值守的每条线：五站里都排得出自动运行退出；忙的时候多半还有一件', () => {
  for (const { ride } of dutyLines()) {
    const geometry = routes.route(ride.route), all = planTrip(geometry, dutyStart(geometry, ride.from)), plan = { stopsM: all.stopsM.slice(0, DUTY_STOPS) }, limits = tripLimits(limitsOf(ride.route), all, geometry.loop)
    assert.equal(plan.stopsM.length, DUTY_STOPS, ride.line)
    let two = 0
    for (let seed = 0; seed < 100; seed++) {
      const events = planEvents({ seed, busy: 'peak', stopsM: plan.stopsM, limits, lengthM: fleetOf(ride.route).lengthM, blocking: blockingOf(lineCabOf(ride.line).signal.value), isDuty: true })
      assert.ok(events.some(({ kind }) => kind === 'fault'), `${ride.line} ${seed}`)
      if (events.length === 2) two++
    }
    assert.ok(two >= 50, `${ride.line} 一百次里只有 ${two} 次有两件`)
  }
})

const STOPS = [0, 1600, 3200, 4800, 6400], LIMITS = [{ fromM: -200, toM: 6600, kmh: 80 }]
interface Duty { readonly sim: MetroSim; readonly watch: DutyWatch; step(command?: Partial<MetroCommand>, isAuto?: boolean): void }
/** 停在第二站，门开着。第一站和第二站都有人赶着上车 */
function duty(busy: 'calm' | 'some', stop = 1): Duty {
  let seed = 0
  while (!stragglers(seed, 5).slice(0, 2).every((ticks) => ticks > 0)) seed++
  const plan = { stations: STOPS.map(String), stopsM: STOPS }, inner = createEventWatch({ seed: 3, busy, plan, limits: LIMITS, lengthM: 140, blocking: 'moving', rules: METRO_RULES, isDuty: true }), watch = createDutyWatch(inner, seed, 5)
  const sim = createMetroSim(STOPS, METRO_RULES, { ...startOf(STOPS), stop, x: STOPS[stop] ?? 0 }, undefined, watch.world)
  return { sim, watch, step(command = {}, isAuto = true) {
    const all = { ...IDLE, ...command }, before = sim.snapshot(), events = sim.step(watch.before(all, before, isAuto))
    watch.after(before, sim.snapshot(), events, all.handle)
  } }
}

test('值守关门：有人赶着上车就关，门会再打开，记一次；看清再关，不扣分', () => {
  const { sim, watch, step } = duty('calm')
  step()
  assert.equal(watch.platform(sim.snapshot()), 'late')
  step({ door: 'close' })
  for (let i = 0; i < 500 && watch.platform(sim.snapshot()) !== 'clear'; i++) step()
  assert.deepEqual([sim.snapshot().door.state, watch.duty.hasty, watch.duty.closes.length], ['open', 1, 0])
  for (let i = 0; i < 100; i++) step()
  step({ door: 'close' })
  for (let i = 0; i < 500; i++) step()
  assert.equal(sim.snapshot().door.state, 'closed')
  assert.equal(watch.duty.closes.length, 1)
  assert.deepEqual(scoreDuty(watch.duty, 0), { total: 90, slow: 0, hasty: 1, needless: 0, late: 0, faults: 0 })
})

test('没有事也接手，记一次；存一下再退回来，记的也退回来', () => {
  const { watch, step } = duty('calm')
  for (let i = 0; i < 10; i++) step()
  const mark = structuredClone(watch.mark())
  step({}, false)
  step({}, false)
  assert.equal(watch.duty.needless, 1)
  watch.rewind(mark)
  assert.equal(watch.duty.needless, 0)
})

test('自动运行退出：车自己停下，停稳再接手不扣分，拖过十秒扣 10 分', () => {
  for (const waitS of [3, 15]) {
    const { sim, watch, step } = duty('some'), fault = watch.events.find(({ kind }) => kind === 'fault')
    assert.ok(fault?.kind === 'fault')
    for (let i = 0; i < 60_000 && watch.moment(sim.snapshot(), true)?.kind !== 'fault'; i++) {
      const now = sim.snapshot()
      if (now.stop.index > fault.stop) step({ handle: now.v < 15 ? 600 : 0 })
      else if (now.door.state === 'open') step({ door: watch.platform(now) === 'clear' ? 'close' : 'none' })
      else if (now.door.state === 'closed' && now.stop.alignment === 'ok' && now.v === 0) step({ door: 'open' })
      // 门关好以前推着手柄，关好了也不让走，要先回零
      else if (!now.door.locked || watch.sight(now).needHandleNeutral) step()
      else step({ assist: true, handle: now.needMs2 > 0.6 ? 0 : now.v < 15 ? 600 : 0 })
    }
    for (let i = 0; i < 5000 && sim.snapshot().v > 0; i++) step({ handle: 1000 })
    assert.equal(sim.snapshot().v, 0, '人不管，也会自己停稳')
    for (let i = 0; i < waitS * 50; i++) step()
    step({}, false)
    const { needless, late } = scoreDuty(watch.duty, 0)
    assert.deepEqual([needless, late], [0, waitS > 10 ? 1 : 0])
    const drive = pilotOf(METRO_RULES)
    for (let i = 0; i < 60_000 && !(sim.snapshot().v === 0 && sim.snapshot().stop.alignment === 'ok'); i++) step(drive(sim.snapshot(), watch.sight(sim.snapshot())), false)
    step({}, false)
    assert.equal(watch.moment(sim.snapshot(), true), null, '停准就算开到了，没开门就交还也行')
  }
  assert.equal(scoreDuty(DUTY_START, 0).total, 100)
})

test('专项练习：上海 19 条线、磁浮和市域机场线都有，写的起讫、公里数和参考时分跟线网算出来的一样', () => {
  const lines = drillRides().map(({ line }) => line)
  assert.deepEqual([lines.length, new Set(lines).size, lines.at(-1)], [21, 21, 'airport'])
  for (const ride of drillRides()) {
    const route = routes.route(ride.route), plan = planTrip(route, ride.from), [fromM = 0, toM = 0] = plan.stopsM, fleet = fleetOf(ride.route), leg = drillLeg(ride)
    assert.equal(leg?.from, ride.stations[0], ride.line)
    // 首页短程开大站车的，练习照各站停，到的是头一站
    assert.equal(leg?.to, network.stations.find(({ id }) => id === plan.stations[1])?.name.zh, ride.line)
    assert.equal(leg?.km, Number(((toM - fromM) / 1000).toFixed(1)), ride.line)
    assert.equal(leg?.runS, plannedRunS(idealRunS(fromM, toM, { limits: tripLimits(limitsOf(ride.route), plan, route.loop), lengthM: fleet.lengthM }, rulesOf(fleet)), easesHere().eased, rulesOf(fleet)), ride.line)
  }
})
