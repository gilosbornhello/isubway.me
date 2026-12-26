// 地图和公开资料停站对不上：剔掉没开的、补上漏画的。两头站距合不拢、和同名站离太远、地图已经补上，都报错。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, viewReasonsOf, type CityNetwork, type CityPack, type CityStopAdd, type CityStopDrop, type CityStopList } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { ADDED_NODE, addStops, alongOf, dropStops, listStops } from '../../tools/city-stops.ts'
import type { RawElement } from '../../tools/shanghai-source.ts'

const M = 1 / 111_320 // 赤道上一米多少度
const node = (id: number, name: string, x: number, y = 0): RawElement => ({ type: 'node', id, lat: y * M, lon: x * M, tags: { name } })
const way = (id: number, nodes: readonly (readonly [number, number])[]): RawElement => ({ type: 'way', id, tags: {}, nodes: nodes.map(([ref]) => ref), geometry: nodes.map(([, x]) => ({ lat: 0, lon: x * M })) })
const relation = (id: number, ref: string, stops: readonly number[], ways: readonly number[]): RawElement => ({ type: 'relation', id, tags: { type: 'route', ref }, members: [...stops.map((own) => ({ type: 'node', ref: own, role: 'stop' })), ...ways.map((own) => ({ type: 'way', ref: own, role: '' }))] })
/** 甲 0 m、丙 2000 m，中间一段轨道画反了。另一条线的乙离轨道 awayM */
const world = (awayM = 100): RawElement[] => [node(1, '甲', 0), node(3, '丙', 2000), node(9, '乙', 1000, awayM), way(11, [[1, 0], [2, 800]]), way(12, [[3, 2000], [4, 1500], [2, 800]]), relation(101, '7', [1, 3], [11, 12]), relation(102, '1', [9], [])]
const add: CityStopAdd = { kind: 'add', relation: 101, name: '乙', nameEn: 'Yi', after: '甲', before: '丙', afterM: 990, beforeM: 1000, spacing: 'wiki-4', sources: ['wiki-4', 'gb-50157'], official: 'gb-50157', note: '位置按公开站距推定' }
const drop: CityStopDrop = { kind: 'drop', node: 3, name: '丙', sources: ['wiki-4', 'gb-50157'], official: 'gb-50157', note: '暂缓开通，截至 2026-12-25' }

test('补的站落在两头站距的中间，插进轨道和停靠点里，已有的点都不动', () => {
  const raw = world(), before = structuredClone(raw); addStops(raw, [add])
  const own = raw.at(-1), id = ADDED_NODE + 1
  assert.deepEqual([own?.id, own?.tags?.['name'], own?.tags?.['name:en'], Math.round((own?.lon ?? 0) / M), own?.lat], [id, '乙', 'Yi', 995, 0])
  assert.deepEqual(raw.find((item) => item.id === 12)?.nodes, [3, 4, id, 2])
  assert.deepEqual(raw.find((item) => item.id === 101)?.members?.filter(({ type }) => type === 'node').map(({ ref }) => ref), [1, id, 3])
  assert.deepEqual(raw.slice(0, 4), before.slice(0, 4), '已有的站和别的轨道')
})

test('两种走法共用一条轨道、都漏画同一站的，只插一个点，两条关系都停它', () => {
  const raw = [...world(), relation(103, '7', [1, 3], [11, 12])], id = ADDED_NODE + 1; addStops(raw, [add, { ...add, relation: 103 }])
  assert.deepEqual(raw.find((item) => item.id === 12)?.nodes, [3, 4, id, 2])
  assert.deepEqual([101, 103].map((own) => raw.find((item) => item.id === own)?.members?.filter(({ type }) => type === 'node').map(({ ref }) => ref)), [[1, id, 3], [1, id, 3]])
  assert.equal(raw.filter((item) => item.id > ADDED_NODE).length, 1)
})

