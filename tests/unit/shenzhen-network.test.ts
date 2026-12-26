import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sideCounts, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'

// 深圳全网 17 条线。每条线一行，用例照着表循环；6 号线自己的细账在 shenzhen.test.ts。
const files = readFiles('shenzhen'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files)

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站 */
interface Row { readonly line: string; readonly ends: readonly [string, string]; readonly stations: number; readonly cars: string; readonly topKmh: number; readonly emergencyMs2: number; readonly sides: readonly [number, number, number] }
const row = (line: string, from: string, to: string, stations: number, cars: string, topKmh: number, sides: Row['sides'], emergencyMs2 = 1.3): Row => ({ line, ends: [from, to], stations, cars, topKmh, sides, emergencyMs2 })
const ROWS: readonly Row[] = [
  row('1', '罗湖', '机场东', 30, '6A', 80, [30, 0, 0]),
  row('2', '赤湾', '莲塘', 32, '6A', 80, [32, 0, 0]),
  row('3', '福保', '坪地六联', 38, '6B', 100, [36, 2, 0], 1.2),
  row('4', '福田口岸', '牛湖', 23, '6A', 80, [20, 2, 1]),
  // 宝安中心往大剧院：中文条目写开右，英文条目写开左，两种并列，算推定
  row('5', '赤湾', '大剧院', 37, '6A', 80, [34, 2, 1]),
  row('6', '科学馆', '松岗', 27, '6A', 100, [27, 0, 0]),
  row('6b', '光明城', '深理工', 7, '6B', 120, [6, 1, 0]),
  row('7', '深大丽湖', '太安', 29, '6A', 80, [27, 2, 0]),
  row('8', '梧桐山南', '溪涌', 11, '6A', 80, [11, 0, 0]),
  row('9', '前湾', '文锦', 32, '6A', 80, [31, 0, 1]),
  row('10', '双拥街', '福田口岸', 24, '8A', 80, [22, 2, 0]),
  row('11', '碧头', '红岭南', 22, '8A', 120, [21, 1, 0]),
  row('12', '左炮台东', '松岗', 39, '6A', 80, [35, 3, 1]),
  row('13', '深圳湾口岸', '李松蓢', 26, '8A', 100, [24, 1, 1]),
  row('14', '岗厦北', '沙田', 18, '8A', 120, [18, 0, 0]),
  row('16', '园山西坑', '田心', 32, '6A', 80, [31, 1, 0]),
  row('20', '会展城', '机场北', 5, '8A', 120, [4, 0, 1]),
]
const FULL = network.routes.filter(({ name }) => !name.zh.includes('小交路')), SHORT = network.routes.filter((route) => !FULL.includes(route))

test('17 条线，两头、站数、编组、最高速度都对；每条线都停得到，两个方向各一条全程', () => {
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), ROWS.map(({ line }) => line).sort())
  for (const { line, ends, stations, cars, topKmh } of ROWS) {
    const order = pack.lines[line]?.stationOrder.value ?? [], runs = FULL.filter(({ stops }) => stops.some((stop) => stop.station.startsWith(`${line}/`)))
    assert.deepEqual([order[0], order.at(-1), order.length], [...ends, stations], line)
    assert.equal(runs.length, 2, line)
    for (const { id, stops } of runs) {
      assert.equal(stops.filter((stop) => stop.station.startsWith(`${line}/`)).length, stations, id)
      const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Record<string, { value: unknown }>> }, car = fleets.fleets[fleets.routes[id] ?? ''] // cityProblems 已核对
      assert.deepEqual([`${String(car?.cars?.value)}${String(car?.type?.value)}`, car?.topKmh?.value], [cars, topKmh], id)
    }
  }
})

test('2 号线和 8 号线贯通，中间不换车；小交路两头都在全程的那条上，站序是连着的一段', () => {
  assert.deepEqual(FULL.filter(({ stops }) => new Set(stops.map(({ station }) => station.split('/')[0])).size > 1).map(({ id, stops }) => [id, stops.length]), [['2-chiwan-to-xichong', 43], ['2-xichong-to-chiwan', 43]])
  assert.equal(SHORT.length, 16)
  for (const { id, stops } of SHORT) {
    const own = stops.map(({ station }) => station).join()
    assert.ok(FULL.some((route) => route.stops.map(({ station }) => station).join().includes(own)), id)
  }
})

