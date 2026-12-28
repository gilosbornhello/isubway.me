import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { Vector4 } from 'three'
import { resetCity } from '../../src/line/city-facts.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { MetroNetwork, ShanghaiCity, ShanghaiCorridor } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { tracksOf } from '../../src/world/building-yield.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { growTile } from '../../src/world/green-real.ts'
import { createRoom, type RoomMask } from '../../src/world/green-room.ts'
import { crownOf } from '../../src/world/green-layer.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { yardMaterial } from '../../src/world/city-street-material.ts'
import { awayFromDecks, type DeckLine } from '../../src/world/street-deck.ts'

// 上海的树：树冠不伸进楼、桥、站房和轨道，桥边的行道树又不能整段没有。大广场按自己的长宽分格。

after(() => { resetCity(null) })
const at = (path: string) => new URL(`../../data/shanghai/${path}`, import.meta.url), read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const square = (x: number, z: number, wideM: number, deepM = wideM) => [{ x, z }, { x: x + wideM, z }, { x: x + wideM, z: z + deepM }, { x, z: z + deepM }]
const tileOf = (own: object): StreetTile => ({ key: '0_0', box: [0, 0, 1000, 1000], buildings: [], roads: [], junctions: [], spots: [], areas: [], ...own }) as unknown as StreetTile // 只用到这几样
const grow = (tile: StreetTile, mask: RoomMask) => finish(growTile(tile, finish(createRoom([tile], mask))))
const crownM = (tree: Parameters<typeof crownOf>[0]): number => crownOf(tree).crownM / 2

test('桥边的行道树照桥边让：连成一排，树冠不过桥边；只有整条让的遮罩时一棵也没有', () => {
  // 一条 14 米宽的街，桥在街边外 6 米处并排走
  const tile = tileOf({ roads: [{ id: 7, name: '街', class: 'secondary', points: [{ x: 100, z: 500 }, { x: 900, z: 500 }], widthM: 14 }] })
  const edgeZ = 514, mask: RoomMask = { coverAt: (_x, z, m = 0) => (Math.abs(z - 519) < 12 + m ? 'track' : 'open'), isOnLine: () => false }
  const beside = (trees: readonly Flat[]) => trees.filter(({ z }) => z > 507 && z < 511)
  const old = beside(grow(tile, mask).trees), own = grow(tile, { ...mask, spareM: (_x, z, mostM) => Math.min(mostM, Math.max(0, edgeZ - z)) }).trees, row = beside(own).map(({ x }) => x).sort((a, b) => a - b)
  assert.equal(old.length, 0)
  assert.ok(row.length > 80, String(row.length))
  row.forEach((x, i) => { assert.ok(x - (row[i - 1] ?? x) < 35, `${x} 前面空了一段`) })
  for (const tree of own) if (tree.z < edgeZ) assert.ok(tree.z + crownM(tree) < edgeZ, `${tree.x}, ${tree.z}`)
})

test('挨着楼的树换小一号的，树冠不进墙', () => {
  const house = { id: 1, ring: square(200, 511, 500, 40), heightM: 18, use: 'slab' }, tile = tileOf({ buildings: [house], roads: [{ id: 7, name: '街', class: 'secondary', points: [{ x: 100, z: 500 }, { x: 900, z: 500 }], widthM: 14 }] })
  const open: RoomMask = { coverAt: () => 'open', isOnLine: () => false }, inWall = (trees: ReturnType<typeof grow>['trees']) => trees.filter((tree) => tree.x > 200 && tree.x < 700 && tree.z < 511 && tree.z + crownM(tree) > 511)
  const own = grow(tile, { ...open, spareM: (_x, _z, mostM) => mostM }).trees
  assert.ok(inWall(grow(tile, open).trees).length > 20)
  assert.deepEqual(inWall(own), [])
  assert.ok(own.filter(({ x, z }) => x > 200 && x < 700 && z > 507 && z < 511).length > 40)
})

test('虹口足球场一带的真街区：树冠都在楼和 3 号线桥外面，桥边留得住行道树', async () => {
  const city = read<ShanghaiCity>('city.json'), corridor = read<ShanghaiCorridor>('corridor.json'), network = read<MetroNetwork>('network.json')
  const mask = createCityMask({ ...city, rivers: [], parks: [], expressways: [] }, { ...corridor, roads: [], parks: [], water: [] }, network), onTrack = finish(tracksOf(network, createTrackHeights(network, read<TrackRise>('track-rise.json'))))
  const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  const x = 3074, z = -7471, spareM = (px: number, pz: number, mostM: number) => onTrack.awayM(px, pz, mostM)
  await tiles.want(x, z, 1400)
  const [tile] = tiles.near(x, z, 1), near = tiles.near(x, z, 760)
  assert.ok(tile)
  const treesBy = (own: RoomMask) => { const room = finish(createRoom(near, own)); return { room, trees: finish(growTile(tile, room)).trees } }
  const { room, trees } = treesBy({ ...mask, spareM }), byLine = (list: readonly Flat[]) => list.filter((p) => onTrack.awayM(p.x, p.z, 12) < 12).length
  assert.deepEqual(trees.filter((tree) => room.isInHouse(tree.x, tree.z, crownM(tree)) || spareM(tree.x, tree.z, 9) < crownM(tree)).map((tree) => [Math.round(tree.x), Math.round(tree.z)]), [])
  assert.ok(byLine(trees) > byLine(treesBy(mask).trees) + 10, `${byLine(trees)}`)
})

test('离桥面多远从桥沿算起，桥下是 0', () => {
  const p = (x: number, halfM: number) => ({ x, y: 9, z: 0, halfM, lanes: 2 }), awayM = awayFromDecks([{ points: [p(0, 6), p(100, 6)] } as unknown as DeckLine]) // 只看折点
  assert.equal(awayM({ x: 50, z: 10 }, 8), 4)
  assert.equal(awayM({ x: 50, z: 5 }, 8), 0)
  assert.equal(awayM({ x: 50, z: 60 }, 8), 8)
})

test('切成几块的大广场共用一个外框分格，小广场照旧', () => {
  const open: RoomMask = { coverAt: () => 'open', isOnLine: () => false }, areas = [{ id: 1, kind: 'plaza', ring: square(100, 100, 120) }, { id: 2, kind: 'plaza', ring: square(225, 100, 60, 50) }, { id: 3, kind: 'plaza', ring: square(600, 600, 30) }]
  const framesOf = grow(tileOf({ areas }), open).plots.filter(({ kind, skin }) => kind === 'plaza' && !skin).map(({ frame }) => frame)
  assert.equal(Math.round(framesOf[0]?.halfX ?? 0), 60)
  assert.equal(framesOf[1], framesOf[0])
  assert.equal(framesOf[2], undefined)
})

test('示意街道两边的浅绿地：上海走近了让给底下的草地，别的城照旧', () => {
  const alphaOf = (): string => yardMaterial(createCityUniforms(), { value: new Vector4() }).fragmentShader.split('gl_FragColor').at(-1) ?? ''
  assert.match(alphaOf(), /open \* smoothstep\(0\.35, 2\.2, foot\)\)/)
  resetCity({ id: 'beijing', files: {} })
  assert.match(alphaOf(), /open\)/)
  resetCity(null)
})
