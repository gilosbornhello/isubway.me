import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { addArrival, networkSections, sectionsBetween, type DutySave, type TripRecord } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { mateKeyOf } from '../../src/app/mate.ts'
import { filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { addStamps, progressOf } from '../../src/app/passport.ts'
import { planDuty } from '../../src/core/metro-duty.ts'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { doorOf, sidesOf } from '../../src/line/metro-doors.ts'
import { gateOf } from '../../src/line/metro-gates.ts'
import { opposite, planTrip } from '../../src/line/metro-drive.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf, runOf, runsOf, serviceOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { dutyStart, dutyLines, drillRides } from '../../src/line/metro-practice.ts'
import { shiftS } from '../../src/line/metro-shift.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroNetwork, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { routes as opened } from './airport.shared.ts'

// 加了小交路以后，以前的手册、章、存到一半的班和录带都不能变；小交路开的照样算进同一份进度。

const network = JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork & MetroNetwork, routes = createShanghaiRoutes(network)
const OUT = '1-xinzhuang-to-fujin-road', BACK = '1-fujin-road-to-xinzhuang', XINZHUANG = '1/xinzhuang', STATION = '1/shanghai-railway-station'
/** 加小交路以前存下的样子：service 是 null，起讫是玩家自己选的 */
const SETUP = { route: OUT, service: null, from: XINZHUANG, to: STATION, train: '1-8a', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } } as const
function memory() {
  const map = new Map<string, string>()
  return { map, get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) }, removeItem: (key: string) => { map.delete(key) } }
}

test('旧手册一项不少：点亮过的、盖过的章、最近几趟都照旧；用小交路再开，记在原来的区间上，没有另起一份', () => {
  const sections = networkSections(network.routes, ['1']).get('1') ?? [], storage = memory()
  const trip: TripRecord = { id: 'a', at: '2026-12-20T01:00Z', line: '1', setup: SETUP, km: 21, seconds: 2000, autoS: 0, isTimed: false, points: [], stops: [XINZHUANG, STATION].map((station, i) => ({ station, m: i * 1000, errorM: null, plan: null, fact: { arriveS: null, departS: null } })) }
  const old = { km: 40, autoKm: 0, trips: 2, lit: Object.fromEntries(sections.map((key) => [key, 1])), watched: {}, stations: { [STATION]: 1 }, fleets: { '1-8a': 27 }, lines: {}, recent: [trip] }
  storage.map.set('itrain:v1:journal', JSON.stringify(old))
  const store = createJournalStore(() => storage), before = store.load(), lineOf = (journal: typeof before) => progressOf(journal, network).find(({ line }) => line === '1') ?? assert.fail()
  assert.deepEqual(before, old)
  assert.deepEqual([lineOf(before).kind, lineOf(before).left, lineOf(before).sections], ['own', 0, 27])
  const { stamps } = addStamps(null, [lineOf(before)], network.lines, '2026-12-20')
  for (const [route, from, to] of [[OUT, XINZHUANG, STATION], [BACK, STATION, XINZHUANG]] as const) {
    const { info } = routes.route(route), run = runOf(info, from, to) ?? assert.fail(), driven = sectionsBetween(info, from, to)
    assert.equal(driven.length, run.stops.length - 1)
    const after = addArrival(before, { line: '1', fleet: '1-8a', station: to, sections: driven, manualM: 900, autoM: 0, errorM: 0, isOwnStop: true, gapS: null })
    assert.deepEqual(Object.keys(after.lit), Object.keys(before.lit))
    assert.ok(driven.every((key) => after.lit[key] === 2) && sections.filter((key) => !driven.includes(key)).every((key) => after.lit[key] === 1))
    assert.deepEqual([lineOf(after).kind, addStamps(stamps, [lineOf(after)], network.lines, '2026-12-26').fresh], ['own', []])
  }
  // 影子车也接得上：以前自己截的同一段，和现在的小交路是同一个名字
  assert.equal(mateKeyOf(SETUP, true), `${OUT}|all|${XINZHUANG}|${STATION}|1-8a|easy|clear|timed`)
})

test('只开小交路，点亮的正好是那一段；要点亮全线还得开全程', () => {
  for (const info of network.routes) for (const run of runsOf(info)) {
    const all = new Set(networkSections(network.routes, [info.line]).get(info.line)), own = sectionsBetween(info, run.stops[0] ?? '', run.stops.at(-1) ?? '')
    assert.ok(own.length === run.stops.length - 1 && own.every((key) => all.has(key)) && own.length < all.size, `${info.id} ${run.name}`)
  }
})

