import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { unpackLine } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { decodeTile } from '../../src/line/street-tiles-codec.ts'
import { createStreetTiles } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import type { Body } from '../../src/world/building-body.ts'
import { takenBy } from '../../src/world/building-yield.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { bareCells } from '../../tools/street-coverage.ts'
import { encodeTile, type DraftTile, type Step } from '../../tools/street-encode.ts'
import { boxOf, isInRing } from '../../tools/street-shape.ts'
import { wildOf, wildShare } from '../../tools/street-wild.ts'

// 水面、湿地滩涂和树林里不补示意的楼、店和车；湿地单独画，不当农田。

const CITIES = ['beijing', 'guangzhou', 'moscow', 'newyork', 'shanghai', 'shenzhen', 'tokyo'] as const
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const streetsOf = (city: string) => { const files = readStreetFiles(fileURLToPath(new URL(`../../data/${city}/streets/`, import.meta.url))); const { covers, isBare } = createStreetTiles(files.index, { tile: () => Promise.reject(new Error('用不着')) }); return { files, covers, isBare } }
/** 米换成步 */
const box = (x0: number, z0: number, x1: number, z1: number): Step[] => [[x0 * 4, z0 * 4], [x0 * 4, z1 * 4], [x1 * 4, z1 * 4], [x1 * 4, z0 * 4]]
const draft = (areas: DraftTile['areas']): DraftTile => ({ i: 0, j: 0, buildings: [], roads: [], junctions: [], spots: [], areas })
function decoded(tile: DraftTile): StreetTile {
  const steps = decodeTile(inflateRawSync(encodeTile(tile)), 0, 0)
  for (;;) { const own = steps.next(); if (own.done) return own.value }
}

test('湿地：写进去读出来一样，人画的和影像分的分得开，别的种类编号不变', () => {
  const ring = box(100, 100, 200, 200), kinds = ['wetland', 'school', 'park', 'wetland'] as const
  const { areas } = decoded(draft(kinds.map((kind, i) => ({ kind, ring, ...(i === 3 ? { outlineLevel: 'inferred' as const } : {}) }))))
  assert.deepEqual(areas.map(({ kind, outlineLevel }) => [kind, outlineLevel]), [['wetland', undefined], ['school', undefined], ['park', undefined], ['wetland', 'inferred']])
})

test('影像地表：取了的范围里哪一类都没有的是水，城区、裸地和住宅区的树荫不算，洞和海岛空出来', () => {
  const seen = (kind: string, ...rings: Step[][]) => ({ id: kind, kind, rings })
  const at = wildOf({
    seenIn: [boxOf(box(0, 0, 1000, 500))], landCover: [seen('urban', box(0, 0, 250, 500)), seen('forest', box(250, 0, 500, 500), box(300, 100, 400, 200)), seen('barren', box(300, 100, 400, 200)), seen('wetland', box(500, 0, 750, 500))],
    sea: [{ outer: box(1000, 0, 1500, 500), holes: [box(1100, 100, 1300, 300)] }], flats: [{ outer: box(1100, 100, 1200, 300), holes: [] }], towns: [{ outer: box(420, 0, 620, 500), holes: [] }],
  }, boxOf(box(-100, -100, 1600, 600)))
  const kinds = ([[100, 250], [280, 250], [450, 250], [350, 150], [600, 250], [900, 250], [1050, 250], [1150, 200], [1250, 200], [-50, 250]] as const).map(([x, z]) => at(x * 4, z * 4))
  assert.deepEqual(kinds, [null, 'wood', null, null, 'wetland', 'water', 'water', 'wetland', null, null])
  assert.equal(wildShare(at, 125 * 4, 0), 0); assert.equal(wildShare(at, 625 * 4, 0), 1)
})

test('过半是水、湿地和树林的小格算画全', () => {
  const wildAt = (x: number, z: number) => (z < 125 * 4 && x < 190 * 4 ? 'wood' as const : null)
  assert.deepEqual([...bareCells([draft([])], [], wildAt)], ['0,0', '1,0'])
})

interface Lake { readonly kind: string; readonly outline: readonly number[]; readonly holes?: readonly (readonly number[])[] }
const ringOf = (flat: readonly number[]): Step[] => unpackLine(flat).map(([x, y]): Step => [x / 100, -y / 100])
/** 离岸这么远才算在水里：全城图的岸线化简过，最多偏 40 m */
const SHORE_M = 60
test('线路两侧是海和大河的地方没有示意楼，街道没读完、从远处看也没有：纽约全部线路，含牙买加湾', () => {
  const network = read('newyork/network.json') as ShanghaiNetwork, { lakes } = read('newyork/city-sights.json') as { readonly lakes: readonly Lake[] }, routes = createShanghaiRoutes(network), { covers, isBare } = streetsOf('newyork')
  const waters = lakes.map(({ outline, holes = [] }) => { const outer = ringOf(outline); return { outer, box: boxOf(outer), holes: holes.map(ringOf) } })
  const isWater = (x: number, z: number): boolean => waters.some(({ outer, box: { x0, z0, x1, z1 }, holes }) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && isInRing(outer, x, z) && !holes.some((hole) => isInRing(hole, x, z)))
  const seen = new Set<string>(), bad: string[] = []
  let wet = 0, shore = 0
  for (const { id } of network.routes) {
    const route = routes.route(id)
    for (let m = 0; m < route.lengthM; m += 100) {
      const { x, z, structure } = route.poseAt(m), key = `${Math.round(x / 100)},${Math.round(z / 100)}`
      if (structure === 'underground' || seen.has(key)) continue
      seen.add(key)
      for (const away of [100, 200, 300]) for (let k = 0; k < 8; k++) {
        const at = (byM: number, turn: number) => [x + away * Math.cos(k * Math.PI / 4) + byM * Math.cos(turn), z + away * Math.sin(k * Math.PI / 4) + byM * Math.sin(turn)] as const
        if (![at(0, 0), ...[0, 1, 2, 3].map((n) => at(SHORE_M, n * Math.PI / 2))].every(([px, pz]) => isWater(px, pz))) continue
        const [px, pz] = at(0, 0)
        wet++
        if (!covers(px, pz)) bad.push(`${id} ${m} m`)
        if (!isBare(px, pz)) shore++
      }
    }
  }
  assert.ok(wet > 1000, `${wet}`)
  assert.deepEqual(bad, [])
  // 岸边小格里大半是真楼的几处，读完以前照旧先放示意楼
  assert.ok(shore < wet * 0.01, `${shore} / ${wet}`)
})

