import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'
import { cityProblems, type CityFiles } from '../../src/line/city-pack.ts'

// 武汉全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, carOf, files } = testCityRows('wuhan', { transfers: [49, 0], rows: [
  row('1', '径河', '汉口北', 32, '4B', 80, [26, 6, 0], 2, 1.2),
  row('2', '天河机场', '佛祖岭', 38, '6B', 80, [25, 13, 0], 4, 1.2),
  row('3', '沌阳大道', '宏图大道', 24, '6B', 80, [17, 6, 1], 2, 1.2),
  row('4', '柏林', '武汉火车站', 37, '6B', 80, [28, 9, 0], 4, 1.2),
  row('5', '红霞', '武汉站东广场', 27, '6A', 80, [1, 26, 0], 2, 1.2),
  row('6', '新城十一路', '东风公司', 32, '6A', 80, [21, 11, 0], 2, 1.2),
  row('7', '黄陂广场', '青龙山地铁小镇', 36, '6A', 100, [23, 13, 0], 6, 1.2),
  row('8', '金潭路', '军运村', 26, '6A', 80, [6, 20, 0], 2, 1.2),
  row('11', '江安路', '葛店南站', 23, '6A', 100, [21, 2, 0], 2, 1.2),
  row('12', '汉口站北广场', '石桥', 37, '6A', 80, [35, 2, 0], 2, 1.2),
  row('16', '国博中心南', '通航机场', 14, '4A', 120, [2, 12, 0], 2, 1.2),
  row('19', '武汉站西广场', '新月溪公园', 7, '6A', 120, [5, 2, 0], 2, 1.2),
  row('21', '中一路', '金台', 18, '4A', 100, [15, 2, 1], 2, 1.2),
] })
const autoOf = (line: string) => [...new Set(network.routes.filter((route) => route.line === line).map(({ id }) => carOf(id)['automation']?.value))]
const power = files.power as { lines: Record<string, { value: string }> }

test('12 号线是环线：内环外环都开满一圈，站序互为倒序；内环顺时针', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ['12-inner', '12-outer'])
  for (const { id, stops, lengthM, opposite } of rings) {
    assert.deepEqual(city.stopsOf(opposite), [...city.stopsOf(id)].reverse(), id)
    assert.equal(stops.length, 37)
    assert.ok(lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
  }
  const names = city.stopsOf('12-inner').map(city.nameOf)
  assert.equal(names[(names.indexOf('汉口站北广场') + 1) % names.length], '石桥')
})

test('5、12 号线是 GoA4，1 号线和阳逻线两说不同写未知，别的写 GoA3；供电三种：老线 750 V 第三轨，6、19 号线接触网，其余 1500 V 第三轨', () => {
  assert.deepEqual(['5', '12', '2'].map(autoOf), [['GoA4'], ['GoA4'], ['GoA3']])
  assert.deepEqual(['1', '21'].map((line) => [autoOf(line), pack.lines[line]?.automation.level]), [[[undefined], 'unknown'], [[undefined], 'unknown']])
  assert.deepEqual(Object.keys(pack.lines).filter((line) => power.lines[line]?.value === 'catenary'), ['6', '19'])
})

test('11 号线公开里程说的是首末站之间：登记了才不算尾轨，误差限不变，写错会报错', () => {
  const said = (edit: (line: Record<string, unknown>) => void) => {
    const copy = structuredClone(files) as { pack: { lines: Record<string, Record<string, unknown>> } } & CityFiles, line = copy.pack.lines['11']
    assert.ok(line)
    edit(line)
    return cityProblems(copy).join('\n')
  }
  const between = pack.lines['11']?.lengthBetween, km = pack.lines['11']?.lengthKm
  assert.equal(between?.tailM, 1264)
  assert.equal(said(() => undefined), '')
  assert.match(said((line) => { delete line['lengthBetween'] }), /公开里程 39.363 km/)
  assert.match(said((line) => { line['lengthBetween'] = { ...between, tailM: 1164 } }), /首末站以外的轨道量得 \d+ m，登记的是 1164 m/)
  assert.match(said((line) => { line['lengthKm'] = { ...km, value: 42 } }), /公开里程 42 km/, '误差限不变')
  assert.match(said((line) => { line['lengthKm'] = { ...km, value: 40.3 } }), /连尾轨一起比也对得上公开里程，应删掉/)
  assert.match(said((line) => { line['lengthBetween'] = { ...between, source: 'design' } }), /lengthBetween 没有写全/)
})
