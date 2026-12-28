import assert from 'node:assert/strict'
import test from 'node:test'
import type { RealTrack, StreetTile, StreetTiles } from '../../src/line/street-tiles.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createNearRail } from '../../src/world/main-rail-near.ts'
import { metroRoom } from '../../src/world/main-rail-metro.ts'

// 开着车换一批格子，国铁的布局每帧只算一点。中途画面上一直是旧的，算完和一口气算的一模一样。

const track = (id: number, x: number, z: number): RealTrack => ({ id, usage: 'unknown', role: 'unknown', direction: 'unknown', points: [{ x, z }, { x, z: z + 500 }], power: 'overhead', bridge: false, tunnel: false, layer: 0, ends: [-1, -1] })
/** 假格子：三十股道一格，南北接着排 */
const tile = (i: number): StreetTile => ({ key: `0_${i}`, box: [0, i * 500, 500, i * 500 + 500], buildings: [], roads: [], junctions: [], spots: [], areas: [], rail: { tracks: Array.from({ length: 30 }, (_, k) => track(i * 100 + k, k * 5, i * 500)), points: [], platforms: [] } })
const TILES = Array.from({ length: 8 }, (_, i) => tile(i))
function setup() {
  let shown = TILES.slice(0, 2)
  const tiles: StreetTiles = { near: () => shown, want: async () => undefined, covers: () => true, isBare: () => false, dispose: () => undefined }
  const rail = createNearRail({ tiles, uniforms: createCityUniforms(), coverAt: () => Infinity, besideAt: undefined, metro: metroRoom([]), isShown: () => true })
  return { rail, show: (from: number, to: number) => { shown = TILES.slice(from, to) }, drawn: () => Array.from(rail.mesh.geometry.getAttribute('position')?.array ?? []) }
}
const AT = { x: 70, z: 700 }
/** 一帧帧画到不再变 */
function settle({ rail, drawn }: ReturnType<typeof setup>, isHurried: boolean): number[] {
  for (let i = 0; i < 200; i++) rail.update(AT, isHurried)
  return drawn()
}

test('开着车换格子：旧的留到新的备好，最后和一口气算完一样', () => {
  const moving = setup(), whole = setup()
  whole.show(0, 4)
  const old = settle(moving, true), wanted = settle(whole, true)
  assert.ok(old.length > 0 && wanted.length > old.length)
  moving.show(0, 4)
  const seen = new Set([moving.rail.mesh.geometry])
  for (let i = 0; i < 200; i++) { moving.rail.update(AT, false); seen.add(moving.rail.mesh.geometry) }
  assert.equal(seen.size, 2, '中途画了半成品，或者一直没换')
  assert.deepEqual(moving.drawn(), wanted)
})

test('算到一半又换了一批格子，照最后那一批画；跳到别处不留旧的', () => {
  const moving = setup(), whole = setup()
  settle(moving, true)
  moving.show(0, 3)
  moving.rail.update(AT, false)
  moving.show(1, 4)
  whole.show(1, 4)
  assert.deepEqual(settle(moving, false), settle(whole, true))
  moving.show(5, 8)
  whole.show(5, 8)
  assert.deepEqual(settle(moving, false), settle(whole, true))
})

test('开着车算到一半又到一格：手上这批先换上，不从头算；到齐以后和一口气算完一样', () => {
  const moving = setup(), whole = setup()
  settle(moving, true)
  whole.show(0, 6)
  const wanted = settle(whole, true), seen = new Set([moving.rail.mesh.geometry])
  moving.show(0, 3)
  moving.rail.update(AT, false)
  const isUnderWay = seen.has(moving.rail.mesh.geometry)
  for (let shown = 4; shown <= 6; shown++) { moving.show(0, shown); moving.rail.update(AT, false); seen.add(moving.rail.mesh.geometry) }
  for (let i = 0; i < 300; i++) { moving.rail.update(AT, false); seen.add(moving.rail.mesh.geometry) }
  assert.ok(isUnderWay, '一幅就算完了，没量到半路')
  assert.ok(seen.size >= 3, '到一格就从头算，中途一直没换上')
  assert.deepEqual(moving.drawn(), wanted)
})
