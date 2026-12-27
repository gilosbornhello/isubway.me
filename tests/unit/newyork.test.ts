import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityFleetOf, cityProblems } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'
import { plainCity } from '../helpers/plain-network.ts'

// 纽约 7 号线慢车：轨道来自州政府开放数据，不是 OpenStreetMap；快车没做。还没有接进游戏。
// 全网做完后只留 7 号线再核对，断言一字没改；全网的在 newyork-network.test.ts
const files = lineFiles(readFiles('newyork'), '7'), city = cityOf(files), { pack, network, limits, stopsOf, nameOf, at } = city
const OUT = '7-flushing-main-st-to-34-st-hudson-yards', BACK = '7-34-st-hudson-yards-to-flushing-main-st', line = pack.lines['7'] ?? assert.fail()

test('重建两遍逐字节一样，也和仓库里的一样；来源写全，逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('newyork'), await buildCity('newyork')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('newyork', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual([...cityGaps('newyork'), ...cityProblems(files)], [])
})

test('轨道、车站和署名都来自州开放数据，不署 OpenStreetMap；停靠点是推出来的，标推定', () => {
  assert.equal(network.attribution, 'MTA 开放数据，data.ny.gov')
  assert.ok(plainCity('newyork', network.hash).tracks.every(({ source }) => source === 'ny-open-data'))
  assert.ok(network.routes.every(({ stops }) => stops.every(({ node, placed }) => node === null && placed?.level === 'inferred' && placed.offsetM < 12)))
})

test('开门侧是从 OpenStreetMap 量的，另署它的名，清单里也看得到；漏了就报错', () => {
  const manifest = JSON.parse(readFileSync(cityUrl('newyork', 'manifest.json'), 'utf8')) as { credits: unknown }
  assert.deepEqual(manifest.credits, pack.credits)
  assert.deepEqual(pack.credits?.map(({ attribution, license }) => [attribution, license]), [['© OpenStreetMap contributors', 'ODbL 1.0']])
  const { credits: _credits, ...bare } = pack
  assert.deepEqual(cityProblems({ ...files, pack: bare }), ['开门侧有从 OpenStreetMap 量的，pack 的 credits 里没有署名'])
  assert.match(cityProblems({ ...files, pack: { ...pack, credits: [{ attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0' }] } }).join(), /另外的署名没有写全/)
})

test('站序和里程：22 站，全长和公开的 10.6 英里差不到 3%；两个方向的轨道一直靠右', () => {
  const names = stopsOf(OUT).map(nameOf)
  assert.deepEqual([names.length, names[0], names[14], names[21]], [22, '法拉盛-缅街', '皇后区广场', '34 街-哈德逊城市广场'])
  assert.deepEqual(stopsOf(BACK).map(nameOf), [...names].reverse())
  for (const { lengthM } of network.routes) assert.ok(Math.abs(lengthM / (10.6 * 1609.344) - 1) < 0.03)
  assert.ok(line.names?.every(({ level, note }) => level === 'inferred' && note?.startsWith('译名，推定')))
})

test('开门侧：三个双岛站和曼哈顿四站开左；大都会-威利斯角、皇后区广场两个方向不同；法拉盛未知', () => {
  const island = ['交汇林荫路', '61 街-伍德赛德', '大中央-42 街', '第五大道', '时报广场-42 街', '34 街-哈德逊城市广场']
  assert.deepEqual(at(OUT, 'left'), island)
  assert.deepEqual(at(BACK, 'left').sort(), [...island, '大都会-威利斯角', '皇后区广场'].sort())
  assert.deepEqual([at(OUT, null), at(BACK, null)], [['法拉盛-缅街'], ['法拉盛-缅街']])
})

test('英制原值都在，换算对得上；快车写明没做；超高用纽约自己的', () => {
  const fleet = cityFleetOf(files.fleets, OUT) as Record<string, { value: unknown; raw?: unknown }>
  assert.deepEqual([fleet.startAccelMs2?.raw, fleet.lengthM?.raw], [{ value: 2.5, unit: 'mph/s' }, { value: 564.667, unit: 'ft' }])
  assert.deepEqual([line.maxSpeedKmh.value, line.maxSpeedKmh.raw, fleet.topKmh?.value], [88.5, { value: 55, unit: 'mph' }, 85])
  assert.deepEqual(line.missing?.map(({ kind }) => kind), ['express', 'station'])
  assert.deepEqual([pack.curve.cantMm.value, pack.curve.deficiencyMm.value, limits.method.cantFactor], [165.1, 0, 11.3])
})

test('代表列车：11 节 R188，每侧 3 门，司机室一人', () => {
  const fleet = cityFleetOf(files.fleets, OUT)
  assert.deepEqual([fleet.type?.value, fleet.motor?.value, fleet.cars?.value, fleet.doorsPerCar?.value, line.crew.value], ['R188', 'rotary', 11, 3, 1])
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  assert.ok(city.brakeGap(OUT, { topKmh: 85, serviceMs2: 1.341, emergencyMs2: 1.431 }, [85, 60, 40], (words) => { t.diagnostic(words) }) <= 0.01)
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  rideBoth(city, (words) => { t.diagnostic(words) })
})
