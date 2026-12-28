import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flowAt } from '../../src/core/metro-traffic.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { besideRoute, planTraffic } from '../../src/line/metro-traffic.ts'
import { mateHalts, withMate } from '../../src/world/exterior-path.ts'
import { heights, network, routes } from './metro-platforms.shared.ts'
import { hallsIn } from '../../src/world/station-hall.ts'
import { styledPath } from './station-halls.shared.ts'

// 对向的车停在画出来的站台上，不停到站台外面去。

const pathOf = (id: string) => { const route = routes.route(id), back = routes.route(route.info.opposite); return withMate(styledPath(id), route, back, heights.along(back.id)) }

test('全网：对向的车整列停在画出来的站台里；轨道不在旁边的站照旧；各站的次序不乱', (t) => {
  const own = new Set(network.lines.map(({ id }) => id)), wrong: string[] = []
  let inside = 0, kept = 0
  for (const { id, stops } of network.routes.filter(({ line }) => own.has(line))) {
    const path = pathOf(id), route = routes.route(id), back = routes.route(route.info.opposite), halts = mateHalts(path, route, back), lengthM = shapeOf(fleetOf(back.id)).lengthM
    // 站台取画面立出来的那一座，不从停车点推
    const drawn = path.stopsM.map((own) => hallsIn(path, { fromM: own - 1, toM: own + 1 }).find(({ stopM }) => stopM === own))
    assert.equal(halts.length, back.info.stops.length)
    halts.forEach((m, i) => { if (i > 0 && m - (halts[i - 1] ?? 0) < 300) wrong.push(`${id} 第 ${i} 站离前一站只有 ${m - (halts[i - 1] ?? 0)}`) })
    back.info.stops.forEach(({ station, m }, i) => {
      const here = drawn[stops.findIndex((stop) => stop.station === station)], halt = halts[i] ?? m, front = here && path.mate?.ownOf(halt, here.stopM)
      if (!here || front === null || front === undefined || path.mate?.thereOf(here.fromM + here.toM - here.stopM) == null) { kept++; if (halt !== m) wrong.push(`${id} ${station} 不该挪`); return }
      inside++
      if (front < here.fromM - 0.5 || front + lengthM > here.toM + 0.5) wrong.push(`${id} ${station} ${(front - here.stopM).toFixed(0)}`)
    })
  }
  t.diagnostic(`${inside} 处停进站台，${kept} 处照旧`)
  assert.deepEqual(wrong, [])
  assert.ok(inside > kept * 4)
})

test('车流照新的停车点停，开着门的车都在站台里；3、4 号线共用的一段挪得一样多；不给就和原来一样', () => {
  for (const id of ['1-xinzhuang-to-fujin-road', '3-north-jiangyang-road-to-shanghai-south-railway-station']) {
    const route = routes.route(id), back = routes.route(route.info.opposite), halts = mateHalts(pathOf(id), route, back), beside = besideRoute(routes, route)
    const plan = (own?: readonly number[]) => planTraffic({ routes, route, plan: { stations: route.info.stops.map(({ station }) => station) }, clockS: 36000, departS: 36030, seed: 5, halts: own })
    const [flow, other] = plan(halts).flows, [usual] = plan().flows
    assert.deepEqual(flow?.options.run.stopsM, halts)
    assert.deepEqual(usual?.options.run.stopsM, back.info.stops.map(({ m }) => m))
    assert.ok(flow)
    let opened = 0
    for (let s = 0; s < 900; s += 5) for (const { x, door, stop } of flowAt(flow.options, 36000 + s)) if (door > 0) { opened++; assert.equal(x, halts[stop]) }
    assert.ok(opened > 20)
    if (!beside || !other) continue
    const name = (station: string) => station.slice(station.indexOf('/')), shifts = new Map(back.info.stops.map(({ station, m }, i) => [name(station), (halts[i] ?? m) - m]))
    let shared = 0
    beside.info.stops.forEach(({ station, m }, i) => { const by = shifts.get(name(station)); if (by !== undefined) { shared++; assert.ok(Math.abs((other.options.run.stopsM[i] ?? 0) - m - by) < 1e-6, station) } })
    assert.equal(shared, 10, '共用的 9 座，加上同名、各有各的站台的宜山路')
  }
})
