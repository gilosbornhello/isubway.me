import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { decodeTile, STEP_M, TILE_FORMAT, TILE_FORMAT_COARSE, TILE_FORMAT_COARSE_RAIL } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { coarsen, coarseRing } from '../../tools/street-coarse.ts'
import { encodeTile, type DraftBuilding, type DraftTile, type Step } from '../../tools/street-encode.ts'
import { boxOf, createGrid } from '../../tools/street-shape.ts'

const box = (x: number, z: number, wide = 41, deep = 37): Step[] => [[x, z], [x, z + deep], [x + wide, z + deep], [x + wide, z]]
const house = (ring: Step[], name?: string): DraftBuilding => ({ ring, heightM: 9.25, heightLevel: 'public', use: 'house', useLevel: 'inferred', name })
/** 一条南北向的露天轨道，在 x = 0 */
function track() { const grid = createGrid<readonly [Step, Step]>(400), a: Step = [0, 0], b: Step = [0, 4000]; grid.add([a, b], boxOf([a, b])); return grid }
const KEEP = 400
function read(bytes: Uint8Array): StreetTile {
  const steps = decodeTile(inflateRawSync(bytes), 0, 0)
  for (;;) { const own = steps.next(); if (own.done) return own.value }
}
const tileOf = (buildings: DraftBuilding[]): DraftTile => ({ i: 0, j: 0, buildings, junctions: [], spots: [], areas: [], roads: [{ points: [[13, 7], [913, 7]], class: 'residential', lanes: 1, lanesLevel: 'inferred', widthM: 9, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [null, null] }] })

test('粗格子：只改离露天轨道 100 米以外的，连成一片的一起不改', () => {
  const near = house(box(101, 11)), joined = house(box(143, 11)), chained = house(box(185, 11, 401)), far = house(box(701, 11)), loose = house(box(701, 111))
  const all = [far, near, chained, loose, joined], before = all.map(({ ring }) => ring)
  assert.equal(coarsen(all, track(), KEEP), 2)
  assert.deepEqual(all.map(({ isCoarse }) => isCoarse ?? false), [true, false, false, true, false])
  assert.deepEqual([near.ring, joined.ring, chained.ring], [before[1], before[4], before[2]])
  for (const own of [far, loose]) assert.ok(own.ring.flat().every((n) => n % 2 === 0))
})

test('粗格子：连着的墙改完仍连着；一改就不成形的，整片照旧', () => {
  const a = house(box(1001, 11)), b = house(box(1042, 11)), sliver = house(box(1501, 11, 1, 1)), beside = house(box(1502, 11))
  assert.equal(coarseRing(box(1500, 12, 1, 0)), null)
  coarsen([a, b, sliver, beside], track(), KEEP)
  assert.equal(Math.max(...a.ring.map(([x]) => x)), Math.min(...b.ring.map(([x]) => x)))
  assert.equal(sliver.isCoarse, beside.isCoarse, '连着的用同一种')
})

test('粗格子：收粗后会新压上车行道或人行道的照旧，连着的一起；本来就压着的不管', () => {
  const road = (z: number, widthM: number) => ({ points: [[600, z], [1400, z]] as Step[], widthM, class: 'residential' as const, tunnel: false, bridge: false })
  // 楼的南墙在 48，收粗不动；北墙在 11，收成 12。路在北边，车行道边恰好到 11
  const beside = () => [house(box(1001, 11)), house(box(1042, 11)), house(box(1201, 311))]
  const free = beside(); assert.equal(coarsen(free, track(), KEEP, [road(-60, 5)]), 3)
  const south = beside(); assert.equal(coarsen(south, track(), KEEP, [road(48 + 20, 9.9)], () => 0), 3)
  const wide = house([[1001, 13], [1001, 53], [1041, 53], [1041, 13]]), next = house([[1041, 13], [1041, 53], [1081, 53], [1081, 13]])
  // 南墙 53 收成 54，车行道边在 53.5
  assert.equal(coarsen([wide, next], track(), KEEP, [road(93.5, 20)]), 0)
  assert.equal(coarsen([house(wide.ring), house(next.ring)], track(), KEEP, [road(103.5, 20)]), 2)
  assert.equal(coarsen([house(wide.ring), house(next.ring)], track(), KEEP, [road(103.5, 20)], () => 2.5), 0)
  assert.equal(coarsen([house(wide.ring)], track(), KEEP, [road(60, 20)]), 1, '本来就压着')
})

test('粗格子：写进去的读出来一样，路还在原处；没有粗楼的格子还是原来的写法', () => {
  const buildings = [house(box(101, 11), '近处'), house(box(1001, 11), '远处'), house([[2001, 11], [2001, 51], [2031, 71], [2061, 51], [2061, 11]])]
  const plain = encodeTile(tileOf(buildings))
  assert.equal(inflateRawSync(plain)[0], TILE_FORMAT)
  coarsen(buildings, track(), KEEP)
  const bytes = encodeTile(tileOf(buildings)), tile = read(bytes), old = read(plain)
  assert.equal(inflateRawSync(bytes)[0], TILE_FORMAT_COARSE)
  assert.equal(inflateRawSync(encodeTile({ ...tileOf(buildings), rail: { tracks: [], points: [], platforms: [] } }))[0], TILE_FORMAT_COARSE_RAIL)
  assert.deepEqual(tile.buildings.map(({ ring }) => ring), buildings.map(({ ring }) => ring.map(([x, z]) => ({ x: x * STEP_M, z: z * STEP_M }))))
  assert.deepEqual(tile.buildings.map(({ name, heightM }) => [name, heightM]), old.buildings.map(({ name, heightM }) => [name, heightM]))
  assert.deepEqual(tile.roads, old.roads)
  old.buildings.forEach(({ ring }, i) => ring.forEach((p, k) => { const now = tile.buildings[i]?.ring[k]; assert.ok(now && Math.abs(now.x - p.x) <= STEP_M && Math.abs(now.z - p.z) <= STEP_M) }))
})

test('粗格子：粗细混着时每栋楼的编号不变，楼的样子才不变', () => {
  // 头一点收粗后会换到另一小格，次序仍按原来的
  const buildings = Array.from({ length: 40 }, (_, k) => house(box(k % 3 === 0 ? 31 + k * 7 : 1007 + k * 61, 15 + k * 87), `楼${k}`))
  const old = read(encodeTile(tileOf(buildings)))
  const count = coarsen(buildings, track(), KEEP)
  assert.ok(count > 10 && count < 40)
  const now = read(encodeTile(tileOf(buildings)))
  assert.deepEqual(now.buildings.map(({ id, name }) => [id, name]), old.buildings.map(({ id, name }) => [id, name]))
  const ringOf = new Map(buildings.map(({ name, ring }) => [name, ring.map(([x, z]) => ({ x: x * STEP_M, z: z * STEP_M }))]))
  for (const { name, ring } of now.buildings) assert.deepEqual(ring, ringOf.get(name))
})
