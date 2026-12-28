import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, rulesOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { gripOf } from '../../src/line/metro-weather.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { berthOf } from '../../src/world/exterior.ts'

// 北京 S1 线的车也叫磁浮，但没有阻力表和导轨梁的资料。上海磁浮加开以后，它的画法和开法要跟从前一样。
afterEach(() => resetCity())

test('北京 S1 不套上海磁浮的画法、动力和雨天规则', () => {
  const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/beijing/${name}.json`, import.meta.url), 'utf8'))
  resetCity({ id: 'beijing', files: { 'metro-fleets': read('metro-fleets'), 'metro-cabs': read('metro-cabs') } })
  const route = (read('network') as ShanghaiNetwork).routes.find(({ line }) => line === 's1') ?? assert.fail('没有 S1')
  const fleet = fleetOf(route.id), shape = shapeOf(fleet)
  assert.equal(fleet.type, 'maglev')
  assert.deepEqual([fleet.glide, rulesOf(fleet).glide, shape.isBeam, berthOf(shape).isBeam], [undefined, undefined, undefined, undefined])
  const wet = gripOf('rain', { structures: [{ fromM: 0, toM: 1000, structure: 'elevated' }], lengthM: 1000, loop: null } as unknown as Parameters<typeof gripOf>[1], { stopsM: [0, 900] }, fleet)
  assert.ok(wet)
})
