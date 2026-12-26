import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityUniforms, PALETTE, rgb } from '../../src/world/city-material.ts'
import { applyDaylight, daylightOf } from '../../src/world/green-daylight.ts'

const DAY = { horizon: rgb(PALETTE.horizon), zenith: rgb(PALETTE.sky) }, sum = (c: readonly number[]) => c.reduce((a, b) => a + b, 0)

test('白天晴天一项也不变', () => {
  assert.deepEqual(daylightOf(0, 0, DAY), { daylight: [1, 1, 1], sunlight: 1, shadeK: 1, ...DAY })
  const fresh = createCityUniforms(), used = createCityUniforms()
  applyDaylight(used, DAY)
  for (const name of ['daylight', 'sunlight', 'shadeK', 'horizon', 'zenith'] as const) assert.deepEqual(used[name].value, fresh[name].value)
})
test('越晚越暗，天边比头顶亮；阴天影子变淡', () => {
  const at = [0, 0.25, 0.5, 0.75, 1].map((n) => daylightOf(n, 0, DAY))
  at.forEach((own, i) => {
    assert.ok(sum(own.horizon) > sum(own.zenith))
    const before = at[i - 1]
    if (before) assert.ok(sum(own.daylight) < sum(before.daylight) && sum(own.zenith) < sum(before.zenith) && own.shadeK < before.shadeK)
  })
  const cloudy = daylightOf(0, 1, DAY)
  assert.ok(cloudy.shadeK < 0.3 && cloudy.shadeK > 0 && cloudy.sunlight < 0.3)
  assert.deepEqual(daylightOf(3, -1, DAY), daylightOf(1, 0, DAY))
})