test('牙买加湾：霍华德海滩到海滩 67 街两侧画了湿地，没有农田，几乎处处画全', () => {
  const network = read('newyork/network.json') as ShanghaiNetwork, info = network.routes.find(({ id }) => id === 'af-inwood-207-st-to-far-rockaway-mott-av') ?? assert.fail(), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const stopAt = (name: string) => info.stops.find(({ station }) => names.get(station)?.startsWith(name))?.m ?? assert.fail(name), route = createShanghaiRoutes(network).route(info.id), { files, covers, isBare } = streetsOf('newyork')
  const line = Array.from({ length: Math.floor((stopAt('海滩 67 街') - stopAt('霍华德海滩')) / 100) }, (_, k) => route.poseAt(stopAt('霍华德海滩') + k * 100)), isNear = (p: { x: number; z: number }) => line.some(({ x, z }) => Math.hypot(p.x - x, p.z - z) < 800)
  const areas = decodeAll(files, []).flatMap((tile) => tile.areas).filter(({ ring }) => ring.some(isNear)), count = (kind: string) => areas.filter((own) => own.kind === kind).length
  assert.ok(count('wetland') > 20, `${count('wetland')}`); assert.equal(count('farmland'), 0)
  const beside = line.flatMap(({ x, z }) => [-250, -125, 0, 125, 250].flatMap((dx) => [-250, -125, 0, 125, 250].map((dz) => covers(x + dx, z + dz))))
  assert.ok(beside.filter(Boolean).length / beside.length > 0.97)
  // 过了霍华德海滩 2 km 到宽水道过桥前，只有两层房子的一个小村：没读到街道时也不先立一排楼
  const island = line.slice(20, Math.floor((stopAt('宽水道') - stopAt('霍华德海滩')) / 100) + 8).flatMap(({ x, z }) => [-250, -125, 0, 125, 250].flatMap((dx) => [-250, -125, 0, 125, 250].map((dz) => isBare(x + dx, z + dz))))
  assert.ok(island.filter(Boolean).length / island.length > 0.97, `${island.filter(Boolean).length} / ${island.length}`)
})

test('荒地标记：不等街道读完就让开，读不到也算；没写这一项的旧目录照旧', () => {
  // 画全了的格子不等读完也让，那条在 building-yield 里查；这里关掉它，只看荒地标记
  const index = streetsOf('newyork').files.index, rows = [[0, 0, 1, '', `${'f'.repeat(16)}`, `1${'0'.repeat(15)}`], [1, 0, 1, '', `3${'0'.repeat(15)}`, '='], [2, 0, 1, '', 'f'.repeat(16)]] as const
  const tiles = createStreetTiles({ ...index, tiles: rows }, { tile: () => Promise.reject(new Error('用不着')) }), taken = takenBy({ ...tiles, covers: () => false }, []), at = (x: number, z: number) => taken({ x, z, outer: [{ x, z }] } as unknown as Body)
  assert.deepEqual([[60, 60], [200, 60], [1060, 60], [1200, 60], [1300, 60], [2060, 60], [5000, 60]].map(([x = 0, z = 0]) => at(x, z)), [true, false, true, true, false, false, false])
})

test('七座城：画出来的湿地里不放示意楼', () => {
  let all = 0
  for (const city of CITIES) {
    const files = readStreetFiles(fileURLToPath(new URL(`../../data/${city}/streets/`, import.meta.url))), problems: string[] = [], tiles = decodeAll(files, problems)
    const taken = takenBy(createStreetTiles(files.index, { tile: () => Promise.reject(new Error('用不着')) }), tiles), bad: string[] = []
    for (const { areas } of tiles) for (const { kind, ring } of areas) if (kind === 'wetland') {
      const xs = ring.map(({ x }) => x), zs = ring.map(({ z }) => z), flat = ring.map(({ x, z }): Step => [x, z])
      for (let x = Math.min(...xs) + 15; x < Math.max(...xs); x += 30) for (let z = Math.min(...zs) + 15; z < Math.max(...zs); z += 30) if (isInRing(flat, x, z)) {
        all++
        if (!taken({ x, z, outer: [[-6, -6], [6, -6], [6, 6], [-6, 6]].map(([dx = 0, dz = 0]) => ({ x: x + dx, z: z + dz })) } as unknown as Body)) bad.push(`${city} ${x}，${z}`)
      }
    }
    assert.deepEqual([...problems, ...bad], [])
  }
  assert.ok(all > 3000, `${all}`)
})
