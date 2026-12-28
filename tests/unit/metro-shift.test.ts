import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gatesFor, worldOf } from '../../src/app/metro-events-world.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOff, switchOn, type AutoPlan } from '../../src/core/metro-auto.ts'
import { createShiftWatch, missesOf, scoreShift, scoreWatch, type ShiftLeg } from '../../src/core/metro-shift.ts'
import { cruiseShares, LEAST_TIMED_CRUISE } from '../../src/core/metro-score.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { planDuty } from '../../src/core/metro-duty.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { isByHandTrip, isRestAfter, nextDepartS, shiftS } from '../../src/line/metro-shift.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import type { DutySave } from '../../src/app/journal.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network)
const leg = (own: Partial<ShiftLeg> = {}): ShiftLeg => ({ from: 'a', to: 'b', score: 90, called: 10, onTime: 10, meanM: 0.1, best: null, turn: { tookS: 200, planS: 200 }, ...own })

test('总分：各趟按站数加权占八成，折返占两成；没开完、有一趟没分就没有总分', () => {
  assert.equal(scoreShift([leg(), leg({ turn: null })], 2), 92)
  assert.equal(scoreShift([leg({ score: 100, called: 30 }), leg({ score: 60, called: 10, turn: null })], 2), 92)
  assert.equal(scoreShift([leg({ turn: { tookS: 260, planS: 200 } }), leg({ turn: null })], 2), 86, '折返慢了一分钟')
  assert.equal(scoreShift([leg({ turn: null })], 1), 90, '没有折返的全看各趟')
  assert.equal(scoreShift([leg()], 2), null)
  assert.equal(scoreShift([leg(), leg({ score: null })], 2), null)
})

test('值守：五秒内按不扣分，慢一次扣 4，没事接手扣 10，对位时接手不扣', () => {
  const watch = createShiftWatch()
  watch.note(0, true, 'depart'); watch.note(250, true, null)
  assert.equal(scoreWatch(watch.count), 100)
  watch.note(300, true, 'open'); watch.note(551, true, null)
  assert.equal(scoreWatch(watch.count), 96)
  watch.note(600, true, 'align'); watch.note(700, false, null); watch.note(800, true, null)
  assert.equal(scoreWatch(watch.count), 96)
  watch.note(900, false, null)
  assert.equal(scoreWatch(watch.count), 86)
  assert.deepEqual(createShiftWatch(watch.count).count, watch.count, '存下再接着数')
})

test('自动停车一趟短一次，不在两头；停下等人对位，对准交还以后照常开门，全程不过站', () => {
  for (let seed = 0; seed < 5000; seed += 7) {
    const misses = missesOf(seed, 9), at = misses.findIndex((m) => m > 0)
    assert.ok(misses.filter((m) => m > 0).length === 1 && at > 0 && at < 8 && (misses[at] ?? 0) >= 3.6 && (misses[at] ?? 0) <= 5.6)
  }
  assert.deepEqual(missesOf(5, 2), [0, 0])
  const { stopsM } = planTrip(routes.route('1-xinzhuang-to-fujin-road')), rules = rulesOf(fleetOf('1-xinzhuang-to-fujin-road'))
  const ride = (misses?: readonly number[]) => {
    const sim = createMetroSim(stopsM, rules), plan: AutoPlan = { level: 'GoA2', rules, play: AUTO_PLAY, stops: stopsM.length, ...(misses && { misses }) }
    let state = switchOn(AUTO_OFF, sim.snapshot(), 0), aligned = 0, shortM = 0
    for (let i = 0; i < 1_500_000; i++) {
      const now = sim.snapshot()
      if (now.finished) return { aligned, shortM, hash: sim.hash() }
      if (!state.isOn) {
        if (now.stop.alignment === 'ok' && now.v === 0 && !now.creeping) { state = switchOn(state, now, 0); continue }
        sim.step({ handle: 0, emergency: false, creep: true, door: 'none', assist: false })
        continue
      }
      const ask = autoAsk(state, now, plan)
      if (ask === 'align') { aligned++; shortM = now.stop.distanceM; state = switchOff(state); continue }
      const next = stepAuto(state, now, sim.save().drive, ask !== null, plan)
      state = next.state
      for (const { type } of sim.step(next.command)) assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(type), type)
    }
    return assert.fail('一直没开完')
  }
  const given = missesOf(77, stopsM.length), trip = ride(given)
  assert.equal(trip.aligned, 1)
  assert.ok(Math.abs(trip.shortM - Math.max(...given)) < 0.5, `${trip.shortM}`)
  assert.equal(ride(given).hash, trip.hash)
  assert.equal(ride(stopsM.map(() => 0)).hash, ride().hash, '不给就和从前一样')
})

