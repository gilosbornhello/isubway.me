import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directionsOf, mphOf, spansOf } from '../../tools/city-map-caps.ts'

// 线网编号和地图对不上的城市，地图限速按位置套。这里核对三步小算法，套出来的结果在 newyork-network.test.ts。
const way = (...refs: number[]) => ({ refs, tags: {} })

test('只认写明 mph 的；分方向的按行车方向取；没带单位的分不清，不用', () => {
  assert.equal(mphOf({ maxspeed: '35 mph' }, true), 35)
  for (const maxspeed of ['45', '35 km/h', 'signals', '0 mph', '']) assert.equal(mphOf({ maxspeed }, true), null, maxspeed)
  const both = { maxspeed: '40 mph', 'maxspeed:forward': '45 mph', 'maxspeed:backward': '20 mph' }
  assert.deepEqual([mphOf(both, true), mphOf(both, false)], [45, 20])
  assert.equal(mphOf({ maxspeed: '45 mph', 'maxspeed:freight': '30 mph' }, true), 45)
})

test('轨道顺着画还是倒着画，看它和前后哪一头相接；接不上又没写单向的不猜', () => {
  assert.deepEqual(directionsOf([way(1, 2, 3), way(5, 4, 3), way(5, 6)]), [true, false, true])
  assert.deepEqual(directionsOf([way(1, 2), way(8, 9)]), [null, null])
  assert.deepEqual(directionsOf([{ refs: [1, 2], tags: { oneway: 'yes' } }]), [true])
})

test('一格一格的合成段：小断口连上，太短的不要，数不同就分开', () => {
  const cells = (...parts: [number | null, number][]) => parts.flatMap(([mph, n]) => Array<number | null>(n).fill(mph))
  assert.deepEqual([...spansOf(cells([35, 10], [null, 4], [35, 10]))], [[35, [[0, 120]]]])
  assert.deepEqual([...spansOf(cells([35, 10], [null, 20], [35, 10]))], [[35, [[0, 50], [150, 200]]]])
  assert.deepEqual([...spansOf(cells([35, 10], [10, 2], [20, 10]))], [[35, [[0, 50]]], [20, [[60, 110]]]])
})
