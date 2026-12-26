import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rides } from '../../src/line/metro-rides.ts'
import { serviceOf, servicesOf } from '../../src/line/metro-fleet.ts'
import { drivable, driveTrip, tripOf } from './metro-limits.shared.ts'

const RIDES = rides()

test('每条交路照提示「按限速开」开完：一站不少，不触发防护，守限速满分', (t) => {
  assert.ok(drivable.length >= 44)
  for (const { id } of drivable) {
    const trip = tripOf(id), { interventions, fastestOverKmh, events, seconds } = driveTrip(trip), { score, stops, samples } = trip.watch.report()
    assert.equal(interventions, 0, `${id} 触发了防护`)
    assert.ok(fastestOverKmh <= 1e-6, `${id} 超了 ${fastestOverKmh}`)
    assert.equal(events.filter(({ type }) => type === 'skipped' || type === 'doorRefused' || type === 'endBrake').length, 0, id)
    assert.equal(stops.filter(({ errorM }) => errorM !== null).length, trip.plan.stations.length - 1, id)
    assert.ok(samples.length > 100 && score?.isFinished, id)
    t.diagnostic(`${id}：${stops.length} 站 ${Math.round(seconds / 60)} 分，${score?.total} 分 ${JSON.stringify(score?.items)}`)
    assert.deepEqual([score?.items.speed, score?.items.doors], [25, 10], id)
    // 司机只看提示、每 0.2 秒动一次手，停得不算最柔
    assert.ok((score?.total ?? 0) >= 80, `${id} ${score?.total} 分`)
  }
})

test('10 号线常态交路，16 号线大站车、直达车，19 条短程开着辅助进站，按限速开都照常能用', () => {
  const partial = drivable.flatMap(({ id: route, stops: all }) => servicesOf(route).filter(({ stops }) => stops.length < all.length).map((service) => ({ route, ...service })))
  assert.deepEqual([...new Set(partial.map(({ route, id }) => `${route.split('-')[0]} ${id}`))].sort(), ['10 turnback', '16 direct', '16 express'])
  for (const { route, id, stops } of partial) {
    const [from, to] = [stops[0], stops.at(-1)], trip = tripOf(route, { only: stops, ...(from && { from }), ...(to && { to }) }), { interventions } = driveTrip(trip)
    assert.equal(interventions, 0, `${route} ${id}`)
    assert.equal(trip.watch.report().stops.length, stops.length)
  }
  for (const { route, from, to, service } of RIDES) {
    const only = service ? serviceOf(route, service)?.stops : undefined, trip = tripOf(route, { from, to, ...(only && { only }) }), { interventions, events } = driveTrip(trip, true)
    assert.equal(interventions, 0, route)
    assert.ok(events.filter((event) => event.type === 'arrived').every((event) => event.type === 'arrived' && Math.abs(event.errorM) <= 0.5), route)
  }
})
