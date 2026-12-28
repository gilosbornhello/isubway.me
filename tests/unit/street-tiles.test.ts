import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { NotReached } from '../../src/line/again.ts'
import { decodeTile, pointId, STEPS } from '../../src/line/street-tiles-codec.ts'
import { createStreetTiles, fileHash, loadStreetTiles, unpackTile, type StreetIndex, type StreetSource } from '../../src/line/street-tiles-load.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { encodeTile, type DraftJunction, type DraftTile } from '../../tools/street-encode.ts'

const copyOf = (data: Uint8Array): ArrayBuffer => Uint8Array.from(data).buffer
const streets = new URL('../../data/shanghai/streets/', import.meta.url)
const disk: StreetSource = {
  index: async () => JSON.parse(readFileSync(new URL('index.json', streets), 'utf8')) as unknown,
  tile: async (key) => copyOf(readFileSync(new URL(`tiles/${key}.bin`, streets))),
}
const atOnce = async () => {}
/** 3 号线赤峰路站，高架 */
const CHIFENG = { x: 3417, z: -8435 }

const junction: DraftJunction = { at: [-4000 + 400, 8000 + 80], signals: true, crossings: 3 }, outside: DraftJunction = { at: [-4000 - 12, 8000 + 80], signals: false, crossings: 0 }
const draft: DraftTile = {
  i: -1, j: 2, junctions: [junction],
  buildings: [
    { ring: [[-3000, 9000], [-3000, 9040], [-2900, 9040], [-2900, 9000]], heightM: 18.25, heightLevel: 'public', use: 'slab', useLevel: 'inferred' },
    { ring: [[-4010, 8000], [-4010, 8040], [-3990, 8040]], heightM: 632, heightLevel: 'inferred', outlineLevel: 'inferred', use: 'station', useLevel: 'public', name: '某某路' },
  ],
  roads: [{ points: [[-4000 - 12, 8080], [-3800, 8090], [-3600, 8080]], class: 'secondary', lanes: 4, lanesLevel: 'public', widthM: 15, oneway: true, bridge: true, tunnel: false, layer: -1, name: '某某路', ends: [outside, junction] },
    { points: [[-3600, 8000], [-3500, 8000]], class: 'footway', lanes: 0, lanesLevel: 'inferred', widthM: 2, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [null, 'point'] }],
  spots: [{ kind: 'tree', at: [-3999, 8001], headingRad: 0 }, { kind: 'crossing', at: [-1, 11_999], headingRad: Math.PI / 2 }],
  areas: [{ kind: 'residential', ring: [[-4000, 8000], [-4000, 12_000], [0, 12_000], [0, 8000]] }, { kind: 'water', ring: [[-300, 8100], [-300, 8200], [-200, 8200]], name: '某河' }],
}
async function decoded(own: DraftTile): Promise<StreetTile> {
  const steps = decodeTile(await unpackTile(copyOf(encodeTile(own))), own.i, own.j)
  for (;;) { const step = steps.next(); if (step.done) return step.value }
}

