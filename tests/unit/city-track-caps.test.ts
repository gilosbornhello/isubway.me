import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, type CityFiles, type CityLine, type CityPack } from '../../src/line/city-pack.ts'
import { isCitedAt, type LimitPack, type LimitRow } from '../../src/line/metro-limits.ts'
import { capRows, capSpans, mapSpeedOf, speedDrift, wayRanges } from '../../tools/city-caps.ts'
import { readFiles } from '../../tools/city-packs.ts'

// 地图轨道上写的限速：按轨道编号套，编号对不上就报错，只当推定。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const cap = (more: Loose = {}): Loose => ({ kind: 'track', between: ['站甲', '站乙'], ways: [11], value: 60, level: 'inferred', source: 'osm', note: '照地图轨道', ...more })
/** 一条 3000 m 的假线，三站，三段轨道各 1000 m */
const spansOf = (caps: Loose[], order = ['甲', '乙', '丙']) => {
  const stops = order.map((name, i) => ({ station: `x/${name}`, m: i * 1500 }))
  const route = { lengthM: 3000, structures: [], info: { stops }, around: () => [] } as never // 按轨道套用不到走向
  const lines = { x: { caps, stationOrder: { value: ['甲', '乙', '丙'] } } } as unknown as Record<string, CityLine>
  return capSpans(route, lines, 100, (station) => station.slice(2), wayRanges([{ way: 11, points: [0, 0, 100_000, 0] }, { way: 12, points: [0, 0, 60_000, 80_000] }, { way: 13, points: [0, 0, 100_000, 0] }], 3000))
}

test('轨道标签只认光写一个数的；none、signals、带单位的都不当数字；分方向的按方向取', () => {
  assert.equal(mapSpeedOf({ maxspeed: '60' }), 60)
  for (const maxspeed of ['none', 'signals', '30 mph', '60;80', '60 km/h', '', '0']) assert.equal(mapSpeedOf({ maxspeed }), null, maxspeed)
  assert.equal(mapSpeedOf({}), null)
  const both = { maxspeed: '80', 'maxspeed:forward': '40', 'maxspeed:backward': 'signals' }
  assert.deepEqual([mapSpeedOf(both, 'forward'), mapSpeedOf(both, 'backward'), mapSpeedOf({ maxspeed: '80', 'maxspeed:forward': '40' }, 'backward')], [40, null, 80])
})

test('只套在写了编号的那几段上；同一段轨道走两次的两处都套', () => {
  assert.deepEqual(spansOf([cap({ ways: [12] })]), [{ fromM: 1000, toM: 2000, kmh: 60, source: 'map-cap' }])
  assert.deepEqual(wayRanges([{ way: 1, points: [0, 0, 100, 0] }, { way: 2, points: [0, 0, 100, 0] }, { way: 1, points: [0, 0, 200, 0] }], 4).get(1), [{ fromM: 0, toM: 1 }, { fromM: 2, toM: 4 }])
})

test('只管一个方向的，对向的车不套', () => {
  const own = cap({ between: ['甲', '丙'], oneWay: true })
  assert.equal(spansOf([own]).length, 1)
  assert.equal(spansOf([own], ['丙', '乙', '甲']).length, 0)
  assert.equal(spansOf([{ ...own, between: ['丙', '甲'] }], ['丙', '乙', '甲']).length, 1)
})

test('相邻几段从低到高，和推定取低；地图写的一律算推定，不算公开', () => {
  const rows: LimitRow[] = [[1500, 80, null], [2200, 65, 300], [3000, 80, null]]
  const own = capRows(rows, spansOf([cap({ value: 60 }), cap({ ways: [12], value: 70 }), cap({ ways: [13], value: 80 })]))
  assert.deepEqual(own, [[1000, 60, null, 'map-cap'], [1500, 70, null, 'map-cap'], [2200, 65, 300], [3000, 80, null, 'map-cap']])
  assert.equal([500, 1200, 2000, 2500].some((m) => isCitedAt({ topKmh: 80, lengthM: 3000, rows: own }, m)), false)
})

