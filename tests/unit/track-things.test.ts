import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { resample, type Flat } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { treelessAreas } from '../../src/world/city-sights-data.ts'
import type { Placement } from '../../src/world/green-layer.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom } from '../../src/world/green-room.ts'
import { THINGS } from '../../src/world/green-shapes.ts'
import { runs } from '../../src/world/city-viaducts.ts'
import { fenceReachM } from '../../src/world/rail-fence.ts'
import { createTrackRoom, KEEP_M, LEVEL_M, lowTracks, WALK_M } from '../../src/world/street-clear.ts'
import { readRise } from '../../tools/city-rise.ts'

// 上海全网贴地的股道上，不许立着栏杆、芦苇、围墙、围挡、绿篱这些小件，也不许长树、停车。
// 拿画面里真的外形去量：每样东西照自己的长短，隔半米取一点，看进没进两侧的围栏。

const at = (path: string) => new URL(`../../data/shanghai/${path}`, import.meta.url)
const read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
/** 围栏外沿离轨道中线多远 */
const FENCED_M = fenceReachM(0, true)

after(() => resetCity())
/** 贴地的线路沿途逐格摆一遍。isAware 是不是知道哪里有贴地的股道 */
async function sweep(isAware: boolean): Promise<{ readonly inside: string[]; readonly tally: Record<'小件' | '树' | '车' | '格子', number> }> {
  const city = read<ShanghaiCity>('city.json'), corridor = read<ShanghaiCorridor>('corridor.json'), network = read<ShanghaiNetwork>('network.json')
  const rails = lowTracks(network, createTrackHeights(network, readRise('shanghai'))), room = createTrackRoom(rails), near = room.walk ?? assert.fail()
  // 高过 WALK_M 的是高架，底下照常种灌木
  const low = rails.flatMap((line) => runs(line, ({ y }) => y <= WALK_M && y >= -LEVEL_M)), track = createTrackRoom(low)
  const isIn = (p: Flat): boolean => track.touches(p, FENCED_M - KEEP_M)
  const solid = createCityMask({ ...city, rivers: [], parks: [], expressways: city.expressways.filter(({ structure }) => structure !== 'underground') }, { ...corridor, roads: [], parks: [], water: treelessAreas() }, network)
  const mask = { ...solid, coverAt: (x: number, z: number, marginM = 0) => (room.touches({ x, z }, marginM) ? 'track' : solid.coverAt(x, z, marginM)), ...(isAware && { isOnRail: (x: number, z: number, marginM: number) => near.touches({ x, z }, marginM) }) }
  const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  const reached = (thing: Placement): boolean => {
    const [sx, , sz] = thing.scale ?? [1, 1, 1], { size: [w, , d] } = THINGS[thing.kind], n = Math.max(1, Math.ceil(w * sx * 2)), c = Math.cos(thing.turnRad), s = Math.sin(thing.turnRad)
    return [-0.5, 0.5].some((v) => Array.from({ length: n + 1 }, (_, i) => (i / n - 0.5) * w * sx).some((u) => isIn({ x: thing.x + u * c - v * d * sz * s, z: thing.z + u * s + v * d * sz * c })))
  }
  const inside: string[] = [], tally = { 小件: 0, 树: 0, 车: 0, 格子: 0 }, seen = new Set<unknown>()
  const name = (what: string, { x, z }: Flat) => { inside.push(`${what} ${x.toFixed(0)}, ${z.toFixed(0)}`) }
  const spots = new Map(low.flatMap((line) => resample(line, 80, (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y, z: a.z + (b.z - a.z) * k }))).map((p) => [`${Math.floor(p.x / 150)},${Math.floor(p.z / 150)}`, p]))
  for (const { x, z } of spots.values()) {
    await tiles.want(x, z, 60)
    for (const tile of tiles.near(x, z, 60)) {
      if (seen.has(tile.box.join())) continue
      seen.add(tile.box.join())
      const own = finish(growTile(tile, finish(createRoom([tile], mask))))
      tally.格子++; tally.小件 += own.things.length; tally.树 += own.trees.length; tally.车 += own.cars.length
      for (const thing of own.things) if (reached(thing)) name(thing.kind, thing)
      for (const tree of own.trees) if (isIn(tree)) name('树', tree)
      for (const car of own.cars) if (isIn(car)) name('车', car)
    }
  }
  return { inside: [...new Set(inside)], tally }
}

test('上海全网：贴地的股道上没有栏杆、芦苇、围挡、树和停着的车', async (t) => {
  resetCity()
  const { inside, tally } = await sweep(true)
  t.diagnostic(JSON.stringify(tally))
  assert.ok(tally.格子 > 50 && tally.小件 > 100_000)
  assert.deepEqual(inside, [])
  // 不让开就真的压进去，说明查得着：4 号线宝山路过河的栏杆和芦苇就在里面
  const before = (await sweep(false)).inside
  t.diagnostic(`不让开时 ${before.length} 样`)
  assert.ok(before.some((own) => own.startsWith('rail 37')) && before.some((own) => own.startsWith('reed 37')))
})
