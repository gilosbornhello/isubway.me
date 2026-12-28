import assert from 'node:assert/strict'
import { test } from 'node:test'
import { servicesOf } from '../../src/line/metro-fleet.ts'
import { drivable, routes } from './metro-limits.shared.ts'
import { rideTimed } from './metro-timed.shared.ts'

// 上海每条线、两个方向、每一段，雨天按时刻表自动开一遍。晴天在 metro-timed-clear.test.ts，分开放可以同时跑。

test('雨天自动开：每一段到站差不到 5 秒，不冲过、不过站、不超速、不触发制动，停准误差不到 1 厘米，制动不超过湿轨的黏着', () => {
  let legs = 0
  for (const { id } of drivable) for (const service of [undefined, ...servicesOf(id)]) {
    const trip = rideTimed(routes, id, { weather: 'rain', ...(service && { service }) }), name = `${id} ${service?.id ?? ''}`
    assert.deepEqual([trip.run.now.finished, trip.wrongs], [true, 0], name)
    assert.ok(trip.overKmh <= 0, `${name} 超速 ${trip.overKmh}`)
    assert.ok(trip.grip < 1, `${name} 用了黏着的 ${trip.grip}`)
    for (const { to, gapS, errorM } of trip.legs) { legs++; assert.ok(Math.abs(gapS) < 5 && errorM < 0.01, `${name} 到 ${to} 差 ${gapS.toFixed(2)} 秒、${errorM.toFixed(3)} 米`) }
  }
  assert.equal(legs, 1290)
})