test('重取地图包时，编号没了、数改了都报得出来', () => {
  const caps = [cap({ ways: [11, 12] })], tagsOf = (own: Record<number, Record<string, string>>) => (way: number) => own[way]
  assert.deepEqual(speedDrift('x', caps as never, tagsOf({ 11: { maxspeed: '60' }, 12: { maxspeed: '60' } })), [])
  assert.match(speedDrift('x', caps as never, tagsOf({ 11: { maxspeed: '60' } })).join(), /轨道 12，地图上没有/)
  assert.match(speedDrift('x', caps as never, tagsOf({ 11: { maxspeed: '60' }, 12: { maxspeed: '70' } })).join(), /轨道 12 .*70/)
  const oneWay = [cap({ oneWay: true, value: 40 })]
  assert.deepEqual(speedDrift('x', oneWay as never, tagsOf({ 11: { maxspeed: '80', 'maxspeed:backward': '40' } })), [])
  assert.match(speedDrift('x', [cap({ value: 80 })] as never, tagsOf({ 11: { maxspeed: '80', 'maxspeed:backward': '40' } })).join(), /轨道 11/)
})

test('写坏的说得出错在哪里；编号不在这条线的交路里就报错', () => {
  const good = readFiles('guangzhou'), network = good.network as unknown as Loose
  const route = network.routes.find((own: Loose) => own.line === '1'), way = network.tracks[route.tracks[0]].way as number, [a, b] = (good.pack as unknown as Loose).lines['1'].stationOrder.value as string[]
  const spoil = (more: Loose): string => { const own = structuredClone(good) as unknown as Loose; own.pack.lines['1'].caps = [cap({ between: [a, b], ways: [way], source: 'osm-tags', ...more })]; return cityProblems(own as unknown as CityFiles).join('\n') }
  assert.equal(spoil({}).includes('公开限速'), false)
  const cases: readonly [string, RegExp, Loose][] = [
    ['没写编号', /要写轨道编号/, { ways: [] }], ['编号写重', /要写轨道编号/, { ways: [way, way] }],
    ['编号没了', /轨道 999 不在 1 的交路里/, { ways: [way, 999] }], ['当成公开', /只能写推定/, { level: 'public' }],
    ['别的种类不写编号', /只有按轨道写的/, { kind: 'section' }], ['别的种类不分方向', /只有按轨道写的/, { kind: 'section', ways: undefined, oneWay: true }],
  ]
  for (const [name, wanted, more] of cases) assert.match(spoil(more), wanted, name)
})