test('开门侧：每条线核定、推定、未知几站和手抄的一样，没有一条少到只能看', (t) => {
  for (const { line, sides: [verified, inferred, unknown] } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    assert.ok(verified + inferred >= unknown && pack.lines[line]?.viewOnly === undefined, line)
    t.diagnostic(`${line} 号线：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  // 条目写右、地图量出来在左，两种说法并列，不挑一个
  assert.equal(city.sideOf('20-convention-and-exhibition-city-to-airport-north', '20/airport-north'), null)
})

test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
  for (const { line, topKmh, emergencyMs2 } of ROWS) {
    const route = FULL.find(({ stops }) => stops.some(({ station }) => station.startsWith(`${line}/`)))?.id ?? assert.fail(line)
    const gap = city.brakeGap(route, { topKmh, serviceMs2: 1, emergencyMs2 }, [topKmh, topKmh / 2], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
    t.diagnostic(`${line} 号线：最多差 ${(gap * 100).toFixed(2)}%`)
  }
})

test('每条线两个方向自动开完，停得准，两遍逐位相同；小交路也开得完', (t) => {
  for (const { id, stops, lengthM } of [...FULL, ...SHORT]) {
    const first = city.ride(id)
    if (FULL.some((route) => route.id === id)) assert.deepEqual(city.ride(id), first, id)
    assert.equal(first.opened, stops.length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(lengthM / 1000).toFixed(1)} km，${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

// 哈希原由只有 6 号线那一版（b00ef04）算出。W14 照地图加了两段限速，换过一次：只有 caps、分段限速（sectionLimits、limits）和它的说明变了，
// 去掉这几样再算一次，和旧版去掉以后的相同
test('6 号线钉住：站、轨道、开门侧、站台、配车、供电和只有它一条线时一样，限速只多了照地图的两段', async () => {
  const own = lineFiles(files, '6'), of = (value: unknown) => value as Record<string, Record<string, unknown>> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { routes: limits } = own.limits as LimitPack
  // 元芬后来另添了一份说法相同的来源，写在 also 里。这里去掉 also 字段再算，其余一个字都不能变
  const doors = JSON.parse(JSON.stringify(of(own.doors).lines, (key, value: unknown) => (key === 'also' ? undefined : value))) as unknown
  const body = { pack: (own.pack as CityPack).lines, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => tracks[index]) })), doors, forms: of(own.forms).lines, fleets: of(own.fleets).fleets, power: of(own.power).lines }
  assert.equal(await contentHash({ ...body, limits }), '9c8dc1fa978cbb5f13bac0748e31b6499ef79985c20af24594c0f25c058bf540')
  const { caps: _caps, sectionLimits: _said, ...facts } = body.pack['6'] ?? assert.fail('没有 6 号线')
  assert.equal(await contentHash({ ...body, pack: { 6: facts } }), 'b5d5c6a30bb2dfe90cdc52a914d7dddd6c286ba29431392154c8eac85fc561d3')
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
test('换乘站在各线的名字、位置、开通日期不一致就报错', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.equal(pack.transfers?.length, network.nameGroups.length)
  const groupOf = (own: Loose, name: string): Loose => own.network.nameGroups.find((group: Loose) => group.name === name), entryOf = (own: Loose, name: string): Loose => own.pack.transfers.find((item: Loose) => item.name === name)
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['英文名不同', /换乘站 车公庙 在各线的英文名不同/, ({ network: own }) => { own.stations.find((station: Loose) => station.line === '7' && station.name.zh === '车公庙').name.en = 'Che Gong Miao' }],
    ['位置隔太远', /换乘站 车公庙 在各线的位置相距 900 m/, (own) => { groupOf(own, '车公庙').spreadM = 900 }],
    ['开通日期对不上', /换乘站 车公庙 的 11 开通日期，站表写 2016-06-28，另一份写 2016-06-29/, (own) => { entryOf(own, '车公庙').opened['11'] = '2016-06-29' }],
    ['没另找资料', /换乘站 车公庙 没有另找资料核对开通日期/, ({ pack: own }) => { own.transfers = own.transfers.filter((item: Loose) => item.name !== '车公庙') }],
    ['漏一条线', /换乘站 车公庙 有 .*核对开通日期的写了/, (own) => { delete entryOf(own, '车公庙').opened['7'] }],
    ['一座站两个中文名', /英文名都是 Chegongmiao/, ({ network: own }) => { own.stations.find((station: Loose) => station.line === '7' && station.name.zh === '车公庙').name.zh = '车公廟' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})

test('交路、只能看、出处网页、地图更正写坏了说得出来', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['小交路不在站表上', /1 的第 1 种交路的两头不在 1 的站表上/, ({ pack: own }) => { own.lines['1'].services[0].value[1] = '莲塘' }],
    ['贯通没写对方', /2 的第 \d 种交路没有写清贯通哪几条线/, ({ pack: own }) => { own.lines['2'].services.find((item: Loose) => item.kind === 'through').lines = ['2'] }],
    ['多写一种交路', /1 应有 6 条交路，线网里有 4 条/, ({ pack: own }) => { own.lines['1'].services.push({ ...own.lines['1'].services[0], value: ['罗湖', '世界之窗'] }) }],
    ['够一半却标只能看', /20 的开门侧.*不用标只能看/, ({ pack: own }) => { own.lines['20'].viewOnly = true }],
    ['不到一半没标只能看', /20 的开门侧核定 1 站、推定 0 站、未知 4 站，要标只能看/, ({ doors }) => { for (const rule of doors.lines['20'].slice(0, 3)) Object.assign(rule, { side: null, why: 'unstated', level: 'unknown', note: '坏样例' }) }],
    ['出处不是全网址', /出处网页不是全网址/, ({ doors }) => { doors.lines['20'][0].page = 'zh.wikipedia.org' }],
    ['地图更正没写理由', /地图更正 .* 没有写全/, ({ pack: own }) => { delete own.corrections[0].note }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
  // 地图后来改对了，登记的更正就该撤掉
  const [fix, ...rest] = pack.corrections ?? []
  assert.throws(() => buildCityNetwork(readCity('shenzhen', 'source/metro') as CitySourceFile, { ...pack, corrections: [{ ...fix ?? assert.fail(), from: '别的写法' }, ...rest] }))
})
