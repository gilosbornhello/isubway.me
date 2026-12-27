import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openEntry, type CityEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { SIGHT_DATA, sightShapes, sightYards, spotOf } from '../../src/world/city-sights-data.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom, isInRing } from '../../src/world/green-room.ts'
import type { Item } from '../../src/world/sight-kit.ts'

// 地标脚下、它的石台和紧挨着的广场不长树；高楼夜里有亮着的窗。四座城一起查。

const at = (city: string, path: string) => new URL(`../../data/${city}/${path}`, import.meta.url)
const read = <T>(city: string, path: string): T => JSON.parse(readFileSync(at(city, path), 'utf8')) as T
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const BLANK: Pick<ShanghaiCity, 'coast' | 'rivers' | 'parks' | 'expressways' | 'landmarks'> = { coast: [], rivers: [], parks: [], expressways: [], landmarks: [] }
const BARE = { roads: [], parks: [], buildings: [], buildingBounds: { westM: 0, eastM: 0, northM: 0, southM: 0 } }
after(() => resetCity())

/** 一处不许长树的地方，孔里可以 */
interface Ground { readonly name: string; readonly outer: readonly Flat[]; readonly holes: readonly (readonly Flat[])[] }
const grounds = (): Ground[] => SIGHT_DATA.sights.flatMap(({ name, parts, plazas = [] }) => [
  ...parts.map(({ outline }): Ground => ({ name, outer: pathPoints([...outline]), holes: [] })),
  ...plazas.map(({ outline, holes = [] }): Ground => ({ name: `${name}的广场`, outer: pathPoints([...outline]), holes: holes.map((hole) => pathPoints([...hole])) })),
])

async function treesOn(city: string): Promise<{ trees: number; bad: string[] }> {
  const mask = createCityMask({ ...BLANK } as ShanghaiCity, { ...BARE, water: sightYards() } as unknown as ShanghaiCorridor, read<ShanghaiNetwork>(city, 'network.json')) // 只用遮罩看的几项
  const tiles = createStreetTiles(read<StreetIndex>(city, 'streets/index.json'), { tile: async (key) => { const file = readFileSync(at(city, `streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  const seen = new Set<StreetTile>(), all = grounds(), bad: string[] = []
  let trees = 0
  for (const { id, name, parts: [first] } of SIGHT_DATA.sights) {
    const own = spotOf(first?.at ?? []), clearM = sightShapes().sights[id]?.clearM ?? 0
    await tiles.want(own.x, own.z, 700)
    for (const tile of tiles.near(own.x, own.z, 200)) {
      if (seen.has(tile)) continue
      seen.add(tile)
      const [west, north, east, south] = tile.box
      for (const tree of finish(growTile(tile, finish(createRoom(tiles.near((west + east) / 2, (north + south) / 2, 760), mask)))).trees) {
        trees++
        const hit = all.find(({ outer, holes }) => isInRing(outer, tree.x, tree.z) && !holes.some((hole) => isInRing(hole, tree.x, tree.z)))
        if (hit) bad.push(`${hit.name} ${tree.x.toFixed(0)}, ${tree.z.toFixed(0)}`)
        if (Math.hypot(tree.x - own.x, tree.z - own.z) < clearM * 0.98) bad.push(`${name}的台基 ${tree.x.toFixed(0)}, ${tree.z.toFixed(0)}`)
      }
    }
  }
  return { trees, bad }
}

const CITIES: readonly (readonly [city: string, entry: CityEntry | null])[] = [['shanghai', null], ['shenzhen', SHENZHEN], ['guangzhou', GUANGZHOU], ['beijing', BEIJING], ['tokyo', TOKYO], ['newyork', NEWYORK], ['moscow', MOSCOW]]
for (const [city, entry] of CITIES) test(`${city}：地标脚下和挨着的广场上不长树`, async (t) => {
  resetCity()
  if (entry) await openEntry(entry, async (url) => JSON.parse(await readFile(new URL(url), 'utf8')) as unknown)
  const { trees, bad } = await treesOn(city)
  t.diagnostic(`查了 ${trees} 棵`)
  assert.ok(trees > 1000)
  assert.deepEqual(bad, [])
  assert.ok(SIGHT_DATA.sights.some(({ plazas }) => plazas && plazas.length > 0), '没有登记广场')
})

/** 夜里一间间亮的面 */
const LIT = ['glass', 'ribs', 'stone', 'arcade', 'lantern']
const skinsOf = (items: readonly Item[]): string[] => items.flatMap((item) => (item.is === 'group' ? skinsOf(item.items) : item.skin ? [item.skin[0]] : []))
test('写了层数的高楼，外形里都有夜里亮窗的面', async () => {
  for (const [, entry] of CITIES.slice(1)) {
    resetCity()
    if (entry) await openEntry(entry, async (url) => JSON.parse(await readFile(new URL(url), 'utf8')) as unknown)
    for (const { id, name, parts, floors } of SIGHT_DATA.sights as readonly (typeof SIGHT_DATA.sights[number] & { readonly floors?: { readonly value: unknown } })[]) {
      if (typeof floors?.value !== 'number' || Math.max(...parts.map(({ topM }) => topM.value)) < 100) continue
      assert.ok((sightShapes().sights[id]?.parts ?? []).some((items) => skinsOf(items).some((skin) => LIT.includes(skin))), `${name}夜里是黑的`)
    }
  }
})
