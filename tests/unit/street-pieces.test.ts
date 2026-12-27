import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Step } from '../../tools/street-encode.ts'
import { inset, piecesOf, type Part } from '../../tools/street-pieces.ts'
import { areaOf, boxOf } from '../../tools/street-shape.ts'
import { metres, steps } from '../../tools/street-source.ts'

const box = (x: number, z: number, wide: number, deep: number): Step[] => [[x, z], [x + wide, z], [x + wide, z + deep], [x, z + deep]].map(([a = 0, b = 0]): Step => [steps(a), steps(b)])
const part = (ring: Step[], heightM: number, tags: Record<string, string> = {}): Part => ({ ring, heightM, tags })
const m2 = (ring: readonly Step[]): number => Math.round(metres(metres(Math.abs(areaOf(ring)))))

test('分段画楼：商场上面的塔楼照自己那么高，商场不跟着拔高', () => {
  const pieces = piecesOf(box(0, 0, 100, 100), [part(box(0, 0, 100, 100), 24), part(box(10, 10, 30, 30), 180, { min_height: '24' })])
  assert.deepEqual(pieces?.map(({ heightM }) => heightM), [24, 180])
  assert.deepEqual(pieces.map(({ ring }) => m2(ring)), [10_000, 29 * 29])
})

test('分段画楼：只画了塔楼的，剩下的外框当裙房，高度不写，也不许推得比塔楼高', () => {
  const pieces = piecesOf(box(0, 0, 100, 100), [part(box(10, 10, 30, 30), 90)])
  assert.deepEqual(pieces?.map(({ heightM, mostM }) => [heightM, mostM]), [[null, 24], [90, undefined]])
  assert.equal(piecesOf(box(0, 0, 100, 100), [part(box(10, 10, 30, 30), 9)])?.[0]?.mostM, 9)
})

test('分段画楼：底下没有东西托着的不从地面拉起来，小机房不算，一段占满就不分', () => {
  const whole = box(0, 0, 100, 100)
  assert.deepEqual(piecesOf(whole, [part(box(0, 0, 45, 100), 60), part(box(55, 0, 45, 100), 60), part(box(45, 40, 10, 20), 50, { min_height: '40' })])?.map(({ heightM }) => heightM), [60, 60])
  assert.equal(piecesOf(whole, [part(box(10, 10, 5, 5), 90)]), null)
  assert.equal(piecesOf(whole, [part(box(0, 0, 100, 95), 90)]), null)
  assert.equal(piecesOf(whole, []), null)
  assert.equal(piecesOf(whole, [part(box(0, 0, 40, 40), 7)], 16.6), null, '整栋写得更高，最高的那段没画')
})

test('分段画楼：几段套在一起不重复算占地', () => {
  const pieces = piecesOf(box(0, 0, 100, 100), [part(box(0, 0, 60, 60), 60), part(box(5, 5, 50, 50), 80), part(box(10, 10, 40, 40), 100)])
  assert.deepEqual(pieces?.map(({ heightM }) => heightM), [null, 100, 80, 60])
})

test('往里收：四边各收这么多，收不成就照旧', () => {
  const ring = box(0, 0, 20, 10), own = boxOf(inset(ring, steps(0.5)))
  assert.deepEqual([own.x0, own.z0, own.x1, own.z1].map(metres), [0.5, 0.5, 19.5, 9.5])
  assert.deepEqual(inset([...ring].reverse(), steps(0.5)).length, 4)
  const thin = box(0, 0, 20, 1)
  assert.equal(inset(thin, steps(0.5)), thin)
})
