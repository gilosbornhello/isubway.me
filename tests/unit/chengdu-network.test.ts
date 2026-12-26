import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { stripOfRoute } from '../../src/line/station-facts-strip.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 成都全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, carOf, files } = testCityRows('chengdu', { transfers: [93, 3], rows: [
  row('1', '韦家碾', '科学城', 33, '6B', 80, [33, 0, 0], 2, 1.2),
  row('1b', '韦家碾', '五根松', 24, '6B', 80, [24, 0, 0], 2, 1.2),
  row('2', '龙泉驿', '犀浦', 33, '6B', 80, [32, 1, 0], 4, 1.2),
  row('3', '成都医学院', '双流西站', 37, '6B', 80, [37, 0, 0], 4, 1.2),
  row('4', '西河', '万盛', 30, '6B', 80, [30, 0, 0], 4, 1.2),
  row('5', '华桂路', '回龙', 41, '8A', 80, [40, 0, 1], 4, 1.2),
  row('6', '望丛祠', '兰家沟', 56, '8A', 80, [56, 0, 0], 4, 1.2),
  row('7', '火车北站', '驷马桥', 31, '6A', 80, [30, 1, 0], 2, 1.2),
  row('8', '桂龙路', '龙港', 32, '6A', 80, [32, 0, 0], 2, 1.2),
  row('9', '金融城东', '黄田坝', 13, '8A', 100, [13, 0, 0], 2, 1.2),
  row('10', '武侯祠', '新平', 19, '6A', 100, [10, 9, 0], 4, 1.2),
  row('13', '龙安', '瓦窑滩', 21, '8A', 100, [14, 7, 0], 2, 1.2),
  row('17', '高洪', '九江北', 21, '8A', 140, [17, 4, 0], 4, 1.2),
  row('18', '火车南站', '天府机场北', 12, '8A', 140, [11, 1, 0], 4, 1.2),
  row('19', '金星', '天府机场北', 22, '4A', 160, [21, 1, 0], 4, 1.2),
  row('27', '石佛', '蜀鑫路', 22, '6B', 80, [22, 0, 0], 4, 1.2),
  row('30', '龙泉驿火车站南', '双流机场2航站楼东', 22, '6B', 80, [3, 19, 0], 2, 1.2),
] })
const autoOf = (line: string) => [...new Set(network.routes.filter((route) => route.line === line).map(({ id }) => carOf(id)['automation']?.value))]
const power = files.power as { lines: Record<string, { value: string }> }

test('7 号线是环线：内环外环都开满一圈，站序互为倒序；内环顺时针', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ['7-inner', '7-outer'])
  for (const { id, stops, lengthM, opposite } of rings) {
    assert.deepEqual(city.stopsOf(opposite), [...city.stopsOf(id)].reverse(), id)
    assert.equal(stops.length, 31)
    assert.ok(lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
  }
  const names = city.stopsOf('7-inner').map(city.nameOf)
  assert.equal(names[(names.indexOf('北站西二路') + 1) % names.length], '火车北站')
})

test('1 号线支线从四河分出去，和主线共用韦家碾到四河', () => {
  const own = network.routes.filter(({ line }) => line === '1b')
  assert.equal(own.length, 2)
  for (const { id } of own) assert.ok(city.stopsOf(id).map(city.nameOf).includes('广都') && !city.stopsOf(id).map(city.nameOf).includes('华阳'), id)
})

test('19 号线过了天府站接着走 18 号线，两条线同名的四座站都停', () => {
  const full = network.routes.filter(({ line, stops }) => line === '19' && stops.length === 22)
  assert.equal(full.length, 2)
  for (const { id } of full) for (const name of ['三岔', '福田', '天府机场1号2号航站楼', '天府机场北']) assert.ok(city.stopsOf(id).map(city.nameOf).includes(name), `${id} ${name}`)
})

test('没开的站不停：玉虹路、分水、白仁店、天府机场3号4号航站楼', () => {
  assert.ok(!network.stations.some(({ name }) => /玉虹路|分水|白仁店|3号4号/.test(name.zh)))
})

test('9、13、19、27、30 号线全自动；13、17、18、19 号线是 25 千伏交流', () => {
  assert.deepEqual(['9', '13', '19', '27', '30', '1'].map(autoOf), [['GoA4'], ['GoA4'], ['GoA4'], ['GoA4'], ['GoA4'], [undefined]])
  const ac = Object.entries(files.power as { lines: Record<string, { note?: string }> }).length > 0 ? Object.keys(pack.lines).filter((line) => /交流/.test((power.lines[line] as { note?: string } | undefined)?.note ?? '')) : []
  assert.deepEqual(ac, ['13', '17', '18', '19'])
})

test('19 号线的成员倒回来以后，和 18 号线同一段走同一股轨道', () => {
  assert.equal(network.findings.filter(({ kind, line }) => kind === 'reversed-members' && line === '19').length, 2)
  const waysTo = (line: string) => new Set(network.routes.find((route) => route.line === line && city.nameOf(route.stops.at(-1)?.station ?? '') === '天府机场北')?.tracks.map((index) => network.tracks[index]?.way))
  const [own, shared] = [waysTo('18'), waysTo('19')]
  assert.ok([...shared].filter((way) => own.has(way)).length >= 5)
})

test('龙泉山隧道里没有折点的那一段，半径写未知，不说是直线；出了那一段照旧', () => {
  const routes = createShanghaiRoutes(network), own = network.routes.filter(({ unshaped }) => unshaped)
  assert.deepEqual([...new Set(own.map(({ line }) => line))].sort(), ['18', '19'])
  for (const { id, unshaped = [] } of own) for (const [fromM, toM] of unshaped) {
    assert.ok(toM - fromM > 4000 && toM - fromM < 5000, id)
    const bendAt = (m: number) => stripOfRoute(routes.route(id), m).bend.level
    assert.deepEqual([bendAt((fromM + toM) / 2), bendAt(fromM - 50), bendAt(toM + 50)], ['unknown', 'inferred', 'inferred'], id)
  }
})

test('四座没开的站不停车，各写在 missing 里，带来源', () => {
  const shut = Object.entries(pack.lines).flatMap(([line, { missing = [] }]) => missing.filter(({ kind }) => kind === 'station').map(({ what, source }) => [line, what, source]))
  assert.deepEqual(shut, [['18', '天府机场3号4号航站楼', 'cd-18r'], ['27', '白仁店', 'wiki-27'], ['30', '玉虹路、分水', 'mm-30']])
  for (const name of ['天府机场3号4号航站楼', '白仁店', '玉虹路', '分水']) assert.ok(!network.stations.some((station) => station.name.zh === name), name)
})
