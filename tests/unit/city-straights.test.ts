// 地图上很长一段没有折点：登记过、三样都核得上才放行，地图改好了提醒删掉。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, viewReasonsOf, type CityBlankStraight, type CityNetwork, type CityPack, type CityStraight } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { straightNotes, unshapedSpans } from '../../tools/city-straights.ts'

const NOTE = '线形是推定，没有查到平面图和曲线半径，限速照线路最高速度写推定'
const own: CityStraight = { relation: 101, from: '乙', to: '丙', publicM: 4500, source: 'osm-metro', note: NOTE }
const stops = [{ name: '甲', m: 0 }, { name: '乙', m: 1000 }, { name: '丙', m: 5520 }]
const run = (along: readonly number[], straights: readonly CityStraight[] = [own], at = stops) => () => straightNotes(101, '甲→丙', along, at, straights)

test('登记过、夹在这两站之间、和公开站距差不到 1%，放行并写进说明', () => {
  assert.deepEqual(run([0, 1000, 1500, 5000, 5520])(), [`乙到丙公开站距 4500 m，地图 4520 m。${NOTE}`])
  assert.deepEqual(run([0, 1000, 3900, 5520], [])(), [])
})

test('没登记、不在这两站之间、差超过 1%、超过 4000 米、地图补了折点，都报错', () => {
  const long = [0, 1000, 1500, 5000, 5520]
  assert.throws(run(long, []), /有 3500 m 没有折点，疑似画错/)
  assert.throws(run(long, [{ ...own, relation: 102 }]), /疑似画错/)
  assert.throws(run(long, [{ ...own, from: '甲', to: '乙' }]), /疑似画错/)
  assert.throws(run([0, 900, 4100, 5520]), /疑似画错/) // 跨过乙站
  assert.throws(run(long, [{ ...own, publicM: 4400 }]), /相差超过 1%/)
  assert.throws(run([0, 1000, 1400, 5450, 5520]), /超过 4000 m，登记了也不行/)
  assert.throws(run([0, 1000, 2500, 5000, 5520]), /应删掉这条登记/)
})

test('straights 缺关系、站名、站距、公开来源，或说明没写线形是推定、没查到半径、限速怎么来的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail()
  const wrong = (change: object) => packProblems({ ...pack, extract: { ...pack.extract, straights: [{ ...own, relation: pack.extract.relations[0], source, ...change }] } }).filter((text) => text.startsWith('没有折点的长直段')).length
  assert.equal(wrong({}), 0)
  for (const change of [{ relation: 1 }, { from: '' }, { to: null }, { publicM: 0 }, { source: '没有这份' }, { note: '直的' }, { note: '线形是推定，限速照最高速度' }]) assert.equal(wrong(change), 1, JSON.stringify(change))
})

test('整段在隧道里、隧道长度有公开数的放到 5000 米；更长、比隧道还长、没写未知的不行', () => {
  const tunnel = { name: '山隧道', lengthM: 9690, source: 'osm-metro' }, inside: CityStraight = { ...own, publicM: 6000, tunnel, note: `${NOTE}。在隧道里，真是直的还是地图没画，未知` }, at = [{ name: '甲', m: 0 }, { name: '乙', m: 1000 }, { name: '丙', m: 7000 }]
  assert.equal(run([0, 1000, 1500, 6200, 7000], [inside], at)().length, 1)
  assert.throws(run([0, 1000, 1500, 6200, 7000], [{ ...own, publicM: 6000 }], at), /超过 4000 m，登记了也不行/)
  assert.throws(run([0, 1000, 1500, 6501, 7000], [inside], at), /超过 5000 m，登记了也不行/)
  assert.throws(run([0, 1000, 1500, 6200, 7000], [{ ...inside, tunnel: { ...tunnel, lengthM: 4600 } }], at), /比山隧道 4600 m 还长/)
  assert.throws(run([0, 1000, 1500, 6200, 7000], [{ ...inside, publicM: 5900 }], at), /相差超过 1%/)
  assert.deepEqual(unshapedSpans(101, [0, 1000, 1500, 6200, 7000], at, [inside]), [[1500, 6200]])
  assert.deepEqual(unshapedSpans(101, [0, 1000, 1500, 5000, 5520], stops, [own]), [], '没写隧道的照旧')
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => pack.sources[id].level === 'public') ?? assert.fail(), good = { ...inside, relation: pack.extract.relations[0], source, tunnel: { ...tunnel, source } }
  const wrong = (change: object) => packProblems({ ...pack, extract: { ...pack.extract, straights: [{ ...good, ...change }] } }).filter((text) => text.startsWith('没有折点的长直段')).length
  assert.equal(wrong({}), 0)
  for (const change of [{ note: NOTE }, { tunnel: { ...good.tunnel, source: 'design' } }, { tunnel: { ...good.tunnel, lengthM: 0 } }, { tunnel: { ...good.tunnel, name: '' } }]) assert.equal(wrong(change), 1, JSON.stringify(change))
})

