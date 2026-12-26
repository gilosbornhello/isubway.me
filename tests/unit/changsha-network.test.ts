import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 长沙全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('changsha', { transfers: [19, 0], rows: [
  row('1', '金盆丘', '尚双塘', 25, '6B', 80, [25, 0, 0], 2, 1.2),
  row('2', '龙虎岭', '光达', 32, '6B', 80, [32, 0, 0], 4, 1.2),
  row('3', '湘潭北站', '广生', 33, '6B', 80, [33, 0, 0], 2, 1.2),
  row('4', '罐子岭', '杜家坪', 25, '6B', 80, [24, 0, 1], 2, 1.2),
  row('5', '水渡河', '毛竹塘', 18, '6B', 80, [18, 0, 0], 2, 1.2),
  row('6', '谢家桥', '黄花机场T1T2', 34, '6A', 80, [34, 0, 0], 2, 1.2),
] })

test('2 号线没开的两座站没有收，小交路到梅溪湖西折返', () => {
  const own = network.routes.filter((route) => route.line === '2')
  for (const { id, stops } of own) assert.ok(stops.every(({ station }) => !['长沙火车西站', '邵家湾'].includes(city.nameOf(station))), id)
  assert.deepEqual(own.map(({ stops }) => [stops[0], stops.at(-1)].map((stop) => city.nameOf(stop?.station ?? ''))).filter((ends) => ends.includes('梅溪湖西')), [['梅溪湖西', '光达'], ['光达', '梅溪湖西']])
  assert.deepEqual(pack.lines['2']?.openings.map(({ value, stations }) => [value, stations.length]), [['2014-04-29', 19], ['2015-12-28', 4], ['2026-09-04', 9]])
})

test('一岛一侧的两座站分方向开门：1 号线黄土岭、4 号线阜埠河；全网接触网', () => {
  const doors = files.doors as { lines: Record<string, { routes: string[]; stations: string[]; side: string | null }[]> }
  const sideAt = (line: string, name: string, to: string) => {
    const route = network.routes.find(({ line: own, stops }) => own === line && city.nameOf(stops.at(-1)?.station ?? '') === to) ?? assert.fail(to)
    const station = route.stops.find((stop) => city.nameOf(stop.station) === name)?.station ?? assert.fail(name)
    return doors.lines[line]?.find(({ routes, stations }) => routes.includes(route.id) && stations.includes(station))?.side
  }
  assert.deepEqual([sideAt('1', '黄土岭', '尚双塘'), sideAt('1', '黄土岭', '金盆丘'), sideAt('4', '阜埠河', '罐子岭'), sideAt('4', '阜埠河', '杜家坪')], ['left', 'right', 'left', 'right'])
  assert.equal(sideAt('6', '黄花机场T1T2', '黄花机场T1T2'), 'both')
  const power = files.power as { lines: Record<string, { value: string }> }
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})
