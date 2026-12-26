import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 昆明全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('kunming', { transfers: [22, 0], rows: [
  row('1', '环城南路', '大学城南', 18, '6B', 100, [18, 0, 0], 2, 1.2),
  row('1b', '环城南路', '昆明南火车站', 17, '6B', 100, [17, 0, 0], 2, 1.2),
  row('2', '环城南路', '北部汽车站', 14, '6B', 100, [14, 0, 0], 2, 1.2),
  row('3', '西山公园', '东部汽车站', 20, '6B', 80, [20, 0, 0], 2, 1.2),
  row('4', '昆明南火车站', '金川路', 29, '6B', 100, [29, 0, 0], 2, 1.2),
  row('5', '宝丰', '世博园', 22, '6B', 80, [1, 21, 0], 2, 1.2),
  row('6', '机场中心', '塘子巷', 8, '6B', 100, [7, 0, 1], 2, 1.2),
] })

test('1、2 号线贯通车没有收，主线、支线、2 号线都写明，也写要重查', () => {
  for (const line of ['1', '1b', '2']) assert.ok(pack.lines[line]?.missing?.some(({ kind, note }) => kind === 'through' && note?.includes('重查')), line)
})

test('地图漏列的两座站补回来了：来回停的站一样多', () => {
  for (const [line, name] of [['1', '星耀路'], ['4', '菊花村']]) {
    const both = network.routes.filter((route) => route.line === line).map(({ stops }) => stops.filter(({ station }) => city.nameOf(station) === name).length)
    assert.deepEqual(both, [1, 1], line)
  }
})

test('全网第三轨，没有接触网', () => {
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'third-rail'))
})