test('旧的半路存档读得回来：全程的仍是全程，自己截的一段接着开，起讫不改', () => {
  const store = createJournalStore(() => memory()), storage = memory(), real = createJournalStore(() => storage)
  assert.equal(store.loadDuty(), null)
  for (const [from, to, run] of [[XINZHUANG, '1/fujin-road', undefined], [XINZHUANG, STATION, '莘庄—上海火车站'], ['1/xujiahui', STATION, undefined]] as const) {
    const duty: DutySave = { setup: { ...SETUP, from, to }, startS: 0, departS: 0, legs: [], tape: { key: 'k', text: '', hash: 'h' }, pilot: null, shift: { of: 4, isUsual: false, legs: [] }, where: { line: '1', from, to, station: from, isAt: true, lateS: 0 } }
    storage.map.set('itrain:v1:duty', JSON.stringify(duty))
    const { setup } = real.loadDuty() ?? assert.fail()
    assert.deepEqual([setup, serviceOf(setup.route, setup.service ?? undefined), runOf(routes.route(setup.route).info, setup.from, setup.to)?.name], [duty.setup, null, run])
    assert.deepEqual([planTrip(routes.route(setup.route), setup.from, setup.to).stations.at(0), planTrip(routes.route(setup.route), setup.from, setup.to).stations.at(-1)], [from, to])
  }
})

test('旧录带照走：以前截到上海火车站的一趟，回看仍停在当时那一处', () => {
  const route = routes.route(OUT), plan = planTrip(route, SETUP.from, SETUP.to), rules = rulesOf(fleetOf(OUT)), limits = tripLimits(limitsOf(OUT), plan, false), sides = plan.stations.map(() => 'left' as const)
  const watch = () => createLimitWatch({ mode: 'easy', plan, limits, lengthM: fleetOf(OUT).lengthM, rules }), quiet = () => undefined
  const tape = createMetroTape(), run = createMetroRun({ plan, rules, sides, watch: watch(), tape, assist: true, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  run.press('close', 'k', 0)
  for (let ms = 0; ms < 60_000; ms += 20) {
    if (ms === 100) run.release('close', 'k', ms)
    if (ms === 6000) run.press('traction', 'k', ms)
    if (ms === 20_000) run.release('traction', 'k', ms)
    run.frame(ms)
  }
  assert.ok(run.now.x > (plan.stopsM[0] ?? 0) + 200, '车走了')
  // 存档里读回来的起讫重新排一遍，和当时一样
  const again = planTrip(routes.route(SETUP.route), SETUP.from, SETUP.to, serviceOf(SETUP.route, SETUP.service ?? undefined)?.stops), film = filmTrip({ plan: again, rules, sides, watch: watch(), tape: { text: tape.write(), hash: run.hash() } }) ?? assert.fail('认不出旧录带')
  assert.equal(film.run.now.x, run.now.x)
})

test('整班能一直用小交路来回，比全程的班短；专项练习和值守的起点、停站没有变', () => {
  for (const info of network.routes) for (const run of runsOf(info)) {
    const route = routes.route(info.id), [from = '', to = ''] = [run.stops[0], run.stops.at(-1)], back = opposite(routes, info.id, to), fleet = fleetOf(info.id), rules = rulesOf(fleet)
    const lasts = (own: typeof route, a?: string, b?: string) => {
      const plan = planTrip(own, a, b), { stops } = planDuty({ stopsM: plan.stopsM, limits: tripLimits(limitsOf(own.id), plan, false), lengthM: fleet.lengthM }, rules, 36_000, 36_000, dwellsOf(routes, plan.stations))
      return shiftS({ route: own, back: back.route, departS: 36_000, tripS: (stops.at(-1)?.arriveS ?? 0) - 36_000, turnS: 200, of: 4 }) ?? assert.fail(own.id)
    }
    assert.ok(lasts(route, from, to) < lasts(route), run.name)
    // 四趟来回，终点都是另一头
    let at = { route, from }
    for (let i = 0; i < 4; i++) {
      const end = i % 2 === 0 ? to : from, plan = planTrip(at.route, at.from, end)
      assert.deepEqual([runOf(at.route.info, at.from, end)?.name, plan.stations.length], [run.name, run.stops.length])
      at = opposite(routes, at.route.id, end)
    }
  }
  for (const { route, from, service } of [...drillRides(), ...dutyLines().map(({ ride }) => ride)]) {
    const only = service ? serviceOf(route, service)?.stops : undefined, start = dutyStart(opened.route(route), from, only)
    assert.ok(planTrip(opened.route(route), start, undefined, only).stations.length >= 2, route)
  }
})

test('折返站认得停车点、开门侧和站台门：和同一条交路的贯通车是同一处，每站都有', () => {
  for (const info of network.routes) for (const run of runsOf(info)) {
    const route = routes.route(info.id), plan = planTrip(route, run.stops[0], run.stops.at(-1)), whole = planTrip(route)
    assert.deepEqual(plan.stopsM, plan.stations.map((station) => whole.stopsM[whole.stations.indexOf(station)]), run.name)
    assert.deepEqual(plan.stopsM, plan.stations.map((station) => route.stop(station).m), run.name)
    assert.deepEqual(sidesOf(info.id, plan.stations), plan.stations.map((station) => doorOf(info.id, station).side))
    for (const station of [run.stops[0] ?? '', run.stops.at(-1) ?? '']) {
      assert.ok(doorOf(info.id, station).side, `${station} 不知道开哪边`)
      assert.ok(gateOf(station, info.id), `${station} 没有站台门资料`)
    }
  }
})
