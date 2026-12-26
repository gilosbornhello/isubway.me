import assert from 'node:assert/strict'
import { test } from 'node:test'
import { viewReasonsOf } from '../../src/line/city-pack.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 苏州全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files, carOf } = testCityRows('suzhou', { transfers: [37, 6], viewOnly: ['7'], rows: [
  row('1', '钟南街', '木渎', 24, '4B', 80, [1, 23, 0]),
  row('2', '骑河', '桑田岛', 35, '5B', 80, [0, 34, 1]),
  row('3', '苏州新区火车站', '唯亭', 37, '6B', 100, [1, 36, 0], 4, 1.3),
  row('11', '草鞋山', '花桥', 27, '6B', 100, [0, 27, 0], 0, 1.3),
  row('4', '龙道浜', '同里', 31, '6B', 80, [1, 30, 0]),
  row('5', '阳澄湖南', '太湖香山', 34, '6B', 80, [0, 34, 0]),
  row('6', '苏州新区火车站', '南斜步', 28, '6B', 80, [0, 28, 0]),
  row('7', '木里', '常楼', 28, '6B', 80, [0, 26, 2]),
  row('8', '车坊', '西津桥', 28, '6B', 80, [1, 27, 0]),
] })

test('3、11 号线一车到底：在葑亭大道接上，没有折返；每座站仍归自己的线；3 号线一段压到 80', () => {
  const through = network.routes.find(({ id }) => id.endsWith('to-huaqiao')) ?? assert.fail(), at = through.stops.findIndex(({ station }) => city.nameOf(station) === '葑亭大道')
  assert.deepEqual([through.stops.length, through.stops.filter(({ station }) => station.startsWith('11/')).length], [64, 27])
  assert.ok(through.checks.sharpestTurnDeg < 30 && at > 0, '接点没有折返')
  const edgeM = through.stops.find(({ station }) => station === '3/weiting')?.m ?? assert.fail(), rows = (files.limits as LimitPack).routes[through.id]?.rows ?? []
  assert.ok(rows.filter(([toM]) => toM <= edgeM).every(([, kmh]) => kmh <= 80) && rows.some(([, kmh]) => kmh === 100))
  // 只在 3 号线里跑的小交路，车速上限照 3 号线
  for (const { id, line, stops } of network.routes) if (line === '3' && stops.length < 64) assert.equal(carOf(id).topKmh?.value, 80, id)
})

test('7 号线：红庄南北直通；白荡南暂缓开通不停；补的三座站写明怎么定的位置', () => {
  for (const { id, stops } of network.routes.filter(({ line }) => line === '7')) {
    const names = stops.map(({ station }) => city.nameOf(station))
    assert.ok(names.includes('红庄') && !names.includes('白荡南'), id)
    const placed = Object.fromEntries(stops.flatMap(({ station, placed: own }) => (own ? [[city.nameOf(station), own] as const] : [])))
    assert.deepEqual(Object.keys(placed).sort(), ['中央公园', '登云', '黄天荡'].sort())
    for (const name of ['登云', '黄天荡']) assert.match(placed[name]?.note ?? '', /^位置推定（按公开站距比例落点），误差 \d+ m/)
    assert.match(placed['中央公园']?.note ?? '', /^位置推定（按两个路口和站长定位），误差 4[69] m/)
    assert.deepEqual([placed['中央公园']?.unsettled, placed['登云']?.unsettled], [true, undefined])
  }
  assert.deepEqual(viewReasonsOf(pack, network, '7'), [{ kind: 'placement', note: '有一站位置没有定论：中央公园' }])
})

test('花桥只到苏州 11 号线，和上海 11 号线是换乘，不接过去', () => {
  assert.match(pack.lines['11']?.stationOrder.note ?? '', /花桥和上海 11 号线是换乘，不直通/)
  assert.ok(network.routes.every(({ stops }) => !stops.some(({ station }) => /安亭|兆丰路/.test(city.nameOf(station)))))
})
