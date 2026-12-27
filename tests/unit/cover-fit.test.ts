import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coverShare } from '../../src/world/cover-fit.ts'
import { openSection } from '../../src/world/city.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createLineMap } from '../../src/world/street-deck.ts'

const TRAIN = [{ x: 70, z: 0 }, { x: -94, z: 0 }, { x: -200, z: 0 }] as const, across = (x: number, y = 6) => [{ x, y, z: -150 }, { x, y, z: 150 }], along = (fromX: number, y = 6) => [{ x: fromX, y, z: 2 }, { x: 400, y, z: 2 }]

test('车外近景照旧切桥；拉高看街区，横跨的桥是完整的', () => {
  for (const line of [across(-60), along(-400)]) for (const awayM of [0, 14, 70, 110]) assert.equal(coverShare(TRAIN, createLineMap([line]), 5, awayM), 1)
  for (const awayM of [180, 220, 1000]) {
    assert.equal(coverShare(TRAIN, createLineMap([across(-60)]), 5, awayM), 0)
    assert.equal(coverShare(TRAIN, createLineMap([across(-60), across(-90), across(20)]), 5, awayM), 0, '三座并排也不切')
  }
})
test('顺着列车一路盖住的高架照旧切开，低过列车的不算', () => {
  assert.equal(coverShare(TRAIN, createLineMap([along(-400)]), 5, 220), 1)
  assert.equal(coverShare(TRAIN, createLineMap([along(-400, 4)]), 5, 220), 0)
})
test('镜头拉远、列车开到高架底下，切口都是渐渐变的', () => {
  const map = createLineMap([across(-60)]), byAway = Array.from({ length: 121 }, (_, i) => coverShare(TRAIN, map, 5, 90 + i))
  byAway.forEach((v, i) => { const last = byAway[i - 1] ?? v; assert.ok(v <= last && last - v < 0.03) })
  const byRun = Array.from({ length: 300 }, (_, i) => coverShare(TRAIN, createLineMap([along(200 - i * 2)]), 5, 220))
  assert.deepEqual([byRun[0], byRun.at(-1)], [0, 1])
  byRun.forEach((v, i) => { const last = byRun[i - 1] ?? 0; assert.ok(v >= last && v - last < 0.13) })
})
test('桥面合上以后，地标的屋顶照旧剖开', () => {
  const uniforms = createCityUniforms()
  TRAIN.forEach(({ x, z }, i) => uniforms.cover.value[i]?.set(x, z))
  uniforms.coverM.value.set(5, -1)
  openSection(uniforms, 140, 1)
  assert.ok(uniforms.sightM.value.y > 0)
  uniforms.coverM.value.set(5, 0)
  openSection(uniforms, 140, 1)
  assert.equal(uniforms.sightM.value.y, 0)
})
