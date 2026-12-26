import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'
import { viewReasonsOf } from '../../src/line/city-pack.ts'

// 青岛全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network } = testCityRows('qingdao', { transfers: [16, 0], viewOnly: ['8'], rows: [
  row('1', '王家港', '东郭庄', 41, '6B', 100, [0, 41, 0], 2, 1.2),
  row('2', '四川路', '李村公园', 25, '6B', 80, [0, 25, 0], 2, 1.2),
  row('3', '青岛站', '青岛北站', 22, '6B', 80, [0, 21, 1], 2, 1.2),
  row('4', '大河东', '人民会堂', 25, '6B', 80, [0, 25, 0], 2, 1.2),
  row('6', '横云山路', '灵山湾', 21, '6B', 100, [0, 21, 0], 2, 1.2),
  row('8', '胶州北站', '五四广场', 17, '6B', 110, [0, 17, 0], 2, 1.2),
  row('11', '钱谷山', '苗岭路', 21, '4B', 120, [0, 21, 0], 2, 1.2),
  row('13', '嘉陵江西路', '董家口火车站', 23, '4B', 120, [0, 23, 0], 2, 1.2),
] })

test('8 号线过海那一段线形没有查到，先只能看，告诉玩家是哪两站之间；公开站距和地图差不到 5%', () => {
  assert.deepEqual(viewReasonsOf(pack, network, '8').map(({ kind, note }) => [kind, note]), [['shape', '大洋到青岛北站之间的线形没有查到，画成直线']])
  const spans = pack.extract?.straights ?? []
  assert.deepEqual(spans.map(({ from, to, publicM }) => [from, to, publicM]), [['大洋', '青岛北站', 8679], ['青岛北站', '大洋', 8679]])
})

test('截至 2026-12-25 没有开的站都没有收', () => {
  const names = new Set(network.stations.map(({ name }) => name.zh))
  for (const name of ['毕家上流', '东南山', '鳌山湾']) assert.ok(!names.has(name), name)
  assert.ok(pack.lines['2']?.missing?.some(({ note }) => note?.includes('2026-12-26')))
})
