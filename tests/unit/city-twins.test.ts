// 地图上两个节点画在同一处：零长度的一段没有朝向，留着会凭空多出折角。并成一个点，节点号都还认得。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pair } from '../../src/line/shanghai-geo.ts'
import { mergeTwins } from '../../tools/city-network.ts'

test('重合的点并成一个，各节点仍指着原来的位置', () => {
  const line: Pair[] = [[0, 0], [1000, 0], [1000, 0], [1000, 0], [2000, 500], [2000, 500]]
  const { path, indexOf } = mergeTwins(line)
  assert.deepEqual(path, [[0, 0], [1000, 0], [2000, 500]])
  assert.deepEqual(indexOf, [0, 1, 1, 1, 2, 2])
  line.forEach((point, i) => { assert.deepEqual(path[indexOf[i] ?? -1], point) })
})

test('差一厘米也不并，折回同一处不算重合', () => {
  const line: Pair[] = [[0, 0], [1, 0], [1000, 0], [0, 0]]
  assert.deepEqual(mergeTwins(line), { path: line, indexOf: [0, 1, 2, 3] })
})
