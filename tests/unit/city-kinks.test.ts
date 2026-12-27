// 点歪的折点、列错次序的轨道：登记过、核得上才改，写错了和地图改好了都报错。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CityKink, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { dropKinks } from '../../tools/city-kinks.ts'
import { cityUrl } from '../../tools/city-network.ts'
import type { RawElement, SourceElement } from '../../tools/shanghai-source.ts'
import { blockRepeats, chainWays, repeatProblems } from '../../tools/city-ways.ts'

const M = 1 / 111_320 // 赤道上一米多少度
/** 从西到东的直轨，点 5 往北歪了 offM。点 1 和 9 是停靠点 */
const world = (offM: number, runM = 2): RawElement[] => [
  ...[1, 9].map((id): RawElement => ({ type: 'node', id, lat: 0, lon: 0, tags: { name: '甲' } })),
  { type: 'way', id: 21, tags: {}, nodes: [1, 4, 5, 6, 9], geometry: [[0, 0], [500, 0], [500 + runM, offM], [500 + runM * 2, 0], [900, 0]].map(([x = 0, y = 0]) => ({ lat: y * M, lon: x * M })) },
  { type: 'relation', id: 101, tags: {}, members: [{ type: 'way', ref: 21, role: '' }] },
]
const kink: CityKink = { relation: 101, way: 21, node: 5, shorterM: 4.2, source: 'osm-metro', note: '点歪了' }

test('略过点歪的折点，别的点不动', () => {
  const raw = world(3.8, 2.5); dropKinks(raw, [{ ...kink, shorterM: 4.1 }])
  assert.deepEqual(raw.find(({ id }) => id === 21)?.nodes, [1, 4, 6, 9])
})

test('是停靠点、是头尾、本来不折、离得太远、短得太多、长度没登记对、地图改好了，都报错', () => {
  const run = (change: Partial<CityKink>, raw = world(3.8, 2.5)) => () => dropKinks(raw, [{ ...kink, shorterM: 4.1, ...change }])
  assert.throws(run({ node: 7 }), /已经没有这个点，应删掉这条/)
  assert.throws(run({ node: 1 }), /是停靠点/)
  assert.throws(run({ relation: 102 }), /不走这条轨道/)
  assert.throws(run({ way: 22 }), /没有这条轨道/)
  assert.throws(run({ shorterM: 3 }), /略过以后短 4\.1 m，登记的是 3 m/)
  assert.throws(run({}, world(0.5)), /折角只有 28°，应删掉这条/)
  assert.throws(run({}, world(5.2, 5)), /离前后两点的连线 5\.2 m，超过 5 m/)
  assert.throws(run({}, world(4.9, 1)), /略过以后短 8\.0 m，超过 5 m/)
  const end = world(3.8, 2.5).filter(({ id }) => id !== 9), track = end.find(({ id }) => id === 21) ?? assert.fail()
  assert.throws(run({ node: 9 }, end), /是轨道的头或尾/)
  track.nodes?.splice(4, 0, 8); track.geometry?.splice(4, 0, { lat: 3 * M, lon: 506 * M })
  assert.throws(run({}, end), /略过以后折角还有/)
})

/** 轨道 20 两个方向都走，到点 1 分成两股；这个方向走 21，点 5 错开 5.4 米再往前 */
const split = (): RawElement[] => [
  { type: 'way', id: 20, tags: {}, nodes: [2, 1], geometry: [{ lat: 0, lon: -100 * M }, { lat: 0, lon: 0 }] },
  { type: 'way', id: 21, tags: {}, nodes: [1, 5, 9], geometry: [[0, 0], [0, 5.4], [154, 5.4]].map(([x = 0, y = 0]) => ({ lat: y * M, lon: x * M })) },
  { type: 'way', id: 22, tags: {}, nodes: [9, 1], geometry: [{ lat: 0, lon: 154 * M }, { lat: 0, lon: 0 }] },
  { type: 'relation', id: 101, tags: { ref: '7' }, members: [20, 21].map((ref) => ({ type: 'way', ref, role: '' })) }, { type: 'relation', id: 102, tags: { ref: '7' }, members: [22, 20].map((ref) => ({ type: 'way', ref, role: '' })) },
]
const splitKink: CityKink = { ...kink, shorterM: 5.3, splitM: 5.4, fixme: 'continue double tracks' }

