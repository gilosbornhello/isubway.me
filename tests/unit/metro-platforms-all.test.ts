import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { createExterior, createRoutePath, WAY_QUADS } from '../../src/world/exterior.ts'
import { berthAt, heights, IN, network, pointsOf, routes, sidesIn, wantedAt, yellowOf } from './metro-platforms.shared.ts'

test('全网每条交路每一站都按资料画对侧，通过不停的站也一样；最多的地方也装得下', (t) => {
  const own = new Set(network.lines.map(({ id }) => id)), wrong: string[] = []
  let count = 0, most = 0
  for (const { id, stops } of network.routes.filter(({ line }) => own.has(line))) {
    // 用驾驶时真正的站台样子，立柱、雨棚、长椅都算进面数
    const route = routes.route(id), { lookOf } = looksFor(route.info, undefined), path = createRoutePath(route, heights.along(id), berthAt(id), stops.map(({ station }) => lookOf(station)))
    const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() })
    for (const [i, { station }] of stops.entries()) {
      const m = path.stopsM[i] ?? assert.fail() // 画面照这份立站台
      exterior.update({ frontM: m, doorProgress: 0, origin: path.frame.at(m), ...IN })
      const drawn = sidesIn(yellowOf(pointsOf(exterior.way, path, m))), wanted = wantedAt(id, station)
      if (drawn !== wanted) wrong.push(`${id} ${station} 要 ${wanted} 画了 ${drawn}`)
      most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
      count++
    }
    exterior.dispose()
  }
  t.diagnostic(`${count} 站次，最多 ${most} / ${WAY_QUADS} 块`)
  assert.deepEqual(wrong, [])
  assert.equal(count, 1180)
  assert.ok(most < WAY_QUADS * 0.85, `最多 ${most}`)
})
