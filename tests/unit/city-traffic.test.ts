import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import type { CityNetwork } from '../../src/line/city-pack.ts'
import { cellsOf, clockOf, gapOf, mergeAlike, periodOf, placesOf } from '../../tools/city-gtfs-headways.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { readCity } from '../../tools/city-packs.ts'
import { trafficProblems, trafficText, type TrafficFile, type TrafficLine } from '../../tools/city-traffic.ts'

// W16：班次间隔的格式、核对，和从公开班次文件怎么数出来。

const stops = ['a', 'b', 'c', 'd'].map((name, i) => ({ station: `9/${name}`, m: i * 1000 }))
const network = { lines: [{ id: '9' }, { id: '8' }], stations: [...stops, { station: '8/x' }].map(({ station }) => ({ id: station })), routes: [{ id: '9-a-to-d', line: '9', loop: null, stops }, { id: '9-b-to-d', line: '9', loop: null, stops: stops.slice(1) }] } as unknown as CityNetwork // 只用到这几项
const zone = (a: string, b: string, am: unknown = 180) => ({ between: [a, b], am, flat: 300, pm: [200, 210], other: null })
const fileOf = (own: object = {}): TrafficFile => ({ schema: 'itrain.city-traffic/1', version: '1', note: '', sources: { site: {} }, unknown: { 8: '官网没有' }, lines: { 9: { hours: [7, 9, 17, 19], level: 'public', kind: 'average', source: 'site', date: '生效日期未知，查阅日 2026-12-25', zones: [zone('a', 'b'), zone('b', 'd')], ...own } as unknown as TrafficLine } }) // 有的用例故意写错
const problems = (own: object): string => trafficProblems(fileOf(own), network).join('；')