test('单股变双股错开的，写了 splitM 和地图原话才放到 6 米', () => {
  const run = (change: Partial<CityKink> = {}, edit: (raw: RawElement[]) => RawElement[] = (raw) => raw) => { const raw = edit(split()); dropKinks(raw, [{ ...splitKink, ...change }], (node) => (node === 5 ? 'continue double tracks' : undefined)); return raw.find(({ id }) => id === 21)?.nodes }
  assert.deepEqual(run(), [1, 9])
  const { splitM: _splitM, fixme: _fixme, ...plain } = splitKink
  assert.throws(() => dropKinks(split(), [plain]), /超过 5 m/)
  assert.throws(() => run({ fixme: '别的话' }), /地图上的待改说明是“continue double tracks”/)
  assert.throws(() => run({ splitM: 5 }), /错开 5\.4 m，登记的是 5 m/)
  assert.throws(() => run({}, (raw) => raw.map((own) => (own.id === 102 ? { ...own, members: [{ type: 'way', ref: 22, role: '' }] } : own))), /不是一侧单股、一侧双股/)
  assert.throws(() => run({}, (raw) => raw.map((own) => (own.id === 102 ? { ...own, members: [21, 20].map((ref) => ({ type: 'way' as const, ref, role: '' })) } : own))), /不是一侧单股、一侧双股/)
  const wide = (yM: number) => (raw: RawElement[]) => raw.map((own) => (own.id === 21 ? { ...own, geometry: [[0, 0], [0, yM], [154, yM]].map(([x = 0, y = 0]) => ({ lat: y * M, lon: x * M })) } : own))
  assert.throws(() => run({ splitM: 6.4 }, wide(6.4)), /超过 6 m/)
  assert.throws(() => run({ splitM: 1.5 }, wide(1.5)), /用不着写 splitM/)
})

test('kinks 缺编号、长度、来源或说明的不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => id.startsWith('osm')) ?? assert.fail(), good = { ...kink, relation: pack.extract.relations[0], source }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, kinks: [{ ...good, ...own }] } }).filter((text) => text.startsWith('点歪的折点')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ relation: 1 }, { way: 0 }, { node: null }, { shorterM: null }, { shorterM: -1 }, { source: '没有这份' }, { note: '' }, { splitM: 5.4 }, { fixme: '原话' }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('轨道次序列错的按首尾相接重排，紧挨着的重复只留一条；别的情形都报错', () => {
  const ends = new Map<number, readonly [number, number]>([[1, [10, 20]], [2, [20, 30]], [3, [40, 30]], [4, [30, 50]], [5, [60, 70]]]), endsOf = (way: number) => ends.get(way) ?? assert.fail()
  const run = (ways: readonly number[], first = 1) => chainWays(ways, endsOf, '甲→乙', (order) => order[0] === first)
  assert.deepEqual([run([2, 1, 3]), run([1, 2, 3, 3]), run([2, 1, 3], 3)], [[1, 2, 3], [1, 2, 3], [3, 2, 1]])
  assert.throws(() => run([1, 2, 3]), /本来就接得上，应删掉这条更正/)
  assert.throws(() => run([3, 1, 2, 3]), /隔开的重复/)
  assert.throws(() => run([2, 1, 3, 4]), /不止一种接法/)
  assert.throws(() => run([2, 1, 5]), /不止一种接法，或接不起来/)
})

test('几条轨道连成一段重复列了几遍的，各留一条再接；中间夹着别的轨道的照旧报错', () => {
  const ends = new Map<number, readonly [number, number]>([[1, [10, 20]], [2, [20, 30]], [3, [40, 30]]]), endsOf = (way: number) => ends.get(way) ?? assert.fail()
  const run = (ways: readonly number[]) => chainWays(ways, endsOf, '甲→乙', (order) => order[0] === 1)
  assert.deepEqual([run([1, 2, 2, 1, 1, 2, 3]), run([1, 2, 3, 2, 3])], [[1, 2, 3], [1, 2, 3]])
  assert.throws(() => run([1, 2, 3, 1]), /隔开的重复/)
  assert.deepEqual([blockRepeats([1, 2, 2, 1, 1, 2, 3]), blockRepeats([1, 2, 2, 3]), blockRepeats([1, 2, 3, 1])], [[1, 2], [], []])
})

test('去掉连成一段的重复：要登记、写明是哪几条，理顺后和对向同一段相差不超过 5%', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')) as CityPack, node = (id: number, m: number, station: string) => ({ station, node: id, m })
  const elements = [{ type: 'way', id: 1, tags: {}, marks: [[0, 10], [1, 20]] }, { type: 'way', id: 2, tags: {}, marks: [[0, 20], [1, 30]] }, { type: 'relation', id: 9, tags: {}, ways: [1, 2, 2, 1, 1, 2, 3] }] as SourceElement[]
  const run = (note?: string, backM = 1030) => repeatProblems(elements, { ...pack, corrections: note === undefined ? [] : [{ element: 'relation/9', tag: 'ways:order', from: null, value: 'track', source: 'osm-tags', note }] }, { routes: [
    { id: 'a', opposite: 'b', relation: 9, stops: [node(10, 0, '甲'), node(30, 1000, '乙'), node(40, 2000, '丙')] }, { id: 'b', opposite: 'a', relation: 8, stops: [node(41, 0, '丙'), node(31, 1000, '乙'), node(11, 1000 + backM, '甲')] },
  ] as unknown as CityNetwork['routes'] })
  assert.deepEqual(run('去掉重复的 1、2'), [])
  assert.match(run().join(), /没有登记次序/)
  assert.match(run('去掉重复的 1').join(), /没有写明去掉了重复的轨道 2/)
  assert.match(run('去掉重复的 1、2', 1300).join(), /相差超过 5%/)
})
