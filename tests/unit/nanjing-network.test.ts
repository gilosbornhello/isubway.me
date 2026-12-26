import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 南京全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network, city, carOf } = testCityRows('nanjing', { transfers: [37, 9], rows: [
  row('1', '八卦洲大桥南', '中国药科大学', 32, '6A', 80, [0, 32, 0], 4),
  row('2', '鱼嘴', '经天路', 30, '6A', 80, [2, 28, 0]),
  row('3', '林场', '秣陵', 31, '6A', 80, [1, 30, 0], 4),
  row('4', '仙林湖', '龙江', 18, '6B', 100, [0, 18, 0], 4),
  row('5', '方家营', '吉印大道', 30, '6A', 80, [1, 29, 0], 4),
  row('6', '栖霞山', '南京南站', 20, '6B', 100, [1, 19, 0]),
  row('S1', '翠屏山', '空港新城江宁', 8, '6B', 100, [0, 8, 0], 0),
  row('7', '西善桥', '仙新路', 27, '6B', 80, [1, 26, 0]),
  row('10', '东麒路', '雨山路', 24, '6A', 80, [0, 24, 0], 4),
  row('S2', '西善桥', '太白', 16, '4B', 120, [5, 11, 0]),
  row('S3', '南京南站', '高家冲', 19, '6B', 100, [1, 18, 0], 4),
  row('S6', '马群', '句容', 13, '4B', 120, [0, 13, 0]),
  row('S7', '空港新城江宁', '无想山', 9, '4B', 100, [0, 9, 0]),
  row('S8', '长江大桥北', '金牛湖', 19, '4B', 100, [0, 19, 0], 4),
  row('S9', '翔宇路南', '高淳', 6, '3B', 120, [0, 6, 0]),
] })
const namesOf = (stops: readonly { station: string }[]) => stops.map(({ station }) => city.nameOf(station))

test('6 号线和 S1 号线一车到底：在南京南站接上，没有折返；每座站仍归自己的线', () => {
  const own = network.routes.filter(({ line }) => line === '6')
  assert.equal(own.length, 2)
  for (const { stops, checks } of own) {
    assert.deepEqual([stops.length, stops.filter(({ station }) => station.startsWith('S1/')).length], [28, 8])
    assert.ok(checks.sharpestTurnDeg < 45, '接点没有折返')
  }
})

test('6 号线红山新城地图漏画，按公开站距补上；白马公园没开，不停', () => {
  for (const { stops } of network.routes.filter(({ line }) => line === '6')) {
    const names = namesOf(stops), at = names.indexOf('红山新城')
    assert.deepEqual([names[at - 1], names[at + 1]].sort(), ['花园路', '营苑南路'])
    assert.ok(!names.includes('白马公园'))
    assert.deepEqual(namesOf(stops.filter(({ placed }) => placed !== undefined)), ['红山新城'])
    assert.match(stops[at]?.placed?.note ?? '', /^位置(推定（按公开站距比例落点），误差 6\d m|按公开站距推定)/)
  }
})

test('10 号线过江那段地图没有折点：写明公开站距、线形是推定，限速是推定、不当公开的', () => {
  const own = network.routes.filter(({ line, stops }) => line === '10' && stops.length === 24)
  assert.equal(own.length, 2)
  for (const { id, stops } of own) {
    const note = network.findings.find(({ route, kind }) => route === id && kind === 'long-segment')?.note ?? ''
    assert.match(note, /^有 3\d{3}\.\d m 没有折点，按直线走。.*公开站距 4545 m，地图 458\d m。线形是推定.*没有查到平面图和曲线半径.*限速/)
    const names = namesOf(stops), at = names.indexOf('临江'), next = names.indexOf('江心洲')
    assert.equal(Math.abs(at - next), 1)
  }
  const limits = files.limits as LimitPack
  assert.ok(own.every(({ id }) => limits.routes[id]?.rows.every((item) => item[1] <= 80 && item[3] === undefined)))
})

test('只有 7 号线是没人值守的全自动，S1、6 号线有人跟车；都是接触网', () => {
  const auto = (line: string) => [...new Set(network.routes.filter((route) => route.line === line).map(({ id }) => carOf(id)['automation']?.value))]
  assert.deepEqual([auto('7'), auto('6'), auto('1')], [['GoA4'], ['GoA3'], [undefined]])
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})

test('S4 号线现在只开滁州段，没有收', () => {
  assert.equal(pack.lines['S4'], undefined)
  assert.ok(!network.stations.some(({ name }) => /滁州|汊河/.test(name.zh)))
})
