import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sideCounts, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'

// 北京全网。每条线一行，用例照着表循环；房山线自己的细账在 beijing.test.ts。
const files = readFiles('beijing'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files)

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站 */
interface Row { readonly line: string; readonly ends: readonly [string, string]; readonly stations: number; readonly cars: string; readonly topKmh: number; readonly sides: readonly [number, number, number]; readonly serviceMs2: number; readonly emergencyMs2: number }
const row = (line: string, from: string, to: string, stations: number, cars: string, topKmh: number, sides: Row['sides'], emergencyMs2 = 1.2, serviceMs2 = 1): Row => ({ line, ends: [from, to], stations, cars, topKmh, sides, serviceMs2, emergencyMs2 })
// 南锣鼓巷（6）、东坝北（12）、苏州桥（16）、潘家园西（17）、文华路（18）、清河小营桥（昌平线）只有一份来源写了开哪侧，2026-12-25 起按推定算
const ROWS: readonly Row[] = [
  row('fangshan', '东管头南', '阎村东', 16, '6B', 100, [14, 0, 2]),
  row('1', '苹果园', '四惠东', 22, '6B', 80, [22, 0, 0], 4.3 / 3.6),
  row('batong', '高碑店', '环球度假区', 13, '6B', 80, [12, 0, 1], 4.3 / 3.6),
  row('2', '西直门', '积水潭', 18, '6B', 80, [18, 0, 0], 1.19),
  row('4', '安河桥北', '公益西桥', 24, '6B', 80, [22, 1, 1]),
  row('daxing', '新宫', '天宫院', 11, '6B', 80, [11, 0, 0]),
  row('5', '天通苑北', '宋家庄', 23, '6B', 80, [23, 0, 0], 1.19),
  row('6', '金安桥', '潞阳', 36, '8B', 100, [35, 1, 0], 4.3 / 3.6),
  row('7', '北京西站', '环球度假区', 30, '8B', 80, [29, 0, 1]),
  row('8', '朱辛庄', '瀛海', 35, '6B', 80, [35, 0, 0]),
  row('9', '国家图书馆', '郭公庄', 13, '6B', 80, [13, 0, 0], 4.3 / 3.6),
  row('10', '巴沟', '火器营', 45, '6B', 80, [44, 0, 1]),
  row('3', '东四十条', '东坝北', 10, '4A', 80, [10, 0, 0]),
  row('11', '模式口', '新首钢', 4, '4A', 100, [4, 0, 0]),
  row('12', '四季青桥', '东坝北', 20, '4A', 80, [19, 1, 0]),
  row('13', '西直门', '东直门', 17, '6B', 80, [17, 0, 0], 1.19),
  row('14', '张郭庄', '善各庄', 33, '6A', 80, [33, 0, 0]),
  row('15', '清华东路西口', '俸伯', 20, '6B', 100, [20, 0, 0], 4.3 / 3.6),
  row('16', '北安河', '宛平城', 30, '8A', 80, [29, 1, 0]),
  row('17', '未来科学城北', '嘉会湖', 20, '8A', 100, [19, 1, 0]),
  row('18', '马连洼', '天通苑东', 11, '6B', 80, [10, 1, 0]),
  row('19', '牡丹园', '新宫', 10, '8A', 100, [10, 0, 0]),
  row('changping', '昌平西山口', '蓟门桥', 20, '6B', 100, [19, 1, 0], 4.3 / 3.6),
  row('yizhuang', '宋家庄', '亦庄火车站', 14, '6B', 80, [13, 0, 1], 4.3 / 3.6),
  row('yanfang', '阎村东', '燕山', 9, '4B', 80, [9, 0, 0]),
  row('daxing-airport', '草桥', '大兴机场', 3, '8D', 160, [3, 0, 0], 1.3),
  row('s1', '苹果园', '石厂', 8, '6maglev', 100, [8, 0, 0]),
  row('xijiao', '巴沟', '香山', 6, '5LRV', 70, [6, 0, 0]),
]
const routesOf = (line: string) => network.routes.filter(({ stops }) => stops.some(({ station }) => station.startsWith(`${line}/`))), isViewOnly = (line: string): boolean => pack.lines[line]?.viewOnly === true

