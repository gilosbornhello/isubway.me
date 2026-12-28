import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shapeOfTrain, trainsOf } from '../../src/line/metro-cabs.ts'
import { rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { drivable, driveTrip, routes, tripFrom, type Trip } from './metro-limits.shared.ts'

// 5、8 号线两个方向、每种车各全程开一遍：停车点不随车变，停车距离和手算相差不超过 1%，同样的开法逐位相同。

for (const { id, line } of drivable.filter((route) => route.line === '5' || route.line === '8')) test(`${id}：每种车全程开完，停车点一样，重开一遍逐位相同`, (t) => {
  const geometry = routes.route(id), plan = planTrip(geometry), limits = tripLimits(limitsOf(id), plan, geometry.loop)
  assert.deepEqual(trainsOf(id).map(({ fleet }) => fleet.cars), line === '8' ? [7, 6] : id.includes('minhang') ? [4] : [6])
  for (const train of trainsOf(id)) {
    const rules = rulesOf(train.fleet), start = (): Trip => tripFrom(plan, limits, train.fleet.lengthM, rules), trip = start(), { interventions, events, fastestOverKmh } = driveTrip(trip), { stops, score } = trip.watch.report()
    assert.deepEqual([interventions, events.filter(({ type }) => type === 'skipped' || type === 'doorRefused' || type === 'endBrake').length], [0, 0], train.fleet.id)
    assert.ok(fastestOverKmh <= 1e-6 && score?.isFinished, train.fleet.id)
    const errors = stops.flatMap(({ errorM }) => (errorM === null ? [] : [Math.abs(errorM)]))
    assert.equal(errors.length, plan.stations.length - 1)
    assert.ok(errors.every((errorM) => errorM <= rules.alignM), `${train.fleet.id} 最远差 ${Math.max(...errors)} m`)
    const again = start()
    driveTrip(again)
    assert.equal(again.sim.hash(), trip.sim.hash(), train.fleet.id)
    // 从推满到紧急制动停下：减速度 c + kv² 的手算距离
    const stop = start(), { rollingMs2: r, dragAtTopMs2, topSpeedMs, emergencyBrakeMs2: e } = rules, k = dragAtTopMs2 / (topSpeedMs * topSpeedMs)
    stop.step({ door: 'close' })
    for (let i = 0; i < 30_000 && stop.sim.snapshot().v < 12; i++) stop.step({ handle: stop.sim.snapshot().door.locked ? 1000 : 0 })
    const { x, v } = stop.sim.snapshot()
    assert.ok(v >= 12, train.fleet.id)
    for (let i = 0; i < 3000 && stop.sim.snapshot().v > 0; i++) stop.step({ emergency: true })
    const took = stop.sim.snapshot().x - x, hand = Math.log((e + r + k * v * v) / (e + r)) / (2 * k)
    assert.ok(Math.abs(took / hand - 1) < 0.01, `${train.fleet.id} 停车 ${took.toFixed(2)} m，手算 ${hand.toFixed(2)} m`)
    t.diagnostic(`${train.fleet.id}：${errors.length} 站，最远差 ${Math.max(...errors).toFixed(2)} m，停车 ${took.toFixed(2)} m，手算 ${hand.toFixed(2)} m，${layoutTrain(shapeOfTrain(train, line)).doors.length} 扇门`)
  }
})
