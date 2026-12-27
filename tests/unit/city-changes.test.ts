// 一条线中途要换车，地图画成一条关系：在换车站的站台截成两条线，各用各的车。没有写明必须换车的、两头用一样车的，都不许截。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CityTrimChange } from '../../src/line/city-pack.ts'
import { splitAtChanges, type ChangeWorld } from '../../tools/city-changes.ts'
import { cityUrl } from '../../tools/city-network.ts'
import type { RawElement } from '../../tools/shanghai-source.ts'

const NOTE = '资料写明乘客必须在乙换车'
const there: CityTrimChange = { relation: 101, change: '乙', lines: ['l7', 'l7b'], vehicles: ['大车 6 节', '小车 3 节'], source: 'wiki', note: NOTE }
const back: CityTrimChange = { ...there, relation: 102, lines: ['l7b', 'l7'], vehicles: ['小车 3 节', '大车 6 节'] }
const AT: Record<number, [number, number]> = { 1: [0, 0], 4: [900, 0], 2: [1000, 0], 5: [1100, 0], 3: [2000, 0], 11: [0, 5], 12: [1000, 5], 13: [2000, 5] }

/** 甲乙丙一线排开。去程的乙在轨道 22 中间，回程的乙正好在两条轨道相接处 */
function setup() {
  const members = (stops: number[], ways: number[]) => [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))]
  const ways: Record<number, number[]> = { 21: [1, 4], 22: [5, 2, 4], 23: [5, 3], 31: [13, 12], 32: [12, 11] }
  return {
    ways, there: members([1, 2, 3], [21, 22, 23]), back: members([13, 12, 11], [31, 32]), names: { 1: '甲', 2: '乙', 3: '丙', 11: '甲', 12: '乙', 13: '丙' } as Record<number, string>,
    world: { refs: { l7: '7', l7b: '7B' }, cars: { l7: [6], l7b: [3] }, nameOf: (node: number) => ({ 1: '甲', 2: '乙', 3: '丙', 11: '甲', 12: '乙', 13: '丙' } as Record<number, string>)[node] } as ChangeWorld,
  }
}
function run(edit: (map: ReturnType<typeof setup>) => void = () => {}, trims: readonly CityTrimChange[] = [there, back]) {
  const map = setup()
  edit(map)
  const place = (node: number) => { const [x, y] = AT[node] ?? [0, 0]; return { lat: y / 111_320, lon: x / 111_320 } }
  const raw: RawElement[] = [{ type: 'relation', id: 101, tags: { name: '七号线', 'name:en': 'Line 7', ref: '7', colour: '#123456' }, members: map.there }, { type: 'relation', id: 102, tags: { name: '七号线回程', ref: '7' }, members: map.back },
    ...Object.entries(map.ways).map(([id, nodes]): RawElement => ({ type: 'way', id: Number(id), nodes, geometry: nodes.map(place) }))]
  splitAtChanges(raw, trims, map.world)
  return raw.filter(({ type }) => type === 'relation')
}
const refsOf = ({ members = [] }: RawElement, kind: string) => members.filter(({ type }) => type === kind).map(({ ref }) => ref)

test('在换车站截成两条：两头都停这一站，站序接起来和原来一样，编号还是地图那一条的', () => {
  const parts = run()
  assert.deepEqual(parts.map(({ id, tags }) => [id, tags?.ref, tags?.from, tags?.to]), [[101, '7', '甲', '乙'], [101, '7B', '乙', '丙'], [102, '7B', '丙', '乙'], [102, '7', '乙', '甲']])
  assert.deepEqual(parts.map((own) => refsOf(own, 'node')), [[1, 2], [2, 3], [13, 12], [12, 11]])
  assert.deepEqual(parts.map(({ tags }) => [tags?.name, tags?.['name:en'], tags?.colour])[1], ['7B: 乙 → 丙', undefined, '#123456'])
})

test('站在轨道中间的，那条轨道两头都留，不切开；站在相接处的，一头一条', () => {
  assert.deepEqual(run().map((own) => refsOf(own, 'way')), [[21, 22], [22, 23], [31], [32]])
})

