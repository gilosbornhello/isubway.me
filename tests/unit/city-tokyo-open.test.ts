import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { sectionsIn } from '../../src/app/handbook-sections.ts'
import { inkOf } from '../../src/app/metro-stations.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { cityHas, resetCity, viewOnlyOf } from '../../src/line/city-facts.ts'
import { bareGround, loadNetwork } from '../../src/line/city-network-load.ts'
import { placesOf } from '../../src/line/city-pack.ts'
import { cabProblems } from '../../src/line/metro-cabs-check.ts'
import { AUTO_PLAY, autoLevelOf, cabLookOf, lineCabOf, shapeOfTrain, trainsOf, wayOf } from '../../src/line/metro-cabs.ts'
import { doorOf, sidesOf } from '../../src/line/metro-doors.ts'
import { lineNote, opposite, planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, fleetProblems, rulesOf } from '../../src/line/metro-fleet.ts'
import { powerOf } from '../../src/line/metro-power.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { drillRides, dutyLines } from '../../src/line/metro-practice.ts'
import { rideProblems, tripOf } from '../../src/line/metro-rides-check.ts'
import { rideOf, rides, type Ride, type RideSight } from '../../src/line/metro-rides.ts'
import { soundProblems } from '../../src/line/metro-sound-check.ts'
import { trainSoundOf } from '../../src/line/metro-sound.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { loadStationFacts } from '../../src/line/station-facts-load.ts'
import { loadStationStyles } from '../../src/line/station-styles.ts'
import { streetProblems } from '../../src/line/street-scenes-check.ts'
import { createCity } from '../../src/world/city.ts'
import { playTexts } from '../../tools/city-play.ts'

// 东京开放以后，界面和驾驶要用的每一份都是东京的。14 行线都能开。大江户线的都厅前停两次，两座站台各有编号，站名一样。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const fileOf = (name: keyof typeof TOKYO.files): Promise<unknown> => read(TOKYO.files[name] ?? assert.fail(name))
resetCity()
// 地标另有 city-sights-open 用例查，这里照没有地标资料开
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = TOKYO.files
await openEntry({ ...TOKYO, files }, read)
const network = await loadNetwork(read), routes = createShanghaiRoutes(network), LINES = network.lines.map(({ id }) => id)
const FIRST = 'oedo/tochomae', SECOND = 'oedo/tochomae-2', OUT = 'oedo-tochomae-to-hikarigaoka', IN = 'oedo-hikarigaoka-to-tochomae'
after(() => resetCity())

test('四份玩法资料和重推的一字不差，格式和来源都合格', async () => {
  const texts = playTexts('tokyo')
  for (const [name, text] of Object.entries(texts)) assert.ok(await readFile(new URL(`../../data/tokyo/${name}.json`, import.meta.url), 'utf8') === text, name)
  const fleets = await fileOf('metro-fleets') as { fleets: Record<string, { line: string; type: { value: string } }> }
  assert.deepEqual(cabProblems(await fileOf('metro-cabs'), network, new Map(Object.entries(fleets.fleets).map(([id, { line }]) => [id, line]))), [])
  assert.deepEqual(fleetProblems(fleets, network), [])
  assert.deepEqual(rideProblems(await fileOf('metro-rides'), network, routes), [])
  assert.deepEqual(soundProblems(await fileOf('metro-sound'), [...new Set(Object.values(fleets.fleets).map(({ type }) => type.value))]), [])
})

test('自动化等级照查到的写；没有查到的先按有司机开；没有一条是无人驾驶', () => {
  for (const line of LINES) {
    const { way, cab, front } = lineCabOf(line)
    assert.ok(['GoA1', 'GoA2'].includes(way.value), line)
    assert.deepEqual([cab.level, front.level, cabLookOf(cab.value).look.level], ['inferred', 'inferred', 'inferred'], line)
    assert.match(cab.note ?? '', /不是这批车的样子/)
    assert.equal(viewOnlyOf(line), null)
    assert.equal(lineNote(line), null, '上海的线路说明不能搬过来')
  }
  // 这五条的条目没有写平时自动驾驶，推为司机自己开。请系统代开时照司机值守的按键走
  const byHand = LINES.filter((line) => lineCabOf(line).way.value === 'GoA1')
  assert.deepEqual([...byHand].sort(), ['asakusa', 'ginza', 'hanzomon', 'shinjuku', 'tozai'])
  for (const line of byHand) assert.deepEqual([lineCabOf(line).way.level, autoLevelOf(line)], ['inferred', 'GoA2'], line)
  assert.match(wayOf('GoA1').who, /平时由司机自己开。系统代开是游戏设定/)
  for (const line of ['ginza', 'hibiya']) assert.equal(lineCabOf(line).way.level, 'inferred', line)
  assert.match(lineCabOf('hibiya').way.note ?? '', /2020 年 3 月 28 日/)
  assert.deepEqual(dutyLines(), [])
})

