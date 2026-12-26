import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 宁波全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, carOf } = testCityRows('ningbo', { transfers: [30, 2], rows: [
  row('1', '高桥西', '霞浦', 29, '6B', 80, [0, 29, 0], 4, 1.2),
  row('2', '栎社国际机场', '红联', 27, '6B', 80, [0, 27, 0], 2, 1.2),
  row('3', '金海路', '大通桥', 24, '6B', 80, [0, 24, 0], 4, 1.2),
  row('4', '慈城西', '国际会议中心', 27, '6B', 80, [0, 26, 1], 2, 1.2),
  row('5', '布政', '骆驼桥', 27, '6B', 80, [0, 27, 0], 2, 1.2),
  row('6', '红联', '古林', 23, '6B', 100, [0, 21, 2], 2, 1.2),
  row('7', '俞范', '云龙', 25, '6B', 100, [0, 25, 0], 2, 1.2),
  row('8', '开元路', '寒松路', 18, '6B', 80, [0, 18, 0], 2, 1.2),
  row('12', '大目湾', '小洋江', 10, '4市域A', 160, [0, 10, 0], 2, 1.2),
] })

test('3 号线二期由 5 号线的车开，归在 5 号线；没开的站都没有收', () => {
  const order = (line: string) => pack.lines[line]?.stationOrder.value ?? []
  assert.deepEqual(order('5').slice(-3), ['永茂路', '镇海大道(慈海)', '骆驼桥'])
  for (const name of ['石路头', '下应南', '宁波西枢纽', '宝成路']) assert.ok(!network.stations.some((station) => station.name.zh === name), name)
})

test('5 到 8 号线无人驾驶，其余有司机；12 号线是 160 km/h 的市域车', () => {
  const level = (line: string) => carOf(network.routes.find((route) => route.line === line)?.id ?? '').automation?.value
  assert.deepEqual(['1', '2', '3', '4', '5', '6', '7', '8', '12'].map(level), [undefined, undefined, undefined, undefined, 'GoA4', 'GoA4', 'GoA4', 'GoA4', undefined])
  const suburban = network.routes.find(({ line }) => line === '12') ?? assert.fail()
  assert.ok(city.ride(suburban.id).topKmh > 140, '站距够长，能开到接近 160')
})