test('首末站之间的里程，两条加起来和原来相同', () => {
  const lengthOf = (nodes: readonly number[]) => nodes.slice(1).reduce((sum, node, i) => { const [a, b] = [AT[nodes[i] ?? 0], AT[node]]; return a && b ? sum + Math.hypot(b[0] - a[0], b[1] - a[1]) : assert.fail() }, 0)
  const [first, second] = run()
  assert.ok(first && second)
  assert.equal(lengthOf([1, 4, 2]) + lengthOf([2, 5, 3]), lengthOf([1, 4, 2, 5, 3]))
  assert.equal(refsOf(first, 'node').at(-1), refsOf(second, 'node')[0], '截点是同一个停靠点')
})

test('不该截的都报错', () => {
  const swapped = (own: Partial<CityTrimChange>, other: Partial<CityTrimChange> = {}) => () => run(undefined, [{ ...there, ...own }, { ...back, ...other }])
  assert.throws(() => run(undefined, [there]), /对向那条没有登记/)
  assert.throws(() => run((map) => { map.back = map.back.filter(({ ref }) => ref !== 11) }), /换车站是头一站或末一站|站序不是正好倒过来/)
  assert.throws(swapped({ change: '丁' }, { change: '丁' }), /站序里没有 丁/)
  assert.throws(swapped({ change: '甲' }, { change: '甲' }), /换车站是头一站或末一站，应删掉这条/)
  assert.throws(swapped({ relation: 103 }), /没有关系 103/)
  assert.throws(swapped({ lines: ['l7', 'l8'] }, { lines: ['l8', 'l7'] }), /没有线路 l8/)
  assert.throws(() => run((map) => { map.world = { ...map.world, cars: { l7: [6], l7b: [6] } } }), /登记的是 小车 3 节，车辆资料写 6 节/)
  assert.throws(swapped({ vehicles: ['大车 6 节', '大车 6 节'] }, { vehicles: ['大车 6 节', '大车 6 节'] }), /两头用一样的车，不用截/)
  assert.throws(() => run((map) => { map.ways[23] = [9, 3] }), /轨道接不起来/)
  assert.throws(() => run((map) => { map.ways[22] = [5, 4] }), /停靠点不在轨道上/)
})

test('换车站的登记缺线路、车、公开来源，或说明没写必须换车的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), [l1 = '', l2 = ''] = Object.keys(pack.lines), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail()
  const good = { ...there, relation: pack.extract.relations[0], lines: [l1, l2], source }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, trims: [{ ...good, ...own }] } }).filter((text) => text.startsWith('截到尽头站的')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ relation: 1 }, { change: '' }, { lines: [l1, l1] }, { lines: [l1, 'nowhere'] }, { lines: [l1] }, { vehicles: ['大车 6 节'] }, { vehicles: ['大车 6 节', '大车 6 节'] }, { source: 'nowhere' }, { note: '有的车到这里为止' }, { keep: ['甲', '乙'] }, { beyond: 5 }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

// 德里粉线那一种：绕城一圈的车和支线的车一样，公开资料写明要换站台，地图画成一个“6”字。换车站停两次，四股道各停一股。
const QUOTE = 'passengers have to change platforms at 乙 to continue on the main route'
const ringThere: CityTrimChange = { relation: 201, change: '乙', at: 2, ring: { stop: 42, name: '七号线外环' }, lines: ['l7b', 'l7'], vehicles: ['大车 6 节', '大车 6 节'], quote: QUOTE, source: 'wiki', note: '资料写明必须在乙换车，两头用一样的车' }
const ringBack: CityTrimChange = { ...ringThere, relation: 202, at: 52, ring: { stop: 32, name: '七号线内环' }, lines: ['l7', 'l7b'] }

