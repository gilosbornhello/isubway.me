import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityFleetOf, cityProblems, type CityFiles } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'

// 东京都营三田线：靠左行车，只开都营自己这段。还没有接进游戏。全网在 tokyo-network.test.ts，这里只看三田线。
const whole = readFiles('tokyo'), files = lineFiles(whole, 'mita'), city = cityOf(files), { pack, network, limits, stopsOf, nameOf, at } = city
const OUT = 'mita-meguro-to-nishi-takashimadaira', BACK = 'mita-nishi-takashimadaira-to-meguro', line = pack.lines['mita'] ?? assert.fail()

test('重建两遍逐字节一样，也和仓库里的一样；来源写全，逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('tokyo'), await buildCity('tokyo')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('tokyo', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual([...cityGaps('tokyo'), ...cityProblems(whole), ...cityProblems(files)], [])
})

test('站序和里程：27 站，全长和公开的差不到 1%，每站离起点和都营的里程表差不到 0.2 km', () => {
  const names = stopsOf(OUT).map(nameOf)
  assert.deepEqual([names.length, names[0], names[3], names[17], names[26]], [27, '目黑', '三田', '板桥区政府前', '西高岛平'])
  assert.deepEqual(stopsOf(BACK).map(nameOf), [...names].reverse())
  for (const { lengthM } of network.routes) assert.ok(Math.abs(lengthM / 26_500 - 1) < 0.01)
  const said = [0, 1.3, 2.3, 4, 4.6, 5.3, 6.4, 7.3, 8.2, 9.6, 10.6, 11.3, 12.7, 13.7, 14.6, 16, 17, 17.9, 19.1, 20, 21.1, 22, 23.2, 24, 25, 25.7, 26.5]
  network.routes[0]?.stops.forEach(({ m }, i) => { assert.ok(Math.abs(m / 1000 - (said[i] ?? NaN)) < 0.2, `${names[i] ?? ''} ${m}`) })
})

test('站名留日文原文，中文逐站写了出处；没见到官方写法的六站标译名、推定', () => {
  assert.equal(network.stations.find(({ id }) => id === 'mita/shibakoen')?.name.local, '芝公園')
  assert.deepEqual(line.names?.filter(({ level }) => level === 'inferred').map(({ zh }) => zh), ['神保町', '春日', '白山', '千石', '志村坂上', '新高岛平'])
  assert.ok(line.names?.every(({ level, note }) => level === 'public' || note?.startsWith('译名，推定')))
})

test('靠左行车：岛式开右、侧式开左；三田上下两层，两个方向不同；高岛平、西高岛平未知', () => {
  assert.deepEqual([line.runningSide.value, line.gaugeMm.value], ['left', 1067])
  assert.deepEqual(at(OUT, null), ['高岛平', '西高岛平'])
  assert.deepEqual(at(BACK, null), ['西高岛平', '高岛平'])
  assert.deepEqual([at(OUT, 'right').length, at(BACK, 'right').length], [14, 13])
  assert.ok(at(OUT, 'right').includes('三田') && at(BACK, 'left').includes('三田'))
})

test('限速照日本的超高推：最急的弯约 160 m；公开写明的三处弯道限速 60、50、40 也用上；直通东急写明没做', () => {
  assert.deepEqual([pack.curve.cantMm.value, pack.curve.deficiencyMm.value, pack.curve.factor.value], [105, 60, 8.4])
  for (const { rows } of Object.values(limits.routes)) {
    const [sharpest] = rows.flatMap(([, , radiusM]) => (radiusM === null ? [] : [radiusM])).sort((a, b) => a - b)
    assert.ok(sharpest !== undefined && Math.abs(sharpest / 160 - 1) < 0.05)
    // 以前最低是推定的 55。日文条目写莲根到西台那个半径 162 m 的弯限 40，照它改
    assert.equal(Math.min(...rows.map(([, kmh]) => kmh)), 40)
    assert.deepEqual(rows.flatMap(([, kmh, , source]) => (source === 'ja-mita' ? [kmh] : [])).sort(), [40, 50, 60])
    assert.equal(Math.min(...rows.flatMap(([, kmh, , source]) => (source === undefined ? [kmh] : []))), 55)
  }
  assert.deepEqual(line.missing?.map(({ kind }) => kind), ['through'])
})

test('代表列车：6 节 6300 形，加减速度由 km/h/s 换算', () => {
  const fleet = cityFleetOf(files.fleets, OUT)
  assert.deepEqual([fleet.type?.value, fleet.cars?.value, fleet.doorsPerCar?.value, fleet.startAccelMs2?.value, fleet.serviceBrakeMs2?.value, fleet.emergencyBrakeMs2?.value], ['6300', 6, 4, 0.917, 0.972, 1.25])
})

test('站名对照改坏，说得出错在哪里', () => {
  type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
  const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
  assert.match(spoil((own) => { own.pack.lines.mita.names.pop() }), /西高島平 没有写站名对照/)
  assert.match(spoil((own) => { own.pack.lines.mita.names[9].level = 'public' }), /神保町 没有写一手还是二手/)
  assert.match(spoil((own) => { delete own.pack.lines.mita.names[9].note }), /神保町 没有写理由/)
  assert.match(spoil((own) => { delete own.pack.name.lang }), /城市也要写 local 和 lang/)
  assert.match(spoil((own) => { own.network.stations[0].name.local = '目黑' }), /站序和 都营三田线的站表不同/)
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  assert.ok(city.brakeGap(OUT, { topKmh: 75, serviceMs2: 0.972, emergencyMs2: 1.25 }, [75, 60, 40], (words) => { t.diagnostic(words) }) <= 0.01)
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  rideBoth(city, (words) => { t.diagnostic(words) })
})
