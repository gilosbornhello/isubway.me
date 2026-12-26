import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createCityMask, isNearSegment } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { ATLAS_PX, GRAIN_PX, leafPixels } from '../../src/world/green-leaves.ts'
import { impostorPixels, SHEET } from '../../src/world/green-impostor.ts'
import { plotGeometry } from '../../src/world/green-ground.ts'
import { MOST_PIECES } from '../../src/world/green-layer.ts'
import { sparse } from '../../src/world/greenery.ts'
import { growTile, isAtShop, shopsOf, type Grown } from '../../src/world/green-real.ts'
import { createRoom, isInRing, type Room } from '../../src/world/green-room.ts'
import { buildPieces, PIECE_QUADS, TABLE_WIDTH, treeQuads } from '../../src/world/green-shapes.ts'
import { FORMS, SHAPES, SPECIES, tintsOf } from '../../src/world/green-species.ts'

// 树、地块和小件：八种树各三个体形，预算不超；真实地块里长出来的树不进楼、不上路、不下水、离轨道远远的。

const at = (path: string) => new URL(`../../data/shanghai/${path}`, import.meta.url)
const read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
const city = read<ShanghaiCity>('city.json'), corridor = read<ShanghaiCorridor>('corridor.json'), network = read<ShanghaiNetwork>('network.json')
const mask = createCityMask({ ...city, rivers: [], parks: [], expressways: city.expressways.filter(({ structure }) => structure !== 'underground') }, { ...corridor, roads: [], parks: [], water: [] }, network)
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })

test('八种树，每种三个体形都不一样，有干有枝有叶', () => {
  assert.equal(SPECIES.length, 8)
  assert.equal(FORMS, SPECIES.length * SHAPES)
  const seen = new Set<string>()
  for (const species of SPECIES) for (let shape = 0; shape < SHAPES; shape++) {
    const near = treeQuads(species, shape, true), mid = treeQuads(species, shape, false)
    assert.ok(near.length > mid.length * 3, `${species} 近看 ${near.length} 片，中看 ${mid.length} 片`)
    seen.add(JSON.stringify(near))
  }
  assert.equal(seen.size, FORMS)
})

test('夏天和十二月的颜色不同，常绿的香樟和广玉兰冬天还满着', () => {
  const [summer, winter] = [tintsOf('summer'), tintsOf('winter')], full = (tints: number[], i: number) => tints[i * 8 + 3] ?? 0
  assert.notDeepEqual(summer, winter)
  for (const [i, name] of SPECIES.entries()) { assert.equal(full(summer, i), 1); if (name === 'camphor' || name === 'magnolia') assert.ok(full(winter, i) > 0.9); else assert.ok(full(winter, i) < 0.8, name) }
})

test('贴图和三角形不超预算', () => {
  const leaves = finish(leafPixels()), made = finish(buildPieces()), sheet = finish(impostorPixels(made.trees, leaves, 0.8))
  assert.equal(sheet.length, SHEET.width * SHEET.height * 4)
  // 多级缩小图多占三分之一；数表是半精度，不缩小
  const bytes = (ATLAS_PX ** 2 * 2 + SHEET.width * SHEET.height * 4 + GRAIN_PX ** 2 * 4) * 4 / 3 + TABLE_WIDTH * made.rows * 8
  assert.ok(bytes < 8 * 2 ** 20, `${(bytes / 2 ** 20).toFixed(1)} MB`)
  assert.ok(MOST_PIECES * PIECE_QUADS * 2 <= 40_000, `${MOST_PIECES * PIECE_QUADS * 2} 个三角形`)
})

const TILES = [['江川路过江', -1900, 22700], ['虹口', 3300, -8100], ['徐家汇', -430, 660]] as const
async function grown(x: number, z: number): Promise<{ readonly tile: StreetTile; readonly room: Room; readonly own: Grown }[]> {
  await tiles.want(x, z, 1400)
  return tiles.near(x, z, 100).map((tile) => { const [west, north, east, south] = tile.box, room = finish(createRoom(tiles.near((west + east) / 2, (north + south) / 2, 760), mask)); return { tile, room, own: finish(growTile(tile, room)) } })
}
for (const [name, x, z] of TILES) test(`${name}：树不进楼、不上路、不下水、离轨道和站台远，小件不压楼`, async (t) => {
  const all = await grown(x, z)
  assert.ok(all.length > 0, '这里应该有真实街道数据')
  for (const { tile, room, own: { trees, things, plots } } of all) {
    // 车行道：不含人行道，也不算桥和隧道
    const lanes = tile.roads.filter(({ bridge, tunnel }) => !bridge && !tunnel).flatMap(({ points, widthM }) => points.slice(1).map((b, i) => ({ a: points[i] ?? b, b, halfM: widthM / 2 })))
    t.diagnostic(`${trees.length} 棵树，${things.length} 样小件，${plots.length} 块地`)
    const pitches = tile.areas.filter(({ kind }) => kind === 'pitch')
    for (const { x: u, z: v } of trees) {
      assert.ok(!pitches.some(({ ring }) => isInRing(ring, u, v)), `树在球场里 ${u}, ${v}`)
      assert.ok(!room.isInHouse(u, v, 1), `树在楼里 ${u}, ${v}`)
      assert.ok(!room.isInWater(u, v), `树在水里 ${u}, ${v}`)
      assert.ok(!lanes.some(({ a, b, halfM }) => isNearSegment(u, v, a.x, a.z, b.x, b.z, halfM)), `树在车道上 ${u}, ${v}`)
      assert.ok(room.isClear(u, v, 2.5), `树在轨道上 ${u}, ${v}`)
    }
    for (const { kind, x: u, z: v } of things) if (kind !== 'ivy' && kind !== 'bridge') assert.ok(!room.isInHouse(u, v, 0), `${kind} 在楼里 ${u}, ${v}`)
    const geometry = plotGeometry(plots), points = geometry.getAttribute('position'), index = geometry.index?.array ?? []
    assert.ok(index.every((i) => i < points.count))
  }
})

