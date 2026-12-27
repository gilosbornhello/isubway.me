import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareGround } from '../../src/line/city-network-load.ts'
import type { CityTrees } from '../../src/line/city-trees.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { areaM2 } from '../../src/world/building-shape.ts'
import { sightYards } from '../../src/world/city-sights-data.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom, isInRing } from '../../src/world/green-room.ts'
import { plantCity } from '../../src/world/green-species.ts'

// 有名的大广场是空的铺装，一棵树也没有；里面另外登记了绿地的，绿地照常长树。遮罩和游戏里一样，地标脚下也让开。

const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const SQUARES = [
  { name: '天安门广场', city: 'beijing', x: 16378, z: -11510, reachM: 200 },
  { name: '浅草寺前', city: 'tokyo', x: 6933, z: -1487, reachM: 120 },
  { name: '时报广场', city: 'newyork', x: -5532, z: -888, reachM: 120 },
  { name: '红场', city: 'moscow', x: 5703, z: -991, reachM: 150 },
] as const

after(() => { resetCity(null); plantCity(null) })
/** 把一座城一个点附近的几格种好 */
async function planted({ city, x, z, reachM }: { readonly city: string; readonly x: number; readonly z: number; readonly reachM: number }) {
  const at = (path: string) => new URL(`../../data/${city}/${path}`, import.meta.url), read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
  const own = (file: string): unknown => { try { return read(`${file}.json`) } catch { return undefined } } // 莫斯科没有登记地标
  resetCity({ id: city, files: { 'city-sights': own('city-sights'), 'sight-shapes': own('sight-shapes') } })
  plantCity(read<CityTrees>('city-trees.json'))
  const network = read<MetroNetwork>('network.json'), ground = bareGround(network), yards = sightYards()
  const mask = createCityMask({ ...ground.city, rivers: [], parks: [] }, { ...ground.corridor, roads: [], parks: [], water: yards }, network)
  const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  await tiles.want(x, z, 1400)
  const grown = tiles.near(x, z, reachM).map((tile) => { const [west, north, east, south] = tile.box; return { tile, ...finish(growTile(tile, finish(createRoom(tiles.near((west + east) / 2, (north + south) / 2, 760), mask)))) } })
  return { areas: grown.flatMap(({ tile }) => tile.areas), plots: grown.flatMap(({ plots }) => plots), trees: grown.flatMap(({ trees }) => trees), yards }
}
const isGreen = ({ kind }: { readonly kind: string }): boolean => ['park', 'garden', 'grass', 'wood'].includes(kind)

for (const { name, ...spot } of SQUARES) test(`${name}上没有树`, async () => {
  const { areas, trees, yards } = await planted(spot), isSquare = ({ kind, ring }: (typeof areas)[number]): boolean => kind === 'plaza' && areaM2(ring) > 1000
  // 铺面是广场的，又不在登记的绿地里；还有地标自己的铺地。纽约的人行道在资料里也是一条条小广场，路边的树照种，不数
  const isPaved = (p: Flat) => { const own = areas.filter(({ ring }) => isInRing(ring, p.x, p.z)); return own.slice(-1).some(isSquare) && !own.some(isGreen) || yards.some(({ name: use, points }) => use === '铺地' && isInRing(pathPoints(points), p.x, p.z)) }
  assert.ok(areas.some(isSquare))
  assert.deepEqual(trees.filter((tree) => Math.hypot(tree.x - spot.x, tree.z - spot.z) < spot.reachM && isPaved(tree)).map((tree) => [Math.round(tree.x), Math.round(tree.z)]), [])
})

test('纪念堂四周登记的绿地照常铺草种树，绿地外面还是空的', async () => {
  const { areas, plots, trees } = await planted({ ...SQUARES[0], reachM: 500 })
  const square = areas.filter(({ kind }) => kind === 'plaza').reduce((a, b) => (areaM2(b.ring) > areaM2(a.ring) ? b : a)), inSquare = (p: Flat): boolean => isInRing(square.ring, p.x, p.z)
  const real = new Set(areas.map(({ ring }) => ring[0])), top = (p: Flat): string | undefined => plots.filter(({ ring }) => real.has(ring[0] ?? p) && isInRing(ring, p.x, p.z)).at(-1)?.kind
  const lawns = areas.filter((area) => isGreen(area) && area.kind !== 'park' && area.ring.length === 4 && area.ring.every(inSquare)), middle = (ring: readonly Flat[]): Flat => ({ x: ring.reduce((sum, { x }) => sum + x, 0) / ring.length, z: ring.reduce((sum, { z }) => sum + z, 0) / ring.length })
  assert.ok(lawns.length > 5)
  for (const { ring } of lawns) assert.equal(top(middle(ring)), 'grass')
  const own = trees.filter(inSquare)
  assert.ok(own.length > 30, String(own.length))
  assert.deepEqual(own.filter((tree) => !['park', 'garden', 'grass', 'wood'].includes(top(tree) ?? '')).map((tree) => [Math.round(tree.x), Math.round(tree.z), top(tree)]), [])
})

test('纪念碑四角那几小块草地只铺草，不种树', async () => {
  const { areas, plots, trees } = await planted({ ...SQUARES[0], reachM: 500 }), real = new Set(areas.map(({ ring }) => ring[0]))
  const parks = areas.filter(({ kind, ring }) => kind === 'park' && areaM2(ring) > 20_000 && isInRing(ring, 16_382, -11_214)), middle = (ring: readonly Flat[]): Flat => ({ x: ring.reduce((sum, { x }) => sum + x, 0) / ring.length, z: ring.reduce((sum, { z }) => sum + z, 0) / ring.length })
  // 碑在 16372,-11445，四角的草地都在它 80 米以内
  const corners = areas.filter(({ kind, ring }) => { const at = middle(ring); return kind === 'grass' && Math.hypot(at.x - 16_372, at.z + 11_445) < 80 && !parks.some((park) => isInRing(park.ring, at.x, at.z)) })
  assert.equal(parks.length, 1)
  assert.ok(corners.length >= 6, String(corners.length))
  for (const { ring } of corners) {
    assert.ok(plots.some((plot) => real.has(plot.ring[0] ?? { x: 0, z: 0 }) && plot.ring[0] === ring[0] && plot.kind === 'grass'))
    assert.deepEqual(trees.filter((tree) => isInRing(ring, tree.x, tree.z)).map((tree) => [Math.round(tree.x), Math.round(tree.z)]), [])
  }
  assert.ok(trees.filter((tree) => parks.some(({ ring }) => isInRing(ring, tree.x, tree.z))).length > 30)
})