test('两头站距合不拢、同名站太远、前后不相邻、地图已经有了，都报错', () => {
  assert.throws(() => addStops(world(), [{ ...add, beforeM: 1061 }]), /从两头量的落点差 51 m，超过 50 m/)
  assert.throws(() => addStops(world(201), [add]), /离别的线同名的站 201 m，超过 200 m/)
  assert.throws(() => addStops(world(), [{ ...add, before: '丁' }]), /甲 的下一站是 丙，不是 丁/)
  assert.throws(() => addStops(world(), [{ ...add, name: '丙' }]), /地图上已经有这一站/)
  assert.throws(() => addStops(world(), [add, add]), /地图上已经有这一站/)
})

test('剔站只剔写明的那个，编号或站名和地图对不上就报错', () => {
  const members = new Map([[101, relation(101, '7', [1, 3], [11]).members ?? []]]), nameOf = (id: number) => ({ 1: '甲', 3: '丙' })[id]
  assert.deepEqual(dropStops(members, [drop], nameOf).get(101)?.map(({ ref }) => ref), [1, 11])
  assert.throws(() => dropStops(members, [{ ...drop, node: 5 }], nameOf), /停靠点 5 丙 不在这些关系里/)
  assert.throws(() => dropStops(members, [{ ...drop, name: '丁' }], nameOf), /写作 丁，地图上是 丙/)
})