test('每条线两头、站数、编组、最高速度都对，两个方向各一条全程', () => {
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), ROWS.map(({ line }) => line).sort())
  for (const { line, ends, stations, cars, topKmh } of ROWS) {
    const order = pack.lines[line]?.stationOrder.value ?? [], runs = routesOf(line)
    assert.deepEqual([order[0], order.at(-1), order.length], [...ends, stations], line)
    assert.equal(runs.length, 2, line)
    for (const { id, stops } of runs) {
      assert.equal(stops.filter(({ station }) => station.startsWith(`${line}/`)).length, stations, id)
      const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Record<string, { value: unknown }>> }, car = fleets.fleets[fleets.routes[id] ?? ''] // cityProblems 已核对
      assert.deepEqual([`${String(car?.cars?.value)}${String(car?.type?.value)}`, car?.topKmh?.value], [cars, topKmh], id)
    }
  }
})

test('1 号线和八通线、4 号线和大兴线贯通，一车到底', () => {
  assert.deepEqual(network.routes.filter(({ stops }) => new Set(stops.map(({ station }) => station.split('/')[0])).size > 1).map(({ id, stops }) => [id, stops.length]).sort(), [
    ['1-pingguoyuan-to-universal-resort', 35], ['1-universal-resort-to-pingguoyuan', 35], ['4-anheqiaobei-to-tiangongyuan', 35], ['4-tiangongyuan-to-anheqiaobei', 35]])
})

test('环线：内环外环都从起点开满一圈回到起点，站序互为倒序，里程含绕回去的那一段', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ROWS.filter(({ line }) => ['2', '10'].includes(line)).flatMap(({ line }) => [`${line}-inner`, `${line}-outer`]).sort())
  for (const { id, line, stops, lengthM, opposite } of rings) {
    const names = city.stopsOf(id)
    assert.deepEqual(city.stopsOf(opposite), [...names].reverse(), id)
    assert.equal(stops[0]?.m, 0, id)
    assert.ok(lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
    assert.ok(names.every((name) => name.startsWith(`${line}/`)))
  }
  // 顺时针是内环：2 号线从积水潭往鼓楼大街、东直门走
  assert.deepEqual(city.stopsOf('2-inner').slice(0, 2).map(city.nameOf), ['积水潭', '鼓楼大街'])
})

test('开门侧：每条线核定、推定、未知几站和手抄的一样；只能看的都写了原因', (t) => {
  for (const { line, sides: [verified, inferred, unknown] } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    assert.ok(verified + inferred >= unknown, line)
    t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  for (const { line } of ROWS) assert.equal(pack.lines[line]?.viewReason?.kind, line === 's1' ? 'vehicle' : undefined, line)
  // 条目写开右，地图量出来在左，两种说法并列，不挑一个。往环球度假区那边没有打架
  assert.equal(city.sideOf('1-universal-resort-to-pingguoyuan', 'batong/tongzhou-beiyuan'), null)
  assert.equal(city.sideOf('1-pingguoyuan-to-universal-resort', 'batong/tongzhou-beiyuan'), 'right')
})

test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
  for (const { line, topKmh, serviceMs2, emergencyMs2 } of ROWS) {
    if (isViewOnly(line)) continue
    const gap = city.brakeGap(routesOf(line)[0]?.id ?? assert.fail(line), { topKmh, serviceMs2, emergencyMs2 }, [topKmh, topKmh / 2], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
    t.diagnostic(`${line}：最多差 ${(gap * 100).toFixed(2)}%`)
  }
})

