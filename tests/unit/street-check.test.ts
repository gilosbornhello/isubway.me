import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { packLine } from '../../src/line/shanghai-geo.ts'
import type { Track } from '../../src/line/shanghai-schema.ts'
import type { Flat, RealBuilding, RealRoad, StreetTile } from '../../src/line/street-tiles.ts'
import { checkStreets, decodeAll, LIMITS, readStreetFiles, tileProblems } from '../../tools/street-check.ts'

const DIR = fileURLToPath(new URL('../../data/shanghai/streets/', import.meta.url))
const flat = (...points: [number, number][]): Flat[] => points.map(([x, z]) => ({ x, z }))
const box = (x: number, z: number, m = 10): Flat[] => flat([x, z], [x, z + m], [x + m, z + m], [x + m, z])
const house = (over: Partial<RealBuilding> = {}): RealBuilding => ({ id: 1, ring: box(100, 100), heightM: 9, heightLevel: 'inferred', use: 'house', useLevel: 'inferred', ...over })
const road = (over: Partial<RealRoad> = {}): RealRoad => ({ id: 1, points: flat([0, 0], [50, 0]), class: 'residential', lanes: 2, lanesLevel: 'inferred', widthM: 7, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [-1, -1], ...over })
const tile = (over: Partial<StreetTile>): StreetTile => ({ key: 't0_0', box: [0, 0, 1000, 1000], buildings: [], roads: [], junctions: [], spots: [], areas: [], ...over })
/** 一条南北向的轨道，x = 500 */
const track = (structure: Track['structure']): Track => ({ way: 1, structure, level: 'public', source: 's', layerTag: null, points: packLine([[50_000, 0], [50_000, -100_000]]) })
const found = (over: Partial<StreetTile>, structure: Track['structure'] = 'elevated') => tileProblems([tile(over)], { tracks: [track(structure)] }).problems.join('\n')

test('街道校验：好的一格没有话说', () => assert.equal(found({ buildings: [house()], roads: [road()] }), ''))

test('街道校验：楼的外圈、位置、高度和等级', () => {
  assert.match(found({ buildings: [house({ ring: flat([0, 0], [10, 10], [10, 0], [0, 10]) })] }), /自交/)
  assert.match(found({ buildings: [house({ ring: box(100, 100).reverse() })] }), /逆时针/)
  assert.match(found({ buildings: [house({ ring: box(5000, 100) })] }), /跑出/)
  assert.match(found({ buildings: [house({ heightM: 900 })] }), /高度/)
  assert.match(found({ buildings: [house({ outlineLevel: 'inferred', useLevel: 'public' })] }), /标公开/)
})

test('街道校验：楼不压地面和高架轨道，车站除外，地下的不管', () => {
  const over = { ring: box(495, 300) }
  assert.match(found({ buildings: [house(over)] }), /轨道/)
  assert.equal(found({ buildings: [house({ ...over, use: 'station' })] }), '')
  assert.equal(found({ buildings: [house(over)] }, 'underground'), '')
})

test('街道校验：路的两头接得上，名字里没有网址和联系方式', () => {
  assert.match(found({ roads: [road({ ends: [-1, 77] })] }), /不存在的点/)
  assert.equal(found({ roads: [road({ ends: [-1, 77] })], junctions: [{ id: 77, at: { x: 50, z: 0 }, signals: false, crossings: 0 }] }), '')
  assert.equal(found({ roads: [road({ ends: [-1, 77] }), road({ id: 2, points: flat([50, 0], [90, 0]), ends: [77, -1] })] }), '')
  for (const name of ['www.a.example', '电话 021', '13800000000', 'a@b.example']) assert.match(found({ roads: [road({ name })] }), /联系方式/, name)
  assert.match(found({ spots: [{ kind: 'tree', at: { x: -5, z: 0 }, headingRad: 0 }] }), /跑出/)
})

test('街道校验：入库的上海数据通过，改一个字节就查得出', async () => {
  assert.match(await checkStreets(`${DIR}source.json`, ''), /上海/)
  const files = readStreetFiles(DIR), tiles = new Map(files.tiles), first = files.index.tiles[0]
  assert.ok(first)
  const key = `t${first[0]}_${first[1]}`, bad = Uint8Array.from(tiles.get(key) ?? []), problems: string[] = []
  bad[5] = (bad[5] ?? 0) ^ 1
  tiles.set(key, bad)
  tiles.set('t999_999', bad)
  decodeAll({ index: files.index, tiles }, problems)
  assert.deepEqual(problems, ['t999_999：目录里没有这一格', `${key}：内容与哈希不符`])
  assert.ok(files.index.tiles.every(([, , bytes]) => bytes <= LIMITS.tileBytes))
  assert.match(readFileSync(`${DIR}index.json`, 'utf8'), /OpenStreetMap contributors.*CC BY 4\.0/)
})

test('街道校验：范围里自己断掉的小片算零碎，被取数范围切断的不算', () => {
  const tiles = Array.from({ length: 60 }, (_, i) => tile({ key: `t${i}_0`, box: [i * 1000, 0, i * 1000 + 1000, 1000], roads: [road({ points: flat([i * 1000 + 100, 500], [i * 1000 + 200, 500]) })] })), none = { tracks: [] }
  assert.match(tileProblems(tiles, none).problems.join(), /零碎/)
  assert.match(tileProblems(tiles, none, () => true).problems.join(), /零碎/)
  assert.deepEqual(tileProblems(tiles, none, (x) => x % 1000 < 150).problems, [])
})
