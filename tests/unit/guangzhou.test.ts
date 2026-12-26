import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityFleetOf, cityProblems } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'

// 广州 4 号线：第三轨供电、直线电机车。全网的用例在 guangzhou-network.test.ts，这里只看 4 号线。
const all = readFiles('guangzhou'), files = lineFiles(all, '4'), city = cityOf(files), { pack, network, stopsOf, nameOf, at } = city
const OUT = '4-huangcun-to-nansha-passenger-port', BACK = '4-nansha-passenger-port-to-huangcun', line = pack.lines['4'] ?? assert.fail()

test('重建两遍逐字节一样，也和仓库里的一样；来源写全，逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('guangzhou'), await buildCity('guangzhou')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('guangzhou', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual([...cityGaps('guangzhou'), ...cityProblems(all), ...cityProblems(files)], [])
})

test('站序和里程：23 站，不含没开的官桥；几种公开里程没有定论，首末站之间和站间距之和差不到 0.5%', () => {
  const names = stopsOf(OUT).map(nameOf)
  assert.equal(names.length, 23)
  assert.deepEqual([names[0], names[7], names[12], names[16], names[22]], ['黄村', '新造', '庆盛', '金洲', '南沙客运港'])
  assert.ok(!names.includes('官桥'))
  assert.deepEqual(stopsOf(BACK).map(nameOf), [...names].reverse())
  assert.equal(line.lengthKm.value, null)
  assert.deepEqual(line.lengthKm.claims?.map(({ value }) => value), [56.2, 56.25, 60.03])
  for (const { stops } of network.routes) assert.ok(Math.abs(((stops.at(-1)?.m ?? 0) - (stops[0]?.m ?? 0)) / 58_380 - 1) < 0.005)
})

test('开通日期：金洲到南沙客运港和庆盛都是 2017-12-28', () => {
  const dayOf = (name: string) => line.openings.find(({ stations }) => stations.includes(name))?.value
  assert.deepEqual(['万胜围', '新造', '黄阁', '金洲', '车陂南', '黄村', '庆盛', '飞沙角', '南沙客运港'].map(dayOf), ['2005-12-26', '2005-12-26', '2006-12-30', '2007-06-28', '2009-12-28', '2010-09-25', '2017-12-28', '2017-12-28', '2017-12-28'])
})

test('开门侧：大学城北两个方向不同；黄村发车没有核定，按哪侧都能开；庆盛、车陂是地图量的，写推定', () => {
  const right = ['大学城南', '石碁', '海傍', '低涌', '东涌', '庆盛', '黄阁汽车城', '蕉门', '金洲', '南沙客运港']
  assert.deepEqual(at(OUT, 'right'), right)
  assert.deepEqual(at(BACK, 'right'), [...right, '大学城北'].sort((a, b) => stopsOf(BACK).map(nameOf).indexOf(a) - stopsOf(BACK).map(nameOf).indexOf(b)))
  assert.deepEqual([at(OUT, null), at(BACK, null)], [['黄村'], []])
  const rules = (files.doors as { lines: Record<string, { level: string; how?: string; stations: string[] }[]> }).lines['4'] ?? []
  assert.deepEqual(rules.filter(({ how }) => how === 'map').map(({ level, stations }) => [level, ...stations.map(nameOf)]), [['inferred', '车陂'], ['inferred', '庆盛']])
})

test('直线电机车用它自己的数，没有一项取自上海的车', () => {
  const fleet = cityFleetOf(files.fleets, OUT)
  assert.deepEqual([fleet.motor?.value, fleet.cars?.value, fleet.doorsPerCar?.value, fleet.lengthM?.value], ['linear', 4, 3, 71.64])
  assert.deepEqual(['startAccelMs2', 'serviceBrakeMs2', 'emergencyBrakeMs2', 'fullForceToKmh'].map((key) => [fleet[key]?.value, fleet[key]?.level]), [[1, 'public'], [1, 'public'], [1.3, 'public'], [35, 'inferred']])
  assert.ok(Object.values(fleet).every(({ source }) => !source.startsWith('shanghai')))
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  assert.ok(city.brakeGap(OUT, { topKmh: 90, serviceMs2: 1, emergencyMs2: 1.3 }, [90, 70, 50, 30], (words) => { t.diagnostic(words) }) <= 0.01)
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  rideBoth(city, (words) => { t.diagnostic(words) })
})
