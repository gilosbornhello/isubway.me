import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 西安全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, carOf, files } = testCityRows('xian', { transfers: [36, 1], rows: [
  row('1', '咸阳西站', '纺织城', 30, '6B', 80, [30, 0, 0], 2, 1.2),
  row('2', '草滩', '常宁宫', 25, '6B', 80, [24, 1, 0], 2, 1.2),
  row('3', '鱼化寨', '保税区', 26, '6B', 80, [26, 0, 0], 4, 1.2),
  row('4', '西安北站', '航天新城', 29, '6B', 80, [29, 0, 0], 2, 1.2),
  row('5', '创新港', '西安东站', 34, '6B', 80, [33, 1, 0], 4, 1.2),
  row('6', '西安南站', '纺织城', 32, '6B', 80, [31, 1, 0], 4, 1.2),
  row('8', '山门口', '省体育馆', 37, '6A', 80, [2, 35, 0], 2, 1.2),
  row('9', '纺织城', '秦陵西', 15, '6B', 80, [15, 0, 0], 2, 1.2),
  row('10', '井上村', '昭慧广场', 17, '6B', 100, [1, 16, 0], 2, 1.2),
  row('14', '机场西（T1、T2、T3）', '贺韶', 18, '6B', 100, [18, 0, 0], 2, 1.2),
  row('15', '细柳', '东兆余', 13, '6A', 100, [13, 0, 0], 2, 1.2),
  row('16', '秦创原中心', '诗经里', 9, '6B', 100, [9, 0, 0], 2, 1.2),
] })
const autoOf = (line: string) => [...new Set(network.routes.filter((route) => route.line === line).map(({ id }) => carOf(id)['automation']?.value))]
const power = files.power as { lines: Record<string, { value: string }> }

test('8 号线是环线：内环外环都开满一圈，站序互为倒序；内环顺时针', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ['8-inner', '8-outer'])
  for (const { id, stops, lengthM, opposite } of rings) {
    assert.deepEqual(city.stopsOf(opposite), [...city.stopsOf(id)].reverse(), id)
    assert.equal(stops.length, 37)
    assert.ok(lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
  }
  const names = city.stopsOf('8-inner').map(city.nameOf)
  assert.equal(names[(names.indexOf('安化门') + 1) % names.length], '山门口')
})

test('8、10、15、16 号线全自动，别的线没有写；都是接触网', () => {
  assert.deepEqual(['8', '10', '15', '16', '1'].map(autoOf), [['GoA4'], ['GoA4'], ['GoA4'], ['GoA4'], [undefined]])
  assert.ok(Object.keys(pack.lines).every((line) => power.lines[line]?.value === 'catenary'))
})
