// 对面轨道的停靠点误连进来：四样都核得上才去掉，停车位置改到站台中心。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CityNetwork, type CityPack, type CityStray } from '../../src/line/city-pack.ts'
import { dropStrays, STRAY_NODE } from '../../tools/city-strays.ts'
import { editCounts, editsOf, OPEN_MOST, VIEW_MOST } from '../../tools/city-edits.ts'
import { cityUrl } from '../../tools/city-network.ts'
import type { RawElement } from '../../tools/shanghai-source.ts'

const M = 1 / 111_320 // 赤道上一米多少度
type At = readonly [id: number, x: number, y: number]
const node = (id: number, name: string): RawElement => ({ type: 'node', id, lat: 0, lon: 0, tags: { name, 'name:en': 'Yi' } })
const way = (id: number, points: readonly At[]): RawElement => ({ type: 'way', id, tags: {}, nodes: points.map(([ref]) => ref), geometry: points.map(([, x, y]) => ({ lat: y * M, lon: x * M })) })
const relation = (id: number, stops: readonly number[], ref: number): RawElement => ({ type: 'relation', id, tags: { ref: '2' }, members: [...stops.map((own) => ({ type: 'node', ref: own, role: 'stop' })), { type: 'way', ref, role: '' }] })
/** 去程从西到东，中间连到了对面 15 m 外的停靠点 9，往回折 30 m；回程多绕 extraM */
const world = (extraM = 0): RawElement[] => [node(1, '甲'), node(3, '丙'), node(9, '乙'), node(11, '甲'), node(13, '丙'), node(12, '乙'), way(21, [[1, 0, 0], [9, 1030, 15], [5, 1000, 0], [6, 1060, 0], [3, 2000, 0]]), way(22, [[13, 2000 + extraM, 15], [9, 1030, 15], [12, 900, 15], [11, 0, 15]]), relation(101, [1, 9, 3], 21), relation(102, [13, 12, 11], 22)]
const stray: CityStray = { relation: 101, way: 21, node: 9, name: '乙', platform: 77, source: 'osm-metro', note: '误连对面的停靠点' }
const platform = () => [[850, 5], [950, 5], [950, 10], [850, 10], [850, 5]].map(([x = 0, y = 0]) => ({ lat: y * M, lon: x * M }))

test('去掉误连的点，停车位置落到站台中心在轨道上的投影，对向不动', () => {
  const raw = world(), twin = structuredClone(raw.find(({ id }) => id === 22)), away = dropStrays(raw, [stray], platform), id = STRAY_NODE + 1, own = raw.find((item) => item.id === id)
  assert.deepEqual(raw.find((item) => item.id === 21)?.nodes, [1, id, 5, 6, 3])
  assert.deepEqual([Math.round((own?.lon ?? 0) / M), own?.lat, own?.tags?.['name'], own?.tags?.['name:en']], [900, 0, '乙', 'Yi'])
  assert.deepEqual(raw.find((item) => item.id === 101)?.members?.map(({ ref }) => ref), [1, id, 3, 21])
  assert.deepEqual([...away].map(([key, m]) => [key, Number(m.toFixed(1))]), [[id, 7.5]])
  assert.deepEqual(raw.find((item) => item.id === 22), twin)
})

test('不在对向轨道上、本来就不折、去掉还折、和对向差超过 1%、地图改好了，都报错', () => {
  const edit = (change: (raw: RawElement[]) => void) => { const raw = world(); change(raw); return () => dropStrays(raw, [stray], platform) }
  const swap = (raw: RawElement[], own: RawElement) => { raw[raw.findIndex(({ id }) => id === own.id)] = own }
  assert.throws(edit((raw) => { swap(raw, way(22, [[13, 2000, 15], [12, 900, 15], [11, 0, 15]])) }), /这个点不在对向的轨道上/)
  assert.throws(edit((raw) => { swap(raw, way(21, [[1, 0, 0], [9, 900, 0], [5, 1000, 0], [3, 2000, 0]])) }), /折角只有 0°，应删掉这条/)
  assert.throws(edit((raw) => { swap(raw, way(21, [[1, 0, 0], [9, 1030, 15], [5, 1000, 0], [6, 990, 0], [3, 2000, 0]])) }), /去掉以后折角还有 180°/)
  assert.throws(edit((raw) => { swap(raw, way(21, [[1, 0, 0], [5, 1000, 0], [3, 2000, 0]])) }), /轨道上已经没有这个点，应删掉这条/)
  assert.throws(() => dropStrays(world(25), [stray], platform), /去掉以后 2000 m，对向 2025 m，相差超过 1%/)
  assert.throws(() => dropStrays(world(), [stray], () => []), /没有站台 77/)
  assert.throws(() => dropStrays(world(), [{ ...stray, name: '丁' }], platform), /地图上叫 乙/)
})

test('strays 缺编号、站台、来源或说明的不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), good = { ...stray, relation: pack.extract.relations[0], source: 'osm-metro' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, strays: [{ ...good, ...own }] } }).filter((text) => text.startsWith('误连的停靠点')).length
  const source = Object.keys(pack.sources).find((id) => id.startsWith('osm')) ?? assert.fail()
  assert.equal(wrong({ source }), 0)
  for (const own of [{ relation: 1 }, { way: 0 }, { node: null }, { name: '' }, { platform: 0 }, { source: '没有这份' }, { note: '' }]) assert.equal(wrong({ source, ...own }), 1, JSON.stringify(own))
})

