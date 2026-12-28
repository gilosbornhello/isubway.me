import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tubeHalfM } from '../../src/world/exterior-way.ts'
import { INNER_RADIUS_M } from '../../src/world/materials.ts'

// 墙上给隧道挖的洞要和管片的边贴着：洞比管片大一点，就从缝里看见洞外的草和天。

/** 管片的角：正顶上起，每 20 度一个 */
const corners = Array.from({ length: 5 }, (_, i) => { const a = i * Math.PI / 9; return [INNER_RADIUS_M * Math.sin(a), INNER_RADIUS_M * Math.cos(a)] as const })
test('洞的每条边都和管片的边重合，最外面那条竖边以外没有洞', () => {
  corners.slice(1).forEach(([x, y], i) => {
    const [fromX = 0, fromY = 0] = corners[i] ?? []
    for (const share of [0, 0.25, 0.5, 0.75, 1]) for (const side of [-1, 1]) {
      const at = fromX + (x - fromX) * share, high = fromY + (y - fromY) * share
      assert.ok(Math.abs(tubeHalfM(side * at) - high) < 1e-6, `${at} ${tubeHalfM(side * at)} ${high}`)
    }
  })
  assert.equal(tubeHalfM(INNER_RADIUS_M), 0)
})
