import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Section, TrackFrame, Vec3 } from '../../src/world/frame.ts'
import { createMate, STACKED } from '../../src/world/rail-mate.ts'
import { verdictOf } from '../../tools/city-door-tracks.ts'

// 开门侧和对向轨道的对照。

test('对照：放不下站台、背对着岛开、对向在不该在的一边，靠左走的反过来', () => {
  assert.equal(verdictOf('left', { offM: -3.4, leastM: 3.2 }, false), 'no-room')
  assert.equal(verdictOf('left', { offM: -12, leastM: 11 }, false), 'fits')
  assert.equal(verdictOf('right', { offM: -13, leastM: 12 }, false), 'back-to-island')
  assert.equal(verdictOf('right', { offM: -4, leastM: 4 }, false), 'fits')
  assert.equal(verdictOf('left', { offM: 26, leastM: 26 }, false), 'odd-hand')
  assert.equal(verdictOf('left', { offM: 4, leastM: 4 }, true), 'fits')
  assert.equal(verdictOf(null, { offM: -13, leastM: 12 }, false), 'fits')
  assert.equal(verdictOf('right', { offM: -0.1, leastM: 0 }, false), 'fits') // 上下叠着，分不出左右
  assert.ok(STACKED.nearM > 0.5)
})

test('洞里两股钢轨压在一起的一段不画对向轨道，露天的照旧画', () => {
  const LONG_M = 2000, straight = (heading: number, xAt: (m: number) => number, zAt: (m: number) => number, y: number): TrackFrame => ({
    fromM: 0, toM: LONG_M,
    at(m): Section { const x = xAt(m), z = zAt(m), place = (lateral: number, height: number): Vec3 => [x + Math.cos(heading) * lateral, y + height, z + Math.sin(heading) * lateral]; return { x, y, z, heading, cant: 0, slope: 0, place, placeOnTrack: place } },
  })
  const mateAt = (y: number, awayM: number) => createMate({ frame: straight(0, () => 0, (m) => -m, y), groundY: 0, stopsM: [] }, straight(Math.PI, () => -awayM, (m) => m - LONG_M, y), {
    lengthM: LONG_M, oppositeM: LONG_M, pairs: [], reach: { behindM: 140, aheadM: 14 }, nearM: 1.65, platformsOf: () => ({ sides: [-1], isIsland: true }),
  }).offsetAt(1000)
  assert.equal(mateAt(-14, 0.2), null)
  assert.equal(mateAt(-14, STACKED.nearM - 0.1), null)
  assert.ok(Math.abs((mateAt(-14, 5) ?? 0) + 5) < 0.01)
  // 露天照旧画，在同一边，让到 3.4 m 以上
  const openM = mateAt(9, 1) ?? 0
  assert.ok(openM <= -3.4 && openM > -3.6, `${openM}`)
})
