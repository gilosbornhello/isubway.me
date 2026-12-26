import assert from 'node:assert/strict'
import { test } from 'node:test'
import { viewReasonsOf } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 天津全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network } = testCityRows('tianjin', { transfers: [38, 5], viewOnly: ['9'], rows: [
  row('1', '双桥河', '刘园', 29, '6B', 80, [29, 0, 0], 2, 1.2),
  row('2', '滨海国际机场', '曹庄', 20, '6B', 80, [20, 0, 0], 2, 1.2),
  row('3', '南站', '小淀', 26, '6B', 80, [26, 0, 0], 2, 1.2),
  row('4', '新兴村', '东南角', 14, '6B', 80, [13, 1, 0], 2, 1.2),
  row('4n', '西站', '小街', 16, '6B', 80, [16, 0, 0], 2, 1.2),
  row('5', '北辰科技园北', '京华东道', 29, '6B', 80, [29, 0, 0], 2, 1.2),
  row('6', '南孙庄', '渌水道', 40, '6B', 80, [40, 0, 0], 2, 1.2),
  row('7', '鼓楼', '赛达路', 15, '6A', 80, [14, 0, 1], 2, 1.2),
  row('8', '中北', '咸水沽西', 30, '6A', 80, [28, 0, 2], 2, 1.2),
  row('9', '东海路', '天津站', 21, '4B', 100, [21, 0, 0], 2, 1.2),
  row('10', '屿东城', '于台', 21, '6B', 80, [21, 0, 0], 2, 1.2),
  row('11', '水上公园西路', '东丽六经路', 21, '6B', 80, [20, 0, 1], 2, 1.2),
  row('JJ', '京华东道', '团泊医学园', 4, '3B', 120, [0, 4, 0], 2, 1.2),
  row('Z4', '寨上', '北塘', 10, '6A', 120, [9, 1, 0], 2, 1.2),
] })

test('9 号线军粮城到小东庄的线形没有查到，先只能看，说明里讲清是哪两站', () => {
  assert.ok(viewReasonsOf(pack, network, '9').some(({ note }) => /军粮城|小东庄/.test(note) && note.includes('线形没有查到')))
  assert.deepEqual(pack.extract?.straights?.map((item) => ('viewOnly' in item ? item.longM : null)), [3966, 4022])
})

test('没有开的站都没有收，写明了；4 号线南北两段不接，分开收', () => {
  const names = new Set(network.stations.map(({ name }) => name.zh))
  for (const name of ['梨双路北', '上郭庄', '咸水沽北']) assert.ok(!names.has(name), name)
  assert.ok(pack.lines['1']?.missing?.some(({ what }) => what.includes('咸水沽北')))
  const [south, north] = ['4', '4n'].map((line) => new Set(pack.lines[line]?.stationOrder.value))
  assert.deepEqual([...south ?? []].filter((name) => north?.has(name)), [])
})