test('街道格子：写进去的读出来一样', async () => {
  const tile = await decoded(draft)
  assert.deepEqual([tile.key, ...tile.box], ['t-1_2', -1000, 2000, 0, 3000])
  const slab = tile.buildings.find((b) => b.use === 'slab'), named = tile.buildings.find((b) => b.use === 'station')
  assert.deepEqual(slab?.ring, [{ x: -750, z: 2250 }, { x: -750, z: 2260 }, { x: -725, z: 2260 }, { x: -725, z: 2250 }])
  assert.deepEqual([slab?.heightM, slab?.heightLevel, slab?.useLevel, named?.heightM, named?.heightLevel, named?.name], [18.25, 'public', 'inferred', 632, 'inferred', '某某路'])
  assert.deepEqual([slab?.outlineLevel, named?.outlineLevel], [undefined, 'inferred'])
  const road = tile.roads.find((r) => r.class === 'secondary'), walk = tile.roads.find((r) => r.class === 'footway')
  assert.deepEqual([road?.lanes, road?.lanesLevel, road?.widthM, road?.oneway, road?.bridge, road?.tunnel, road?.layer, road?.name], [4, 'public', 15, true, true, false, -1, '某某路'])
  assert.deepEqual(road?.points.map(({ x, z }) => [x, z]), [[-1003, 2020], [-950, 2022.5], [-900, 2020]])
  assert.deepEqual(road?.ends, [pointId(-4012, 8080), pointId(-3600, 8080)])
  assert.deepEqual(walk?.ends, [-1, pointId(-3500, 8000)])
  assert.deepEqual(tile.junctions, [{ id: pointId(-3600, 8080), at: { x: -900, z: 2020 }, signals: true, crossings: 3 }], '邻格的路口不重复列')
  assert.deepEqual(tile.spots.map(({ kind, at, headingRad }) => [kind, at.x, at.z, headingRad]), [['crossing', -0.25, 2999.75, Math.PI / 2], ['tree', -999.75, 2000.25, 0]])
  assert.deepEqual(tile.areas.map(({ kind, name }) => [kind, name]), [['residential', undefined], ['water', '某河']], '面的先后不变')
  assert.equal(new Set(tile.buildings.map(({ id }) => id)).size, 2)
})

test('街道格子：坏文件说清楚，不死循环', async () => {
  const bytes = await unpackTile(copyOf(encodeTile(draft)))
  const drain = (own: Uint8Array) => { for (const steps = decodeTile(own, -1, 2); !steps.next().done;) { /* 走完 */ } }
  assert.throws(() => drain(bytes.subarray(0, bytes.length - 3)), /断了/)
  assert.throws(() => drain(Uint8Array.from([...bytes, 0])), /多出/)
  assert.throws(() => drain(Uint8Array.from([99])), /格式版本/)
})

test('街道载入：3 号线虹口足球场到大柏树有楼、有路、有路口', async () => {
  const tiles = await loadStreetTiles(disk, { nextFrame: atOnce })
  assert.equal(tiles.covers(CHIFENG.x, CHIFENG.z), true, '不用先读格子就能答')
  assert.deepEqual(tiles.near(CHIFENG.x, CHIFENG.z, 300), [])
  await tiles.want(CHIFENG.x, CHIFENG.z, 300)
  const near = tiles.near(CHIFENG.x, CHIFENG.z, 300), all = <K extends 'buildings' | 'roads' | 'junctions' | 'spots'>(key: K) => near.flatMap((tile): readonly StreetTile[K][number][] => tile[key])
  assert.ok(all('buildings').length > 300 && all('roads').length > 300 && all('junctions').some(({ signals }) => signals))
  assert.ok(all('buildings').some(({ use, name }) => use === 'station' && name?.includes('赤峰路')))
  assert.equal(tiles.near(CHIFENG.x, CHIFENG.z, 300)[0], near[0], '同一格给同一个对象')
  assert.equal(tiles.covers(200_000, 0), false)
  tiles.dispose()
  assert.deepEqual(tiles.near(CHIFENG.x, CHIFENG.z, 300), [])
})

async function smallCity(): Promise<{ index: StreetIndex; files: Map<string, ArrayBuffer> }> {
  const files = new Map<string, ArrayBuffer>(), rows: StreetIndex['tiles'][number][] = []
  for (let i = 0; i < 6; i++) {
    const west = i * STEPS, file = copyOf(encodeTile({ i, j: 0, roads: [], junctions: [], spots: [], areas: [], buildings: Array.from({ length: 400 }, (_, n) => ({ ring: [[west + n, 0], [west + n, 40], [west + n + 40, 40]], heightM: 9, heightLevel: 'inferred', use: 'house', useLevel: 'inferred' })) }))
    files.set(`t${i}_0`, file)
    rows.push([i, 0, file.byteLength, await fileHash(file), '1000000000000000'])
  }
  return { files, index: { ...(await disk.index() as StreetIndex), tiles: rows } }
}
const sourceOf = (files: ReadonlyMap<string, ArrayBuffer>, asked: string[] = []) => ({ tile: async (key: string) => { asked.push(key); const own = files.get(key); if (!own) throw new Error('没有'); return own } })

