import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sideCounts, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'
import { plainCity } from '../helpers/plain-network.ts'

// 广州（含佛山）全网。每条线一行，用例照着表循环；4 号线自己的细账在 guangzhou.test.ts。
const files = readFiles('guangzhou'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files)

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站；runs 是几条交路，小交路也算 */
interface Row { readonly line: string; readonly ends: readonly [string, string]; readonly stations: number; readonly cars: string; readonly topKmh: number; readonly sides: readonly [number, number, number]; readonly runs: number; readonly emergencyMs2: number; readonly serviceMs2: number }
const row = (line: string, from: string, to: string, stations: number, cars: string, topKmh: number, sides: Row['sides'], runs = 2, emergencyMs2 = 1.2, serviceMs2 = 1): Row => ({ line, ends: [from, to], stations, cars, topKmh, sides, runs, emergencyMs2, serviceMs2 })
const ROWS: readonly Row[] = [
  row('4', '黄村', '南沙客运港', 23, '4L', 90, [20, 2, 1], 2, 1.3),
  row('1', '西塱', '广州东站', 16, '6A', 80, [13, 3, 0]),
  row('2', '广州南站', '嘉禾望岗', 24, '6A', 80, [10, 14, 0], 4, 4.3 / 3.6),
  row('3', '海傍', '机场北', 28, '6B', 120, [19, 9, 0], 8, 1.3),
  row('3b', '海傍', '天河客运站', 20, '6B', 120, [16, 3, 1], 6, 1.3),
  row('5', '滘口', '黄埔新港', 30, '6L', 90, [18, 12, 0], 4, 1.3),
  row('6', '浔峰岗', '香雪', 32, '4L', 90, [27, 4, 1], 4, 1.3),
  row('7', '美的大道', '燕山', 27, '6B', 80, [16, 11, 0]),
  row('8', '滘心', '万胜围', 28, '6A', 80, [19, 9, 0], 4),
  row('9', '飞鹅岭', '高增', 11, '6B', 120, [10, 1, 0], 2, 1.3, 0.92),
  row('10', '西塱', '杨箕东', 12, '6B', 80, [11, 1, 0]),
  row('11', '赤沙', '龙潭', 30, '8A', 80, [24, 6, 0]),
  row('12w', '浔峰岗', '广州体育馆', 9, '6A', 80, [8, 0, 1]),
  row('12e', '二沙岛', '大学城南', 9, '6A', 80, [8, 0, 1]),
  row('13', '天河公园', '新沙', 15, '8A', 100, [11, 4, 0]),
  row('14', '乐嘉路', '东风', 20, '6B', 120, [3, 16, 1], 6, 1.3),
  row('14b', '新和', '镇龙', 10, '6B', 120, [2, 8, 0], 2, 1.3),
  row('18', '万顷沙', '冼村', 8, '8D', 160, [6, 2, 0], 2, 1.3),
  row('21', '天河公园', '增城广场', 20, '6B', 120, [5, 14, 1], 4, 1.3),
  row('22', '番禺广场', '芳村', 8, '8D', 160, [5, 2, 1], 2, 1.3),
  row('apm', '广州塔', '林和西', 9, '2APM', 60, [7, 1, 1], 2, 1.3, 1.2),
  row('gf', '新城东', '沥滘', 25, '4B', 80, [10, 15, 0], 6),
  row('f2', '南庄', '广州南站', 17, '6B', 100, [14, 3, 0]),
  row('f3', '顺德学院站', '佛山大学', 37, '6B', 100, [30, 7, 0], 4),
]
const routesOf = (line: string) => network.routes.filter((route) => route.line === line)
const carOf = (route: string): Record<string, { value: unknown; level: string; source: string }> => { const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Record<string, { value: unknown; level: string; source: string }>> }; return fleets.fleets[fleets.routes[route] ?? ''] ?? assert.fail(route) } // cityProblems 已核对

test('每条线两头、站数、编组、最高速度、交路数都对，全程两个方向各一条', () => {
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), ROWS.map(({ line }) => line).sort())
  for (const { line, ends, stations, cars, topKmh, runs } of ROWS) {
    const order = pack.lines[line]?.stationOrder.value ?? [], own = routesOf(line)
    assert.deepEqual([order[0], order.at(-1), order.length], [...ends, stations], line)
    assert.deepEqual([own.length, own.filter(({ stops }) => stops.length === stations).length], [runs, 2], line)
    for (const { id } of own) assert.deepEqual([`${String(carOf(id).cars?.value)}${String(carOf(id).type?.value)}`, carOf(id).topKmh?.value], [cars, topKmh], id)
  }
})

