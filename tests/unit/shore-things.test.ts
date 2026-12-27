import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { openEntry, type CityEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { Area, ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { lakeAreas, SIGHT_DATA, sightYards, treelessAreas } from '../../src/world/city-sights-data.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom, isInRing } from '../../src/world/green-room.ts'
import { split, stacked } from '../../src/world/greenery.ts'
import { createWater, furnish, standsDry } from '../../src/world/street-furnish.ts'
import { createNet, waysOfTiles } from '../../src/world/street-net.ts'

// 登记过的湖、江和海湾画在街区上面。街区里有画过岸线的绿地，也有自己的旧岸线：水面上不许露出旧岸线，也不许有树、灌木、小件、车和街具。

const at = (city: string, path: string) => new URL(`../../data/${city}/${path}`, import.meta.url)
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const NONE = { coast: [], rivers: [], parks: [], expressways: [], landmarks: [] }, BARE = { roads: [], parks: [], buildings: [], buildingBounds: { westM: 0, eastM: 0, northM: 0, southM: 0 } }
const maskOf = (water: Area[]) => createCityMask(NONE as unknown as ShanghaiCity, { ...BARE, water } as unknown as ShanghaiCorridor, { tracks: [] }) // 只用遮罩看的几项
/** 每座城沿岸抽这么多格 */
const TILES = 24
/** 桥上照留的街具，和 street-furnish.ts 的 ON_BRIDGES 一样 */
const ON_BRIDGES = ['lamp', 'railing', 'signalPole', 'walkPole', 'signPole', 'camera']

interface Seen { readonly trees: number; readonly things: number; readonly fixtures: number; /** 站在水里的，写明是什么、在哪里 */ readonly wet: string[] }
/** 沿着各处岸线，均匀抽几格摆好，数一数站在水里的。isAware 是不是知道哪里是登记过的水面 */
async function shore(city: string, isAware = true): Promise<Seen> {
  const index = JSON.parse(readFileSync(at(city, 'streets/index.json'), 'utf8')) as StreetIndex, water = maskOf(lakeAreas()), isInLake = (x: number, z: number) => water.coverAt(x, z) === 'water'
  const mask = isAware ? { ...maskOf(treelessAreas()), isInLake } : maskOf(sightYards())
  const kind = createStreetScenes(JSON.parse(readFileSync(at(city, 'network.json'), 'utf8')) as ShanghaiNetwork).kinds.find(({ id }) => id === 'avenue') ?? assert.fail()
  const tiles = createStreetTiles(index, { tile: async (key) => { const file = readFileSync(at(city, `streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  const lakes = SIGHT_DATA.lakes.map(({ name, outline, holes }) => ({ name, outer: pathPoints([...outline]), holes: holes.map((hole) => pathPoints([...hole])) }))
  const edge = [...new Map(lakes.flatMap(({ outer, holes }) => [outer, ...holes].flat()).filter(({ x, z }) => tiles.covers(x, z)).map((p) => [`${Math.floor(p.x / 500)},${Math.floor(p.z / 500)}`, p])).values()]
  const wet: string[] = []
  let trees = 0, things = 0, fixtures = 0
  const look = (what: string, { x, z }: { readonly x: number; readonly z: number }) => {
    const lake = lakes.find(({ outer, holes }) => isInRing(outer, x, z) && !holes.some((hole) => isInRing(hole, x, z)))
    if (lake) wet.push(`${what} 在 ${lake.name} ${x.toFixed(0)}, ${z.toFixed(0)}`)
  }
  for (const { x, z } of edge.filter((_, i) => i % Math.max(1, Math.floor(edge.length / TILES)) === 0)) {
    await tiles.want(x, z, 300)
    for (const tile of tiles.near(x, z, 1)) {
      const grown = finish(growTile(tile, finish(createRoom(tiles.near(x, z, 300), mask))))
      for (const tree of grown.trees) look('树', tree)
      for (const thing of grown.things) look(thing.kind, thing)
      for (const car of grown.cars) look('车', car)
      const isDry = standsDry(createWater([tile], isAware ? isInLake : undefined)), street = finish(furnish(createNet(waysOfTiles([tile], () => kind)), tile.spots, () => true)).fixtures.filter(isDry)
      for (const own of street) if (!ON_BRIDGES.includes(own.kind)) look(own.kind, own)
      trees += grown.trees.length; things += grown.things.length; fixtures += street.length
    }
  }
  return { trees, things, fixtures, wet }
}

after(() => resetCity())
const CITIES: readonly (readonly [city: string, entry: CityEntry | null])[] = [['shanghai', null], ['shenzhen', SHENZHEN], ['guangzhou', GUANGZHOU], ['beijing', BEIJING], ['tokyo', TOKYO], ['newyork', NEWYORK], ['moscow', MOSCOW]]
for (const [city, entry] of CITIES) test(`${city}：湖、江和海湾的水面上没有树、灌木、小件、车和街具`, async (t) => {
  resetCity()
  if (entry) await openEntry(entry, async (url) => JSON.parse(await readFile(new URL(url), 'utf8')) as unknown)
  const { trees, things, fixtures, wet } = await shore(city)
  t.diagnostic(`查了树 ${trees}、小件 ${things}、街具 ${fixtures}`)
  assert.ok(trees > 100 && things > 100 && fixtures > 50)
  assert.deepEqual(wet, [])
  // 不让开水面就真的会摆进去，说明这一条查得着
  if (city === 'newyork') { const before = (await shore(city, false)).wet; t.diagnostic(`不让开时 ${before.length} 样`); assert.ok(before.some((own) => own.startsWith('树')) && before.some((own) => own.startsWith('rail'))) }
})

test('各处的石岸都铺在各处的水面下面：登记过的江盖得住街区里的旧岸线', () => {
  const box = (from: number, to: number) => [{ x: from, z: from }, { x: from, z: to }, { x: to, z: to }, { x: to, z: from }]
  const river = split([{ kind: 'water', ring: box(0, 400) }]), tile = split([{ kind: 'water', ring: box(100, 200) }, { kind: 'park', ring: box(500, 600) }, { kind: 'railway', ring: box(600, 700) }])
  assert.deepEqual(stacked([river, tile], 0), [river[0], tile[0]])
  const water = stacked([river, tile], 1), codes = water.map((sheet) => { const mark = sheet.getAttribute('mark'); return Array.from({ length: mark.count }, (_, i) => ({ code: mark.getX(i), isRim: mark.getY(i) >= 0 })) }), code = codes[0]?.[0]?.code
  const all = codes.flat().filter((own) => own.code === code), first = all.findIndex(({ isRim }) => !isRim)
  assert.ok(first > 0 && all.slice(0, first).every(({ isRim }) => isRim) && all.slice(first).every(({ isRim }) => !isRim))
  assert.ok(all.filter(({ isRim }) => isRim).length >= 16 && all.length - first >= 8, '两处的石岸和水面都还在')
})
