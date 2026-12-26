import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import type { AutoLevel } from '../../src/core/metro-auto.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { limitAt, type SpeedLimit } from '../../src/core/metro-atc.ts'
import type { MetroEvent, MetroRules } from '../../src/core/metro.ts'
import { AUTO_PLAY, autoLevelOf, trainsOf } from '../../src/line/metro-cabs.ts'
import { sidesOf, type DoorSide } from '../../src/line/metro-doors.ts'
import { METRO_RULES, planTrip, type TripPlan } from '../../src/line/metro-drive.ts'
import { rulesOf, servicesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 自动运行守推定限速。和页面上一样接：自动司机先给指令，超速防护最后把关，再送进仿真。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = new Set(network.lines.map(({ id }) => id)), routes = createShanghaiRoutes(network), drivable = network.routes.filter(({ line }) => lineIds.has(line))

interface Given { readonly plan: TripPlan; readonly rules: MetroRules; readonly limits: readonly SpeedLimit[]; readonly lengthM: number; readonly level: AutoLevel; readonly sides?: readonly (DoorSide | null)[] }
function start({ plan, rules, limits, lengthM, level, sides }: Given) {
  const quiet = () => undefined, events: MetroEvent[] = [], seen = { mostOverKmh: -Infinity, topKmh: 0, isGuarded: false }
  const pilot = createAutoPilot({ level, rules, play: AUTO_PLAY, stops: plan.stations.length, limits, lengthM }), watch = createLimitWatch({ mode: 'limits', plan, limits, lengthM, rules })
  const run = createMetroRun({
    plan, rules, pilot, watch, assist: false, ...(sides && { sides }), onEvent: (event) => events.push(event), onPause: quiet, onView: quiet, onAssist: quiet,
    onStep(now) {
      const kmh = now.v * 3.6
      seen.mostOverKmh = Math.max(seen.mostOverKmh, kmh - limitAt(limits, now.x, lengthM))
      seen.topKmh = Math.max(seen.topKmh, kmh)
      seen.isGuarded ||= watch.sight(now).intervention !== 'none'
    },
  })
  let ms = 0
  run.frame(0)
  return {
    run, pilot, watch, events, seen, get ms() { return ms },
    to(end: number) { while (ms < end && !run.now.finished) { ms += 100; run.frame(ms); if (pilot.ask(run.now)) pilot.confirm(ms + 1) } },
  }
}

test('44 条交路自动开完全程：不超推定限速，不触发防护，仍停得准；含可换的车和快慢车', (t) => {
  let trips = 0
  for (const { id, line } of drivable) for (const { fleet } of trainsOf(id)) for (const service of servicesOf(id).length ? servicesOf(id) : [null]) {
    const route = routes.route(id), plan = planTrip(route, undefined, undefined, service?.stops), name = `${id} ${fleet.id} ${service?.id ?? ''}`
    const { run, events, seen, to } = start({ plan, rules: rulesOf(fleet), limits: tripLimits(limitsOf(id), plan, route.loop), lengthM: fleet.lengthM, level: autoLevelOf(line), sides: sidesOf(id, plan.stations, service?.id) })
    to(4 * 3600_000)
    assert.ok(run.now.finished, `${name} 没开完`)
    assert.ok(seen.mostOverKmh <= 0, `${name} 超了 ${seen.mostOverKmh}`)
    assert.ok(!seen.isGuarded, `${name} 触发了防护`)
    assert.deepEqual([run.tally.served, run.tally.skipped.length], [plan.stations.length - 1, 0], name)
    const worstM = Math.max(...events.map((event) => (event.type === 'arrived' ? Math.abs(event.errorM) : 0)))
    assert.ok(worstM <= 0.5, `${name} 差 ${worstM}`)
    assert.ok(events.every(({ type }) => type !== 'doorRefused' && type !== 'endBrake'), name)
    t.diagnostic(`${name}：${Math.round(run.now.timeS / 60)} 分，最快 ${seen.topKmh.toFixed(0)}，离限速最近 ${(-seen.mostOverKmh).toFixed(1)} km/h，误差 ${worstM.toFixed(2)} m`)
    trips++
  }
  assert.ok(new Set(drivable.map(({ id }) => id)).size === 44 && trips >= 44)
})

const SHORT: Given = { plan: { stations: ['a', 'b', 'c'], stopsM: [0, 2500, 5000], passes: [] }, rules: METRO_RULES, limits: [{ fromM: -200, toM: 1000, kmh: 80 }, { fromM: 1000, toM: 5200, kmh: 45 }], lengthM: 140, level: 'GoA4' }

test('接手后仍有防护；防护刹过再交还，系统不用等手柄回零，接着开到底', () => {
  const ride = start(SHORT), { run, pilot, watch } = ride
  ride.to(20_000)
  pilot.toggle(ride.ms + 1)
  run.press('traction', 'key', ride.ms + 5)
  let isBraked = false
  for (let i = 0; i < 1200 && !isBraked; i++) { ride.to(ride.ms + 100); isBraked = watch.sight(run.now).intervention !== 'none' }
  assert.ok(isBraked && !pilot.isOn)
  run.release('traction', 'key', ride.ms + 1)
  for (let i = 0; i < 600 && watch.sight(run.now).intervention !== 'none'; i++) ride.to(ride.ms + 100)
  assert.ok(run.handle > 0 && watch.sight(run.now).needHandleNeutral, '手柄还推着，人得先回零')
  pilot.toggle(ride.ms + 1)
  ride.to(ride.ms + 200)
  assert.deepEqual([pilot.isOn, watch.sight(run.now).needHandleNeutral], [true, false])
  ride.to(ride.ms + 600_000)
  assert.ok(run.now.finished)
  assert.deepEqual([run.tally.served, run.tally.skipped.length], [2, 0])
})

test('重开区间、重开全程：自动司机和限速看守一起退回，从头再开结果一样', () => {
  const ride = start(SHORT), { run, pilot, watch } = ride
  ride.to(30_000)
  pilot.toggle(ride.ms + 1)
  ride.to(ride.ms + 1000)
  run.restartSection()
  assert.deepEqual([run.now.v, watch.sight(run.now).intervention, pilot.driven(run.now).manualS], [0, 'none', 0])
  run.restartTrip()
  assert.deepEqual([run.now.tick, watch.report().samples.length <= 1], [0, true])
  pilot.toggle(ride.ms + 1)
  ride.to(ride.ms + 600_000)
  const plain = start(SHORT)
  plain.to(600_000)
  assert.ok(run.now.finished && plain.run.now.finished)
  assert.ok(ride.seen.mostOverKmh <= 0 && !ride.seen.isGuarded)
  assert.equal(watch.report().stops.length, plain.watch.report().stops.length)
})
