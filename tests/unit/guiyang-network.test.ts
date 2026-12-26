import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 贵阳全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('guiyang', { transfers: [6, 0], rows: [
  row('1', '小孟工业园', '窦官', 25, '6B', 80, [0, 25, 0], 2, 1.2),
  row('2', '白云北路', '中兴路', 32, '6B', 80, [0, 32, 0], 2, 1.2),
  row('3', '洛湾', '桐木岭（省委党校）', 29, '6B', 100, [0, 29, 0], 2, 1.2),
  row('S1', '皂角坝', '望城坡', 13, '6B', 100, [0, 13, 0], 2, 1.2),
] })

test('地图写错的关系名已更正：名字的两头就是交路的首末站', () => {
  for (const line of ['2', '3']) for (const { id, stops } of network.routes.filter((route) => route.line === line)) {
    const names = [stops[0], stops.at(-1)].map((stop) => city.nameOf(stop?.station ?? ''))
    assert.ok(pack.corrections?.some(({ value }) => value === `${line} ${names.join(' - ')}`), id)
  }
})

test('林城西路：1 号线侧式开右门，2 号线岛式开左门；1 号线分三次开通；全网接触网', () => {
  const forms = files.forms as { lines: Record<string, { island?: string[]; side?: string[] }> }
  assert.ok(forms.lines['1']?.side?.includes('west-lincheng-road') && forms.lines['2']?.island?.includes('west-lincheng-road'))
  assert.deepEqual(pack.lines['1']?.openings.map(({ value, stations }) => [value, stations.length]), [['2017-12-28', 10], ['2018-12-01', 14], ['2019-12-28', 1]])
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})
