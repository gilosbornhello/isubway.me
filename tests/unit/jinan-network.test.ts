import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 济南全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('jinan', { transfers: [10, 0], rows: [
  row('1', '工研院', '方特', 11, '4B', 100, [0, 10, 1], 2, 1.2),
  row('2', '王府庄', '彭家庄', 19, '6B', 100, [0, 19, 0], 2, 1.2),
  row('3', '龙洞', '遥墙机场南', 18, '6B', 100, [0, 18, 0], 4, 1.2),
  row('4', '彭家庄', '第一医科大学', 33, '6A', 80, [0, 33, 0], 2, 1.2),
  row('6', '梁王', '山东大学', 17, '6A', 80, [0, 16, 1], 2, 1.2),
  row('8', '邢村立交桥东', '清源大街', 14, '6A', 100, [0, 14, 0], 2, 1.2),
] })

test('截止日之后才开的站没有收，也写明要重查：3 号线遥墙机场、6 号线西段', () => {
  const names = network.routes.flatMap(({ stops }) => stops.map(({ station }) => city.nameOf(station)))
  for (const late of ['遥墙机场', '北坦', '第一医科大学西门']) assert.ok(!names.includes(late), late)
  assert.ok(names.includes('遥墙机场南') && !names.includes('机场南'))
  for (const line of ['3', '6']) assert.ok(pack.lines[line]?.missing?.some(({ kind, note }) => kind === 'station' && note?.includes('重查')), line)
})

test('4、8 号线贯通车没有收，两条线都写明；3 号线小交路到滩头折返；全网接触网', () => {
  for (const line of ['4', '8']) assert.ok(pack.lines[line]?.missing?.some(({ kind }) => kind === 'through'), line)
  const ends = network.routes.filter(({ line }) => line === '3').map(({ stops }) => [stops[0], stops.at(-1)].map((stop) => city.nameOf(stop?.station ?? '')))
  assert.deepEqual(ends.filter((pair) => pair.includes('滩头')), [['龙洞', '滩头'], ['滩头', '龙洞']])
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})
