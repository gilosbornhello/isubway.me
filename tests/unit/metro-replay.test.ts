import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { rulesOf } from '../../src/line/metro-fleet.ts'
import { trainOf } from '../../src/line/metro-cabs.ts'
import { gripOf } from '../../src/line/metro-weather.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { sectionsIn, wayThrough } from '../../src/app/handbook-sections.ts'
import { networkSections } from '../../src/app/journal.ts'
import { watchEvents, worldOf } from '../../src/app/metro-events-world.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { createReplayRun, filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'

// G1：回看走的是同一趟；手册的区间和线网对得上，点哪段都有车能开。

const plan = { stations: ['a', 'b'], stopsM: [200, 700], passes: [] }, limits = [{ fromM: 0, toM: 2000, kmh: 60 }]
const watch = () => createLimitWatch({ mode: 'limits', plan, limits, lengthM: 140, rules: METRO_RULES })
/** 关门，全牵引，等超速防护和人一起管，最后随便停下 */
function drive() {
  const tape = createMetroTape(), run = createMetroRun({ plan, rules: METRO_RULES, sides: ['left', 'right'], watch: watch(), tape, assist: true, onEvent: () => undefined, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  run.press('close', 'k', 0)
  for (let ms = 0; ms < 60_000; ms += 20) {
    if (ms === 100) run.release('close', 'k', ms)
    if (ms === 6000) run.press('traction', 'k', ms)
    if (ms === 12_000) run.release('traction', 'k', ms)
    if (ms === 30_000) run.press('brake', 'k', ms)
    run.frame(ms)
  }
  return { run, tape }
}

test('录像走完和当时停在同一处；拖到哪一刻就是哪一刻；改一个字就不认', () => {
  const { run, tape } = drive(), text = tape.write()
  assert.ok(run.now.x > 300, '车走了')
  const film = filmTrip({ plan, rules: METRO_RULES, sides: ['left', 'right'], watch: watch(), tape: { text, hash: run.hash() } })
  assert.ok(film)
  assert.equal(film.run.now.x, run.now.x)
  const replay = createReplayRun(film, { onPlay: () => undefined, onView: () => undefined })
  replay.play(false)
  replay.seek(15)
  assert.ok(Math.abs(replay.now.timeS - 15) < 0.11)
  assert.equal(replay.visits.length, 1, '还没到第二站')
  const { x } = replay.motion()
  replay.seek(replay.lengthS)
  replay.seek(15)
  assert.equal(replay.motion().x, x)
  replay.play(true)
  replay.setRate(4)
  replay.frame(1000)
  replay.frame(1100)
  assert.ok(Math.abs(replay.timeS - 15.4) < 1e-9)
  assert.equal(filmTrip({ plan, rules: METRO_RULES, sides: ['left', 'right'], watch: watch(), tape: { text, hash: 'x' } }), null)
  assert.equal(filmTrip({ plan, rules: METRO_RULES, sides: ['left', 'right'], watch: watch(), tape: { text: '?', hash: run.hash() } }), null)
})

test('雨天、路上有事的一趟也能照种子重走；换一颗种子就对不上', () => {
  const network = JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork, route = createShanghaiRoutes(network).route('3-north-jiangyang-road-to-shanghai-south-railway-station')
  const { fleet } = trainOf(route.id, null), rules = rulesOf(fleet), stations = route.info.stops.map(({ station }) => station), trip = planTrip(route, stations[0] ?? '', stations[4] ?? ''), grip = gripOf('rain', route, trip, fleet), sides = trip.stations.map(() => 'left' as const)
  assert.ok(grip, '3 号线有露天段')
  const seen = (seed: number) => watchEvents(route, trip, { rules, lengthM: fleet.lengthM, seed }, 'peak') ?? assert.fail('没有事')
  const tape = createMetroTape(), own = seen(5), run = createMetroRun({ plan: trip, rules, sides, watch: own, tape, ...worldOf(own, grip), assist: true, onEvent: () => undefined, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  for (let ms = 0; ms < 400_000; ms += 20) {
    if (ms % 5000 === 0) run.press('close', 'k', ms)
    if (ms % 5000 === 100) run.release('close', 'k', ms)
    if (ms % 40_000 === 6000) run.press('traction', 'k', ms)
    if (ms % 40_000 === 14_000) run.release('traction', 'k', ms)
    run.frame(ms)
  }
  assert.ok(run.now.x > (trip.stopsM[0] ?? 0) + 300, '车走了')
  const film = (seed: number, isWet = true) => { const again = seen(seed); return filmTrip({ plan: trip, rules, sides, watch: again, ...worldOf(again, isWet ? grip : undefined), tape: { text: tape.write(), hash: run.hash() } }) }
  assert.equal(film(5)?.run.now.x, run.now.x)
  assert.deepEqual(own.events, seen(5).events)
  assert.notDeepEqual(own.events, seen(6).events)
  assert.equal(film(5, false), null, '不下雨就走不到同一处')
})

test('手册的区间数和线网一致，每段两个方向都有交路能开', () => {
  const network = JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork, lines = network.lines.map(({ id }) => id), routes = network.routes.filter(({ line }) => lines.includes(line))
  const sections = sectionsIn(routes, createShanghaiRoutes(network)), known = networkSections(routes, lines)
  assert.equal(sections.length, [...known.values()].reduce((sum, own) => sum + own.length, 0))
  assert.ok(sections.every(({ path }) => path.length > 1))
  const stuck = sections.flatMap(({ a, b }) => [[a, b], [b, a]]).filter(([a = '', b = '']) => !wayThrough(routes, a, b))
  assert.deepEqual(stuck, [])
  console.log(`全网 ${sections.length} 段`)
})
