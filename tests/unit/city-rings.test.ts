import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loopOf } from '../../tools/city-network.ts'

test('俄文写的内圈外圈、顺时针逆时针认得出；看不出的报错，不瞎猜', () => {
  const ring = { roundtrip: 'yes' }
  assert.deepEqual(['Кольцевая линия (внутреннее кольцо)', 'Кольцо (по часовой)', '地铁 2 号线内环'].map((name) => loopOf(ring, name)), ['inner', 'inner', 'inner'])
  assert.deepEqual(['Кольцевая линия (внешнее кольцо)', 'Кольцо (против часовой)', '地铁 2 号线外环'].map((name) => loopOf(ring, name)), ['outer', 'outer', 'outer'])
  assert.equal(loopOf({}, 'Кольцевая линия (внутреннее кольцо)'), null)
  assert.throws(() => loopOf(ring, 'Кольцевая линия'), /看不出是内环还是外环/)
})