test('没有两份公开来源、没有运营方或政府的、站距不公开、没写截至哪天，都不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), good = { ...add, relation: pack.extract.relations[0] }
  const wrong = (...stops: object[]) => packProblems({ ...pack, extract: { ...pack.extract, stops } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.equal(wrong(good, drop), 0)
  for (const own of [{ sources: ['gb-50157'] }, { sources: ['gb-50157', 'design'] }, { official: 'wiki-3' }, { spacing: 'design' }, { afterM: 0 }, { note: '补上' }, { relation: 1 }, { nameEn: '' }]) assert.equal(wrong({ ...good, ...own }), 1, JSON.stringify(own))
  for (const own of [{ sources: ['wiki-4', 'wiki-4'], official: 'wiki-4' }, { note: '暂缓开通' }]) assert.equal(wrong({ ...drop, ...own }), 1, JSON.stringify(own))
  assert.equal(wrong({ ...drop, sources: ['gb-50157'], note: `${drop.note}。只有一个来源` }), 0, '只有一份来源要标出来')
})

test('地图把这一段画长了：核得上同名站或路口的按比例落，误差和两段长度写进说明；核不上的照旧报错', () => {
  const near = { kind: 'station' } as const, long = { ...add, afterM: 930, beforeM: 930, near } // 公开共 1860，地图 2000
  const raw = world(70), notes = addStops(raw, [long])
  assert.equal(Math.round((raw.at(-1)?.lon ?? 0) / M), 1000)
  assert.deepEqual([...notes], [[ADDED_NODE + 1, '位置推定（按公开站距比例落点），误差 140 m。甲到乙公开 930 m、地图 1000 m，乙到丙公开 930 m、地图 1000 m，开车用地图长度']])
  assert.throws(() => addStops(world(81), [long]), /按比例落的点离别的线同名的站 81 m，超过 80 m/)
  assert.throws(() => addStops(world(), [{ ...long, afterM: 900, beforeM: 900 }]), /地图两站之间 2000 m，公开 1800 m，相差超过一成/)
  assert.throws(() => addStops(world(70), [{ ...add, near }]), /只差 10 m，不用按比例落/)
  assert.throws(() => addStops(world().filter(({ id }) => id !== 102), [long]), /没有同名的站，核不了/)
  const crossing = (awayM: number, bodyM: number | null) => ({ ...long, near: { kind: 'crossing' as const, name: '一路口', lat: awayM * M, lon: 1000 * M, source: 'wiki-4', bodyM } })
  for (const [awayM, bodyM] of [[149, 200], [99, null]] as const) assert.doesNotThrow(() => addStops(world(), [crossing(awayM, bodyM)]))
  assert.throws(() => addStops(world(), [crossing(151, 200)]), /离一路口 151 m，超过 150 m/)
  assert.throws(() => addStops(world(), [crossing(101, null)]), /离一路口 101 m，超过 100 m/)
})

test('前后有一站画偏了，只从没画偏的那一站量：两个方向都登记、路口核得上才行；画偏的那站不挪，整条线先只能看', () => {
  // 甲在 0 米，丙在 2000 米，公开甲到丙 2500 米。甲画偏了 500 米，乙离丙 600 米，路口在 1400 米附近
  const both = () => { const raw = world(5000).filter(({ id }) => id !== 102 && id !== 9); return [...raw, relation(103, '7', [3, 1], [12, 11])] }
  const near = (x: number) => ({ kind: 'crossing' as const, name: '一路口', lat: 0, lon: x * M, source: 'wiki-4', bodyM: null })
  const there: CityStopAdd = { ...add, afterM: 1900, beforeM: 600, near: near(1420), oneEnd: { trust: 'before', offM: 500 } }, back: CityStopAdd = { ...there, relation: 103, after: '丙', before: '甲', afterM: 600, beforeM: 1900, oneEnd: { trust: 'after', offM: 500 } }
  const raw = both(), unsettled = new Set<number>(), notes = addStops(raw, [there, back], unsettled)
  assert.deepEqual(raw.filter(({ id }) => id > ADDED_NODE).map(({ lon }) => Math.round((lon ?? 0) / M)), [1400])
  assert.deepEqual([...unsettled], [1]); assert.match(notes.get(1) ?? '', /画偏了约 500 m/)
  assert.equal(notes.get(ADDED_NODE + 1), '位置推定（只从一头量公开站距落点）。离丙公开 600 m，离一路口 20 m。甲在地图上画偏了约 500 m，没有用它量')
  assert.deepEqual(raw.find(({ id }) => id === 1), node(1, '甲', 0), '画偏的那站照旧用地图的位置')
  assert.throws(() => addStops(both(), [there]), /两个方向都要登记/)
  assert.throws(() => addStops(both(), [{ ...there, near: near(1481) }, back]), /离一路口 81 m，超过 80 m/)
  assert.throws(() => addStops(both(), [there, { ...back, afterM: 631, beforeM: 1869 }]), /两个方向的落点差 31 m，超过 30 m/)
  assert.throws(() => addStops(both(), [{ ...there, oneEnd: { trust: 'before', offM: 490 } }, back]), /写着画偏 490 m，算出来是 500 m/)
  assert.throws(() => addStops(both(), [{ ...there, near: { kind: 'station' } }, back]), /要有路口核对/)
  assert.throws(() => addStops(both(), [{ ...there, afterM: 1430 }, back]), /只差 30 m，不用只从一头量/)
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), good = { ...there, relation: pack.extract.relations[0], note: '位置推定（只从一头量公开站距落点）。甲画偏了约 500 米' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ near: undefined }, { near: { kind: 'station' } }, { oneEnd: { trust: 'both', offM: 500 } }, { oneEnd: { trust: 'before', offM: 0 } }, { oneEnd: { trust: 'after', offM: 500 } }, { note: '位置推定（只从一头量公开站距落点）。甲画偏了' }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('车站自己的坐标也能核：条目和地图车站点都列，离落点或彼此超过 80 米都报错；说明要写可能差几十米、不算两份独立来源', () => {
  const at = (from: 'article' | 'map', x: number, y = 0) => ({ from, lat: y * M, lon: x * M, source: 'wiki-4' }), long = (...points: ReturnType<typeof at>[]) => ({ ...add, afterM: 930, beforeM: 930, near: { kind: 'point' as const, points } })
  assert.equal([...addStops(world(), [long(at('article', 1049), at('map', 1043))]).values()][0], '位置推定（按公开站距比例落点），误差 140 m。离车站条目写的坐标 49 m、离地图上的车站点 43 m。甲到乙公开 930 m、地图 1000 m，乙到丙公开 930 m、地图 1000 m，开车用地图长度')
  assert.throws(() => addStops(world(), [long(at('article', 1081))]), /离车站条目写的坐标 81 m，超过 80 m/)
  assert.throws(() => addStops(world(), [long(at('article', 1000), at('map', 1000, 81))]), /写的坐标相差 81 m，超过 80 m/)
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), both = [at('article', 1), at('map', 2)], good = { ...long(...both), relation: pack.extract.relations[0], note: '位置推定（按公开站距比例落点）。可能差几十米。不算两份独立来源' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length, points = (...own: object[]) => ({ near: { kind: 'point', points: own } })
  assert.deepEqual([wrong({}), wrong({ ...points(at('article', 1)), note: '按公开站距比例落点。可能差几十米' })], [0, 0])
  for (const own of [{ note: '按公开站距比例落点。可能差几十米' }, { note: '按公开站距比例落点。不算两份独立来源' }, points(), points(at('map', 1), at('map', 2)), points({ ...at('map', 1), source: 'design' }), points({ ...at('map', 1), from: '别处' }), points({ ...at('map', 1), lat: null })]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('按比例落的，核对用的路口没有来源、说明没写清楚的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), near = { kind: 'crossing', name: '一路口', lat: 23, lon: 113, source: 'wiki-4', bodyM: null }, good = { ...add, relation: pack.extract.relations[0], near, note: '位置推定（按公开站距比例落点）' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.deepEqual([wrong({}), wrong({ near: { kind: 'station' } })], [0, 0])
  for (const own of [{ note: '位置按公开站距推定' }, { near: { ...near, source: 'design' } }, { near: { ...near, lat: null } }, { near: { ...near, bodyM: 0 } }, { near: { kind: '附近' } }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('车站夹在两个路口之间、又有公开站长的，落在可行范围正中；两种算法和各处距离都写出来', () => {
  const at = (name: string, x: number) => ({ name, lat: 30 * M, lon: x * M, source: 'wiki-4' }), near = (from: number, to: number, bodyM = 150) => ({ kind: 'between' as const, crossings: [at('一路口', from), at('二路口', to)] as const, bodyM, bodySource: 'wiki-4' }), long = { ...add, afterM: 930, beforeM: 930 }
  const raw = world(70), notes = addStops(raw, [{ ...long, near: near(850, 1040) }])
  assert.equal(Math.round((raw.at(-1)?.lon ?? 0) / M), 945)
  assert.equal(notes.get(ADDED_NODE + 1), '位置推定（按两个路口和站长定位），误差 20 m。离一路口 100 m、离二路口 100 m，离别的线同名的站 89 m。落在离甲 945 m；按公开站距比例会落在 1000 m，没有用。甲到乙公开 930 m、地图 945 m，乙到丙公开 930 m、地图 1055 m，开车用地图长度')
  assert.throws(() => addStops(world(70), [{ ...long, near: near(850, 1101) }]), /站中心可能在的范围宽 101 m，超过 100 m/)
  assert.throws(() => addStops(world(70), [{ ...long, near: near(850, 990) }]), /相隔 140 m，放不下 150 m 长的站/)
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), good = { ...long, relation: pack.extract.relations[0], near: near(850, 1040), note: '位置推定（按两个路口和站长定位）' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ note: '位置推定（按公开站距比例落点）' }, { near: { ...good.near, crossings: good.near.crossings.slice(1) } }, { near: { ...good.near, crossings: good.near.crossings.map((item) => ({ ...item, source: 'design' })) } }, { near: { ...good.near, bodySource: 'design' } }, { near: { ...good.near, bodyM: null } }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('两个路口定出的范围宽 60 到 100 米：落在正中，整条线自动先只能看，写明原因', () => {
  const at = (name: string, x: number) => ({ name, lat: 30 * M, lon: x * M, source: 'wiki-4' }), looseAt = (to: number) => { const unsettled = new Set<number>(); addStops(world(70), [{ ...add, afterM: 930, beforeM: 930, near: { kind: 'between', crossings: [at('一路口', 850), at('二路口', to)], bodyM: 150, bodySource: 'wiki-4' } }], unsettled); return [...unsettled] }
  assert.deepEqual([looseAt(1060), looseAt(1061), looseAt(1100)], [[], [ADDED_NODE + 1], [ADDED_NODE + 1]])
  const files = readFiles('guangzhou'), pack = files.pack as CityPack, network = structuredClone(files.network) as CityNetwork, route = network.routes[0], stop = route?.stops[1], line = route?.line ?? ''
  assert.ok(stop); assert.deepEqual(viewReasonsOf(pack, network, line), [])
  Object.assign(stop, { node: null, placed: { level: 'inferred', source: 'osm-metro', centre: '1', offsetM: 0, note: '推定', unsettled: true } })
  assert.deepEqual(viewReasonsOf(pack, network, line), [{ kind: 'placement', note: `有一站位置没有定论：${network.stations.find(({ id }) => id === stop.station)?.name.zh}` }])
})

test('量路口在轨道上的里程，垂直投过去，不取最近的折点', () => {
  // 八百米直轨只有两头有折点，第二段拐弯。路口在直轨中间偏一点的地方
  const place = (x: number, y: number) => ({ lat: y * M, lon: x * M }), steps = [{ from: place(0, 0), to: place(800, 0), fromM: 0, toM: 800 }, { from: place(800, 0), to: place(800, 300), fromM: 800, toM: 1100 }]
  assert.deepEqual([place(330, 25), place(520, -40), place(790, 200), place(-60, 10)].map((own) => Math.round(alongOf(steps, own))), [330, 520, 1000, 0])
})

test('关系漏列了头一站：停靠点在自己的轨道上才补，别的都报错', () => {
  const member = (type: string, ref: number) => ({ type, ref, role: '' }), members = new Map([[101, [member('node', 3), member('way', 11)]]])
  const names = new Map([[1, '甲'], [3, '丙'], [9, '乙']]), nodesOf = () => [1, 2, 3], list: CityStopList = { kind: 'list', relation: 101, node: 1, name: '甲', at: 'first', sources: ['osm-tags'], note: '关系漏列，按地图推定' }
  const run = (edit: Partial<CityStopList>) => listStops(members, [{ ...list, ...edit }], (id) => names.get(id), nodesOf).get(101)?.filter(({ type }) => type === 'node').map(({ ref }) => ref)
  assert.deepEqual([run({}), run({ at: 'last' })], [[1, 3], [3, 1]])
  assert.throws(() => run({ relation: 102 }), /没有这个关系/)
  assert.throws(() => run({ node: 3, name: '丙' }), /关系里已经有了/)
  assert.throws(() => run({ name: '丁' }), /地图上是 甲/)
  assert.throws(() => run({ node: 9, name: '乙' }), /不在这条关系的轨道上/)
  const pack = JSON.parse(readFileSync(cityUrl('beijing', 'pack.json'), 'utf8')), good = { ...list, relation: pack.extract.relations[0], sources: ['wiki-1'] }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ relation: 5 }, { node: 0 }, { name: '' }, { at: 'middle' }, { sources: [] }, { sources: ['design'] }, { note: '关系漏列' }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('关系漏列了中间一站：写明排在哪一站后面，点要落在前后两站之间的轨道上', () => {
  const member = (type: string, ref: number) => ({ type, ref, role: '' }), names = new Map([[1, '甲'], [3, '丙'], [5, '戊'], [2, '乙'], [4, '丁']]), ways = new Map([[11, [1, 2, 3]], [12, [5, 4, 3]]])
  const members = new Map([[101, [member('node', 1), member('node', 3), member('node', 5), member('way', 11), member('way', 12)]]]), list: CityStopList = { kind: 'list', relation: 101, node: 2, name: '乙', at: { after: '甲' }, sources: ['osm-tags'], note: '关系漏列，按地图推定' }
  const run = (edit: Partial<CityStopList>) => listStops(members, [{ ...list, ...edit }], (id) => names.get(id), (id) => ways.get(id) ?? []).get(101)?.map(({ ref }) => ref)
  assert.deepEqual([run({}), run({ node: 4, name: '丁', at: { after: '丙' } })], [[1, 2, 3, 5, 11, 12], [1, 3, 4, 5, 11, 12]])
  assert.throws(() => run({ at: { after: '丙' } }), /不在 丙 和 戊 之间的轨道上/)
  assert.throws(() => run({ at: { after: '戊' } }), /已经是末一站/)
  assert.throws(() => run({ at: { after: '己' } }), /叫 己 的站有 0 座/)
  const pack = JSON.parse(readFileSync(cityUrl('beijing', 'pack.json'), 'utf8')), good = { ...list, relation: pack.extract.relations[0], sources: ['wiki-1'] }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, stops: [{ ...good, ...own }] } }).filter((text) => text.startsWith('剔掉或补上的停靠点')).length
  assert.deepEqual([wrong({}), wrong({ at: { after: '' } }), wrong({ at: {} })], [0, 1, 1])
})
