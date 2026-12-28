import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareGround } from '../../src/line/city-network-load.ts'
import type { CityTrees } from '../../src/line/city-trees.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { sightYards } from '../../src/world/city-sights-data.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { plotGeometry, plotMaterial } from '../../src/world/green-ground.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom } from '../../src/world/green-room.ts'
import { plantCity } from '../../src/world/green-species.ts'
import { layGround } from '../../src/world/ground-style.ts'

// 大广场的石板缝和色差调淡只对上海。别的城市的铺装要和第一批 6eea170fe 一模一样，所以锁住地块的指纹：形状、画法和分格的外框。
// 指纹是在 6eea170fe 上跑这个文件得来的：LOOK_PRINT=1 node --import tsx --test tests/unit/other-cities-paving.test.ts
const LOCKED: Readonly<Record<string, string>> = {
  天安门广场: '5553847236c9f674', 天通苑北: 'ea6a2e4624a1dfa9', 光明大街: '8b8fc8fccd5a53d7', 浔峰岗: 'f0866df4d88746da', 浅草寺前: '20611443e6638811', 时报广场: '80ece0115614ecb8', 红场: '2d62b2a48c568581',
}
const SPOTS = [
  { name: '天安门广场', city: 'beijing', x: 16378, z: -11510 }, { name: '天通苑北', city: 'beijing', x: 17682, z: -31283 }, { name: '光明大街', city: 'shenzhen', x: -6373, z: -18300 }, { name: '浔峰岗', city: 'guangzhou', x: -25973, z: -18484 },
  { name: '浅草寺前', city: 'tokyo', x: 6933, z: -1487 }, { name: '时报广场', city: 'newyork', x: -5532, z: -888 }, { name: '红场', city: 'moscow', x: 5703, z: -991 },
] as const
const REACH_M = 300
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const readOf = (city: string) => <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${city}/${path}`, import.meta.url), 'utf8')) as T
afterEach(() => { resetCity(null); plantCity(null); layGround(null) })

/** 和游戏里一样换好城，回这座城读文件的函数 */
function enter(city: string) {
  const read = readOf(city), own = (file: string): unknown => (existsSync(new URL(`../../data/${city}/${file}.json`, import.meta.url)) ? read(`${file}.json`) : undefined)
  resetCity({ id: city, files: { 'city-sights': own('city-sights'), 'sight-shapes': own('sight-shapes') } })
  plantCity(read<CityTrees>('city-trees.json'))
  layGround(read<StreetStyle>('street-style.json').ground ?? null)
  return read
}

for (const spot of SPOTS) test(`${spot.name}：铺装和第一批一样`, async (t) => {
  const { name, city, x, z } = spot, read = enter(city), network = read<MetroNetwork>('network.json')
  const ground = bareGround(network), mask = createCityMask({ ...ground.city, rivers: [], parks: [] }, { ...ground.corridor, roads: [], parks: [], water: sightYards() }, network)
  const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(new URL(`../../data/${city}/streets/tiles/${key}.bin`, import.meta.url)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  await tiles.want(x, z, 1400)
  const plots = tiles.near(x, z, REACH_M).flatMap((tile) => { const [west, north, east, south] = tile.box; return finish(growTile(tile, finish(createRoom(tiles.near((west + east) / 2, (north + south) / 2, 760), mask)))).plots })
  assert.ok(plots.some(({ kind }) => kind === 'plaza'))
  const hash = createHash('sha256'), geometry = plotGeometry(plots)
  for (const key of Object.keys(geometry.attributes).sort()) hash.update(key).update(Int32Array.from(geometry.getAttribute(key).array, (v) => Math.round(v * 1000)))
  const made = hash.digest('hex').slice(0, 16)
  t.diagnostic(`${plots.length} 块`)
  if (process.env.LOOK_PRINT) { console.log(`LOOK ${name} ${made}`); return }
  assert.equal(made, LOCKED[name])
})

test('调淡的画法只写进上海的着色器', () => {
  const calmIn = (): number => plotMaterial(createCityUniforms()).fragmentShader.match(/keen = 0\.3/g)?.length ?? 0
  assert.equal(calmIn(), 3)
  for (const city of ['beijing', 'guangzhou', 'moscow', 'newyork', 'shenzhen', 'tokyo']) { enter(city); assert.equal(calmIn(), 1, `${city}：只剩用不到的大广场那一种`) }
})
