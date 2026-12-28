import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { decodeTile } from '../../src/line/street-tiles-codec.ts'
import { isField, readBelts, smoothed } from '../../tools/street-belt.ts'
import { encodeTile, type DraftRoad, type Step } from '../../tools/street-encode.ts'
import { awayFrom, boxOf, createGrid, isInRing, isSimple, type Shape } from '../../tools/street-shape.ts'
import { steps } from '../../tools/street-source.ts'

const line: Step[] = [[0, 0], [steps(480), 0]], config = { basis: '假', fromM: 9, toM: 21 }
const openTracks = createGrid<readonly [Step, Step]>(steps(200))
openTracks.add([[0, 0], [steps(480), 0]], boxOf(line))
const reach = { has: () => true } as unknown as Parameters<typeof readBelts>[0]['reach'] // 只问在不在范围里
const none = { roads: [], buildings: [], areas: [], tracks: [] }
const box = (x0: number, z0: number, x1: number, z1: number): Step[] => [[steps(x0), steps(z0)], [steps(x0), steps(z1)], [steps(x1), steps(z1)], [steps(x1), steps(z0)]]
const shape = (ring: Step[]): { shape: Shape } => ({ shape: { outer: ring, holes: [] } })
const has = (belts: ReturnType<typeof readBelts>, x: number, z: number): boolean => belts.some(({ ring }) => isInRing(ring, steps(x) + 0.1, steps(z) + 0.1))

test('沿线绿带：两边各一条，离轨道不近也不远，圈不自交', () => {
  const belts = readBelts({ openTracks, reach }, [line], config, none)
  assert.equal(belts.length, 2)
  assert.ok(belts.every(({ kind, isStrip, ring }) => kind === 'garden' && isStrip && isSimple(ring)))
  assert.deepEqual([has(belts, 200, 15), has(belts, 200, -15), has(belts, 200, 4), has(belts, 200, 30)], [true, true, false, false])
  for (const { ring } of belts) for (const [x, z] of ring) assert.ok(awayFrom(x, z, [0, 0], [steps(480), 0]) >= steps(9 - 3), '伸到轨道边上')
})

test('沿线绿带：路、楼、用地和别的股道都让开，隔一段空一段', () => {
  const road = { points: [[steps(100), steps(-60)], [steps(100), steps(60)]], class: 'secondary', widthM: 14 } as unknown as DraftRoad // 只看走向、等级和宽
  const belts = readBelts({ openTracks, reach }, [line], config, { ...none, roads: [road], buildings: [{ ring: box(200, 10, 230, 40) }], areas: [shape(box(300, -40, 340, -5))], tracks: [{ points: [[steps(260), steps(15)], [steps(290), steps(15)]], usage: 'unknown', role: 'yard', power: 'unknown', direction: 'unknown', bridge: false, tunnel: false, layer: 0, ends: [false, false] }] })
  assert.deepEqual([has(belts, 100, 15), has(belts, 108, -15), has(belts, 215, 15), has(belts, 320, -15), has(belts, 275, 15)], [false, false, false, false, false])
  assert.deepEqual([has(belts, 60, 15), has(belts, 215, -15), has(belts, 320, 15)], [true, true, true])
  const long: Step[] = [[0, 0], ...Array.from({ length: 64 }, (_, i): Step => [steps((i + 1) * 10), 0])], gaps = readBelts({ openTracks: createGrid<readonly [Step, Step]>(steps(200)), reach }, [long], config, none)
  assert.deepEqual([has(gaps, 400, 15), has(gaps, 560, 15)], [true, false])
})

test('沿线绿带：写进格子再读出来，写着是推的绿带，不说成影像', () => {
  const ring = box(10, 10, 60, 22).reverse(), bytes = encodeTile({ i: 0, j: 0, buildings: [], roads: [], junctions: [], spots: [], areas: [{ kind: 'garden', ring, outlineLevel: 'inferred' }, { kind: 'garden', ring }] })
  const own = decodeTile(inflateRawSync(bytes), 0, 0)
  for (;;) { const step = own.next(); if (step.done) { assert.deepEqual(step.value.areas.map(({ outlineLevel, outlineReason }) => [outlineLevel, outlineReason]), [['inferred', 'belt'], [undefined, undefined]]); return } }
})

test('沿线绿带：斜着走的边是直的，不留一级级的台阶', () => {
  // 每走 12 m 上一级 4 m 的台阶，宽 12 m
  const up = Array.from({ length: 20 }, (_, i): Step[] => [[steps(i * 12), steps(i * 4)], [steps(i * 12 + 12), steps(i * 4)]]).flat(), ring = [...up, ...up.map(([x, z]): Step => [x, z + steps(12)]).reverse()], own = smoothed(ring)
  assert.ok(isSimple(own) && own.length <= 8, `${ring.length} → ${own.length}`)
  // 长边顺着真的走向：每 12 m 上 4 m
  const long = own.map((a, i) => [a, own[(i + 1) % own.length] ?? a] as const).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > steps(40))
  assert.equal(long.length, 2)
  for (const [a, b] of long) assert.ok(Math.abs((b[1] - a[1]) / (b[0] - a[0]) - 1 / 3) < 0.03)
})

test('沿线绿带：大半是田的格子认得出，楼一多就不算', () => {
  const field = { kind: 'farmland' as const, ring: box(0, 0, 400, 300) }, town = { ring: box(500, 0, 900, 400) } as unknown as Parameters<typeof isField>[0]['buildings'][number] // 只看轮廓
  assert.deepEqual([isField({ areas: [field], buildings: [] }), isField({ areas: [field], buildings: [town] }), isField({ areas: [{ ...field, ring: box(0, 0, 200, 300) }], buildings: [] })], [true, false, false])
})