test('小交路：两头和条目写的一样，折返站停哪股道没有写的，两侧都能开', () => {
  const shorts = Object.entries(pack.lines).flatMap(([line, { services = [] }]) => services.map(({ kind, value }) => [line, kind, value?.join('—')]))
  assert.ok(shorts.every(([, kind]) => kind === 'short'))
  assert.equal(shorts.length * 2, ROWS.reduce((sum, { runs }) => sum + runs - 2, 0))
  assert.ok(shorts.some(([line, , ends]) => line === '3' && ends === '番禺广场—机场北'))
  assert.equal(city.sideOf('3-airport-north-to-haibang', '3/tiyu-xilu'), 'left')
  assert.equal(city.sideOf('3-tonghe-to-tiyu-xilu', '3/tiyu-xilu'), 'both') // 机场北来的车终到时两侧同时开
})

test('体育西路停中央股道，两侧开门', () => {
  assert.equal(city.sideOf('3-tiyu-xilu-to-tonghe', '3/tiyu-xilu'), 'both')
})

test('11 号线是环线：内环外环都从起点开满一圈，站序互为倒序；只有赤沙开右', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ['11-inner', '11-outer'])
  for (const { id, stops, lengthM, opposite } of rings) {
    assert.deepEqual(city.stopsOf(opposite), [...city.stopsOf(id)].reverse(), id)
    assert.ok(stops[0]?.m === 0 && lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
    assert.deepEqual(city.at(id, 'right'), ['赤沙'], id)
  }
  // 外环逆时针：从赤沙往琶洲走
  assert.deepEqual(city.stopsOf('11-outer').slice(0, 2).map(city.nameOf), ['赤沙', '琶洲'])
})

test('各线的车和供电各用各的：直线电机、市域车、胶轮车都不套上海的数', () => {
  const power = (files.power as { lines: Record<string, { value: unknown }> }).lines, want = { 4: 'third-rail', 5: 'third-rail', 6: 'third-rail', 14: 'third-rail', '14b': 'third-rail', 21: 'third-rail', apm: 'third-rail' } as Record<string, string>
  for (const { line } of ROWS) {
    const car = carOf(routesOf(line)[0]?.id ?? assert.fail(line))
    assert.equal(power[line]?.value, want[line] ?? 'catenary', line)
    assert.equal(car.motor?.value, ['4', '5', '6'].includes(line) ? 'linear' : undefined, line)
    assert.ok(Object.values(car).every((fact) => !String(fact.source).startsWith('shanghai')), line)
  }
})

test('开门侧：每条线核定、推定、未知几站和手抄的一样，都过半，没有只能看的线', (t) => {
  for (const { line, sides: [verified, inferred, unknown] } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    assert.ok(verified + inferred >= unknown && pack.lines[line]?.viewOnly === undefined, line)
    t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  // 东晓南两座侧式站台错开，两个方向开的不是同一侧
  assert.deepEqual(['2-guangzhou-south-railway-station-to-jiahewanggang', '2-jiahewanggang-to-guangzhou-south-railway-station'].map((id) => city.sideOf(id, '2/dongxiao-south')), ['right', 'left'])
  assert.equal(city.sideOf('1-xilang-to-guangzhou-east-railway-station', '1/gongyuanqian'), 'both')
})

test('没开的和停用的不收：12 号线分成不相连的两段，机场南不停车', () => {
  const west = new Set(pack.lines['12w']?.stationOrder.value)
  assert.deepEqual(pack.lines['12e']?.stationOrder.value?.filter((name) => west.has(name)), [])
  assert.equal(network.stations.some(({ name }) => name.zh === '机场南' || name.zh === '官桥'), false)
})

test('说法相反的写未知，不挑一个：14 号线乐嘉路', () => {
  assert.equal(city.sideOf('14-lejia-road-to-dongfeng', '14/lejia-road'), null)
  // 12 号线东段终点二沙岛：站台图推左，地图量出来在右
  assert.equal(city.sideOf('12e-higher-education-mega-center-south-to-ersha-island', '12e/ersha-island'), null)
})

test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
  for (const { line, topKmh, serviceMs2, emergencyMs2 } of ROWS) {
    const gap = city.brakeGap(routesOf(line)[0]?.id ?? assert.fail(line), { topKmh, serviceMs2, emergencyMs2 }, [topKmh, topKmh / 2], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
    t.diagnostic(`${line}：最多差 ${(gap * 100).toFixed(2)}%`)
  }
})

