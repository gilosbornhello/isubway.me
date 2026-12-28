import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { isTrough, troughSidesM, withMate } from '../../src/world/exterior-path.ts'
import { deckMaterial } from '../../src/world/street-deck.ts'
import { readRise } from '../../tools/city-rise.ts'

// 从驾驶室看槽口和洞口：道砟到一道横梁为止；引道里看得见的对向洞口，里面有管片。只对上海，别的城市由 other-cities-look 锁住。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork // 仓库里，格式由数据检查查
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
afterEach(() => resetCity())
function pathOf(id: string): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite)
  return withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id))
}
/** 坐在车里，m 处的断面上画了哪些点：离中线多远、离轨面多高 */
function pointsAt(id: string, path: ExteriorPath, frontM: number, m: number): (readonly [number, number])[] {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), origin = path.frame.at(frontM), own = path.frame.at(m), out: (readonly [number, number])[] = []
  exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true, isCab: true })
  const { geometry } = exterior.way, position = geometry.getAttribute('position'), index = geometry.index ?? assert.fail('没有次序')
  for (let i = 0; i < geometry.drawRange.count; i++) {
    const k = index.getX(i), dx = position.getX(k) + origin.x - own.x, dz = position.getZ(k) + origin.z - own.z, s = Math.sin(own.heading), c = Math.cos(own.heading)
    if (Math.abs(dx * s - dz * c) < 0.05) out.push([dx * c + dz * s, position.getY(k) + origin.y - own.y])
  }
  exterior.dispose()
  return out
}

test('全网每个槽口都有一道横梁挡住道砟，从左墙到右墙', (t) => {
  let count = 0
  for (const { id, lengthM } of network.routes) {
    if (id.startsWith('maglev')) continue // 磁浮没有轮轨配车，也没有铺道砟的路基
    const path = pathOf(id)
    for (let m = 12; m < lengthM - 12; m += 6) {
      if (isTrough(path, m - 1) || !isTrough(path, m + 1) || path.groundY - path.frame.at(m - 1).y > 1.2) continue
      const [leftM, rightM] = troughSidesM(path, m + 1), sill = pointsAt(id, path, m - 8, m).filter(([, h]) => Math.abs(h + 0.19) < 0.02).map(([x]) => x)
      count++
      assert.ok(Math.min(...sill) < -leftM && Math.max(...sill) > rightM, `${id} ${m}`)
    }
  }
  t.diagnostic(`${count} 处`)
  assert.equal(count, 31)
})
test('4 号线虹桥路往宜山路，15 米外的对向洞口里看得见管片', () => {
  const path = pathOf('4-outer'), by = path.mate?.offsetAt(31920) ?? 0, inside = pointsAt('4-outer', path, 31880, 31920)
  assert.ok(by < -14)
  assert.ok(inside.filter(([x, h]) => Math.abs(Math.hypot(x - by, h - 1.8) - 2.75) < 0.3).length > 8, `${inside.length}`)
})
test('桥底不画接缝，护栏照画；别的城市照旧', () => {
  assert.match(deckMaterial(createCityUniforms()).fragmentShader, /\* fine \* step\(1\.5, kind\)/)
  resetCity({ id: 'newyork', files: {} })
  assert.doesNotMatch(deckMaterial(createCityUniforms()).fragmentShader, /step\(1\.5, kind\)/)
})
