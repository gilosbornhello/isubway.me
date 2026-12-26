import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 沈阳全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('shenyang', { transfers: [15, 1], rows: [
  row('1', '十三号街', '双马', 32, '6B', 80, [32, 0, 0], 4, 1.2),
  row('2', '蒲田路', '桃仙机场', 33, '6B', 80, [33, 0, 0], 2, 1.2),
  row('3', '李达', '方家栏', 27, '6B', 80, [27, 0, 0], 4, 1.2),
  row('4', '正新路', '创新路', 23, '6B', 80, [23, 0, 0], 2, 1.2),
  row('9', '怒江公园', '建筑大学', 23, '6B', 80, [23, 0, 0], 2, 1.2),
  row('10', '丁香湖', '张沙布', 21, '6B', 80, [21, 0, 0], 2, 1.2),
] })

test('小交路：1 号线到东大营街折返，3 号线夜里从甘官折返', () => {
  const ends = network.routes.filter(({ line, stops }) => stops.length < (pack.lines[line]?.stationOrder.value?.length ?? 0)).map(({ stops }) => [stops[0], stops.at(-1)].map((stop) => city.nameOf(stop?.station ?? '')))
  assert.deepEqual(ends, [['十三号街', '东大营街'], ['东大营街', '十三号街'], ['甘官', '方家栏'], ['方家栏', '甘官']])
})

test('9 号线首段的日期照条目正文和市建设局写 5 月 25 日，皇姑屯站另写；全网接触网', () => {
  assert.deepEqual(pack.lines['9']?.openings.map(({ value, stations }) => [value, stations.length]), [['2019-05-25', 22], ['2021-03-30', 1]])
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})

test('青年大街：1 号线岛式开左门，2 号线侧式开右门', () => {
  const forms = files.forms as { lines: Record<string, { island?: string[]; side?: string[] }> }
  assert.ok(forms.lines['1']?.island?.includes('qingniandajie') && forms.lines['2']?.side?.includes('qingniandajie'))
})
