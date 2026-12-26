import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityFleetOf, cityProblems } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'

// 北京房山线：线路编号和地图上的线号不同，两头有折返线。全网的用例在 beijing-network.test.ts，这里只看房山线。
const all = readFiles('beijing'), files = lineFiles(all, 'fangshan'), city = cityOf(files), { pack, network, stopsOf, nameOf, at } = city
const OUT = 'fangshan-dongguantou-south-to-yancun-east', BACK = 'fangshan-yancun-east-to-dongguantou-south', line = pack.lines['fangshan'] ?? assert.fail()

test('重建两遍逐字节一样，也和仓库里的一样；来源写全，逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('beijing'), await buildCity('beijing')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('beijing', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual([...cityGaps('beijing'), ...cityProblems(all), ...cityProblems(files)], [])
})

test('站序和里程：16 站，全长和公开的差不到 3%，首末站之间和站间距之和差不到 0.5%', () => {
  const names = stopsOf(OUT).map(nameOf)
  assert.equal(names.length, 16)
  assert.deepEqual([names[0], names[4], names[14], names[15]], ['东管头南', '郭公庄', '苏庄', '阎村东'])
  assert.deepEqual(stopsOf(BACK).map(nameOf), [...names].reverse())
  for (const { lengthM, stops } of network.routes) {
    assert.ok(Math.abs(lengthM / 31_800 - 1) < 0.03)
    assert.ok(Math.abs(((stops.at(-1)?.m ?? 0) - (stops[0]?.m ?? 0)) / 31_457 - 1) < 0.005)
  }
})

test('开通日期：一期 2010-12-30，郭公庄晚一年，西延 2017-12-30，北延 2020-12-31', () => {
  assert.deepEqual(line.openings.map(({ value, stations }) => [value, stations.length]), [['2010-12-30', 10], ['2011-12-31', 1], ['2017-12-30', 1], ['2020-12-31', 4]])
  assert.deepEqual(line.openings.slice(1).map(({ stations }) => stations.join('、')), ['郭公庄', '阎村东', '白盆窑、花乡东桥、首经贸、东管头南'])
})

test('开门侧：大葆台、良乡南关、苏庄、阎村东开右；首经贸、白盆窑资料对不上，按哪侧都能开', () => {
  assert.deepEqual(at(OUT, 'right'), ['大葆台', '良乡南关', '苏庄', '阎村东'])
  assert.deepEqual(at(BACK, 'right'), ['阎村东', '苏庄', '良乡南关', '大葆台'])
  assert.deepEqual([at(OUT, null), at(BACK, null)], [['首经贸', '白盆窑'], ['白盆窑', '首经贸']])
})

test('代表列车：6 节 B 型，旋转电机，紧急制动 1.2', () => {
  const fleet = cityFleetOf(files.fleets, OUT)
  assert.deepEqual([fleet.type?.value, fleet.motor?.value, fleet.cars?.value, fleet.doorsPerCar?.value, fleet.emergencyBrakeMs2?.value], ['B', 'rotary', 6, 4, 1.2])
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  assert.ok(city.brakeGap(OUT, { topKmh: 100, serviceMs2: 1, emergencyMs2: 1.2 }, [100, 80, 60, 40], (words) => { t.diagnostic(words) }) <= 0.01)
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  rideBoth(city, (words) => { t.diagnostic(words) })
})