test('写对的一处都不报：没查到写 null，不开写 0，过半夜写 24:30', () => {
  assert.equal(problems({}), '')
  assert.equal(problems({ zones: [zone('a', 'b', [0, 1200]), zone('b', 'd')], trains: [{ from: 'a', to: 'd', first: '05:30', last: '24:30' }, { from: 'd', to: 'a', allDay: true }] }), '')
})
test('写错的都报得出来', () => {
  assert.match(problems({ zones: [zone('a', 'd')] }), /9-b-to-d 只盖到第 0 站/)
  assert.match(problems({ zones: [zone('a', 'b'), zone('c', 'd')] }), /接不上/)
  assert.match(problems({ zones: [zone('a', 'b', 59), zone('b', 'd')] }), /要在 60 到 7200 秒/)
  assert.match(problems({ zones: [zone('a', 'b', 7201), zone('b', 'd')] }), /要在 60 到 7200 秒/)
  assert.match(problems({ zones: [zone('a', 'b', 4800), zone('b', 'd')] }), /要在 note 里写明/)
  assert.equal(problems({ note: '早高峰 80 分钟一趟', zones: [zone('a', 'b', 4800), zone('b', 'd')] }), '')
  assert.match(problems({ level: 'secondary', zones: [zone('a', 'b', 960), zone('b', 'd')] }), /不能只凭二手资料/)
  assert.match(problems({ hours: [7, 9, 9, 19] }), /由小到大/)
  assert.match(problems({ source: 'none' }), /没有来源/)
  assert.match(problems({ date: '' }), /哪一版时刻表/)
  assert.match(problems({ trains: [{ from: 'a', to: 'd', first: '05:30', last: '00:30' }] }), /末班车不比首班车晚/)
  assert.match(problems({ trains: [{ from: 'a', to: 'd', allDay: true, first: '05:30', last: '23:30' }] }), /通宵开/)
  assert.match(problems({ zones: ['a', 'b'].map((from, i) => ({ between: [from, ['b', 'd'][i]], am: null, flat: null, pm: null, other: [null, null] })) }), /应该写进 unknown/)
  assert.match(trafficProblems({ ...fileOf(), unknown: {} }, { ...network, routes: [...network.routes, { ...network.routes[0], id: '8-x', line: '8' }] } as CityNetwork).join(), /8 要么写进 lines/)
})
test('每条线都要写是平均还是最密时；不是平均的要说明', () => {
  assert.match(problems({ kind: undefined }), /kind 要写 average、least、mixed/)
  assert.match(problems({ kind: 'fast' }), /kind 要写/)
  assert.match(problems({ kind: 'least' }), /要在 note 里写明原文/)
  assert.equal(problems({ kind: 'least', note: '原文写最小间隔' }), '')
  assert.equal(problems({ kind: 'mixed', note: '高峰是最小间隔' }), '')
  const peaks = [['a', 'b'], ['b', 'd']].map((between) => ({ between, am: 120, flat: null, pm: 120, other: null }))
  assert.match(problems({ kind: 'mixed', note: '高峰是最小间隔', zones: peaks }), /高峰以外都要有数/)
  assert.match(problems({ kind: 'average', services: { express: { kind: 'least', hours: [7, 9, 17, 19], zones: peaks } } }), /express.*note/)
})
test('车已经数进这条线的写 merged：线要存在，轨道要真的共用', () => {
  const shared = (theirs: readonly number[]) => ({ ...network, routes: [...network.routes.map((route) => ({ ...route, tracks: [0, 1] })), { id: '8-x', line: '8', loop: null, stops: [], tracks: theirs }] }) as unknown as CityNetwork // 只用到这几项
  assert.deepEqual(trafficProblems(fileOf({ merged: ['8'] }), shared([1, 2])), [])
  assert.match(trafficProblems(fileOf({ merged: ['8'] }), shared([2])).join(), /没有共用轨道/)
  assert.match(trafficProblems(fileOf({ merged: ['10'] }), shared([1])).join(), /10 不是别的线/)
  assert.match(trafficProblems(fileOf({ merged: ['9'] }), shared([1])).join(), /9 不是别的线/)
})
test('车开到别的线的站上，照样能写那座站；自己没有交路的线写不写都行', () => {
  const far = { ...network, lines: [...network.lines, { id: '10' }], routes: [...network.routes, { id: '9-a-to-x', line: '9', loop: null, stops: [...stops, { station: '8/x', m: 4000 }] }, { id: '8-x', line: '8', loop: null, stops }] } as unknown as CityNetwork // 只用到这几项
  assert.deepEqual(trafficProblems(fileOf({ zones: [zone('a', 'b'), zone('b', 'd'), zone('d', 'x')] }), far), [])
  assert.match(trafficProblems(fileOf({ zones: [zone('a', 'b'), zone('b', 'd'), zone('d', 'y')] }), far).join(), /没有 y 这座站/)
})
test('同一座站停两次的线（大江户线），照先后接着盖', () => {
  const twice = [...stops.slice(0, 3), { station: '9/a', m: 3000 }, { station: '9/d', m: 4000 }], six = { ...network, routes: [twice, [...twice].reverse()].map((own, i) => ({ id: `9-${i}`, line: '9', loop: null, stops: own })) } as unknown as CityNetwork // 只用到这几项
  assert.deepEqual(trafficProblems(fileOf({ zones: [zone('a', 'c'), zone('c', 'a'), zone('a', 'd')] }), six), [])
  assert.match(trafficProblems(fileOf({ zones: [zone('a', 'c'), zone('a', 'd')] }), six).join(), /只盖到/)
})
test('全程停两次、小交路只停一次的线（曼谷蓝线）：小交路照全程的段截，两头要落在分段的站上', () => {
  const full = [...stops.slice(0, 3), { station: '9/a', m: 3000 }, { station: '9/d', m: 4000 }], short = full.slice(1), own = [full, [...full].reverse(), short, [...short].reverse()].map((list, i) => ({ id: `9-${i}`, line: '9', loop: null, stops: list }))
  const blue = { ...network, routes: own } as unknown as CityNetwork // 只用到这几项
  assert.deepEqual(trafficProblems(fileOf({ zones: [zone('a', 'b'), zone('b', 'd')] }), blue), [])
  assert.deepEqual(trafficProblems(fileOf({ zones: [zone('a', 'b'), zone('b', 'a'), zone('a', 'd')] }), blue), [])
  assert.match(trafficProblems(fileOf({ zones: [zone('a', 'c'), zone('c', 'd')] }), blue).join(), /9-2 在第 0 站/)
})
test('各城的班次间隔都合格，排版不变', () => {
  for (const city of ['shenzhen', 'guangzhou', 'beijing', 'tokyo', 'moscow', 'newyork']) {
    if (!existsSync(cityUrl(city, 'metro-traffic.json'))) continue
    const file = readCity(city, 'metro-traffic') as TrafficFile
    assert.deepEqual(trafficProblems(file, readCity(city, 'network') as CityNetwork), [], city)
    assert.deepEqual(JSON.parse(trafficText(file)), file, city)
  }
})
test('纽约照实写：远洛克威晚上 20 分钟一趟，7 号线早高峰往曼哈顿 2 分半，<7> 早高峰不往回开', () => {
  const { lines } = readCity('newyork', 'metro-traffic') as TrafficFile
  assert.deepEqual(lines['af']?.zones.find(({ between }) => between[0] === 'rockaway-blvd')?.other, [1035, 1200])
  assert.deepEqual(lines['7']?.zones.at(-1)?.am, [290, 150])
  assert.deepEqual(lines['7x']?.zones[0]?.am, [295, 0])
})
test('怎么数：按实际相邻两趟算，一趟都没有才写 0，有车再稀也写秒数；差不多的并，开和不开的不并', () => {
  assert.equal(gapOf([0, 600, 1200]), 600)
  assert.equal(gapOf([]), 0)
  assert.equal(gapOf([0, 3700]), 3700)
  assert.deepEqual([gapOf([100]), gapOf([0, 9000])], [7200, 7200])
  assert.deepEqual([6.4, 6.5, 9.5, 15.5, 20, 24].map((hour) => periodOf(hour * 3600, [6.5, 9.5, 15.5, 20])), [-1, 0, 1, 2, 3, -1])
  assert.deepEqual(mergeAlike([[300, 300], [310, 300], [0, 300], [0, 300]]).map(({ from, to }) => [from, to]), [[0, 2], [2, 4]])
  assert.equal(clockOf(24.5 * 3600), '24:30')
  assert.deepEqual(cellsOf('1,"a, ""b""",,x'), ['1', 'a, "b"', '', 'x'])
})
test('一条线两次经过同一座站（大江户线的都厅前），认得出是第几次', () => {
  const tochomae = [0, 3], far = [[4], [5]]
  assert.deepEqual(placesOf([tochomae, [1], [2], tochomae, ...far]), [0, 1, 2, 3, 4, 5])
  assert.deepEqual(placesOf([tochomae, ...far]), [3, 4, 5])
  assert.deepEqual(placesOf([[5], [4], tochomae, [2], [1], tochomae]), [5, 4, 3, 2, 1, 0])
  assert.deepEqual(placesOf([[5], [4], tochomae]), [5, 4, 3])
  assert.deepEqual(placesOf([[1], [], [2]]), [1, undefined, 2])
})
