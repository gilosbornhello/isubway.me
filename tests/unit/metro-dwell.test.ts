import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import type { DutySave } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { AUTO_OFF, aimOf, closeInS, stepAuto, switchOn, type AutoPlan } from '../../src/core/metro-auto.ts'
import { DWELL_S, planDuty } from '../../src/core/metro-duty.ts'
import { cruiseShares, idealRunS, LEAST_CRUISE, plannedRunS } from '../../src/core/metro-score.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { dwellOfCity, dwellsOf, dwellSourceOf } from '../../src/line/metro-dwell.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const routesOf = (city: string) => createShanghaiRoutes(read(`${city}/network.json`) as ShanghaiNetwork)
const STOPS = [0, 1500, 3300, 4400], LIMITS = [{ fromM: 0, toM: 5000, kmh: 80 }], DWELLS = [0, 30, 40, 50]
const PLAN: AutoPlan = { level: 'GoA4', rules: METRO_RULES, play: AUTO_PLAY, stops: 4, limits: LIMITS, lengthM: 186 }
/** 系统从头开到尾，记每站到和开的时刻、全程最快多少 */
function drive(plan: AutoPlan) {
  const sim = createMetroSim(STOPS, METRO_RULES), arrive: number[] = [], depart: number[] = []
  let state = switchOn(AUTO_OFF, sim.snapshot(), 0), topKmh = 0, worstM = 0
  for (let i = 0; i < 60_000 && !sim.snapshot().finished; i++) {
    const now = sim.snapshot(), next = stepAuto(state, now, sim.save().drive, false, plan)
    state = next.state
    topKmh = Math.max(topKmh, now.v * 3.6)
    for (const event of sim.step(next.command)) {
      if (event.type === 'arrived') { arrive[event.stop] = sim.snapshot().timeS; worstM = Math.max(worstM, Math.abs(event.errorM)) }
      if (event.type === 'departed') depart[event.stop] = sim.snapshot().timeS
    }
  }
  assert.ok(sim.snapshot().finished)
  return { arrive, depart, topKmh, worstM, hash: sim.hash(), stopS: (stop: number) => (depart[stop] ?? 0) - (arrive[stop] ?? 0) }
}

test('停站秒数：国内没有查到的写推定、比照东京东西线；东西线逐站用论文的数；每份都有来源', () => {
  for (const city of ['shanghai', 'beijing', 'guangzhou', 'shenzhen']) {
    const own = dwellOfCity(city)
    assert.deepEqual([own.ordinaryS, own.transferS, own.hubS, own.level], [30, 40, 50, 'inferred'])
    assert.match(own.note, /没有查到公开秒数，推定，比照东京东西线/)
  }
  const { stations = {} } = dwellOfCity('tokyo'), ids = new Set((read('tokyo/network.json') as ShanghaiNetwork).stations.map(({ id }) => id))
  assert.equal(Object.keys(stations).length, 16)
  assert.deepEqual([stations['tozai/baraki-nakayama'], stations['tozai/kayabacho'], stations['tozai/otemachi']], [25, 60, 45])
  for (const [id, seconds] of Object.entries(stations)) assert.ok(ids.has(id) && seconds >= 25 && seconds <= 60, id)
  for (const city of ['shanghai', 'tokyo', 'moscow', 'newyork']) { const source = dwellSourceOf(dwellOfCity(city)); assert.ok(source.url.startsWith('https://') && source.scope) }
  assert.deepEqual([dwellOfCity('moscow').level, dwellOfCity('newyork').level], ['public', 'inferred'])
})

test('分档照能换几条线数：上海莲花路 30、徐家汇 50；东西线用自己的数', () => {
  assert.deepEqual(dwellsOf(routesOf('shanghai'), ['1/lianhua-road', '1/xujiahui'], 'shanghai'), [30, 50])
  assert.deepEqual(dwellsOf(routesOf('tokyo'), ['tozai/nihombashi', 'tozai/kasai', 'tozai/ochiai'], 'tokyo'), [50, 35, 30])
})

test('自动驾驶每站正好停这么多秒，走完参考时分，巡航不低于八成也不贴着上限；两遍逐位相同', () => {
  const cruise = cruiseShares({ stopsM: STOPS, limits: LIMITS, lengthM: 186 }, METRO_RULES), plan = { ...PLAN, dwellS: DWELLS, cruise }, own = drive(plan), usual = drive(PLAN)
  assert.equal(drive(plan).hash, own.hash)
  for (const stop of [1, 2]) assert.ok(Math.abs(own.stopS(stop) - (DWELLS[stop] ?? 0)) < 0.5, `${stop} ${own.stopS(stop)}`)
  assert.ok(cruise.slice(1).every((share) => share >= LEAST_CRUISE && share < 1))
  assert.ok(own.topKmh <= Math.max(...cruise.slice(1)) * 80 + 0.5 && own.topKmh > 63 && usual.topKmh > own.topKmh + 3, `${own.topKmh} ${usual.topKmh}`)
  for (const stop of [1, 2, 3]) {
    const runS = (own.arrive[stop] ?? 0) - (own.depart[stop - 1] ?? 0), plannedS = plannedRunS(idealRunS(STOPS[stop - 1] ?? 0, STOPS[stop] ?? 0, { limits: LIMITS, lengthM: 186 }, METRO_RULES))
    assert.ok(runS <= plannedS + 3, `${stop} ${runS} ${plannedS}`)
  }
  assert.ok(own.worstM < 0.1 && usual.worstM < 0.1)
})

