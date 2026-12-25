import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { roamBoards, roamLooks } from '../../src/app/atlas-stops.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { heights, IN, network, pointsOf, routes, sidesIn, wantedAt, yellowOf } from './metro-platforms.shared.ts'

// 全网漫游的站台：和开门侧资料、和全网驾驶画在同一侧。
const vehicle = toVehicleData(await loadVehicle(JSON.parse(readFileSync(new URL('../../data/vehicles/sh-01a06.json', import.meta.url), 'utf8'))))
const boardOf = roamBoards(network), roamed = roamingOf(network).routes

test('漫游 44 条交路每一站画的站台侧都与开门侧资料一致，从地下、地面、高架看都一样', (t) => {
  const wrong: string[] = []
  let count = 0
  for (const { id, stops } of roamed) {
    const route = routes.route(id), along = heights.along(id)
    // 与 world/atlas.ts 的 setRoute 同样地拼：漫游用原来那列 8 节示意车
    const path = createRoutePath(route, along, undefined, designStops(route, routes.route(route.info.opposite), along, roamLooks(route.info)))
    const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() })
    // lidM：盖着顶（车头前方）和揭开顶（跟车看剖面）各看一次
    for (const { station, m } of stops) for (const lidM of [IN.lidM, 1.6]) {
      exterior.update({ frontM: m, doorProgress: 0, origin: path.frame.at(m), ...IN, lidM })
      const drawn = sidesIn(yellowOf(pointsOf(exterior.way, path, m))), wanted = wantedAt(id, station)
      if (drawn !== wanted) wrong.push(`${id} ${station} 要 ${wanted} 画了 ${drawn}`)
      count++
    }
    exterior.dispose()
  }
  t.diagnostic(`${roamed.length} 条交路，${count / 2} 站次，各看两种剖面`)
  assert.deepEqual(wrong, [])
  assert.equal(roamed.length, 44)
})

test('漫游与全网驾驶每站同侧；未知的站写明「站台位置未知」，已知的照旧写「示意站台」', () => {
  for (const route of roamed) for (const { station } of route.stops) {
    const { side } = roamLooks(route).lookOf(station)
    assert.equal(side, looksFor(route, undefined).lookOf(station).side, `${route.id} ${station}`)
    assert.equal(boardOf(route, station).note, side === null ? '站台位置未知' : '示意站台', `${route.id} ${station}`)
  }
})

test('换方向后跟着变：徐家汇两个方向都在左，宝山路内圈在右、外圈在左', () => {
  const sideAt = (id: string, station: string) => roamLooks(routes.route(id).info).lookOf(station).side
  assert.deepEqual([sideAt('1-xinzhuang-to-fujin-road', '1/xujiahui'), sideAt('1-fujin-road-to-xinzhuang', '1/xujiahui')], ['left', 'left'])
  assert.deepEqual([sideAt('4-inner', '4/baoshan-road'), sideAt('4-outer', '4/baoshan-road')], ['right', 'left'])
})
