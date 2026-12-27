import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { runs } from '../../src/world/city-viaducts.ts'
import { fenceReachM } from '../../src/world/rail-fence.ts'
import { clearWays, createTrackRoom, KEEP_M, lowTracks } from '../../src/world/street-clear.ts'
import { sideParked, yardsOf } from '../../src/world/street-lots.ts'
import { createNet, spotOn, waysOfTiles } from '../../src/world/street-net.ts'
import { footwaysOf } from '../../src/world/street-people.ts'
import { readRise } from '../../tools/city-rise.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 贴着地面的轨道两边围起来：人走不进去。车辆段里不停汽车。
afterEach(() => resetCity())
const read = (city: string, name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${city}/${name}.json`, import.meta.url), 'utf8'))
function cityOf(city: string) {
  if (city !== 'shanghai') resetCity({ id: city, files: Object.fromEntries((['metro-fleets', 'metro-cabs', 'street-scenes'] as const).filter((name) => existsSync(new URL(`../../data/${city}/${name}.json`, import.meta.url))).map((name) => [name, read(city, name)])) })
  const network = read(city, 'network') as ShanghaiNetwork, problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(new URL(`../../data/${city}/streets`, import.meta.url))), problems)
  assert.deepEqual(problems, [])
  return { network, tiles, rails: lowTracks(network, createTrackHeights(network, readRise(city))), kind: createStreetScenes(network).kinds.find(({ id }) => id === 'estate') ?? assert.fail() }
}

/** 走到底，不分步 */
const whole = <T>(steps: Generator<void, T>): T => { for (;;) { const { done, value } = steps.next(); if (done) return value } }
for (const city of ['shanghai', 'shenzhen', 'guangzhou', 'beijing']) test(`${city}：街道给轨道让过路以后，人行道的走线不进地面段的围栏`, (t) => {
  const { network, tiles, rails, kind } = cityOf(city), low = rails.flatMap((line) => runs(line, ({ y }) => Math.abs(y) < 1.1)), fence = createTrackRoom(low), spareM = fenceReachM(1.1, true) - KEEP_M, cells = new Set(low.flat().map(({ x, z }) => `${Math.floor(x / 100)},${Math.floor(z / 100)}`))
  const isNear = ({ x, z }: { readonly x: number; readonly z: number }) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => cells.has(`${Math.floor(x / 100) + i},${Math.floor(z / 100) + j}`)))
  assert.ok(network.routes.length > 0)
  const ways = waysOfTiles(tiles.filter(({ roads }) => roads.some(({ points }) => points.some(isNear))), () => kind), before = footwaysOf(createNet(ways)), after = footwaysOf(createNet(whole(clearWays(ways, createTrackRoom(rails))).ways))
  const inside = (list: typeof before.walks) => list.reduce((sum, walk) => { let n = 0; for (let m = 0; m <= walk.lengthM; m += 1) if (fence.touches(spotOn(walk, m), spareM)) n++; return sum + n }, 0), was = inside(before.walks)
  t.diagnostic(`原来有 ${was} 米走线在里面`)
  assert.ok(was > 0, '量错了地方')
  assert.equal(inside(after.walks), 0)
})

test('广州西塱车辆段里不停汽车，段外照停', (t) => {
  const { tiles, kind } = cityOf('guangzhou'), isHere = ({ roads }: StreetTile) => roads.some(({ points }) => points.some(({ x, z }) => Math.hypot(x + 22_997, z + 8046) < 900)), own = tiles.filter(isHere), isYard = yardsOf(own)
  const net = createNet(waysOfTiles(own, () => kind)), all = sideParked(net.roads, () => true), left = sideParked(net.roads, (p) => !isYard(p))
  t.diagnostic(`原来 ${all.length} 辆，段里 ${all.filter(isYard).length} 辆`)
  assert.ok(all.filter(isYard).length > 20)
  assert.equal(left.filter(isYard).length, 0)
  assert.equal(left.length, all.length - all.filter(isYard).length)
})

test('地铁地面段两边有围栏；西郊线是有轨电车，没有', () => {
  resetCity({ id: 'beijing', files: { 'metro-fleets': read('beijing', 'metro-fleets') } })
  const network = read('beijing', 'network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('beijing'))
  const quads = (line: string, isFenced: boolean): number => {
    const { id } = network.routes.find((own) => own.line === line) ?? assert.fail(), route = routes.route(id), heightAt = heights.along(id), shape = shapeOf(fleetOf(id)), berth = berthOf(shape)
    // 站台一侧不立，挑离站远的地面处
    const m = Array.from({ length: Math.floor(route.lengthM / 50) }, (_, i) => i * 50).find((at) => [-40, 0, 40].every((by) => Math.abs(heightAt(at + by)) < 1.1) && route.info.stops.every((stop) => Math.abs(stop.m - at) > 250)) ?? assert.fail(line)
    const exterior = createExterior({ path: createRoutePath(route, heightAt, { ...berth, isTram: !isFenced }), vehicle: shape, uniforms: createCityUniforms() })
    exterior.update({ frontM: m, doorProgress: 0, origin: createRoutePath(route, heightAt).frame.at(m), grown: 1, lidM: 6.2, isAlone: true })
    const count = exterior.way.geometry.drawRange.count
    exterior.dispose()
    return count
  }
  const isTram = (line: string) => berthOf(shapeOf(fleetOf(network.routes.find((own) => own.line === line)?.id ?? ''))).isTram
  assert.deepEqual(['xijiao', '13', 's1'].map(isTram), [true, false, false])
  for (const line of ['xijiao', '13']) assert.ok(quads(line, true) > quads(line, false), line)
})
