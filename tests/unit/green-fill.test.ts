import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { plotGeometry, type Plot } from '../../src/world/green-ground.ts'
import { growTile, type Grown } from '../../src/world/green-real.ts'
import { createRoom, isInRing, type Room } from '../../src/world/green-room.ts'
import { THINGS } from '../../src/world/green-shapes.ts'
import { layGround } from '../../src/world/ground-style.ts'
import { VEHICLE_M } from '../../src/world/street-flow.ts'

// 大块空地里排出来的路、停车场、装卸区和花坛：不压真的东西，每次一样，空砖地剩不下几块。

const at = (path: string) => new URL(`../../data/shanghai/${path}`, import.meta.url)
const read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
const city = read<ShanghaiCity>('city.json'), corridor = read<ShanghaiCorridor>('corridor.json')
const mask = createCityMask({ ...city, rivers: [], parks: [], expressways: city.expressways.filter(({ structure }) => structure !== 'underground') }, { ...corridor, roads: [], parks: [], water: [] }, read<ShanghaiNetwork>('network.json'))
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
interface Own { readonly tile: StreetTile; readonly room: Room; readonly own: Grown }
async function grown(x: number, z: number): Promise<Own[]> {
  await tiles.want(x, z, 1400)
  return tiles.near(x, z, 10).map((tile) => { const [west, north, east, south] = tile.box, room = finish(createRoom(tiles.near((west + east) / 2, (north + south) / 2, 760), mask)); return { tile, room, own: finish(growTile(tile, room)) } })
}
/** 江川路厂区、金桥厂区、顾村、上海站、徐家汇 */
const PLACES = [[-1900, 22700], [17412, -8188], [1264, -15564], [1146, -4850], [-430, 660]] as const
const all = Promise.all(PLACES.map(([x, z]) => grown(x, z))).then((list) => list.flat())
/** 用地里排出来的：场地和停车场。楼脚下的一圈本来就贴着楼 */
const laidIn = ({ tile, own }: Own): Plot[] => { const real = new Set(tile.areas.map(({ ring }) => ring[0])); return own.plots.filter(({ kind, skin, ring }) => skin !== 'apron' && (skin !== undefined || kind === 'parking' || kind === 'farmland') && !real.has(ring[0])) }
/** 场地里面每隔几米一个点，边上退进去 1 米 */
function* pointsIn(ring: Plot['ring']): Generator<{ x: number; z: number }> {
  const [a, b, , d] = ring
  if (!a || !b || !d) return
  const long = Math.hypot(b.x - a.x, b.z - a.z), deep = Math.hypot(d.x - a.x, d.z - a.z), nu = Math.ceil((long - 2) / 4), nv = Math.ceil((deep - 2) / 4)
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const u = (1 + (long - 2) * i / nu) / long, v = (1 + (deep - 2) * j / nv) / deep; yield { x: a.x + (b.x - a.x) * u + (d.x - a.x) * v, z: a.z + (b.z - a.z) * u + (d.z - a.z) * v } }
}

test('排出来的场地不压车道、水面、轨道和真实的楼', async (t) => {
  let count = 0
  for (const place of await all) for (const { ring, skin, kind } of laidIn(place)) {
    count++
    for (const { x, z } of pointsIn(ring)) {
      const name = `${skin ?? kind} ${x.toFixed(1)}, ${z.toFixed(1)}`
      assert.ok(!place.room.isOnLane(x, z, 0), `${name} 压着车道`)
      assert.ok(!place.room.isInWater(x, z), `${name} 在水里`)
      assert.ok(!mask.isOnLine(x, z, 0), `${name} 压着轨道`)
      assert.ok(!place.room.isInHouse(x, z, 0), `${name} 在楼里`)
    }
  }
  t.diagnostic(`${count} 片`)
  assert.ok(count > 200)
})

test('停着的车和卡车四角都不压车道和楼，也不停在轨道上', async (t) => {
  let count = 0, trucks = 0
  for (const { room, own: { cars } } of await all) for (const { kind, x, z, turnRad } of cars) {
    count++
    if (kind === 'truck') trucks++
    for (const s of [-0.5, 0, 0.5]) { const u = x + Math.cos(turnRad) * VEHICLE_M[kind] * s, v = z + Math.sin(turnRad) * VEHICLE_M[kind] * s; assert.ok(!room.isOnLane(u, v, 0) && !room.isInHouse(u, v, 0) && !room.isInWater(u, v) && !mask.isOnLine(u, v, 1), `${kind} ${u}, ${v}`) }
  }
  t.diagnostic(`${count} 辆，卡车 ${trucks}`)
  assert.ok(count > 300 && trucks > 20)
})

test('厂区有卡车、箱子和叉车；没有地块的地方不铺砖，只有土路、树和菜地', async () => {
  const kinds = new Set((await all).flatMap(({ own }) => own.things.map(({ kind }) => kind)))
  for (const kind of ['crates', 'forklift', 'bed', 'bench', 'bikes', 'canopy'] as const) assert.ok(kinds.has(kind) && THINGS[kind].quads.length > 0, `没有 ${kind}`)
  for (const place of await all) for (const { skin, kind, ring } of laidIn(place)) if (kind === 'grass') {
    assert.equal(skin, 'dirt')
    const [first] = ring
    assert.ok(first)
  }
})