test('长直段正好从停靠点开始：站的里程舍入到厘米，差几毫米照样算在两站之间，差多了不算', () => {
  const at = (m: number) => [{ name: '甲', m: 0 }, { name: '乙', m }, { name: '丙', m: 5520 }], tunnel = { name: '山隧道', lengthM: 9690, source: 'osm-metro' }
  assert.equal(run([0, 999.996, 4100, 5520], [own], at(1000))().length, 1)
  assert.deepEqual(unshapedSpans(101, [0, 999.996, 4100, 5520], at(1000), [{ ...own, tunnel }]), [[1000, 4100]])
  assert.throws(run([0, 999.9, 4100, 5520], [own], at(1000)), /疑似画错/)
})

test('线形没有查到的只给看：长度、站距都核，能开的规则不放宽；写错、差太多、太长、地图补了折点都报错', () => {
  const blank: CityBlankStraight = { relation: 101, from: '乙', to: '丙', longM: 4300, publicM: 4700, viewOnly: true, source: 'osm-metro', note: '线形没有查到' }, long = [0, 1000, 1200, 5500, 5520]
  const run = (along: readonly number[], item: CityBlankStraight | CityStraight, at = stops) => () => straightNotes(101, '甲→丙', along, at, [item])
  assert.deepEqual(run(long, blank)(), ['乙到丙公开站距 4700 m，地图 4520 m，差 3.8%。这条线先只能看。线形没有查到'])
  assert.deepEqual(run(long, { ...blank, publicM: null })(), ['乙到丙公开站距未知，地图 4520 m。这条线先只能看。线形没有查到'])
  assert.deepEqual(unshapedSpans(101, long, stops, [blank]), [[1200, 5500]])
  assert.throws(run(long, { ...own, publicM: 4500 }), /超过 4000 m，登记了也不行/)
  assert.throws(run(long, { ...blank, publicM: 4770 }), /相差超过 5%，只给看也不行/)
  assert.throws(run(long, { ...blank, longM: 4310 }), /有 4300 m 没有折点，登记的是 4310 m/)
  assert.throws(run([0, 1000, 1200, 6201, 7000], { ...blank, longM: 5001, publicM: null }, [...stops.slice(0, 2), { name: '丙', m: 7000 }]), /超过 5000 m，只给看也不行/)
  assert.throws(run(long, { ...blank, from: '甲', to: '乙' }), /疑似画错/)
  assert.throws(run([0, 1000, 2500, 5000, 5520], blank), /应删掉这条登记/)
})

test('只给看的长直段缺长度、站距、来源，或说明没写线形没有查到、公开站距未知的不收；登记了的线自动只能看，说清是哪两站', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')) as CityPack, network = JSON.parse(readFileSync(cityUrl('guangzhou', 'network.json'), 'utf8')) as CityNetwork, source = Object.keys(pack.sources).find((id) => pack.sources[id]?.level === 'public') ?? assert.fail() // 格式由 data:check 核对
  const [there, back] = network.routes.filter(({ line }) => line === network.routes[0]?.line)
  if (!there || !back) assert.fail()
  const good: CityBlankStraight = { relation: there.relation, from: '乙', to: '丙', longM: 4300, publicM: null, viewOnly: true, source, note: '线形没有查到，公开站距未知' }
  const withStraights = (...straights: object[]): CityPack => ({ ...pack, extract: { ...pack.extract, straights: straights as CityBlankStraight[] } }), wrong = (change: object) => packProblems(withStraights({ ...good, ...change })).filter((text) => text.startsWith('没有折点的长直段')).length
  assert.equal(wrong({}), 0)
  for (const change of [{ relation: 1 }, { from: '' }, { longM: 0 }, { publicM: 0 }, { publicM: undefined }, { viewOnly: false }, { source: '没有这份' }, { note: '线形没有查到' }, { note: '公开站距未知' }]) assert.equal(wrong(change), 1, JSON.stringify(change))
  const extra = (...straights: object[]) => viewReasonsOf(withStraights(...straights), network, there.line).filter(({ kind }) => kind === 'shape').map(({ note }) => note)
  assert.deepEqual(extra(good, { ...good, relation: back.relation, from: '丙', to: '乙' }), ['乙到丙之间的线形没有查到，画成直线'])
  assert.deepEqual(extra(own), [])
})
