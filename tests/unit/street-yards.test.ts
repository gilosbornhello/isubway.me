import assert from 'node:assert/strict'
import test from 'node:test'
import type { OsmWay } from '../../tools/street-pbf.ts'
import { yardLines } from '../../tools/street-yards.ts'

// 点号就是坐标：1234 是 x = 12、z = 34。
const YARD = { railway: 'subway', service: 'yard' }
const way = (id: number, refs: readonly number[], tags: OsmWay['tags'] = YARD): OsmWay => ({ id, refs, tags })
const lines = (ways: readonly OsmWay[], seenX = 99) => yardLines(
  { ways, at: (ref) => ({ lat: ref % 100, lon: Math.floor(ref / 100) }) }, ({ lat, lon }) => [lon, lat],
  { touches: (points) => points.some(([x]) => x <= 10) }, { has: (x) => x <= seenX },
).map(([a, b]) => [a[0], b[0]])

test('停车场的股道：挨着沿线一带的顺着相接的收到头，不相接的不收', () => {
  const near = way(1, [500, 1200]), next = way(2, [1200, 3000]), last = way(3, [5000, 3000])
  assert.deepEqual(lines([last, next, near, way(4, [6000, 7000])]), [[50, 30], [12, 30], [5, 12]])
})
test('停车场的股道：看不见的那么远就停；正线和地下的不跟', () => {
  assert.deepEqual(lines([way(1, [500, 1200]), way(2, [1200, 3000, 5000])], 40), [[5, 12], [12, 30]])
  assert.deepEqual(lines([way(1, [500, 1200]), way(2, [1200, 3000], { railway: 'subway' }), way(3, [1200, 4000], { ...YARD, tunnel: 'yes' })]), [[5, 12]])
})
test('走导向梁的小车没有钢轨，它的股道不收；写了 1500 伏或没写电压的照收', () => {
  const light = { railway: 'light_rail', service: 'yard' }
  assert.deepEqual(lines([way(1, [500, 1200], { ...light, voltage: '375' }), way(2, [600, 1300], { ...light, voltage: '1500' }), way(3, [700, 1400], light)]), [[6, 13], [7, 14]])
})