/** 去程：甲在支线上，过乙的 4 号站台（点 2），经道岔 25 绕圈，回到乙的 1 号站台（点 42）。回程反过来，乙的 2 号站台（点 32）绕圈，再到 3 号站台（点 52） */
function runRing(edit: (map: { stops: Record<number, number[]>; order: Record<number, number[]>; ways: Record<number, number[]> }) => void = () => {}, trims: readonly CityTrimChange[] = [ringThere, ringBack], cars: ChangeWorld['cars'] = { l7: [6], l7b: [6] }) {
  const map = { stops: { 201: [1, 2, 60, 61, 42], 202: [32, 71, 70, 52, 11] }, order: { 201: [21, 25, 26, 27], 202: [35, 36, 37, 38] }, ways: { 21: [1, 2, 5], 25: [5, 6], 26: [6, 60], 27: [60, 61, 42, 6], 35: [33, 32, 71], 36: [71, 70, 33], 37: [33, 34], 38: [34, 52, 11] } as Record<number, number[]> }
  edit(map)
  const names: Record<number, string> = { 1: '甲', 2: '乙', 42: '乙', 32: '乙', 52: '乙', 60: '丙', 70: '丙', 61: '丁', 71: '丁', 11: '甲' }
  const raw: RawElement[] = [201, 202].map((id): RawElement => ({ type: 'relation', id, tags: { ref: '7', colour: '#123456' }, members: [...(map.stops[id as 201] ?? []).map((ref) => ({ type: 'node', ref, role: 'stop' })), ...(map.order[id as 201] ?? []).map((ref) => ({ type: 'way', ref, role: '' }))] }))
  raw.push(...Object.entries(map.ways).map(([id, nodes]): RawElement => ({ type: 'way', id: Number(id), nodes })))
  splitAtChanges(raw, trims, { refs: { l7: '7', l7b: '7B' }, cars, nameOf: (node) => names[node] })
  return raw.filter(({ type }) => type === 'relation')
}

test('圈和支线：支线到换车站为止；圈从自己的站台出、回同一个站台，只剩能闭合的轨道', () => {
  const parts = runRing()
  assert.deepEqual(parts.map(({ id, tags }) => [id, tags?.ref, tags?.name, tags?.roundtrip]), [[201, '7B', '7B: 甲 → 乙', undefined], [201, '7', '七号线外环', 'yes'], [202, '7', '七号线内环', 'yes'], [202, '7B', '7B: 乙 → 甲', undefined]])
  assert.deepEqual(parts.map((own) => refsOf(own, 'node')), [[1, 2], [42, 60, 61, 42], [32, 71, 70, 32], [52, 11]])
  assert.deepEqual(parts.map((own) => refsOf(own, 'way')), [[21], [26, 27], [35, 36], [38]], '连着支线的道岔不归圈，也不归支线')
})

test('圈和支线：缺原话、缺截在哪个停靠点、写错站台、圈闭合不了的，都报错', () => {
  const both = (own: Partial<CityTrimChange>) => () => runRing(undefined, [{ ...ringThere, ...own }, { ...ringBack, ...own }])
  assert.throws(both({ quote: undefined }), /把原话写进 quote/)
  assert.throws(both({ at: undefined }), /停两次，要写在哪一个停靠点截/)
  assert.throws(() => runRing(undefined, [{ ...ringThere, at: 42 }, ringBack]), /换车站是头一站或末一站/)
  assert.throws(() => runRing(undefined, [{ ...ringThere, at: 60 }, ringBack]), /停靠点 60 不是 乙/)
  assert.throws(both({ ring: undefined }), /停两次，要写圈的首末停在哪一个停靠点/)
  assert.throws(() => runRing(undefined, [{ ...ringThere, ring: { stop: 2, name: '七号线外环' } }, ringBack]), /圈的首末不停在 2/)
  assert.throws(() => runRing((map) => { map.ways[27] = [60, 61, 42, 8] }), /圈的轨道闭合不了/)
  assert.throws(() => runRing((map) => { map.ways[26] = [6, 9]; map.ways[27] = [9, 61, 42, 6] }), /圈上的 丙 不在剩下的轨道上/)
  assert.throws(() => runRing(undefined, undefined, { l7: [6], l7b: [4] }), /登记的是 大车 6 节，车辆资料写 4 节/)
  assert.throws(() => run(undefined, [{ ...there, at: 2 }, { ...back, at: 12 }]), /只停一次，不用写在哪一个停靠点截/)
  assert.throws(() => run(undefined, [{ ...there, quote: QUOTE }, back]), /两头的车不一样，不用写原话/)
})

test('同样的车：格式里原话、来源缺一样就不收；停两次的两样要一起写', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), [l1 = '', l2 = ''] = Object.keys(pack.lines), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail()
  const good = { ...ringThere, relation: pack.extract.relations[0], lines: [l1, l2], source }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, trims: [{ ...good, ...own }] } }).filter((text) => text.startsWith('截到尽头站的')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ quote: undefined }, { quote: '' }, { quote: '要换' }, { source: undefined }, { source: 'nowhere' }, { at: undefined }, { ring: undefined }, { at: -1 }, { ring: { stop: 42 } }, { ring: { name: '外环' } }, { vehicles: ['大车 6 节', '小车 4 节'] }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})