test('每条线两个方向自动开完，停得准，两遍逐位相同；环线开满一圈，回到起点再开一次门', (t) => {
  for (const { id, stops, lengthM, loop } of network.routes) {
    const first = city.ride(id)
    assert.deepEqual(city.ride(id), first, id)
    assert.equal(first.opened, loop ? stops.length : stops.length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(lengthM / 1000).toFixed(1)} km，${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

// 哈希由只有 4 号线那一版（3aa15a6）的资料照同一算法算出
test('4 号线和只有它一条线时一样：站、轨道、开门侧、站台、配车、供电、限速都没变', async () => {
  const own = lineFiles(files, '4'), of = (value: unknown) => value as Record<string, Record<string, unknown>> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { routes: limits } = own.limits as LimitPack
  // 新造到石碁有两股地图没写清，后来照结构资料补成地面。这里换回没补以前的写法再算；补成什么由 track-structures.test.ts 查
  const before = new Map(plainCity('guangzhou', '').tracks.map((track) => [track.way, track])), asMapped = (track: CityNetwork['tracks'][number] | undefined) => (track?.source === 'osm-structure' ? before.get(track.way) : track)
  // 大学城北后来另添了一份说法相同的来源，写在 also 里。这里去掉 also 字段再算，其余一个字都不能变
  const doors = JSON.parse(JSON.stringify(of(own.doors).lines, (key, value: unknown) => (key === 'also' ? undefined : value))) as unknown
  const digest = await contentHash({ pack: (own.pack as CityPack).lines, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => asMapped(tracks[index])) })), doors, forms: of(own.forms).lines, fleets: of(own.fleets).fleets, power: of(own.power).lines, limits })
  assert.equal(digest, 'a94ec14b299c0a18946468551492253d987489bbc06a4a176471662ca002d166')
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
test('换乘站在各线的名字、位置、开通日期不一致就报错', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.equal(pack.transfers?.length, network.nameGroups.length)
  const groupOf = (own: Loose, name: string): Loose => own.network.nameGroups.find((group: Loose) => group.name === name), entryOf = (own: Loose, name: string): Loose => own.pack.transfers.find((item: Loose) => item.name === name)
  const stationOf = (own: Loose, line: string, name: string): Loose => own.network.stations.find((station: Loose) => station.line === line && station.name.zh === name)
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['英文名不同', /换乘站 体育西路 在各线的英文名不同/, (own) => { stationOf(own, '3', '体育西路').name.en = 'Tiyuxi Lu' }],
    ['位置隔太远', /换乘站 体育西路 在各线的位置相距 900 m/, (own) => { groupOf(own, '体育西路').spreadM = 900 }],
    ['开通日期对不上', /换乘站 体育西路 的 3 开通日期，站表写 2005-12-26，另一份写 2005-12-27/, (own) => { entryOf(own, '体育西路').opened['3'] = '2005-12-27' }],
    ['没另找资料', /换乘站 体育西路 没有另找资料核对开通日期/, ({ pack: own }) => { own.transfers = own.transfers.filter((item: Loose) => item.name !== '体育西路') }],
    ['漏一条线', /换乘站 体育西路 有 .*核对开通日期的写了/, (own) => { delete entryOf(own, '体育西路').opened['3'] }],
    ['一座站两个中文名', /英文名都是 Tiyu Xilu/, (own) => { stationOf(own, '3', '体育西路').name.zh = '體育西路' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})

test('小交路、只能看、地图更正写坏了说得出来', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['小交路的站不在站表上', /3 的第 \d 种交路的两头不在 3 的站表上/, ({ pack: own }) => { own.lines['3'].services[0].value = ['番禺广场', '机场南'] }],
    ['够一半却标只能看', /5 的开门侧.*不用标只能看/, ({ pack: own }) => { own.lines['5'].viewOnly = true }],
    ['地图更正没写理由', /地图更正 .* 没有写全/, ({ pack: own }) => { delete own.corrections[0].note }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})