// 每条交路照地图写的是哪几段：[从, 到, km/h]，单位米。写死，多一段少一段都要报。深圳 6 号线的在 shenzhen.test.ts
const ON_MAP: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
  'tokyo/ginza-shibuya-to-asakusa': [[1812.44, 1934.84, 50], [3027.48, 3265.99, 55], [3604.89, 3900.64, 45], [4030.5, 4114.39, 35], [4216.96, 4350.9, 55], [4680.16, 4988.03, 55], [5056.39, 5088.73, 55], [5088.73, 5432.46, 50], [5941.68, 6007.92, 45], [6141.38, 6208.26, 45], [6303.28, 6569.85, 45], [8563, 8834.49, 45], [9970.25, 10083.13, 55], [11812.95, 12214.96, 35], [13807.49, 14068.56, 40], [14178.17, 14286.5, 35]],
  'tokyo/ginza-asakusa-to-shibuya': [[0, 107.45, 35], [263.54, 483.01, 55], [2089.33, 2472.62, 35], [4201.67, 4313.11, 55], [5448.21, 5706.64, 45], [7717.81, 7990.75, 45], [8944.49, 9237.06, 50], [9423.36, 9622.02, 55], [9948.57, 10188.43, 60], [10253.8, 10316.71, 45], [10630, 10693.78, 55], [11032.61, 11271.81, 55], [12364.69, 12485, 50]],
  'tokyo/tozai-nakano-to-nishi-funabashi': [[0, 343.14, 80]],
  'tokyo/tozai-nishi-funabashi-to-nakano': [[30450.21, 30793.06, 80], [30817.62, 31275.13, 80]],
  'tokyo/chiyoda-yoyogi-uehara-to-kita-ayase': [[8939.76, 9419.93, 65]],
  'tokyo/chiyoda-kita-ayase-to-yoyogi-uehara': [[14666.07, 15144.86, 65]],
  'guangzhou/6-xunfenggang-to-xiangxue': [[0, 2399.82, 70], [2399.82, 2835.33, 60]],
  'guangzhou/6-xiangxue-to-xunfenggang': [[38476.83, 38917.98, 60], [38917.98, 41316.32, 70]],
  'guangzhou/6-xunfenggang-to-huangbei': [[0, 2399.82, 70], [2399.82, 2835.33, 60]],
  'guangzhou/6-huangbei-to-xunfenggang': [[30833.44, 31274.59, 60], [31274.59, 33672.93, 70]],
  'beijing/1-pingguoyuan-to-universal-resort': [[30086.72, 30138.77, 45], [30157.32, 30210.29, 45], [30490.53, 30707.77, 25]],
  'beijing/1-universal-resort-to-pingguoyuan': [[20568.71, 20785.75, 25], [21064.52, 21118.92, 45], [21137.6, 21189.65, 45]],
}
test('东京、广州、北京照地图写的限速只有这几段，都是推定；深圳写 40 的没有用', () => {
  const got = ['tokyo', 'guangzhou', 'beijing'].flatMap((city) => Object.entries((readFiles(city).limits as LimitPack).routes).flatMap(([id, limits]) => {
    const spans = limits.rows.flatMap(([toM, kmh, , source], i) => (source === 'map-cap' ? [[limits.rows[i - 1]?.[0] ?? 0, toM, kmh]] : []))
    for (const [fromM = 0, toM = 0] of spans) assert.equal(isCitedAt(limits, (fromM + toM) / 2), false, id)
    return spans.length > 0 ? [[`${city}/${id}`, spans]] : []
  }))
  assert.deepEqual(Object.fromEntries(got), ON_MAP)
  const line = (readFiles('shenzhen').pack as CityPack).lines['6'] ?? assert.fail('没有 6 号线'), ways = line.caps?.flatMap((own) => own.ways ?? []) ?? []
  assert.ok(!ways.includes(1301779096) && !ways.includes(1301779095))
  assert.match(line.sectionLimits.note ?? '', /待核/)
})

test('中央环线的限速来源写明说法不一', () => {
  assert.match((readFiles('moscow').limits as LimitPack).sources?.['map-cap']?.scope ?? '', /说法不一：80、110、最高到 120/)
})

test('编号对不上线网的，按位置套几段里程：只管一个方向，英里每小时的原数留着', () => {
  const own = cap({ kind: 'section', between: ['甲', '丙'], ways: undefined, toward: '丙', atM: [[200, 700], [900, 1100]], value: 55, raw: { value: 35, unit: 'mph' } })
  assert.deepEqual(spansOf([own]), [{ fromM: 200, toM: 700, kmh: 55, source: 'map-cap' }, { fromM: 900, toM: 1100, kmh: 55, source: 'map-cap' }])
  assert.deepEqual(spansOf([own], ['丙', '乙', '甲']), [])
  const good = readFiles('guangzhou'), [a, b] = (good.pack as unknown as Loose).lines['1'].stationOrder.value as string[]
  const spoil = (more: Loose): string => { const bad = structuredClone(good) as unknown as Loose; bad.pack.lines['1'].caps = [{ ...own, between: [a, b], toward: b, source: 'osm-tags', ...more }]; delete bad.pack.lines['1'].caps[0].ways; return cityProblems(bad as unknown as CityFiles).join('\n') }
  assert.equal(spoil({}).includes('公开限速'), false)
  const cases: readonly [string, RegExp, Loose][] = [
    ['没写往哪头', /还要写 toward/, { toward: undefined }], ['当成公开', /写推定/, { level: 'public' }], ['弯道不能按位置写', /只能是区段/, { kind: 'curve' }],
    ['没有里程', /里程不对/, { atM: [] }], ['倒着写', /里程不对/, { atM: [[700, 200]] }], ['两段重叠', /里程不对/, { atM: [[200, 700], [600, 900]] }],
    ['换算不对', /换算对不上/, { value: 60 }], ['没留原数', /换算对不上/, { raw: undefined }], ['伸到外面', /写到了交路外面/, { atM: [[200, 900_000]] }],
  ]
  for (const [name, wanted, more] of cases) assert.match(spoil(more), wanted, name)
})