test('同一格每次排得一样', async () => {
  const [x, z] = PLACES[1], [a, b] = [await grown(x, z), await grown(x, z)]
  assert.deepEqual(a.map(({ own }) => [own.plots, own.cars, own.things]), b.map(({ own }) => [own.plots, own.cars, own.things]))
})

test('厂区里没有大片空水泥地：四周 25 米什么也没有的点不到百分之一', async (t) => {
  let hard = 0, bare = 0
  for (const place of await all) {
    const { tile, room, own: { things, trees, cars } } = place, laid = laidIn(place), near = [...things, ...trees, ...cars]
    for (const area of tile.areas) if (area.kind === 'industrial') for (let x = tile.box[0] + 10; x < tile.box[2]; x += 20) for (let z = tile.box[1] + 10; z < tile.box[3]; z += 20) {
      if (!isInRing(area.ring, x, z) || !room.isFree(x, z, 3)) continue
      hard++
      if (!room.isInHouse(x, z, 25) && !room.isOnRoad(x, z, 21) && !near.some((p) => Math.hypot(p.x - x, p.z - z) < 25) && !laid.some(({ ring }) => isInRing(ring, x, z))) bare++
    }
  }
  t.diagnostic(`${hard} 个点里 ${bare} 个空着`)
  assert.ok(hard > 500 && bare < hard * 0.01)
})

test('长方形的场地不三角化，朝上的一面和别的地块一样', () => {
  const ring = [{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 10 }, { x: 0, z: 10 }]
  for (const plot of [{ kind: 'grass', skin: 'drive', ring }, { kind: 'school', ring }] as const) {
    const geometry = plotGeometry([plot]), p = geometry.getAttribute('position'), index = [...geometry.index?.array ?? []]
    assert.equal(index.length, 6)
    for (let k = 0; k < 6; k += 3) { const [a = 0, b = 0, c = 0] = index.slice(k, k + 3), up = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)); assert.ok(up > 0, `${plot.kind} 朝下`) }
  }
})

test('1 公顷以上的广场是空的铺装，只立灯；小广场照旧种树', () => {
  const plaza = (sideM: number) => { const ring = [{ x: 100, z: 100 }, { x: 100 + sideM, z: 100 }, { x: 100 + sideM, z: 100 + sideM }, { x: 100, z: 100 + sideM }]; return { key: '0_0', box: [0, 0, 1000, 1000], buildings: [], roads: [], junctions: [], spots: [], areas: [{ id: 5, kind: 'plaza', ring }] } as unknown as StreetTile } // 只用到这几样
  const inside = <T extends { x: number; z: number }>(sideM: number, list: readonly T[]): T[] => list.filter(({ x, z }) => x > 100 && z > 100 && x < 100 + sideM && z < 100 + sideM)
  const grownOn = (sideM: number) => { const tile = plaza(sideM); return finish(growTile(tile, finish(createRoom([tile], { coverAt: () => 'open', isOnLine: () => false })))) }
  const big = grownOn(300), small = grownOn(90)
  assert.equal(inside(300, big.trees).length, 0)
  assert.equal(inside(300, big.cars).length, 0)
  assert.deepEqual([...new Set(inside(300, big.things).map(({ kind }) => kind))], ['lamp'])
  assert.ok(inside(90, small.trees).length > 0)
})

test('写了铺面的城，没有登记用地的高楼脚下整片铺装，外面围一条绿化；矮楼照旧只有一圈', () => {
  const square = (x: number, z: number, m: number) => [{ x, z }, { x: x + m, z }, { x: x + m, z: z + m }, { x, z: z + m }]
  // 四周排满矮楼，这里才算城里
  const low = Array.from({ length: 400 }, (_, i) => ({ id: i, ring: square(i % 20 * 50 + 5, Math.floor(i / 20) * 50 + 5, 30), heightM: 9, use: 'slab' })), tall = { ...low[210], id: 999, heightM: 60 }
  const tile = { key: '0_0', box: [0, 0, 1000, 1000], buildings: [...low.filter((_, i) => i !== 210), tall], roads: [], junctions: [], spots: [], areas: [] } as unknown as StreetTile // 只用到这几样
  const wideOf = ({ ring }: Plot) => Math.max(...ring.map(({ x }) => x)) - Math.min(...ring.map(({ x }) => x))
  const plotsOf = (skin: Plot['skin']) => finish(growTile(tile, finish(createRoom([tile], { coverAt: () => 'open', isOnLine: () => false })))).plots.filter((plot) => plot.skin === skin).map(wideOf)
  layGround({ openPaved: 0.5 })
  try {
    assert.equal(plotsOf('apron').filter((m) => Math.abs(m - 58) < 0.1).length, 1)
    assert.equal(plotsOf('lawn').filter((m) => Math.abs(m - 64.4) < 0.1).length, 1)
  } finally { layGround(null) }
  assert.equal(plotsOf('apron').filter((m) => m > 41).length, 0)
})