test('街道载入：一帧里解码不超过限额，几格同时来也共用一份', async () => {
  const { index, files } = await smallCity()
  let clock = 0, sliceFrom = 0, worst = 0, frames = 0
  const tiles = createStreetTiles(index, sourceOf(files), {
    budgetMs: 4, now: () => (clock += 0.5), nextFrame: async () => { worst = Math.max(worst, clock - sliceFrom); clock += 12; sliceFrom = clock; frames++ },
  })
  await tiles.want(3000, 500, 3000)
  assert.equal(tiles.near(3000, 500, 3000).length, 6)
  assert.ok(frames > 20 && worst <= 4, `最长一段 ${worst} ms，${frames} 帧`)
})

test('街道载入：同一格同时要两次只读一次；读不到就答没有数据，过一会儿再读', async () => {
  const { index, files } = await smallCity(), asked: string[] = [], broken = files.get('t1_0')
  let time = 0
  files.delete('t1_0')
  const tiles = createStreetTiles(index, sourceOf(files, asked), { nextFrame: atOnce, now: () => time })
  await Promise.all([tiles.want(500, 500, 100), tiles.want(500, 500, 100)])
  assert.deepEqual(asked, ['t0_0'])
  assert.equal(tiles.covers(1100, 100), true)
  await tiles.want(1500, 500, 100)
  assert.deepEqual(asked, ['t0_0', 't1_0', 't1_0'], '断一下网，多试一次')
  assert.equal(tiles.covers(1100, 100), false, '读不到就退回示意')
  if (broken) files.set('t1_0', broken)
  await tiles.want(1500, 500, 100)
  assert.equal(asked.length, 3, '不会每帧都去撞')
  time += 11_000
  await tiles.want(1500, 500, 100)
  assert.equal(tiles.near(1500, 500, 100).length, 1)
  assert.equal(tiles.covers(1100, 100), true)
})

test('街道载入：内容被改过的不用；内存里只留附近的', async () => {
  const { index, files } = await smallCity()
  files.set('t3_0', copyOf(encodeTile({ ...draft, i: 3, j: 0, roads: [], junctions: [] })))
  const tiles = createStreetTiles(index, sourceOf(files), { nextFrame: atOnce, keep: 2 })
  await tiles.want(3500, 500, 100)
  assert.deepEqual(tiles.near(3500, 500, 100), [])
  for (const x of [500, 1500, 2500]) await tiles.want(x, 500, 100)
  assert.deepEqual(tiles.near(1500, 500, 5000).map(({ key }) => key), ['t1_0', 't2_0'])
})

test('街道载入：文件或地址不对当场在控制台说一声，只说一次；没连上的先重读，再不行才说', async (t) => {
  const said = t.mock.method(console, 'error', () => undefined), { index, files } = await smallCity()
  const wrong = createStreetTiles(index, { tile: () => Promise.reject(new TypeError('Invalid URL')) }, { nextFrame: atOnce })
  await wrong.want(500, 500, 100)
  await wrong.want(1500, 500, 100)
  assert.equal(said.mock.callCount(), 1)
  let time = 0, isBroken = true
  const good: Pick<StreetSource, 'tile'> = sourceOf(files), weak = { tile: (key: string, hash: string) => (isBroken ? Promise.reject(new NotReached('断了')) : good.tile(key, hash)) }
  const once = createStreetTiles(index, weak, { nextFrame: atOnce, now: () => time })
  await once.want(500, 500, 100)
  isBroken = false; time += 11_000
  await once.want(500, 500, 100)
  assert.equal(once.near(500, 500, 100).length, 1)
  assert.equal(said.mock.callCount(), 1, '重读读到了，不算失败')
  isBroken = true
  const never = createStreetTiles(index, weak, { nextFrame: atOnce, now: () => time })
  await never.want(500, 500, 100)
  assert.equal(said.mock.callCount(), 1)
  time += 11_000
  await never.want(500, 500, 100)
  assert.equal(said.mock.callCount(), 2)
})
