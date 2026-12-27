// 首尔 6 号线那一种：一头是单向环，环口的站停两次。环先不收，只留环口到另一头这一段。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CityTrimLoop } from '../../src/line/city-pack.ts'
import { leaveLoops, type LoopWorld } from '../../tools/city-loops.ts'
import { cityUrl } from '../../tools/city-network.ts'
import type { RawElement } from '../../tools/shanghai-source.ts'

const loop: CityTrimLoop = { relation: 301, loop: '甲', arrive: 1, depart: 9, stations: ['丙', '丁'], quote: '到甲以后接着绕一圈，再开回去', source: 'wiki', note: '单向环，车到甲接着绕一圈' }
/** 点的位置，米。甲停两次：头一次在点 1，绕完在点 9；乙是另一头 */
const AT: Record<number, [number, number]> = { 1: [0, 0], 3: [-500, 0], 4: [-500, 500], 5: [0, 500], 8: [0, 200], 9: [5, 0], 2: [5, -1000], 12: [0, -1000], 0: [0, -200] }
type Map0 = { stops: Record<number, number[]>; order: Record<number, number[]>; ways: Record<number, number[]> }
function run(edit: (map: Map0) => void = () => {}, own: Partial<CityTrimLoop> = {}, world: Partial<LoopWorld> = {}) {
  const map: Map0 = { stops: { 301: [1, 3, 4, 9, 2], 302: [12, 1] }, order: { 301: [41, 42, 43, 44], 302: [45] }, ways: { 41: [1, 3], 42: [4, 3], 43: [4, 5, 8], 44: [8, 9, 2], 45: [12, 0, 1] } }
  edit(map)
  const names: Record<number, string> = { 1: '甲', 9: '甲', 3: '丙', 4: '丁', 2: '乙', 12: '乙' }
  const raw: RawElement[] = [301, 302].map((id): RawElement => ({ type: 'relation', id, tags: { ref: '6' }, members: [...(map.stops[id] ?? []).map((ref) => ({ type: 'node', ref, role: 'stop' })), ...(map.order[id] ?? []).map((ref) => ({ type: 'way', ref, role: '' }))] }))
  raw.push(...Object.entries(map.ways).map(([id, nodes]): RawElement => ({ type: 'way', id: Number(id), nodes, geometry: nodes.map((node) => { const [x, y] = AT[node] ?? [0, 0]; return { lat: y / 111_320, lon: x / 111_320 } }) })))
  const before = JSON.stringify(raw.filter(({ type }) => type === 'way'))
  leaveLoops(raw, [{ ...loop, ...own }], { nameOf: (node) => names[node], trainM: () => 160, missingOf: () => '环上依次停丙、丁', ...world })
  assert.equal(JSON.stringify(raw.filter(({ type }) => type === 'way')), before, '轨道一个点也不动')
  return raw.filter(({ type }) => type === 'relation').map(({ members = [] }) => ['node', 'way'].map((kind) => members.filter(({ type }) => type === kind).map(({ ref }) => ref)))
}

test('回程从绕完停的站台开始，往环开的到头一次停的站台为止；两处各是各的停靠点', () => {
  assert.deepEqual(run(), [[[9, 2], [44]], [[12, 1], [45]]])
})

test('站台后面停不下一列车的，多留环上的轨道', () => {
  assert.deepEqual(run(undefined, {}, { trainM: () => 300 })[0], [[9, 2], [43, 44]])
  assert.throws(() => run(undefined, {}, { trainM: () => 9000 }), /停不下 9000 m 的车/)
})

test('不是一头的单向环，或登记和地图对不上，都报错', () => {
  assert.throws(() => run((map) => { map.stops[301] = [9, 2] }), /绕一圈再停一次/)
  assert.throws(() => run((map) => { map.stops[301] = [1, 3, 4, 9] }), /不是一头的环/)
  assert.throws(() => run(undefined, { stations: ['丁', '丙'] }), /环上依次是 丙、丁/)
  assert.throws(() => run(undefined, { arrive: 9 }), /头一次停在 1/)
  assert.throws(() => run(undefined, { depart: 1 }), /绕完停在 9/)
  assert.throws(() => run(undefined, {}, { missingOf: () => '丁、丙没收' }), /没有照次序写进这条线的 missing/)
  assert.throws(() => run((map) => { map.stops[302] = [12, 9] }), /没有正好开到头一次停的站台为止的对向/)
  assert.throws(() => run((map) => { map.ways[43] = [4, 5] }), /轨道接不起来/)
  assert.throws(() => run((map) => { map.ways[44] = [8, 2] }), /停靠点 9 不在轨道上/)
  assert.throws(() => run(undefined, { relation: 999 }), /没有这条关系/)
})

test('登记缺原话、来源、停靠点，或说明没写单向和绕圈的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail()
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, trims: [{ ...loop, relation: pack.extract.relations[0], source, ...own }] } }).filter((text) => text.startsWith('截到尽头站的')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ relation: 1 }, { quote: undefined }, { quote: '绕圈' }, { source: 'nowhere' }, { source: undefined }, { arrive: undefined }, { depart: -1 }, { stations: ['丙'] }, { stations: ['丙', '丙'] }, { stations: ['丙', '甲'] }, { note: '有环' }, { keep: ['甲', '乙'] }, { change: '甲' }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})
