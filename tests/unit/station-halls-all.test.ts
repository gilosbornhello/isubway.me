import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { HALL_QUADS } from '../../src/world/exterior-halls.ts'
import { IN, network } from './metro-platforms.shared.ts'
import { exteriorAt, hallDots, quadsOf, styledPath } from './station-halls.shared.ts'

// 全网 1180 处停站逐一画出来看。要跑十来秒，单独一个文件，可以和别的测试同时跑。

test('全网每座站都画得出来，什么都不伸进列车的空间，最多的也装得下', (t) => {
  let most = 0, least = Infinity, count = 0
  const wrong: string[] = [], own = new Set(network.lines.map(({ id }) => id))
  for (const { id, stops } of network.routes.filter(({ line }) => own.has(line))) {
    const path = styledPath(id), exterior = exteriorAt(path, id), half = shapeOf(fleetOf(id)).widthM / 2
    for (const [i, { station }] of stops.entries()) {
      const m = path.stopsM[i] ?? assert.fail() // 画面照这份立站台
      exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress: 0, ...IN })
      const quads = Math.max(...quadsOf(exterior)), nearby = hallDots(exterior, path, m, -40, 10)
      count++
      most = Math.max(most, quads)
      least = Math.min(least, nearby.length)
      // 车身、门扇和一点余量
      if (nearby.some(({ lateral, height }) => Math.abs(lateral) < half + 0.1 && height > 0.05 && height < 3.95)) wrong.push(`${id} ${station}`)
    }
    exterior.dispose()
  }
  t.diagnostic(`最多 ${most} / ${HALL_QUADS} 块，车头附近最少 ${least} 点`)
  assert.equal(count, 1180)
  assert.deepEqual(wrong, [])
  assert.ok(most < HALL_QUADS * 0.9 && least > 40)
})
