import assert from 'node:assert/strict'
import { test } from 'node:test'
import { besideOf, stretchesOf, usedOf } from '../../tools/city-opposite.ts'

// 世界坐标 x 向东、z 向南：往北开时，西边（x 小）在左
const at = (x: number, z: number) => ({ x, z })

test('对向在行车方向的哪一边', () => {
  assert.equal(besideOf(at(0, 0), at(0, -2), at(-4, 0), at(-4, 2), 4), 'left')
  assert.equal(besideOf(at(0, 0), at(0, -2), at(4, 0), at(4, 2), 4), 'right')
  assert.equal(besideOf(at(0, 0), at(0, -2), at(0.1, 0), at(0.1, 2), 0.1), 'same')
})
test('上下叠着、离得远、不是反着走的都不判', () => {
  assert.equal(besideOf(at(0, 0), at(0, -2), at(1, 0), at(1, 2), 1), null)
  assert.equal(besideOf(at(0, 0), at(0, -2), at(60, 0), at(60, 2), 60), null)
  assert.equal(besideOf(at(0, 0), at(0, -2), at(4, 0), at(4, -2), 4), null)
})
test('小断口连上，短的不报', () => {
  const cells = [...Array<'right'>(10).fill('right'), null, null, ...Array<'right'>(10).fill('right'), ...Array<'left'>(20).fill('left'), 'right' as const]
  assert.deepEqual(stretchesOf(cells, 'right'), [{ kind: 'right', fromM: 0, toM: 220 }])
})
test('轨道接头断开多少照实量出来', () => {
  const network = { tracks: [{ way: 1, layerTag: '-2', points: [0, 0, 10_000, 0] }, { way: 2, points: [10_560, 0, 10_000, 0] }] }
  const [first, second] = usedOf(network, { tracks: [0, 1], lengthM: 205.6 })
  assert.equal(first?.layer, '-2')
  assert.ok(Math.abs((second?.gapM ?? 0) - 5.6) < 1e-9)
  assert.ok(Math.abs((second?.toM ?? 0) - 205.6) < 1e-9)
})
