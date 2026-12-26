// 车进了尽头站换头再开走，截到尽头站为止。能一路开过去的、要切开轨道的、停不下整列车的、没写清截掉哪站的，都不许截。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CityNetwork, type CityPack, type CityTrim, type CityTrimBeyond, type CityTrimKeep } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { cutEnds, trimTracks } from '../../tools/city-trims.ts'
import type { RawElement } from '../../tools/shanghai-source.ts'

type Member = { type: string; ref: number; role: string }
const relation = (stops: number[], ways: number[]): Member[] => [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))]
const names: Record<number, string> = { 1: '甲', 2: '机场', 3: '丙' }, NOTE = '在机场换头再开到丙，2027-01-11 的时刻表，时段未知'
const there: CityTrimKeep = { relation: 101, keep: ['甲', '机场'], source: 'osm-tags', note: NOTE }, back: CityTrimKeep = { relation: 102, keep: ['机场', '甲'], source: 'osm-tags', note: NOTE }

/** 甲在西，机场在尽头，中间 5 是道岔。去丙要从机场退回 5 再走 23。轨道 22 从 5 到机场 */
function setup() {
  return { nodes: { 21: [1, 5], 22: [5, 2], 23: [5, 3] } as Record<number, number[]>, at: { 1: [0, 0], 5: [2000, 0], 2: [2245, 0], 3: [1000, 300] } as Record<number, [number, number]>, stops: [[1, 2, 3], [3, 2, 1]], ways: [[21, 22, 22, 23], [23, 22, 22, 21]], trainM: 213, missing: '开到丙的没有收' }
}
function run(change: (map: ReturnType<typeof setup>) => void = () => {}, trims: CityTrim[] = [there, back]) {
  const map = setup()
  change(map)
  const out = trimTracks(new Map([101, 102].map((id, i) => [id, relation(map.stops[i] ?? [], map.ways[i] ?? [])])), trims, {
    nameOf: (id) => names[id], nodesOf: (id) => map.nodes[id] ?? [], placeOf: (id) => { const [x, y] = map.at[id] ?? [0, 0]; return { lat: y / 111_320, lon: x / 111_320 } }, trainM: () => map.trainM, missingOf: () => map.missing,
  })
  return [101, 102].map((id) => (out.get(id) ?? []).map(({ ref }) => ref))
}

test('两个方向各截各的，只留到机场的站和轨道，停靠点一个也不挪', () => {
  assert.deepEqual(run(), [[1, 2, 21, 22], [2, 1, 22, 21]])
})

test('不折回的、要切开轨道的、停不下整列车的，不许截', () => {
  assert.throws(() => run((map) => { map.nodes[23] = [2, 3]; map.at[3] = [3000, 0]; map.ways = [[21, 22, 23], [23, 22, 21]] }), /只折 0°，车能开过去，不许截/)
  assert.throws(() => run((map) => { map.nodes[22] = [5, 2, 6]; map.at[6] = [2300, 0] }), /要切开一条轨道/)
  assert.throws(() => run((map) => { map.trainM = 246 }), /尽头那条轨道只有 245 m，停不下 246 m 的车/)
  assert.throws(() => run((map) => { map.nodes[22] = [9, 2] }), /轨道接不起来/)
})

test('只登记一个方向、站序写反、本来就到这里、没写截掉哪站，都报错', () => {
  assert.throws(() => run(() => {}, [there]), /对向那条没有登记/)
  assert.throws(() => run((map) => { map.stops[1] = [2, 1] }), /对向那条没有登记，或站序不是正好倒过来/)
  assert.throws(() => run(() => {}, [{ ...there, keep: ['机场', '甲'] }, back]), /先后和行车方向相反/)
  assert.throws(() => run(() => {}, [{ ...there, keep: ['甲', '丁'] }, back]), /站序里没有 丁/)
  assert.throws(() => run(() => {}, [{ ...there, relation: 103 }, back]), /没有关系 103/)
  assert.throws(() => run((map) => { map.stops = [[1, 2], [2, 1]] }), /本来就到这两站为止，应删掉这条/)
  assert.throws(() => run((map) => { map.missing = '' }), /截掉的 丙 没有写进这条线的 missing/)
})

const read = <T>(file: string) => JSON.parse(readFileSync(cityUrl('sfbay', file), 'utf8')) as T // 格式由 data:check 核对
test('湾区红线两个方向都到旧金山国际机场为止，停车点就在线路尽头，没有挪过', { skip: !existsSync(cityUrl('sfbay', 'network.json')) }, () => {
  const pack = read<CityPack>('pack.json'), network = read<CityNetwork>('network.json'), red = network.routes.filter(({ line }) => line === 'red')
  assert.equal(red.length, 2)
  for (const { stops, lengthM } of red) {
    const first = stops[0] ?? assert.fail(), last = stops.at(-1) ?? assert.fail(), airport = [first, last].filter(({ station }) => station.endsWith('san-francisco-international-airport'))
    assert.deepEqual(airport.map(({ node, m }) => [node, m]), [[257176382, airport[0] === first ? 0 : lengthM]])
  }
  const [trim] = pack.extract.trims ?? []
  if (!trim) assert.fail()
  const problems = (change: Partial<CityTrimKeep>) => packProblems({ ...pack, extract: { ...pack.extract, trims: [{ ...trim, ...change }] } }).filter((text) => text.includes('截到尽头站的'))
  assert.equal(problems({}).length, 0)
  for (const change of [{ relation: 1 }, { keep: ['甲', '甲'] as const }, { source: 'nowhere' }, { note: '在机场换头，时段未知' }]) assert.equal(problems(change).length, 1)
})

