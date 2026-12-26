import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseJournal } from '../../src/app/journal-store.ts'
import { EMPTY_JOURNAL, type TripRecord } from '../../src/app/journal.ts'
import { watchEvents, worldOf } from '../../src/app/metro-events-world.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { createReplayRun, filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { clockOf, leftAt, watchTraffic, type TrafficWatch } from '../../src/app/metro-traffic-run.ts'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { routes } from './metro-limits.shared.ts'

// G3：别的车接到这一趟上。开车、回看问到的一样；看不看它们，自己这一趟逐位不变。

const ID = '1-xinzhuang-to-fujin-road', route = routes.route(ID), fleet = fleetOf(ID), rules = rulesOf(fleet)
const quiet = () => undefined, clock = clockOf('day', { startS: 27000 })
type Seen = { readonly timeS: number; readonly trains: ReturnType<TrafficWatch['at']> }

/** 关门、牵引、停车，中间那次关门又打开。looks 时每 0.1 秒问一次别的车 */
function drive(seed: number, looks: boolean) {
  const plan = planTrip(route, route.info.stops[0]?.station, route.info.stops[3]?.station), limits = tripLimits(limitsOf(ID), plan, false)
  const events = watchEvents(route, plan, { rules, lengthM: fleet.lengthM, seed }, 'peak'), watch = () => watchEvents(route, plan, { rules, lengthM: fleet.lengthM, seed }, 'peak') ?? createLimitWatch({ mode: 'limits', plan, limits, lengthM: fleet.lengthM, rules })
  const tape = createMetroTape(), traffic = watchTraffic({ routes, route, stations: plan.stations, clock, seed, events: events?.events ?? [] }), seen: Seen[] = []
  const run = createMetroRun({
    plan, rules, tape, watch: events ?? watch(), ...worldOf(events, undefined), assist: true, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet,
    onStep(now) { if (looks && now.tick % 5 === 0) seen.push({ timeS: now.timeS, trains: traffic.at(now.timeS, now.x, run.leaves) }) },
  })
  const key = (action: 'close' | 'traction' | 'brake', fromMs: number, toMs: number, ms: number): void => { if (ms === fromMs) run.press(action, action, ms); if (ms === toMs) run.release(action, action, ms) }
  for (let ms = 0; ms < 240_000; ms += 20) {
    key('close', 25_000, 25_200, ms)
    key('traction', 34_000, 42_000, ms)
    key('brake', 100_000, 104_000, ms)
    key('traction', 130_000, 134_000, ms)
    run.frame(ms)
  }
  return { run, tape, plan, seen, traffic, watch }
}

test('问不问别的车，末状态、录带、停站都逐位不变', () => {
  for (const seed of [3, 8, 21]) {
    const a = drive(seed, true), b = drive(seed, false)
    assert.ok(a.run.now.x > (a.plan.stopsM[0] ?? 0) + 300, '车走了')
    assert.equal(a.run.hash(), b.run.hash())
    assert.equal(a.tape.write(), b.tape.write())
    assert.deepEqual(a.run.tally, b.run.tally)
  }
})

test('回看到哪一刻，别的车就在当时那个位置，逐位相同；往回拖也一样', () => {
  const { run, tape, plan, seen, traffic, watch } = drive(8, true), own = watch(), film = filmTrip({ plan, rules, sides: plan.stations.map(() => null), watch: own, tape: { text: tape.write(), hash: run.hash() }, ...worldOf(watchEvents(route, plan, { rules, lengthM: fleet.lengthM, seed: 8 }, 'peak'), undefined) })
  assert.ok(film)
  const replay = createReplayRun(film, { onPlay: quiet, onView: quiet })
  assert.ok(seen.some(({ trains }) => trains.some(({ way }) => way === 'opposite')) && seen.some(({ trains }) => trains.some(({ way }) => way === 'ahead')), '两种车都看见过')
  for (const { timeS, trains } of [...seen.filter((_, i) => i % 40 === 0)].reverse()) {
    replay.seek(timeS)
    assert.ok(Math.abs(replay.now.timeS - timeS) < 1e-6)
    assert.deepEqual(traffic.at(timeS, replay.now.x, replay.leaves), trains)
  }
})

test('自己几点离站：重新开了门就不算，没停就过去的照经过那一刻，以后的还不知道', () => {
  const notes = [{ kind: 'closing', stop: 0, timeS: 10 }, { kind: 'reopened', stop: 0, timeS: 11 }, { kind: 'closing', stop: 0, timeS: 15 }, { kind: 'closed', stop: 0, timeS: 18 }, { kind: 'passed', stop: 1, timeS: 90 }] as const
  assert.deepEqual([10.5, 11, 16, 100].map((s) => leftAt(notes, s, 1000)[0]), [1010, undefined, 1015, 1015])
  assert.deepEqual([leftAt(notes, 80, 1000)[1], leftAt(notes, 100, 1000)[1]], [undefined, 1090])
})

test('几点钟存进手册，读出来不变；没有这一项的旧记录照样能读，坏的不要', () => {
  const setup = { route: ID, service: null, from: '1/a', to: '1/b', train: 'x', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } } as const
  const trip = (own: TripRecord['setup']): TripRecord => ({ id: 'a', at: '2026-12-25T01:00Z', line: '1', setup: own, km: 1, seconds: 100, autoS: 0, isTimed: false, stops: [], points: [] })
  const read = (own: unknown): readonly TripRecord[] => parseJournal(JSON.parse(JSON.stringify({ ...EMPTY_JOURNAL, recent: [{ ...trip(setup), setup: own }] }))).recent
  assert.deepEqual(read({ ...setup, clock })[0]?.setup, { ...setup, clock })
  assert.deepEqual(read(setup)[0]?.setup, setup)
  assert.equal(read({ ...setup, clock: { startS: '7' } }).length, 0)
  assert.deepEqual([clockOf('day', null).startS, clockOf('night', null).startS], [36000, 73800])
})