test('铁路用地里没有树、花坛和长椅，边上有围墙或防护栏', async () => {
  let yardCount = 0, barrierCount = 0
  for (const [x, z] of [[2780, -5173], [-12258, 1133]] as const) for (const { tile, own: { trees, things } } of await grown(x, z)) {
    const yards = tile.areas.filter(({ kind }) => kind === 'railway'), isIn = (p: { x: number; z: number }) => yards.some(({ ring }) => isInRing(ring, p.x, p.z))
    yardCount += yards.length
    assert.equal(trees.filter(isIn).length, 0)
    for (const { kind } of things.filter(isIn)) assert.ok(['wall', 'fence', 'rail', 'gate'].includes(kind), `${kind} 在铁路用地里`)
    if (yards.length > 0) barrierCount += things.filter(({ kind }) => kind === 'wall' || kind === 'fence').length
  }
  assert.ok(yardCount > 0 && barrierCount > 0, `${yardCount} 块铁路用地，${barrierCount} 段围墙和栏`)
})

test('没有地块的地方：城里画草地和踩秃的土，田里不画；相邻两格接得上', async () => {
  const shareNear = async (x: number, z: number) => { const cells = (await grown(x, z)).map(({ own: { paving } }) => paving).filter(({ west, north }) => x >= west && x < west + 1000 && z >= north && z < north + 1000); assert.equal(cells.length, 1); const [p] = cells; return p ? p.shares[Math.round((z - p.north) / p.stepM) * p.many + Math.round((x - p.west) / p.stepM)] : undefined }
  assert.equal(await shareNear(1146, -4850), 1, '上海火车站南边')
  assert.equal(await shareNear(15444, 11994), 0, '16 号线周浦东的田')
  const all = (await grown(1146, -4975)).map(({ own: { paving } }) => paving)
  for (const a of all) for (const b of all) if (b.west === a.west + 1000 && b.north === a.north) for (let k = 0; k < a.many; k++) assert.equal(a.shares[k * a.many + a.many - 1], b.shares[k * b.many])
})

test('郊外不铺砖；水边和高速路外侧留着草，长几丛灌木', async () => {
  let grassCount = 0, bushCount = 0
  for (const [x, z] of [[15444, 11994], [1146, -4850]] as const) for (const { tile, room, own: { paving: { west, north, stepM, many, shares, grassy }, things } } of await grown(x, z)) {
    shares.forEach((share, k) => {
      const u = west + (k % many) * stepM, v = north + Math.floor(k / many) * stepM
      if (room.isInWater(u, v)) assert.equal(grassy[k], 0)
      if ((grassy[k] ?? 0) < 40) grassCount++
      if (share === 0) return
      let built = 0
      for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) if (room.isInHouse(u + i * 31.25, v + j * 31.25, 0)) built++
      assert.ok(built / 441 >= 0.1, `${u}, ${v} 四周楼占 ${built / 441} 却铺了砖`)
    })
    bushCount += things.filter(({ kind, x: u, z: v }) => kind === 'ball' && room.grassyM(u, v) < 40 && !tile.areas.some(({ ring }) => isInRing(ring, u, v))).length
  }
  assert.ok(grassCount > 0 && bushCount > 0, `${grassCount} 处留草，${bushCount} 丛灌木`)
})

test('同一格每次长得一样', async () => {
  const [x, z] = [TILES[1][1], TILES[1][2]], [a, b] = [await grown(x, z), await grown(x, z)]
  assert.deepEqual(a.map(({ own }) => own.trees), b.map(({ own }) => own.trees))
})

test('店门前不立围墙、不种绿篱', async () => {
  let shopCount = 0
  for (const [, x, z] of TILES) for (const { tile, own: { things } } of await grown(x, z)) {
    const shops = finish(shopsOf(tile))
    shopCount += shops.length
    for (const { kind, x: u, z: v } of things) if (kind === 'wall' || kind === 'fence' || kind === 'hedge') assert.ok(!isAtShop(shops, u, v), `${kind} 挡在店门前 ${u}, ${v}`)
  }
  assert.ok(shopCount > 0, '这几处应该有店')
})

test('密林分成远近两批：一棵不丢，不密的地方全画到最远', () => {
  const wood = Array.from({ length: 400 }, (_, i) => ({ x: (i % 20) * 7, z: Math.floor(i / 20) * 7 })), lawn = Array.from({ length: 20 }, (_, i) => ({ x: 5000 + i * 40, z: 0 }))
  const { main, spare } = sparse([...wood, ...lawn])
  assert.equal(main.length + spare.length, 420)
  assert.ok(spare.length > 200 && lawn.every((tree) => main.includes(tree)))
})