test('晚点时不慢慢开：晚得越多越接近上限，不晚就照巡航', () => {
  const cruise = [1, 0.8, 0.8, 0.8], sim = createMetroSim(STOPS, METRO_RULES), now = { ...sim.snapshot(), x: 300, stop: { ...sim.snapshot().stop, index: 1, distanceM: 1200 } }
  const kmhAt = (late: number): number => aimOf(now, { ...PLAN, cruise, lateS: () => late }).kmh
  assert.ok(Math.abs(kmhAt(0) - 64) < 1e-6 && Math.abs(kmhAt(20) - 77) < 1e-6)
  assert.ok(kmhAt(4) > 64 && kmhAt(4) < kmhAt(8))
  assert.equal(aimOf(now, { ...PLAN, cruise }, false).kmh, aimOf(now, PLAN).kmh, '手动开时屏幕上的目标速度不变')
})

test('值守：没停够也能关门，不算拒绝；剩余秒数往下数，停够了是 0', () => {
  const plan: AutoPlan = { ...PLAN, level: 'GoA3', dwellS: DWELLS }, sim = createMetroSim(STOPS, METRO_RULES), pilot = createAutoPilot(plan), seen: number[] = []
  const idle = { handle: 0, emergency: false, creep: false, door: 'none', assist: false } as const
  let refused = 0, closedAt = 0
  for (let i = 0; i < 20_000 && closedAt === 0; i++) {
    const now = sim.snapshot(), left = pilot.closeInS(now), asks = pilot.ask(now)
    if (asks && (asks !== 'close' || now.stop.index === 0)) pilot.confirm(i * 20)
    if (now.stop.index === 1 && left !== null) { seen.push(left); if (asks === 'close' && left < 15) pilot.confirm(i * 20) }
    for (const { type, stop } of sim.step(pilot.step({ timeMs: i * 20, command: idle, wasHandle: 0, now, drive: sim.save().drive }))) {
      if (type === 'doorRefused') refused++
      if (type === 'doorClosed' && stop === 1) closedAt = i
    }
  }
  assert.ok(closedAt > 0 && refused === 0)
  assert.ok(seen.every((left, i) => i === 0 || left <= (seen[i - 1] ?? 0)) && (seen[0] ?? 0) > 20 && (seen.at(-1) ?? 0) > 13)
  const still = { ...sim.snapshot(), door: { ...sim.snapshot().door, state: 'open' as const, boarded: 1 }, stop: { ...sim.snapshot().stop, index: 1, isLast: false } }
  assert.equal(closeInS({ ...AUTO_OFF, isOn: true, waitTicks: 5000 }, still, plan), 0)
})

test('时刻表照每站的秒数排；以前存下的一程没有记号，接着开时仍是每站 25 秒', () => {
  const trip = { stopsM: STOPS, limits: LIMITS, lengthM: 186 }, stopS = (dwells?: readonly number[]) => planDuty(trip, METRO_RULES, 0, 30, dwells).stops.slice(1, -1).map(({ arriveS, departS }) => (departS ?? 0) - (arriveS ?? 0))
  assert.deepEqual([stopS(DWELLS), stopS()], [[30, 40], [DWELL_S, DWELL_S]])
  const map = new Map<string, string>(), store = createJournalStore(() => ({ getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) }, removeItem: (key: string) => { map.delete(key) }, key: (i: number) => [...map.keys()][i] ?? null, clear: () => map.clear(), get length() { return map.size } }))
  const old: DutySave = {
    setup: { route: 'r', service: null, from: '1/a', to: '1/b', train: 't', mode: 'easy', isUsual: true, choosesSide: false, busy: 'calm', seed: 1, sky: { weather: 'clear', hour: 'day' } },
    startS: 0, departS: 30, legs: [], tape: { key: 'k', text: '', hash: 'h' }, pilot: null, where: { line: '1', from: '甲', to: '乙', station: '甲', isAt: true, lateS: 0 },
  }
  for (const duty of [old, { ...old, dwell: 'station' as const }]) { assert.ok(store.saveDuty(duty)); assert.deepEqual(store.loadDuty(), duty) }
})