test('2 号线中间 29 站，每一站都当一遍停短的站：停短后对位、交还、开门、开走，全程不过站', (t) => {
  // 一趟只短一次，浏览器用例只看得到一站。各站停短互不影响，这里合在一趟里开；短得最少和最多各开一趟
  for (const id of ['2-panxiang-road-shanghai-national-accounting-institute-to-pudong-airport-terminal-1-and-2', '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute']) for (const wantM of [3.6, 5.6]) {
    const trip = planTrip(routes.route(id)), { stopsM } = trip, fleet = fleetOf(id), rules = rulesOf(fleet), limits = tripLimits(limitsOf(id), trip, false), { gatesM } = gatesFor(trip.stations)
    const misses = stopsM.map(() => 0)
    // 种子的高位定短多少，低位换着抽站：一档 256 个，每一站都抽得到
    for (let seed = Math.round((wantM - 3.6) * 10) * 256, i = 0; i < 256; i++) missesOf(seed + i, stopsM.length).forEach((shortM, at) => { if (shortM > 0) misses[at] = shortM })
    assert.deepEqual(misses.flatMap((m, at) => (m > 0 ? [at] : [])), Array.from({ length: 29 }, (_, i) => i + 1), '种子抽得到中间每一站，抽不到两头')
    const plan: AutoPlan = { level: 'GoA2', rules, play: AUTO_PLAY, stops: stopsM.length, misses, limits, lengthM: fleet.lengthM, cruise: cruiseShares({ stopsM, limits, lengthM: fleet.lengthM }, rules, LEAST_TIMED_CRUISE), ...(gatesM && { gatesM }) }
    const sim = createMetroSim(stopsM, rules, undefined, undefined, worldOf(undefined, undefined, { ...(gatesM && { gatesM }) }).world), aligned: number[] = [], opened: number[] = []
    let state = switchOn(AUTO_OFF, sim.snapshot(), 0), worstM = 0
    for (let i = 0; i < 1_500_000 && !sim.snapshot().finished; i++) {
      const now = sim.snapshot(), { stop } = now
      if (!state.isOn) {
        if (stop.alignment === 'ok' && now.v === 0 && !now.creeping) state = switchOn(state, now, 0)
        else sim.step({ handle: 0, emergency: false, creep: stop.alignment !== 'ok', door: 'none', assist: false })
        continue
      }
      const ask = autoAsk(state, now, plan)
      if (ask === 'align') { aligned.push(stop.index); worstM = Math.max(worstM, Math.abs(stop.distanceM - wantM)); state = switchOff(state); continue }
      const next = stepAuto(state, now, sim.save().drive, ask !== null, plan)
      state = next.state
      for (const { type } of sim.step(next.command)) {
        assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(type), `第 ${stop.index} 站 ${type}`)
        if (type === 'doorOpened') opened.push(stop.index)
      }
    }
    assert.ok(sim.snapshot().finished, `${id} 没有开完`)
    assert.deepEqual(aligned, Array.from({ length: 29 }, (_, i) => i + 1), '每一站正好停短一次')
    assert.deepEqual(aligned.filter((at) => !opened.includes(at)), [], '对好以后都开了门')
    assert.ok(worstM < 0.5, `停短的米数差 ${worstM}`)
    t.diagnostic(`${id} 短 ${wantM} 米：${aligned.length} 站，停短的米数最多差 ${worstM.toFixed(2)} 米`)
  }
})

