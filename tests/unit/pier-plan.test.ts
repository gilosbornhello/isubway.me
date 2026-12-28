import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BESIDE_LANE, LANE, nearIdOf, packMoves, PIER_SCHEMA, pierKey, unpackMoves, type PierPack, type PierSpot } from '../../src/line/pier-plan.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { bridgeRuns, levelled, openTracks, piersAlong } from '../../src/world/city-viaducts.ts'
import { createGround, standPier } from '../../src/world/street-piers.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { readRise } from '../../tools/city-rise.ts'

const at = (city: string, path: string): URL => new URL(`../../data/${city}/${path}`, import.meta.url)
const packOf = (city: string) => JSON.parse(readFileSync(at(city, 'piers.json'), 'utf8')) as PierPack, networkOf = (city: string) => JSON.parse(readFileSync(at(city, 'network.json'), 'utf8')) as ShanghaiNetwork
/** 三维里能开的城，和至少有多少根原来压着车道 */
const CITIES = [['上海', 'shanghai', 1000], ['深圳', 'shenzhen', 200], ['广州', 'guangzhou', 200], ['北京', 'beijing', 200]] as const

test('桥墩存取：挪的、改细的、一边一根、两边各一根、不画的，来回一样', () => {
  const moves = new Map<number, PierSpot | null>([
    [pierKey(-4, LANE.own), { alongM: -6, isSlim: false, legs: [] }], [pierKey(2, LANE.between), { alongM: 0, isSlim: true, legs: [] }], [pierKey(3, LANE.mate), null],
    [pierKey(9, LANE.own), { alongM: 12, isSlim: false, legs: [-3.5] }], [pierKey(9, LANE.mate), { alongM: 0, isSlim: false, legs: [-2.5, 11] }], [pierKey(9, BESIDE_LANE + 1), { alongM: 3, isSlim: false, legs: [] }],
  ])
  assert.deepEqual(unpackMoves(packMoves(moves)), moves)
})

for (const [name, city, least] of CITIES) test(`${name}全城的示意桥墩：照存好的摆，车行道、路口、国铁股道限界里一根都没有`, () => {
  const pack = packOf(city)
  assert.equal(pack.schema, PIER_SCHEMA)
  const network = networkOf(city), problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(at(city, 'streets'))), problems)
  const ground = createGround({ roads: tiles.flatMap(({ roads }) => roads), junctions: tiles.flatMap(({ junctions }) => junctions), tracks: tiles.flatMap(({ rail }) => rail?.tracks ?? []) })
  const piers = piersAlong(bridgeRuns(levelled(openTracks(network, createTrackHeights(network, readRise(city))))), { topM: 2, wideM: 2.4, thickM: 1.8, isEach: pack.isEach ?? false }), far = unpackMoves(pack.far)
  const blocked = (list: typeof piers) => list.filter((own) => own.baseM === 0 && ground.clearOf(own, own.northSouthM / 2) < own.northSouthM / 2).length
  assert.deepEqual(problems, [])
  assert.ok(blocked(piers) > least)
  // 线网改了没有重跑 tools/piers.ts，次序对不上，这里就会冒出来
  assert.equal(blocked(piers.flatMap((pier, i) => { const spot = far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] })), 0)
  assert.ok([...far.keys()].every((key) => key >= 0 && key < piers.length))
  assert.ok([...far.values()].filter((spot) => spot === null).length < piers.length * 0.005)
})

test('近旁的桥墩：每条交路的键都排好、不重复；挪动不超过十二米，柱子不超过二十四米', () => {
  for (const [, city] of CITIES) {
    const ids = new Set(networkOf(city).routes.flatMap(({ id, through }) => [id, ...(through ? [nearIdOf(id, true)] : [])]))
    for (const [id, row] of Object.entries(packOf(city).near)) {
      const moves = unpackMoves(row), keys = [...moves.keys()]
      assert.ok(ids.has(id), id)
      assert.ok(keys.every((key, i) => i === 0 || key > (keys[i - 1] ?? 0)), id)
      for (const spot of moves.values()) if (spot) { assert.ok(Math.abs(spot.alongM) <= 12, id); for (const leg of spot.legs) assert.ok(Math.abs(leg) >= 2 && Math.abs(leg) <= 24, id) }
    }
  }
  // 16 号线大站车在三座站走的股道不同，另有一份
  const { near } = packOf('shanghai'), id = '16-longyang-road-to-dishui-lake'
  assert.ok(near[nearIdOf(id, true)] && near[id])
  assert.notDeepEqual(near[nearIdOf(id, true)], near[id])
})
