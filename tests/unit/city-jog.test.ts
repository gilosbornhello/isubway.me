import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pair } from '../../src/line/shanghai-geo.ts'
import { withoutJogs } from '../../tools/city-network.ts'

// 单位是厘米。直线上横着错开 1.3 m 的一处小台阶
const JOG: readonly Pair[] = [[0, 0], [4000, 0], [4000, 130], [34000, 130], [40000, 400]]

test('不到 2 m 的小台阶拉直，折点个数和两头不变', () => {
  const path = withoutJogs(JOG, new Set([0, 4]))
  assert.equal(path.length, JOG.length)
  assert.deepEqual([path[0], path[3], path[4]], [JOG[0], JOG[3], JOG[4]])
  path.forEach(([x, y], i) => { assert.ok(Math.hypot(x - (JOG[i]?.[0] ?? NaN), y - (JOG[i]?.[1] ?? NaN)) <= 200) })
  assert.ok((path[1]?.[1] ?? NaN) < 20 && (path[2]?.[1] ?? NaN) < 20)
})

test('停靠点不动；真拐弯、大台阶都不动', () => {
  assert.deepEqual(withoutJogs(JOG, new Set([2])), JOG)
  const corner: Pair[] = [[0, 0], [4000, 0], [4000, 4000], [8000, 4000]], bend: Pair[] = [[0, 0], [4000, 0], [4100, 50], [8000, 2100]]
  assert.deepEqual(withoutJogs(corner, new Set()), corner)
  assert.deepEqual(withoutJogs(bend, new Set()), bend)
})