/** 地图登记的更正不许越积越多：能开的线，一座城超过 6 处，多半是地图那一带质量不行。只能看的线另计，不超过 15 处。同一处两个方向各写一条的只算一处 */
test('各种登记加起来，能开的线每座城不超过 6 处，只能看的线不超过 15 处，和 docs/07 的表一样', () => {
  const doc = readFileSync(new URL('../../docs/07-城市包格式.md', import.meta.url), 'utf8')
  for (const city of ['shenzhen', 'guangzhou', 'beijing', 'tokyo', 'moscow', 'newyork', 'hangzhou', 'suzhou', 'ningbo', 'wuxi', 'hefei', 'nanjing', 'xian', 'wuhan', 'chengdu', 'shenyang', 'nanchang', 'guiyang', 'changsha', 'jinan', 'kunming', 'fuzhou', 'zhengzhou', 'qingdao', 'changchun', 'dalian', 'tianjin', 'chongqing', 'bangkok', 'singapore', 'london', 'hongkong', 'osaka', 'kualalumpur', 'mexicocity', 'sfbay', 'paris', 'washington', 'chicago', 'busan', 'riyadh', 'istanbul', 'madrid', 'tehran', 'delhi', 'seoul']) {
    const read = <T>(file: string) => JSON.parse(readFileSync(cityUrl(city, file), 'utf8')) as T // 格式由 data:check 核对
    const pack = read<CityPack>('pack.json'), network = read<CityNetwork>('network.json'), edits = editsOf(pack, network), { open, viewOnly } = editCounts(pack, network)
    assert.ok(open <= OPEN_MOST, `${city} 能开的线有 ${open} 处`)
    assert.ok(viewOnly <= VIEW_MOST, `${city} 只能看的线有 ${viewOnly} 处`)
    const places = (['joins', 'stops', 'strays', 'straights', 'swaps', 'kinks', 'order', 'trims'] as const).map((kind) => edits.filter((own) => own.kind === kind).length), row = [...places, open, viewOnly].join(' | ')
    if (edits.length > 0) assert.ok(doc.includes(`| ${pack.name.zh} | ${row} |`), `${pack.name.zh} ${row} 和表里不一样`)
  }
})

test('只能看的线放开以后，它的登记算回能开的那 6 处；说不出落在哪条线的也算能开的', () => {
  const read = <T>(file: string) => JSON.parse(readFileSync(cityUrl('mexicocity', file), 'utf8')) as T // 格式由 data:check 核对
  const pack = read<CityPack>('pack.json'), network = read<CityNetwork>('network.json')
  assert.deepEqual(editCounts(pack, network), { open: 0, viewOnly: 1 })
  const { l2, ...others } = pack.lines
  if (!l2) assert.fail()
  const { guideway: _guideway, drawnAsOne: _drawnAsOne, viewOnly: _viewOnly, viewReason: _viewReason, ...freed } = l2
  assert.deepEqual(editCounts({ ...pack, lines: { ...others, l2: freed } }, network), { open: 1, viewOnly: 0 })
  const drop = { kind: 'drop' as const, node: 1, name: '某站', sources: [], official: '', note: '' }, stops = (line?: string) => ({ ...pack, extract: { ...pack.extract, stops: [{ ...drop, ...(line ? { line } : {}) }] } })
  assert.deepEqual([editCounts(stops(), network), editCounts(stops('l2'), network)], [{ open: 1, viewOnly: 0 }, { open: 0, viewOnly: 1 }])
})

test('同一条关系漏列的几站，补完和列全的对向正好倒序才算一处，不然一站一处', () => {
  const pack = JSON.parse(readFileSync(cityUrl('kunming', 'pack.json'), 'utf8')) as CityPack, network = JSON.parse(readFileSync(cityUrl('kunming', 'network.json'), 'utf8')) as CityNetwork // 格式由 data:check 核对
  const route = network.routes[0] ?? assert.fail(), other = network.routes.find(({ id }) => id === route.opposite) ?? assert.fail(), nodes = route.stops.slice(1, 4).map(({ node }) => node ?? assert.fail())
  const list = (node: number, relation = route.relation) => ({ kind: 'list' as const, relation, node, name: `站${node}`, at: 'last' as const, sources: [], note: '' }), count = (stops: ReturnType<typeof list>[], routes = network.routes) => editsOf({ ...pack, extract: { ...pack.extract, stops } }, { ...network, routes }).filter(({ kind }) => kind === 'stops').length
  assert.equal(count(nodes.map((node) => list(node))), 1)
  assert.equal(count([...nodes.map((node) => list(node)), list(1, other.relation)]), 4, '对向自己也漏列，不能作旁证')
  assert.equal(count([...nodes, 1].map((node) => list(node))), 4, '有一站不在自己的轨道上')
  assert.equal(count(nodes.map((node) => list(node)), network.routes.map((own) => (own.id === other.id ? { ...own, stops: own.stops.slice(1) } : own))), 3, '对向少一站')
})