test('排班：对上行车间隔，一个来回歇一次；末班车以后不排；同样的选择排出来一样', () => {
  const route = routes.route('1-xinzhuang-to-fujin-road'), back = routes.route(route.info.opposite), { fleet } = { fleet: fleetOf(route.id) }, plan = planTrip(route), rules = rulesOf(fleet)
  const from = performance.now(), { stops } = planDuty({ stopsM: plan.stopsM, limits: tripLimits(limitsOf(route.id), plan, false), lengthM: fleet.lengthM }, rules, 36_000, 36_000, dwellsOf(routes, plan.stations)), took = performance.now() - from
  const tripS = (stops.at(-1)?.arriveS ?? 0) - 36_000, of = (trips: number, departS = 36_000) => shiftS({ route, back, departS, tripS, turnS: 200, of: trips })
  assert.ok(took < 300, `算一趟 ${took.toFixed(0)} ms`)
  assert.equal(nextDepartS(route, 36_001, false) % 300, 0, '平峰 5 分一趟')
  assert.ok(nextDepartS(route, 36_001, true) >= 36_601)
  assert.deepEqual([1, 2, 3, 4].map((done) => isRestAfter(done, false)), [false, true, false, true])
  const [short, half, whole] = [of(2), of(4), of(8)]
  assert.ok(short !== null && half !== null && whole !== null && short > 2 * tripS && half > 2 * short && whole > 2 * half)
  assert.equal(of(8), whole)
  assert.equal(of(8, 21 * 3600), null)
})

test('存档：开到第几趟、每趟的成绩原样读回；以前没有这一项的照常能读；坏了的不当成一个班', () => {
  const map = new Map<string, string>(), storage = { get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) }, removeItem: (key: string) => { map.delete(key) } }
  const store = createJournalStore(() => storage), duty: DutySave = {
    setup: { route: 'r', service: null, from: 'a', to: 'b', train: 'x', mode: 'limits', isUsual: true, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } },
    startS: 0, departS: 0, legs: [], tape: { key: 'k', text: '', hash: 'h' }, pilot: null, where: { line: '2', from: '甲', to: '乙', station: '甲', isAt: true, lateS: 0 },
  }
  const shift = { of: 4, isUsual: true, watch: { slow: 1, needless: 0 }, legs: [leg({ best: { station: 'b', errorM: -0.1 } }), leg({ score: null, meanM: null, turn: null })] }
  assert.ok(store.saveDuty({ ...duty, shift }))
  assert.deepEqual(store.loadDuty(), { ...duty, shift })
  store.saveDuty(duty)
  assert.deepEqual(store.loadDuty(), duty)
  storage.setItem('itrain:v1:duty', JSON.stringify({ ...duty, shift: { of: 2, isUsual: true, legs: [{}] } }))
  assert.equal(store.loadDuty(), null)
})

test('照平时的方式开一个班：值守线第三趟自己开，全自动的线每次往回都自己开；司机自己开的线不用改', () => {
  const byHand = (way: Parameters<typeof isByHandTrip>[0]): number[] => [0, 1, 2, 3, 4, 5, 6, 7].filter((at) => isByHandTrip(way, at))
  assert.deepEqual(byHand('GoA2'), [2])
  assert.deepEqual(byHand('GoA3'), [1, 3, 5, 7])
  assert.deepEqual(byHand('GoA4'), [1, 3, 5, 7])
  assert.deepEqual([byHand('GoA1'), byHand('unknown')], [[], []])
})