test('每条线两个方向自动开完，停得准，两遍逐位相同；环线开满一圈，回到起点再开一次门', (t) => {
  for (const { id, line, stops, lengthM, loop } of network.routes) {
    if (isViewOnly(line)) continue
    const first = city.ride(id)
    assert.deepEqual(city.ride(id), first, id)
    assert.equal(first.opened, loop ? stops.length : stops.length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(lengthM / 1000).toFixed(1)} km，${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

// 哈希由只有房山线那一版（7bd1a97）的资料照同一算法算出
test('房山线和只有它一条线时一样：站、轨道、开门侧、站台、配车、供电、限速都没变', async () => {
  const own = lineFiles(files, 'fangshan'), of = (value: unknown) => value as Record<string, Record<string, unknown>> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { routes: limits } = own.limits as LimitPack
  const digest = await contentHash({ pack: (own.pack as CityPack).lines, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => tracks[index]) })), doors: of(own.doors).lines, forms: of(own.forms).lines, fleets: of(own.fleets).fleets, power: of(own.power).lines, limits })
  assert.equal(digest, '0f45ae1e6f9822c49285dffa0d93e2f366955adf51f30683e64a3d1453c6ecc5')
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
test('换乘站在各线的名字、位置、开通日期不一致就报错', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.equal(pack.transfers?.length, network.nameGroups.length)
  const groupOf = (own: Loose, name: string): Loose => own.network.nameGroups.find((group: Loose) => group.name === name), entryOf = (own: Loose, name: string): Loose => own.pack.transfers.find((item: Loose) => item.name === name)
  const stationOf = (own: Loose, line: string, name: string): Loose => own.network.stations.find((station: Loose) => station.line === line && station.name.zh === name)
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['英文名不同', /换乘站 西单 在各线的英文名不同/, (own) => { stationOf(own, '4', '西单').name.en = 'Xi Dan' }],
    ['位置隔太远', /换乘站 西单 在各线的位置相距 900 m/, (own) => { groupOf(own, '西单').spreadM = 900 }],
    ['开通日期对不上', /换乘站 西单 的 4 开通日期，站表写 2009-09-28，另一份写 2009-09-29/, (own) => { entryOf(own, '西单').opened['4'] = '2009-09-29' }],
    ['没另找资料', /换乘站 西单 没有另找资料核对开通日期/, ({ pack: own }) => { own.transfers = own.transfers.filter((item: Loose) => item.name !== '西单') }],
    ['漏一条线', /换乘站 西单 有 .*核对开通日期的写了/, (own) => { delete entryOf(own, '西单').opened['4'] }],
    ['一座站两个中文名', /英文名都是 Xidan/, (own) => { stationOf(own, '4', '西单').name.zh = '西單' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})

test('贯通、只能看、地图更正写坏了说得出来', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['贯通没写对方', /1 的第 \d 种交路没有写清贯通哪几条线/, ({ pack: own }) => { own.lines['1'].services[0].lines = ['1'] }],
    ['够一半却标只能看', /5 的开门侧.*不用标只能看/, ({ pack: own }) => { own.lines['5'].viewOnly = true }],
    ['地图更正没写理由', /地图更正 .* 没有写全/, ({ pack: own }) => { delete own.corrections[0].note }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
  // 地图后来改对了，登记的更正就该撤掉
  const [fix, ...rest] = pack.corrections ?? [], source = readCity('beijing', 'source/metro') as CitySourceFile
  assert.throws(() => buildCityNetwork(source, { ...pack, corrections: [{ ...fix ?? assert.fail(), from: '别的写法' }, ...rest] }))
  // 环线剪开的地方要是停靠点，绕不回来就停下
  const cut = { ...source, elements: source.elements.map((own) => (own.id === 1667236 ? { ...own, stops: own.stops?.slice(0, -1) ?? [] } : own)) }
  assert.throws(() => buildCityNetwork(cut, pack), /停靠点没有绕回来/)
})

test('环线的停靠点列乱了、没有绕回来，登记过「按轨道排」就照轨道的先后排', () => {
  const source = readCity('beijing', 'source/metro') as CitySourceFile, element = 'relation/1667236'
  const messy = { ...source, elements: source.elements.map((own) => (own.id === 1667236 ? { ...own, stops: own.stops?.slice(0, -1).reverse() ?? [] } : own)) }
  assert.throws(() => buildCityNetwork(messy, pack), /停靠点没有绕回来/)
  const fix = { ...pack.corrections?.[0] ?? assert.fail(), element, tag: 'stops:order', from: null, value: 'track' }
  // 只多一条更正记录，别的一字不差
  const fixed = buildCityNetwork(messy, { ...pack, corrections: [...pack.corrections ?? [], fix] }), usual = buildCityNetwork(source, pack)
  assert.deepEqual({ ...fixed, findings: fixed.findings.filter(({ note }) => !note.startsWith(`${element} 的 stops:order`)) }, usual)
  // 不是环线的不许这样改
  const other = pack.extract.relations.find((id) => source.elements.some((own) => own.id === id && own.tags['roundtrip'] !== 'yes')) ?? assert.fail()
  assert.throws(() => buildCityNetwork(source, { ...pack, corrections: [...pack.corrections ?? [], { ...fix, element: `relation/${other}` }] }), /只有环线/)
})

test('轨道次序列错的关系，登记过「按首尾相接排」就和列对了的一样；没登记、环线、写错都报错', () => {
  const source = readCity('beijing', 'source/metro') as CitySourceFile, own = source.elements.find(({ type, tags, ways = [] }) => type === 'relation' && tags['roundtrip'] !== 'yes' && ways.length > 3) ?? assert.fail(), [first = 0, second = 0, ...rest] = own.ways ?? []
  const messyWith = (ways: number[]) => ({ ...source, elements: source.elements.map((item) => (item === own ? { ...item, ways } : item)) }), fix = { ...pack.corrections?.[0] ?? assert.fail(), element: `relation/${own.id}`, tag: 'ways:order', from: null, value: 'track' }, usual = buildCityNetwork(source, pack)
  const run = (ways: number[], change: object = {}) => buildCityNetwork(messyWith(ways), { ...pack, corrections: [...pack.corrections ?? [], { ...fix, ...change }] })
  for (const ways of [[second, first, ...rest], [first, first, second, ...rest]]) {
    assert.throws(() => buildCityNetwork(messyWith(ways), pack), /不连通|折角/)
    const fixed = run(ways)
    assert.deepEqual({ ...fixed, findings: fixed.findings.filter(({ note }) => !note.startsWith(`relation/${own.id} 的 ways:order`)) }, usual)
  }
  assert.throws(() => run([first, second, ...rest]), /本来就接得上/)
  assert.throws(() => run([second, first, ...rest], { value: '反着' }), /只能写 track/)
  assert.throws(() => run([first, second, ...rest], { element: 'relation/1667236' }), /环线不能用/)
})

test('成员整条倒着列的关系，登记过就和列对了的一样；名字对不上、开到对面股道、逆着单行、环线，都报错', () => {
  const source = readCity('beijing', 'source/metro') as CitySourceFile, usual = buildCityNetwork(source, pack), route = usual.routes.find(({ loop, name }) => loop === null && name.zh.includes('→')) ?? assert.fail(), [mine, twin] = [route.relation, usual.routes.find(({ id }) => id === route.opposite)?.relation]
  const flip = (ids: readonly (number | undefined)[], change: (own: CitySourceFile['elements'][number]) => object = () => ({})) => ({ ...source, elements: source.elements.map((own) => (own.type === 'relation' && ids.includes(own.id) ? { ...own, stops: [...own.stops ?? []].reverse(), ways: [...own.ways ?? []].reverse(), ...change(own) } : own)) })
  const fix = { ...pack.corrections?.[0] ?? assert.fail(), tag: 'members:order', from: null, value: 'reversed' }, run = (messy: CitySourceFile, ids: readonly (number | undefined)[], change: object = {}) => buildCityNetwork(messy, { ...pack, corrections: [...pack.corrections ?? [], ...ids.map((id) => ({ ...fix, element: `relation/${id}`, ...change }))] })
  const fixed = run(flip([mine, twin]), [mine, twin]), said = fixed.findings.filter(({ kind }) => kind === 'reversed-members')
  assert.deepEqual({ ...fixed, findings: fixed.findings.filter(({ kind, note }) => kind !== 'reversed-members' && !note.includes('members:order')) }, usual)
  assert.equal(said.length, 2); assert.match(said[0]?.note ?? '', /对向那股 \d+% 在行车方向的左边/)
  assert.throws(() => run(source, [mine]), /本来就和名字一个方向，应删掉/)
  assert.throws(() => run(flip([mine, twin]), [mine, twin], { value: '反着' }), /只能写 reversed/)
  assert.throws(() => run(source, [1667236]), /环线不能用/)
  // 两条关系只换了名字和停靠点、轨道却没有换过来：倒了就开到对面的股道上
  const other = source.elements.find(({ type, id }) => type === 'relation' && id === twin) ?? assert.fail(), own = source.elements.find(({ type, id }) => type === 'relation' && id === mine) ?? assert.fail(), onOwn = new Set(own.stops?.map(([node]) => node))
  assert.ok(other.stops?.every(([node]) => !onOwn.has(node)))
  const swapped = { ...source, elements: source.elements.map((item) => (item === own ? { ...own, stops: other.stops ?? [], ways: other.ways ?? [] } : item === other ? { ...other, stops: own.stops ?? [], ways: own.ways ?? [] } : item)) }
  assert.throws(() => run(swapped, [mine, twin]), /开到了对面的股道上/)
})
