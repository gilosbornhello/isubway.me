import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { berthOf, isByPlatform, isTrough, troughSidesM, withMate } from '../../src/world/exterior-path.ts'
import { createRoutePath, slotAlong } from '../../src/world/exterior.ts'
import { readRise } from '../../tools/city-rise.ts'

// 敞口的坡道贯穿整座站台：挡墙让到站台外面，离开站台再收回来。上海没有这样的站，借纽约 J 线的一座，只读资料。
after(() => resetCity())
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/newyork/${name}.json`, import.meta.url), 'utf8'))
/** 站台边的挡墙、区间的挡墙离中线多远，和 exterior-path.ts 的 TROUGH 分开写，那边改了这里要报 */
const STATION_WALL_M = 5.75, WALL_M = 2.75

test('坡道上的站台：两侧挡墙都在 5.75 m 以外，路面跟着让开；离开站台收回到 2.75 m', (t) => {
  resetCity({ id: 'newyork', files: Object.fromEntries(['metro-doors', 'metro-fleets', 'metro-forms'].map((name) => [name, read(name)])) })
  // 数据包已由 data:check 校验
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('newyork'))
  const id = 'j-jamaica-center-york-college-to-broad-st', route = routes.route(id), other = routes.route(route.info.opposite), berth = berthOf(shapeOf(fleetOf(id))), stopM = route.stop('j/delancey-st-essex-st').m
  const alone = createRoutePath(route, heights.along(id), berth), mated = withMate(alone, route, other, heights.along(other.id))
  let inside = 0, before = 0, past = 0
  for (let m = stopM - berth.behindM - 60; m < stopM + berth.aheadM + 150; m += 6) {
    if (!isTrough(alone, m)) continue
    const own = troughSidesM(alone, m), [leftM, rightM] = troughSidesM(mated, m), halfM = slotAlong(alone, m, m + 0.1, 0, 2)[0]?.halfM ?? assert.fail(), at = `离停车点 ${Math.round(m - stopM)} m`
    if (isByPlatform(alone, m)) {
      inside++
      assert.ok(Math.min(...own, leftM, rightM) >= STATION_WALL_M, `${at} 挡墙 ${own.join('、')}，带对向 ${leftM}、${rightM}`)
      assert.ok(halfM >= STATION_WALL_M, `${at} 路面只让开 ${halfM}`)
    } else {
      if (m < stopM) before++
      else past++
      assert.deepEqual(own, [WALL_M, WALL_M], at)
      // 对向在左边，同在一条引道里，那一侧让到它外面；右边照样收回来
      assert.equal(rightM, WALL_M, at)
      assert.ok(leftM - WALL_M >= -(mated.mate?.offsetAt(m) ?? 0) - 1e-6 && halfM < WALL_M + 0.5, `${at} ${leftM} ${halfM}`)
    }
  }
  // 站台长 166 m，6 m 一格，整座都在坡道上
  assert.ok(inside >= Math.floor((berth.behindM + berth.aheadM) / 6), `站台边只有 ${inside} 格`)
  assert.ok(before > 0 && past > 0, `站台外 ${before}、${past} 格`)
  t.diagnostic(`站台边 ${inside} 格，站台外前 ${before} 格、后 ${past} 格`)
})
