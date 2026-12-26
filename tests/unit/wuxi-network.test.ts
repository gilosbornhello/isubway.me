import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 无锡全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('wuxi', { transfers: [9, 3], rows: [
  row('1', '堰桥', '南方泉', 27, '6B', 80, [1, 26, 0], 2, 1.2),
  row('2', '梅园开原寺', '无锡东站', 21, '6B', 80, [0, 21, 0]),
  row('3', '苏庙', '硕放机场', 21, '6B', 80, [0, 21, 0]),
  row('4', '锡士路', '刘潭', 24, '6B', 80, [0, 24, 0], 2, 1.2),
  row('S1', '江阴外滩', '堰桥', 10, '6B', 120, [0, 10, 0], 2, 1.2),
] })

test('全网第三轨；S1 线先开到堰桥，和 1 号线贯通写在 missing 里', () => {
  const power = (files.power as { lines: Record<string, { value: unknown }> }).lines
  assert.deepEqual(Object.values(power).map(({ value }) => value), Array(5).fill('third-rail'))
  for (const line of ['1', 'S1']) assert.ok(pack.lines[line]?.missing?.some(({ kind }) => kind === 'through'), line)
  assert.ok(network.routes.filter(({ line }) => line === 'S1').every(({ stops }) => stops.length === 10))
})

test('2、4 号线公开里程有两种说法，并列写着，不挑一个', () => {
  assert.deepEqual(['2', '4'].map((line) => pack.lines[line]?.lengthKm.claims?.map(({ value }) => value)), [[26.3, 25.14], [32.4, 33.7]])
})

test('S1 线马镇往江阴开右，照站台图推；地图上没有画这座站台', () => {
  const route = network.routes.find(({ line, stops }) => line === 'S1' && city.nameOf(stops.at(-1)?.station ?? '') === '江阴外滩')?.id ?? assert.fail()
  assert.deepEqual(city.at(route, null), [])
  assert.ok(city.at(route, 'right').includes('马镇'))
})