/** 手抄的车和供电，和资料分开写 */
const CARS: Readonly<Record<string, string>> = {
  ginza: '6 节 1000 型车', marunouchi: '6 节 2000 型车', 'marunouchi-branch': '6 节 2000 型车', hibiya: '7 节 13000 型车', tozai: '10 节 15000 型车', chiyoda: '10 节 16000 型车', yurakucho: '10 节 17000 型车',
  hanzomon: '10 节 18000 型车', namboku: '6 节 9000 型车', fukutoshin: '8 节 17000 型车', asakusa: '8 节 5500 型车', mita: '6 节 6300 型车', shinjuku: '10 节 10-300 型车', oedo: '8 节 12-600 型车',
}
test('车：写型号，大小、声音、供电都取得出；银座线、丸之内线是第三轨', () => {
  for (const { id, line } of network.routes) {
    const fleet = fleetOf(id), [train] = trainsOf(id), shape = shapeOfTrain(train ?? assert.fail(), line)
    assert.equal(fleet.name, CARS[line], id)
    assert.ok(shape.carLengthM[fleet.type] && Number.isInteger(shape.doorsPerCar), id)
    assert.ok(trainSoundOf(fleet).motorHzPerMs > 0 && !trainSoundOf(fleet).isTyred, id)
    assert.equal(powerOf(line)?.value, ['ginza', 'marunouchi', 'marunouchi-branch'].includes(line) ? 'third-rail' : 'catenary', line)
  }
  assert.equal(new Set(LINES.map(inkOf)).size, 14, '每条线一种颜色')
})

const layersOf = ({ route: id, ...ride }: Ride): string[] => {
  const route = routes.route(id), { stopsM } = tripOf(routes, { route: id, ...ride }), layers: string[] = []
  for (let m = stopsM[0] ?? 0; m <= (stopsM.at(-1) ?? 0); m += 20) { const { structure } = route.poseAt(m); if (layers.at(-1) !== structure) layers.push(structure) }
  return layers
}
const nameOf = (id: string): string => network.stations.find((own) => own.id === id)?.name.zh ?? assert.fail(id)
const CHECKS: Readonly<Partial<Record<RideSight, (ride: Ride) => boolean>>> = {
  elevated: (ride) => layersOf(ride).join() === 'elevated', underground: (ride) => layersOf(ride).join() === 'underground',
  descend: (ride) => { const own = layersOf(ride); return own[0] === 'elevated' && own.at(-1) === 'underground' }, climb: (ride) => { const own = layersOf(ride); return own[0] === 'underground' && own.at(-1) === 'elevated' },
  hub: ({ line, from }) => new Set(routes.transfersAt(from).map((other) => other.line).filter((other) => other !== line)).size >= 2,
  origin: ({ route, from }) => routes.route(route).info.stops[0]?.station === from, terminus: ({ route, to }) => routes.route(route).info.stops.at(-1)?.station === to,
  driverless: ({ route }) => fleetOf(route).isDriverless,
}
test('线路先东京地下铁后都营，支线跟着本线', () => {
  assert.deepEqual(LINES, ['ginza', 'marunouchi', 'marunouchi-branch', 'hibiya', 'tozai', 'chiyoda', 'yurakucho', 'hanzomon', 'namboku', 'fukutoshin', 'asakusa', 'mita', 'shinjuku', 'oedo'])
})

