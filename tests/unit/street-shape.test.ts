import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DraftRoad, Step } from '../../tools/street-encode.ts'
import { fitWidths, heightTag, lengthInside } from '../../tools/street-buildings.ts'
import { areaOf, centreOf, clip, gapOf, isInRing, isSimple, sidesOf, slimLine, split, tidyRing, withoutHoles, type Ring } from '../../tools/street-shape.ts'
import { nameOf } from '../../tools/street-source.ts'
import { areaKind } from '../../tools/street-areas.ts'

const box = (x0: number, z0: number, x1: number, z1: number): Ring => [[x0, z0], [x0, z1], [x1, z1], [x1, z0]]
const total = (rings: readonly Ring[]) => rings.reduce((sum, ring) => sum + Math.abs(areaOf(ring)), 0)

test('环：上北右东看逆时针为正，中心和边长', () => {
  assert.equal(areaOf(box(0, 0, 10, 20)), 200)
  assert.equal(areaOf(box(0, 0, 10, 20).reverse()), -200)
  assert.deepEqual(centreOf(box(100, 200, 110, 220)), [105, 210])
  const [short, long] = sidesOf([[0, 0], [30, 40], [22, 46], [-8, 6]])
  assert.ok(Math.abs(short - 10) < 0.01 && Math.abs(long - 50) < 0.01, '斜着的楼也量得准')
})

test('环：查得出自交、碰到自己、折返', () => {
  assert.equal(isSimple(box(0, 0, 10, 10)), true)
  assert.equal(isSimple([[0, 0], [10, 10], [10, 0], [0, 10]]), false, '领结')
  assert.equal(isSimple([[0, 0], [0, 10], [5, 0], [10, 10], [10, 0]]), false, '顶点碰到边')
  assert.equal(isSimple([[0, 0], [0, 10], [0, 4], [10, 4]]), false, '折返')
  assert.equal(isSimple([[0, 0], [10, 0]]), false)
})

test('环：化简去掉重复点和直线上的点，方向统一，转角不动', () => {
  assert.deepEqual(new Set(tidyRing([[0, 0], [5, 0], [5, 0], [10, 0], [10, 20], [5, 21], [0, 20]], 2).map(String)), new Set(['0,0', '10,0', '10,20', '0,20']))
  assert.ok(areaOf(tidyRing(box(0, 0, 40, 40).reverse(), 1)) > 0)
  assert.deepEqual(tidyRing([[0, 0], [10, 0], [20, 0]], 1), [])
})

test('切开：面积不变，凹的切成几块，切穿的洞并进外圈', () => {
  const cup: Ring = [[0, 0], [0, 100], [30, 100], [30, 20], [70, 20], [70, 100], [100, 100], [100, 0]], [low, high] = split({ outer: cup, holes: [] }, 1, 60)
  assert.deepEqual([low.length, high.length], [1, 2])
  assert.ok([...low, ...high].every(({ outer }) => isSimple(tidyRing(outer, 0))))
  assert.ok(Math.abs(total([...low, ...high].map(({ outer }) => outer)) - Math.abs(areaOf(cup))) < 2)
  const pieces = withoutHoles({ outer: box(0, 0, 100, 100), holes: [box(20, 20, 40, 40), box(60, 60, 80, 90)] }).map((ring) => tidyRing(ring, 0))
  assert.ok(pieces.length >= 2 && pieces.every(isSimple))
  assert.ok(Math.abs(total(pieces) - (10_000 - 400 - 600)) < 60, `${total(pieces)}`)
  assert.equal(pieces.some((ring) => isInRing(ring, 30, 30) || isInRing(ring, 70, 75)), false, '洞里还是空的')
  assert.deepEqual(clip({ outer: box(0, 0, 10, 10), holes: [] }, { d: (p) => p[0] - 50.5, t: (_, z) => z }), [])
})

test('线：化简留下指定的点，距离和穿过的长度', () => {
  const line: Step[] = [[0, 0], [10, 1], [20, 0], [30, 0], [40, 40]]
  assert.deepEqual(slimLine(line, 2), [[0, 0], [30, 0], [40, 40]])
  assert.deepEqual(slimLine(line, 2, (i) => i === 2), [[0, 0], [20, 0], [30, 0], [40, 40]])
  assert.deepEqual(slimLine([[0, 0], [10, 10], [11, 40], [11, 40]], 1), [[0, 0], [10, 10], [11, 40]], '末尾两点重合，末点还在')
  assert.equal(gapOf([0, 0], [10, 0], [5, 3], [5, 20]), 3)
  assert.equal(gapOf([0, 0], [10, 0], [5, -3], [5, 20]), 0)
  assert.equal(lengthInside(box(0, 0, 40, 40), [-40, 20], [80, 20]), 10, '40 步是 10 米')
})

test('路宽：伸进楼的收窄，最多收到六成；地下的不动', () => {
  const road = (over: Partial<DraftRoad>): DraftRoad => ({ points: [[0, 0], [400, 0]], class: 'residential', lanes: 2, lanesLevel: 'inferred', widthM: 10, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [null, null], ...over })
  const near = road({}), deep = road({}), under = road({ tunnel: true })
  fitWidths([near], [{ ring: box(100, 18, 140, 60) }])
  fitWidths([deep, under], [{ ring: box(100, 4, 140, 60) }])
  assert.deepEqual([near.widthM, deep.widthM, under.widthM], [8, 6, 10])
})

test('标签：高度、名字、用地', () => {
  assert.deepEqual([heightTag({ height: '12.5 m' }), heightTag({ 'building:levels': '10' }), heightTag({ height: '很高' }), heightTag({ height: '9999' })], [12.5, 32.6, null, null])
  assert.deepEqual([nameOf({ name: '赤峰路' }), nameOf({ name: 'x https://a.example' }), nameOf({ name: '联系13800000000' }), nameOf({})], ['赤峰路', undefined, undefined, undefined])
  assert.deepEqual([areaKind({ natural: 'water' }), areaKind({ landuse: 'residential' }), areaKind({ amenity: 'parking', parking: 'underground' }), areaKind({ building: 'yes', landuse: 'grass' })], ['water', 'residential', null, null])
})
