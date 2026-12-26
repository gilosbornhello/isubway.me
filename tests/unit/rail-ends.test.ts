import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { isTrough, slotFrameOf } from '../../src/world/exterior-path.ts'
import { endsGeometry, railEnds } from '../../src/world/rail-ends.ts'
import { network } from './metro-platforms.shared.ts'
import { styledPath } from './station-layout.shared.ts'
import { readRise } from '../../tools/city-rise.ts'

// 高架轨道的尽头照线路资料收；剖口的中线抹圆以后，仍罩得住隧道。

test('尽头都在高架上，不和同一条线别的轨道接着；沈杜公路边上有 8 号线的两处', () => {
  const ends = railEnds(network, createTrackHeights(network, readRise('shanghai')))
  assert.ok(ends.length > 10 && ends.length < 40, `${ends.length} 处`)
  assert.ok(ends.every(({ y }) => y > 6))
  const start = styledPath('pujiang-shendu-highway-to-huizhen-road').frame.at(0)
  assert.equal(ends.filter(({ line, x, z }) => line === '8' && Math.hypot(x - start.x, z - start.z) < 300).length, 2)
  const geometry = endsGeometry(ends.slice(0, 1)), position = geometry.getAttribute('position'), first = ends[0] ?? assert.fail()
  geometry.computeBoundingBox()
  assert.ok(Math.abs(geometry.boundingBox?.min.y ?? NaN) < 1e-3, '墩子没落地')
  for (let i = 0; i < position.count; i++) assert.ok(Math.hypot(position.getX(i) - first.x, position.getZ(i) - first.z) < 6)
})

test('剖口的中线：转角摊开，离隧道不超过 1.7 m；引道和车站照线路本身', () => {
  const path = styledPath('9-shanghai-songjiang-railway-station-to-caolu'), slot = slotFrameOf(path), last = (path.stopsM.at(-1) ?? 0) - 10
  let sharp = 0, eased = 0
  for (let m = 200; m < last; m += 6) {
    const a = path.frame.at(m), b = slot.at(m), offM = Math.hypot(a.x - b.x, a.z - b.z)
    assert.ok(offM <= 1.7 + 1e-6, `${m} 处偏了 ${offM}`)
    if (isTrough(path, m) || path.stopsM.some((stopM) => m > stopM - 100 && m < stopM)) assert.equal(offM, 0)
    const turn = (frame: typeof slot) => { const by = frame.at(m + 6).heading - frame.at(m).heading; return Math.abs(by - 2 * Math.PI * Math.round(by / (2 * Math.PI))) }
    if (a.y < path.groundY - 9) { sharp = Math.max(sharp, turn(path.frame)); eased = Math.max(eased, turn(slot)) }
  }
  assert.ok(eased < sharp, `最大转角 ${sharp} → ${eased}`)
})
