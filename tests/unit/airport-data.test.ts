import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroSim, startOf, type MetroCommand } from '../../src/core/metro.ts'
import { resistOf } from '../../src/core/metro-glide.ts'
import { joinFacts } from '../../src/line/city-facts.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { FLEET_CONFIG, fleetOf, fleetProblems, rulesOf, trainOf } from '../../src/line/metro-fleet.ts'
import { inferredOf, limitPack, limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { gateSentence } from '../../src/ui/power-note.ts'
import { loadStationFacts } from '../../src/line/station-facts-load.ts'
import { berthOf } from '../../src/world/exterior-path.ts'
import { interchangesNow, transferProblems, transferSourceOf, type TransferSource } from '../../src/line/metro-transfers.ts'
import { powerOf } from '../../src/line/metro-power.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { dialMaxKmh } from '../../src/world/gauges.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { before, EAST, open, pack, routes, WEST } from './airport.shared.ts'
import { driveTrip, tripFrom, type Trip } from './metro-limits.shared.ts'

// 市域机场线用真资料：每个数有等级和出处，限速、开门侧照资料，停车距离和手算相符，两个方向都能从头开到尾。

const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const BOTH = [EAST, WEST]
const transferSources = (): Record<string, TransferSource> => Object.fromEntries(interchangesNow().flatMap(({ source }) => { const own = transferSourceOf(source); return own ? [[source, own]] : [] }))
const tripOf = (id: string): Trip => { const route = routes.route(id), fleet = fleetOf(id), plan = planTrip(route); return tripFrom(plan, tripLimits(limitsOf(id), plan, route.loop), fleet.lengthM, rulesOf(fleet)) }

test('只建载客的一段：七座站，两个方向站序相反，原来的线一个字没动', () => {
  const [east, west] = BOTH.map((id) => routes.route(id).info.stops.map(({ station }) => station.split('/')[1]))
  assert.deepEqual(east, ['hongqiao-airport-terminal-2', 'zhongchun-road', 'jinghong-road', 'south-sanlin', 'east-kangqiao', 'shanghai-international-resort', 'pudong-airport-terminal-1-and-2'])
  assert.deepEqual(west, [...east ?? []].reverse())
  assert.equal(open.hash, before.hash)
  assert.deepEqual(open.routes.slice(0, before.routes.length), before.routes)
  assert.deepEqual(open.tracks.slice(0, before.tracks.length), before.tracks)
  assert.deepEqual(open.lines.map(({ id }) => id), [...before.lines.map(({ id }) => id), 'airport'])
  assert.equal(open.lines.at(-1)?.mode, 'suburban')
})

test('车的每个数都有等级和出处：市域 C 型，最高 160，接触网供电，速度表量得到', () => {
  const fleets = joinFacts(FLEET_CONFIG, JSON.parse(readFileSync(new URL('../../data/shanghai/maglev.json', import.meta.url), 'utf8')).files['metro-fleets'])
  assert.deepEqual(fleetProblems(joinFacts(fleets, pack.files['metro-fleets'] ?? {}), open), [])
  for (const id of BOTH) {
    const fleet = fleetOf(id)
    assert.match(fleet.name, /节市域 C 型车$/)
    assert.deepEqual([fleet.topKmh, fleet.widthM, dialMaxKmh(fleet.topKmh)], [160, 3.3, 180])
    assert.equal(trainOf(id).shape.isTyred, false)
  }
  assert.equal(powerOf('airport')?.value, 'catenary')
})

test('车门：头尾车一侧两扇、中间车三扇，等距 8.33 m，靠司机室那一处没有门', () => {
  const { cars, doors } = layoutTrain(trainOf(EAST).shape), per = cars.map(({ frontM, rearM }) => doors.filter((m) => m > frontM && m < rearM).length)
  assert.deepEqual([per[0], per.at(-1), doors.length], [2, 2, cars.length * 3 - 2])
  assert.ok(per.slice(1, -1).every((count) => count === 3))
  // 从车头鼻尖量，资料推定头一扇在 12.75 m；画的时候车体在全长里居中，前脸多留了 0.9 m，车门跟着往后
  assert.ok(Math.abs((doors[0] ?? 0) - 12.75) < 0.9, String(doors[0]))
  assert.ok(Math.abs((doors[1] ?? 0) - (doors[0] ?? 0) - 8.33) < 0.01)
})

test('开门侧：中间五站侧式，两个方向都开左门；两头的岛式站按靠左的股道开右门', () => {
  for (const id of BOTH) assert.deepEqual(routes.route(id).info.stops.map(({ station }) => doorOf(id, station).side), ['right', 'left', 'left', 'left', 'left', 'left', 'right'])
})

test('开门侧的等级逐站写：景洪路、三林南、康桥东出自各自的站页；中春路、度假区和两头是推定，写明怎么推', () => {
  const pages = { 'jinghong-road': 'airport-wiki-jh', 'south-sanlin': 'airport-wiki-sl', 'east-kangqiao': 'airport-wiki-kq' } as const, guesses = { 'hongqiao-airport-terminal-2': 'airport-wiki-hq', 'zhongchun-road': 'airport-op-open', 'shanghai-international-resort': 'airport-op-open', 'pudong-airport-terminal-1-and-2': 'airport-wiki-pd' } as const
  for (const id of BOTH) {
    for (const [name, source] of Object.entries(pages)) { const own = doorOf(id, `airport/${name}`); assert.deepEqual([own.level, own.source, own.also], ['public', source, undefined], name) }
    for (const [name, source] of Object.entries(guesses)) { const own = doorOf(id, `airport/${name}`); assert.deepEqual([own.level, own.source], ['inferred', source], name); assert.match(own.note ?? '', /推定：(侧式加靠左|按靠左的正常股道算)/) }
  }
  assert.deepEqual(doorOf(EAST, 'airport/zhongchun-road').also, ['airport-video-left'])
})

test('站台照公开的有效长 220 米，车停在正中；80 km/h 的站台区就是这 220 米，停车点不变', () => {
  for (const id of BOTH) {
    const { behindM, aheadM, lengthM } = berthOf(trainOf(id).shape), route = routes.route(id), { rows } = limitsOf(id)
    assert.equal(behindM + aheadM, 220)
    assert.ok(Math.abs((behindM - lengthM) - aheadM) <= 1, `前面多 ${aheadM}，后面多 ${behindM - lengthM}`)
    for (const { station, m } of route.info.stops.slice(1, -1)) {
      const at = rows.findIndex(([toM]) => toM >= m), row = rows[at]
      if (row?.[1] === 80) { assert.ok(Math.abs(row[0] - (m + aheadM)) < 0.2, station); assert.ok(Math.abs((rows[at - 1]?.[0] ?? 0) - (m - behindM)) < 0.2, station) } else assert.equal(row?.[1], 45, station)
    }
  }
})

test('页面上的话照这条线的资料说：限速分一手、二手和推定，站台门是一手，曲线不整条说推定', () => {
  assert.equal(inferredOf(limitsOf(EAST)), 'partly')
  assert.equal(inferredOf(limitsOf('1-xinzhuang-to-fujin-road')), true)
  assert.match(gateSentence('airport'), /5 站是高的，2 站是半高的（公开，一手）/)
  assert.match(gateSentence('1'), /（公开，二手）/)
})

test('限速：全线 160，站台 80，景洪路和康桥东进侧线 45，弯道 140 写明是推定；176 是试验速度，哪里都没有用', () => {
  for (const id of BOTH) {
    const { rows, lengthM } = limitsOf(id)
    assert.deepEqual([...new Set(rows.map(([, kmh]) => kmh))].sort((a, b) => a - b), [45, 80, 140, 160])
    assert.equal(rows.filter(([, kmh]) => kmh === 45).length, 2)
    assert.equal(rows.at(-1)?.[0], lengthM)
    assert.ok(rows.every(([toM], i) => toM > (rows[i - 1]?.[0] ?? 0)))
    assert.ok(rows.every(([, kmh, radiusM]) => (kmh === 140) === (radiusM !== null)))
    // 牌上写什么等级照这里：160 公开一手，站台和到发线的 80、45 二手，弯道的 140 是推的，不写来源
    const levelOf = (kmh: number) => rows.filter((row) => row[1] === kmh).map(([, , , source]) => (source === undefined ? 'inferred' : limitPack().sources[source]?.level ?? 'official'))
    for (const [kmh, level] of [[160, 'official'], [80, 'secondary'], [45, 'secondary'], [140, 'inferred']] as const) assert.deepEqual([...new Set(levelOf(kmh))], [level], `${kmh}`)
  }
  assert.doesNotMatch(JSON.stringify(pack), /[^\d]176[^\d]/)
})

test('停车距离和手算相差不到 1%，从 45 一直到最高速 160', (t) => {
  const own = rulesOf(fleetOf(EAST))
  /** 减速度照车速逐小格积分，格子和仿真不同 */
  const byHandM = (fromMs: number, ms2: number): number => { let sum = 0; for (let v = fromMs; v > 0; v -= 0.005) sum += (v - 0.0025) * 0.005 / (ms2 + resistOf(own, v - 0.0025)); return sum }
  for (const kmh of [45, 80, 140, 160]) for (const emergency of [false, true]) {
    const v = kmh / 3.6, sim = createMetroSim([0, 60_000], own, { ...startOf([0, 60_000]), stop: 1, door: 'closed', x: 1000, v, drive: emergency ? -own.emergencyBrakeMs2 : -own.serviceBrakeMs2 })
    while (sim.snapshot().v > 0) sim.step({ ...IDLE, handle: emergency ? 0 : -1000, emergency })
    const wentM = sim.snapshot().x - 1000, expected = byHandM(v, emergency ? own.emergencyBrakeMs2 : own.serviceBrakeMs2)
    t.diagnostic(`${kmh} km/h ${emergency ? '紧急' : '常用'}：开出来 ${wentM.toFixed(1)} m，手算 ${expected.toFixed(1)} m`)
    assert.ok(Math.abs(wentM / expected - 1) < 0.01, `${kmh} ${emergency}：${wentM} 对 ${expected}`)
  }
})

test('两个方向都能从头开到尾：每站停、不超速、不触发防护，同样的输入每次一样', (t) => {
  for (const id of BOTH) {
    const { seconds, interventions, fastestOverKmh, events } = driveTrip(tripOf(id), true), again = driveTrip(tripOf(id), true)
    t.diagnostic(`${id}：${Math.round(seconds)} 秒`)
    assert.deepEqual([again.seconds, again.events], [seconds, events])
    assert.equal(interventions, 0)
    assert.ok(fastestOverKmh < 1, String(fastestOverKmh))
    assert.equal(events.filter(({ type }) => type === 'arrived').length, 6)
    assert.equal(events.filter(({ type }) => type === 'skipped').length, 0)
  }
})

test('换乘照资料：虹桥2号接 2、10 号线，出站走过去还有 17 号线，中春路接 9，景洪路接 15 而且站内能走通，浦东接 2 和磁浮，另三站没有；度假区站和 11 号线迪士尼站是两座站', () => {
  assert.deepEqual(transferProblems({ sources: transferSources(), interchanges: interchangesNow().filter(({ stations }) => stations.some((id) => id.startsWith('airport/'))) }, open), [])
  const linked = createShanghaiRoutes(open, interchangesNow()), at = (name: string) => linked.transfersAt(`airport/${name}`).filter(({ line }) => line !== 'airport'), lines = (name: string) => [...new Set(at(name).map(({ line }) => line))].sort()
  assert.deepEqual(open.lines.at(-1)?.stations.map((id) => lines(id.split('/')[1] ?? '')), [['10', '17', '2'], ['9'], ['15'], [], [], [], ['2', 'maglev']])
  assert.ok(at('jinghong-road').every(({ walk }) => walk === 'inside'))
  // 17 号线停虹桥火车站，不是同名站。资料只说市域机场线能换它，2、10 号线的虹桥2号不跟着写
  assert.deepEqual([...new Set(at('hongqiao-airport-terminal-2').filter(({ line }) => line === '17').map(({ station, walk }) => `${station} ${walk}`))], ['17/hongqiao-railway-station outside'])
  assert.ok(linked.transfersAt('2/hongqiao-airport-terminal-2').every(({ line }) => line !== '17'))
})

test('车站介绍和站牌说的换乘一样：虹桥2号 2、10、17，浦东 2 和磁浮', async () => {
  const facts = await loadStationFacts(open, (url) => Promise.resolve(JSON.parse(readFileSync(new URL(url), 'utf8')) as unknown)), linked = createShanghaiRoutes(open, interchangesNow())
  for (const id of open.lines.at(-1)?.stations ?? []) {
    const said = facts.cardOf(id).facts.transfers.flatMap(({ value }) => (Array.isArray(value) ? value.map(String) : [])), drawn = linked.transfersAt(id).map(({ line }) => line).filter((line) => line !== 'airport')
    assert.deepEqual([...new Set(said)].sort(), [...new Set(drawn)].sort(), id)
  }
})
