import assert from 'node:assert/strict'
import { test } from 'node:test'
import { limitsIn } from '../../src/world/rail-signs.ts'

// 限速牌立在哪里：变速点上一块，环线每圈一块。

const marks = [{ m: 500, kmh: 65 }, { m: 900, kmh: 80 }]

test('只取这一段里的牌子，段尾那块留给下一段', () => {
  assert.deepEqual(limitsIn(marks, { fromM: 0, toM: 900 }), [{ m: 500, kmh: 65 }])
  assert.deepEqual(limitsIn(marks, { fromM: 900, toM: 1200 }), [{ m: 900, kmh: 80 }])
})
test('环线过了接头，牌子还在同一处', () => {
  assert.deepEqual(limitsIn(marks, { fromM: 1400, toM: 1700 }, 1000), [{ m: 1500, kmh: 65 }])
  assert.deepEqual(limitsIn(marks, { fromM: -600, toM: -400 }, 1000), [{ m: -500, kmh: 65 }])
})
