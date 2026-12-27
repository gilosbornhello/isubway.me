import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { inkOf } from '../../src/app/metro-stations.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { cityCredit, cityHas, resetCity, rideLineName, viewOnlyOf } from '../../src/line/city-facts.ts'
import { bareGround, dataCredit, loadNetwork } from '../../src/line/city-network-load.ts'
import { cabProblems } from '../../src/line/metro-cabs-check.ts'
import { AUTO_PLAY, autoLevelOf, cabLookOf, lineCabOf, shapeOfTrain, trainsOf, wayOf } from '../../src/line/metro-cabs.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { lineNote } from '../../src/line/metro-drive.ts'
import { fleetOf, fleetProblems, rulesOf } from '../../src/line/metro-fleet.ts'
import { powerOf } from '../../src/line/metro-power.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { drillRides, dutyLines } from '../../src/line/metro-practice.ts'
import { interchangesNow } from '../../src/line/metro-transfers.ts'
import { rideProblems, tripOf } from '../../src/line/metro-rides-check.ts'
import { rideOf, rides, type Ride, type RideSight } from '../../src/line/metro-rides.ts'
import { soundProblems } from '../../src/line/metro-sound-check.ts'
import { trainSoundOf } from '../../src/line/metro-sound.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { loadStationFacts } from '../../src/line/station-facts-load.ts'
import { loadStationStyles } from '../../src/line/station-styles.ts'
import { streetProblems } from '../../src/line/street-scenes-check.ts'
import type { SourceList } from '../../src/ui/source-list.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createCity } from '../../src/world/city.ts'
import { playTexts } from '../../tools/city-play.ts'

// 莫斯科开放以后，界面和驾驶要用的每一份都是莫斯科的。17 条地铁线和中央环线都能开，三条环线两个方向都接得回起点。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const fileOf = (name: keyof typeof MOSCOW.files): Promise<unknown> => read(MOSCOW.files[name] ?? assert.fail(name))
resetCity()
// 地标另有 city-sights-open 用例查，这里照没有地标资料开
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = MOSCOW.files
await openEntry({ ...MOSCOW, files }, read)
const network = await loadNetwork(read), routes = createShanghaiRoutes(network, interchangesNow()), LINES = network.lines.map(({ id }) => id)
after(() => resetCity())

test('四份玩法资料和重推的一字不差，格式和来源都合格', async () => {
  const texts = playTexts('moscow')
  for (const [name, text] of Object.entries(texts)) assert.ok(await readFile(new URL(`../../data/moscow/${name}.json`, import.meta.url), 'utf8') === text, name)
  const fleets = await fileOf('metro-fleets') as { fleets: Record<string, { line: string; type: { value: string } }> }
  assert.deepEqual(cabProblems(await fileOf('metro-cabs'), network, new Map(Object.entries(fleets.fleets).map(([id, { line }]) => [id, line]))), [])
  assert.deepEqual(fleetProblems(fleets, network), [])
  assert.deepEqual(rideProblems(await fileOf('metro-rides'), network, routes), [])
  assert.deepEqual(soundProblems(await fileOf('metro-sound'), [...new Set(Object.values(fleets.fleets).map(({ type }) => type.value))]), [])
})

test('自动化等级：没有一条查到写明的等级，全按司机自己开推；11 号线写明在试无人驾驶、还不载客', () => {
  for (const line of LINES) {
    const { way, cab, front, later } = lineCabOf(line)
    assert.deepEqual([way.value, way.level, autoLevelOf(line)], ['GoA1', 'inferred', 'GoA2'], line)
    assert.deepEqual([cab.level, front.level, cabLookOf(cab.value).look.level], ['inferred', 'inferred', 'inferred'], line)
    assert.match(cab.note ?? '', /不是这批车的样子/)
    assert.equal(viewOnlyOf(line), null)
    assert.equal(lineNote(line), null, '上海的线路说明不能搬过来')
    assert.equal(later !== undefined, line === '11', line)
  }
  assert.match(lineCabOf('11').later?.value ?? '', /不载客.*打算 2027 年/)
  for (const line of ['4', '4a']) assert.match(lineCabOf(line).way.note ?? '', /没有车内信号，两人驾驶/, line)
  assert.deepEqual(dutyLines(), [])
})