const stationsOf = (id: string): string[] => routes.route(id).info.stops.map(({ station }) => station)
test('都厅前两座站台各有编号：站名一样，站数算一座，两个方向的次序互为倒序，每座站台只开一侧', async () => {
  const places = placesOf(network, 'oedo'), { counts } = await read(TOKYO.manifest) as { counts: { stations: number } }
  assert.deepEqual(places.filter(({ length }) => length > 1), [[FIRST, SECOND]])
  assert.equal(places.length, 38)
  assert.equal(counts.stations, 292)
  assert.equal(nameOf(FIRST), nameOf(SECOND))
  assert.equal(nameOf(SECOND), '都厅前')
  assert.deepEqual([stationsOf(OUT).indexOf(FIRST), stationsOf(OUT).indexOf(SECOND)], [0, 28])
  assert.deepEqual(stationsOf(IN), stationsOf(OUT).reverse())
  assert.equal(new Set(stationsOf(OUT)).size, 39, '编号不重复，按站找就不会找错')
  for (const id of [OUT, IN]) assert.deepEqual([FIRST, SECOND].map((station) => doorOf(id, station).side), ['left', 'right'], id)
})
test('都厅前：光丘开过来默认开到底；从哪座站台出发、掉头、到哪座站台都分得清', () => {
  const back = routes.route(IN), whole = planTrip(back, stationsOf(IN)[0], FIRST)
  assert.equal(whole.stations.length, 39)
  assert.ok((whole.stopsM.at(-1) ?? 0) > 40_000)
  assert.equal(planTrip(back, stationsOf(IN)[0], SECOND).stations.length, 11)
  assert.equal(planTrip(routes.route(OUT), SECOND).stations.length, 11)
  assert.deepEqual([opposite(routes, OUT, SECOND).from, opposite(routes, IN, FIRST).route.info.id], [SECOND, OUT])
  const sections = sectionsIn(network.routes, routes).filter(({ line }) => line === 'oedo')
  assert.equal(sections.length, 38, '手册的区间图画得出来')
})
test('都厅前换乘的地方不写成换乘本线；没有别的线叫这个名字', () => {
  assert.ok(!network.nameGroups.some(({ stations }) => stations.includes(FIRST) || stations.includes(SECOND)))
  for (const station of [FIRST, SECOND]) assert.deepEqual([...new Set(routes.transfersAt(station).map(({ line }) => line))], ['oedo'])
  for (const { stations } of network.nameGroups) assert.equal(new Set(stations.map((id) => id.split('/')[0])).size, stations.length)
})
test('站名带假名；三田线没有查到，不写', () => {
  for (const { line, name } of network.stations) { assert.ok(name.local); assert.equal(name.kana === undefined, line === 'mita', name.zh) }
})
test('首页短程：14 行各一趟，标题说的特色查得到；练习五条线都在', () => {
  assert.ok(cityHas('metro-rides'))
  assert.deepEqual(rides().map(({ id }) => id), LINES)
  for (const ride of rides()) {
    assert.equal(ride.colour, inkOf(ride.line))
    for (const sight of ride.sights) assert.ok(CHECKS[sight]?.(ride), `${ride.id} 说有 ${sight}，资料里没有：${layersOf(ride).join('/')}`)
  }
  assert.deepEqual(drillRides().map(({ line }) => line), ['ginza', 'marunouchi', 'tozai', 'mita', 'oedo'])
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
test('14 趟短程都开得完，停得准', () => {
  for (const ride of rides()) {
    const { opened, worstM } = drive(ride)
    assert.equal(opened, ride.stations.length - 1, ride.id)
    assert.ok(worstM <= 0.5, `${ride.id} 差 ${worstM}`)
  }
})

test('来源页写明查到哪一天、直通车没有做、地标只画了一部分；来源不重样，两家的署名都在', async () => {
  const { cutoff, sources } = await read(TOKYO.sources) as { readonly cutoff?: string; readonly sources: readonly { title: string; url: string; publisher?: string }[] }
  assert.match(cutoff ?? '', /资料截至 2026 年 12 月 25 日。.*直通的车没有做.*地标只画了一部分，外形是示意/)
  assert.ok(sources.some(({ publisher }) => publisher?.includes('東京都交通局')))
  assert.equal(new Set(sources.map(({ url, title }) => `${url} ${title}`)).size, sources.length)
  assert.doesNotMatch(JSON.stringify(sources), /tochomae-2/)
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
