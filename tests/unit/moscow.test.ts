import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityFleetOf, cityProblems } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'

// 莫斯科 4 号线（菲利线）主线：轨距 1520 mm，没有车内信号，两人驾驶。只看这一条线，全网在 moscow-network.test.ts。还没有接进游戏。
const all = readFiles('moscow'), files = lineFiles(all, '4'), city = cityOf(files), { pack, network, limits, stopsOf, nameOf, at } = city
const OUT = '4-kuntsevskaya-to-aleksandrovsky-sad', BACK = '4-aleksandrovsky-sad-to-kuntsevskaya', line = pack.lines['4'] ?? assert.fail()

test('重建两遍逐字节一样，也和仓库里的一样；来源写全，逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('moscow'), await buildCity('moscow')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('moscow', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual([...cityGaps('moscow'), ...cityProblems(all), ...cityProblems(files)], [])
})

test('站序和里程：11 站，首末站之间和地图量得的 12.0 km 差不到 1%，每站差不到 0.2 km', () => {
  const names = stopsOf(OUT).map(nameOf), stops = network.routes.find(({ id }) => id === OUT)?.stops ?? assert.fail()
  assert.deepEqual([names.length, names[0], names[7], names[10]], [11, '孔策沃', '基辅', '亚历山大公园'])
  assert.deepEqual(stopsOf(BACK).map(nameOf), [...names].reverse())
  const said = [0, 1.45, 2.56, 3.58, 5.01, 6.62, 7.71, 8.89, 10.28, 11.48, 12]
  stops.forEach(({ m }, i) => { assert.ok(Math.abs((m - (stops[0]?.m ?? 0)) / 1000 - (said[i] ?? NaN)) < 0.2, `${names[i] ?? ''} ${m}`) })
})

test('轨距 1520，没有车内信号，两人驾驶，自动化等级未知；4А 单独成线，不再写没做', () => {
  assert.deepEqual([line.gaugeMm.value, line.cabSignal.value, line.crew.value, line.automation.value], [1520, false, 2, null])
  assert.equal(line.missing, undefined)
  assert.equal(line.stationsKm.level, 'inferred')
})

test('站名留俄文原文，中文全是译名、推定', () => {
  assert.equal(network.stations.find(({ id }) => id === '4/filyovsky-park')?.name.local, 'Филёвский парк')
  assert.ok(line.names?.every(({ level, note }) => level === 'inferred' && note?.startsWith('译名，推定')))
})

test('开门侧：岛式开左、侧式开右；孔策沃站前折返，到达开左、开出开右', () => {
  const side = ['菲利', '库图佐夫', '学生', '亚历山大公园']
  assert.deepEqual(at(OUT, 'right'), ['孔策沃', ...side])
  assert.deepEqual(at(BACK, 'right'), [...side].reverse())
  assert.ok(at(BACK, 'left').includes('孔策沃'))
})

test('限速照俄罗斯的超高推，和标准表 5.5 的弯道车速差不到 5 km/h', () => {
  const { cantMm, deficiencyMm, factor } = pack.curve, share = ((cantMm.value ?? NaN) + (deficiencyMm.value ?? NaN)) / (factor.value ?? NaN)
  for (const [radiusM, kmh] of [[600, 90], [500, 85], [400, 75], [350, 70], [300, 65]] as const) assert.ok(Math.abs(Math.sqrt(share * radiusM) - kmh) < 5, `${radiusM}`)
  assert.equal(limits.method.cantFactor, 12.6)
  for (const { rows } of Object.values(limits.routes)) assert.ok(rows.every(([, kmh]) => kmh >= 50))
})

test('代表列车：6 节 81-765.2，每侧 4 门', () => {
  const fleet = cityFleetOf(files.fleets, OUT)
  assert.deepEqual([fleet.type?.value, fleet.cars?.value, fleet.doorsPerCar?.value, fleet.topKmh?.value, fleet.emergencyBrakeMs2?.level], ['81-765.2', 6, 4, 80, 'inferred'])
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  assert.ok(city.brakeGap(OUT, { topKmh: 80, serviceMs2: 1.1, emergencyMs2: 1.3 }, [80, 60, 40], (words) => { t.diagnostic(words) }) <= 0.01)
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  rideBoth(city, (words) => { t.diagnostic(words) })
})