test('中央环线的最高速度：几份资料的说法都列出来，按 110 开，写推定', () => {
  const { value, level, note, claims } = lineCabOf('mcc').topKmh
  assert.deepEqual(claims, [80, 110, 120])
  assert.deepEqual([value, level, fleetOf('mcc-inner').topKmh], [110, 'inferred', 110])
  assert.match(note ?? '', /80 km\/h.*110.*120/)
  for (const line of LINES) if (line !== 'mcc') assert.equal(lineCabOf(line).topKmh.value, 80, line)
})

test('车：每节每侧几门、供电和颜色；15 号线是 81-765.4', () => {
  for (const { id, line } of network.routes) {
    const fleet = fleetOf(id), [train] = trainsOf(id), shape = shapeOfTrain(train ?? assert.fail(), line)
    assert.ok(shape.doorsPerCar >= 2 && shape.carLengthM[fleet.type], id)
    assert.ok(trainSoundOf(fleet).motorHzPerMs > 0 && !trainSoundOf(fleet).isTyred, id)
    assert.equal(powerOf(line)?.value, line === 'mcc' ? 'catenary' : 'third-rail', line)
  }
  assert.equal(fleetOf('15-nizhegorodskaya-to-nekrasovka').name, '8 节 81-765.4 型车')
  assert.equal(new Set(LINES.map(inkOf)).size, 18)
})

const layersOf = ({ route: id, ...ride }: Ride): string[] => {
  const route = routes.route(id), { stopsM } = tripOf(routes, { route: id, ...ride }), layers: string[] = []
  for (let m = stopsM[0] ?? 0; m <= (stopsM.at(-1) ?? 0); m += 20) { const { structure } = route.poseAt(m); if (layers.at(-1) !== structure) layers.push(structure) }
  return layers
}
const CHECKS: Readonly<Partial<Record<RideSight, (ride: Ride) => boolean>>> = {
  elevated: (ride) => layersOf(ride).join() === 'elevated', underground: (ride) => layersOf(ride).join() === 'underground',
  descend: (ride) => { const own = layersOf(ride); return own[0] === 'elevated' && own.at(-1) === 'underground' }, climb: (ride) => { const own = layersOf(ride); return own[0] === 'underground' && own.at(-1) === 'elevated' },
  hub: ({ line, from }) => new Set(routes.transfersAt(from).map((other) => other.line).filter((other) => other !== line)).size >= 2,
  origin: ({ route, from }) => routes.route(route).info.stops[0]?.station === from, terminus: ({ route, to }) => routes.route(route).info.stops.at(-1)?.station === to,
}
test('线路照号码排，中央环线在最后；键上的短名不重样、不截断', () => {
  assert.deepEqual(LINES, ['1', '2', '3', '4', '4a', '5', '6', '7', '8', '8a', '9', '10', '11', '12', '15', '16', '17', 'mcc'])
  assert.deepEqual(network.lines.map(({ id, name }) => text.atlas.short(id, name.zh).trim()), ['1', '2', '3', '4', '4А', '5', '6', '7', '8', '8А', '9', '10', '11', '12', '15', '16', '17', '环铁'])
})

test('开车时线名只写括号前那截，不挤掉“开往哪里”；括号里的别名在选线页仍写全', () => {
  const said = network.lines.map(({ name }) => rideLineName(name.zh))
  assert.ok(said.every((name) => name.length <= 6 && !name.includes('（')), said.join('、'))
  assert.equal(new Set(said).size, said.length)
  assert.ok(network.lines.some(({ name }) => name.zh === '3 号线（阿尔巴特-波克罗夫卡线）'))
})

test('三条环线两个方向都接得回起点：开过最后一站还能停回头一站', () => {
  for (const line of ['5', '11', 'mcc']) for (const way of ['inner', 'outer']) {
    const { loop, stops, lengthM } = routes.route(`${line}-${way}`).info, first = stops[0]?.station ?? assert.fail(), last = stops.at(-1)?.station ?? assert.fail()
    assert.ok(loop, `${line}-${way}`)
    const { stations, stopsM } = tripOf(routes, { route: `${line}-${way}`, service: null, from: last, to: first })
    assert.deepEqual(stations, [last, first])
    assert.ok(Math.abs((stopsM[1] ?? 0) - lengthM) < 1, `${line}-${way}`)
  }
})