/** 首站 1 在 200 米处。轨道 31 从 6 往西到折点 5，折回来往东；32 接着到末站 2 */
function endSetup() {
  const at: Record<number, [number, number]> = { 6: [30, 2], 5: [0, 0], 7: [100, 0], 1: [200, 0], 8: [900, 0], 2: [1000, 0], 9: [1200, 0] }, place = ([x, y]: [number, number]) => ({ lat: y / 111_320, lon: x / 111_320 })
  return { at, ways: { 31: [6, 5, 7, 1, 8], 32: [8, 2, 9] } as Record<number, number[]>, members: relation([1, 2], [31, 32]), others: [] as number[], trainM: 118, place }
}
const beyond: CityTrimBeyond = { relation: 201, way: 31, beyond: 5, cutM: 30.1, source: 'osm-tags', note: '推定，站外折回去' }
function cut(change: (map: ReturnType<typeof endSetup>) => void = () => {}, trim: Partial<CityTrimBeyond> = {}) {
  const map = endSetup()
  change(map)
  const raw: RawElement[] = [{ type: 'relation', id: 201, members: map.members }, { type: 'relation', id: 202, members: relation([], map.others) }, ...Object.entries(map.ways).map(([id, nodes]): RawElement => ({ type: 'way', id: Number(id), nodes: [...nodes], geometry: nodes.map((node) => map.place(map.at[node] ?? [0, 0])) }))]
  cutEnds(raw, [{ ...beyond, ...trim }], () => map.trainM)
  return raw.filter(({ type }) => type === 'way').map(({ nodes }) => nodes)
}

test('首站之前、末站之后折回去的一截剪掉，轨道倒着画的也一样，站和站之间的点不动', () => {
  assert.deepEqual(cut(), [[5, 7, 1, 8], [8, 2, 9]])
  assert.deepEqual(cut((map) => { map.ways[31]?.reverse() }), [[8, 1, 7, 5], [8, 2, 9]])
  assert.deepEqual(cut((map) => { map.members = relation([2, 1], [32, 31]) }), [[5, 7, 1, 8], [8, 2, 9]], '在末尾的')
})

test('不该剪的头尾都报错：不折回、在两站之间、太长、米数不对、停不下车、别的关系也走、剪完还有折角', () => {
  assert.throws(() => cut((map) => { map.at[6] = [-30, 0] }), /只折 0°，车能开过去，应删掉这条/)
  assert.throws(() => cut((map) => { map.at[8] = [150, 5] }, { beyond: 8, way: 31 }), /在首末两座站之间，不许剪/)
  assert.throws(() => cut((map) => { map.at[6] = [151, 2] }), /超过 150 m/)
  assert.throws(() => cut(undefined, { cutM: 40 }), /要剪掉 30\.1 m，登记的是 40 m/)
  assert.throws(() => cut((map) => { map.trainM = 201 }), /剪完首站停车点外面只剩 200 m，停不下 201 m 的车/)
  assert.throws(() => cut((map) => { map.others = [31] }), /别的关系也走这条轨道/)
  assert.throws(() => cut((map) => { map.at[8] = [150, 5] }), /剪完还有 \d+° 的折角/)
  assert.throws(() => cut(undefined, { beyond: 99 }), /轨道上没有这个折点，应删掉这条/)
  assert.throws(() => cut(undefined, { way: 33 }), /没有这条轨道/)
  assert.throws(() => cut(undefined, { relation: 203 }), /没有这条关系/)
  assert.throws(() => cut((map) => { map.ways[33] = [9, 3]; map.at[3] = [1300, 0]; map.members = relation([1, 2], [31, 32, 33]) }, { way: 32 }), /不是这条关系头上或末尾的轨道/)
})

test('剪头尾的登记缺轨道、折点、米数、公开来源，或说明没写推定、怎么折的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail(), good = { ...beyond, relation: pack.extract.relations[0], source }
  const wrong = (change: object) => packProblems({ ...pack, extract: { ...pack.extract, trims: [{ ...good, ...change }] } }).filter((text) => text.startsWith('截到尽头站的')).length
  assert.equal(wrong({}), 0)
  for (const change of [{ relation: 1 }, { way: 0 }, { beyond: null }, { cutM: 0 }, { source: 'nowhere' }, { note: '站外折回去' }, { keep: ['甲', '乙'] }]) assert.equal(wrong(change), 1, JSON.stringify(change))
})