test('首页短程：18 条线各一趟，标题说的特色查得到；练习五条线都在', () => {
  assert.ok(cityHas('metro-rides'))
  assert.deepEqual(rides().map(({ id }) => id), LINES)
  for (const ride of rides()) {
    assert.equal(ride.colour, inkOf(ride.line))
    for (const sight of ride.sights) assert.ok(CHECKS[sight]?.(ride), `${ride.id} 说有 ${sight}，资料里没有：${layersOf(ride).join('/')}`)
  }
  assert.deepEqual(drillRides().map(({ line }) => line), ['1', '4', '5', '12', 'mcc'])
})

/** 照平时的方式开完一趟。开门按资料里的侧，没定论的两侧都行 */
function drive({ route: id, ...ride }: Ride): { opened: number; worstM: number } {
  const plan = tripOf(routes, { route: id, ...ride }), fleet = fleetOf(id), rules = rulesOf(fleet), limits = tripLimits(limitsOf(id), plan, routes.route(id).loop)
  const sim = createMetroSim(plan.stopsM, rules, undefined, sidesOf(id, plan.stations)), auto: AutoPlan = { level: autoLevelOf(ride.line), rules, play: AUTO_PLAY, stops: plan.stopsM.length, limits, lengthM: fleet.lengthM }
  let state: AutoState = switchOn(AUTO_OFF, sim.snapshot(), 0), waited = 0, opened = 0, worstM = 0
  for (let i = 0; i < 100_000; i++) {
    const now = sim.snapshot()
    if (now.finished) return { opened, worstM }
    waited = autoAsk(state, now, auto) ? waited + 1 : 0
    const isPressed = waited >= 40, next = stepAuto(state, now, sim.save().drive, isPressed, auto)
    if (isPressed) waited = 0
    state = next.state
    for (const event of sim.step(next.command)) {
      assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(event.type), `${id} ${event.type}`)
      if (event.type === 'arrived') worstM = Math.max(worstM, Math.abs(event.errorM))
      if (event.type === 'doorOpened') opened++
    }
  }
  return assert.fail(`${id} 没开完`)
}
test('18 趟短程都开得完，停得准', () => {
  for (const ride of rides()) {
    const { opened, worstM } = drive(ride)
    assert.equal(opened, ride.stations.length - 1, ride.id)
    assert.ok(worstM <= 0.5, `${ride.id} 差 ${worstM}`)
  }
})

test('来源页写明查到哪一天、没收哪些、地标只画了一部分；署名是 OpenStreetMap；俄文和英文站名都在车站卡上', async () => {
  const { cutoff, attribution, more = [], sources } = await read(MOSCOW.sources) as SourceList
  assert.match(cutoff ?? '', /资料截至 2026 年 12 月 25 日.*中央直径线是市郊铁路，没有收.*都是译名.*地标只画了一部分，外形是示意/)
  assert.deepEqual([attribution, more, dataCredit().attribution, cityCredit()], ['© OpenStreetMap contributors', [], '© OpenStreetMap contributors', '© OpenStreetMap contributors'])
  assert.equal(new Set(sources.map(({ url, title }) => `${url} ${title}`)).size, sources.length)
  for (const { name } of network.stations) assert.match(name.local ?? '', /[а-яё]/i)
})

test('街景：每两站恰好登记一次，整座城搭得完，每个坐标都是数', async () => {
  assert.deepEqual(streetProblems(await fileOf('street-scenes'), { network, city: bareGround(network).city, routes }), [])
  const city = createCity({ network, ...bareGround(network), streets: null, decks: [] })
  while (!city.build(1000)) { /* 搭到完 */ }
  assert.deepEqual(city.places, [])
})

test('车站：造型、车站卡都不借上海的；同号同名的站也不会', async () => {
  const asked: string[] = [], styles = await loadStationStyles(() => assert.fail('不该去读上海的造型'))
  const facts = await loadStationFacts(network, async (url) => { asked.push(url); return read(url) })
  assert.deepEqual(asked, [], '三站和逐站查来的资料只有上海有')
  for (const line of network.lines) for (const station of line.stations) {
    assert.equal(styles.styleOf(station).isKnown, false)
    assert.equal(styles.factOf(station), null)
    const { name, facts: own } = facts.cardOf(station)
    assert.ok(name.zh, station)
    assert.ok(!JSON.stringify(own).includes('上海'), `${station} 的卡片写到了上海`)
    for (const { source, checked } of Object.values(own).flat()) if (source) assert.notEqual(checked, '2026-12-23', `${station} 写的是上海资料的查阅日期`)
  }
})
