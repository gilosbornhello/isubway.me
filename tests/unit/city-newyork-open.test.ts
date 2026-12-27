import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { inkOf } from '../../src/app/metro-stations.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { cityCredit, cityHas, resetCity, viewOnlyOf } from '../../src/line/city-facts.ts'
import { bareGround, dataCredit, loadNetwork } from '../../src/line/city-network-load.ts'
import { cabProblems } from '../../src/line/metro-cabs-check.ts'
import { AUTO_PLAY, autoLevelOf, cabLookOf, lineCabOf, shapeOfTrain, trainsOf, wayOf } from '../../src/line/metro-cabs.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { lineNote } from '../../src/line/metro-drive.ts'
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
import type { SourceList } from '../../src/ui/source-list.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createCity } from '../../src/world/city.ts'
import { playTexts } from '../../tools/city-play.ts'

// 纽约开放以后，界面和驾驶要用的每一份都是纽约的。30 个车次都能开，快车和慢车各开各的站。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const fileOf = (name: keyof typeof NEWYORK.files): Promise<unknown> => read(NEWYORK.files[name] ?? assert.fail(name))
resetCity()
// 地标另有 city-sights-open 用例查，这里照没有地标资料开
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = NEWYORK.files
await openEntry({ ...NEWYORK, files }, read)
const network = await loadNetwork(read), routes = createShanghaiRoutes(network), LINES = network.lines.map(({ id }) => id)
after(() => resetCity())

test('四份玩法资料和重推的一字不差，格式和来源都合格', async () => {
  const texts = playTexts('newyork')
  for (const [name, text] of Object.entries(texts)) assert.ok(await readFile(new URL(`../../data/newyork/${name}.json`, import.meta.url), 'utf8') === text, name)
  const fleets = await fileOf('metro-fleets') as { fleets: Record<string, { line: string; type: { value: string } }> }
  assert.deepEqual(cabProblems(await fileOf('metro-cabs'), network, new Map(Object.entries(fleets.fleets).map(([id, { line }]) => [id, line]))), [])
  assert.deepEqual(fleetProblems(fleets, network), [])
  assert.deepEqual(rideProblems(await fileOf('metro-rides'), network, routes), [])
  assert.deepEqual(soundProblems(await fileOf('metro-sound'), [...new Set(Object.values(fleets.fleets).map(({ type }) => type.value))]), [])
})

const AUTO_LINES = ['7', '7x', 'l']
test('自动化等级：7 和 L 按系统开、司机看着，别的车次由司机自己开；没有一条是无人驾驶', () => {
  for (const line of LINES) {
    const { way, cab, front } = lineCabOf(line)
    assert.deepEqual([way.value, way.level, autoLevelOf(line)], [AUTO_LINES.includes(line) ? 'GoA2' : 'GoA1', 'inferred', 'GoA2'], line)
    assert.deepEqual([cab.level, front.level, cabLookOf(cab.value).look.level], ['inferred', 'inferred', 'inferred'], line)
    assert.match(cab.note ?? '', /不是这批车的样子/)
    assert.equal(viewOnlyOf(line), null)
    assert.equal(lineNote(line), null, '上海的线路说明不能搬过来')
  }
  for (const line of ['e', 'f', 'fx', 'm', 'r']) assert.match(lineCabOf(line).way.note ?? '', /只有皇后林荫路线西段/, line)
  assert.match(wayOf('GoA1').who, /平时由司机自己开。系统代开是游戏设定/)
  assert.deepEqual(dutyLines(), [])
})

test('车：数字车次是窄车每侧 3 门，字母车次是宽车每侧 4 门；全是第三轨；每个车次一种颜色', () => {
  for (const { id, line } of network.routes) {
    const fleet = fleetOf(id), [train] = trainsOf(id), shape = shapeOfTrain(train ?? assert.fail(), line), isNarrow = /^\d/.test(line) || line === 'gs'
    assert.equal(shape.doorsPerCar, isNarrow ? 3 : 4, id)
    assert.ok(shape.carLengthM[fleet.type], id)
    assert.ok(trainSoundOf(fleet).motorHzPerMs > 0 && !trainSoundOf(fleet).isTyred, id)
    assert.equal(powerOf(line)?.value, 'third-rail', line)
  }
  assert.equal(fleetOf('4-woodlawn-to-crown-hts-utica-av').name, '10 节 R142A 型车')
  assert.equal(new Set(LINES.map(inkOf)).size, 30)
})

const layersOf = ({ route: id, ...ride }: Ride): string[] => {
  const route = routes.route(id), { stopsM } = tripOf(routes, { route: id, ...ride }), layers: string[] = []
  for (let m = stopsM[0] ?? 0; m <= (stopsM.at(-1) ?? 0); m += 20) { const { structure } = route.poseAt(m); if (layers.at(-1) !== structure) layers.push(structure) }
  return layers
}
const nameOf = (id: string): string => network.stations.find((own) => own.id === id)?.name.zh ?? assert.fail(id)
const rideStops = (line: string): string[] => network.routes.find((own) => own.line === line)?.stops.map(({ station }) => nameOf(station)) ?? []
const CHECKS: Readonly<Partial<Record<RideSight, (ride: Ride) => boolean>>> = {
  elevated: (ride) => layersOf(ride).join() === 'elevated', underground: (ride) => layersOf(ride).join() === 'underground',
  descend: (ride) => { const own = layersOf(ride); return own[0] === 'elevated' && own.at(-1) === 'underground' }, climb: (ride) => { const own = layersOf(ride); return own[0] === 'underground' && own.at(-1) === 'elevated' },
  hub: ({ line, from }) => new Set(routes.transfersAt(from).map((other) => other.line).filter((other) => other !== line)).size >= 2,
  origin: ({ route, from }) => routes.route(route).info.stops[0]?.station === from, terminus: ({ route, to }) => routes.route(route).info.stops.at(-1)?.station === to,
  // 快车和慢车是两个车次，慢车在这中间另有停站
  express: ({ line, stations, km }) => { const slow = { '6x': '6', '7x': '7', z: 'j' }[line], own = rideStops(slow ?? ''), [a, b] = [stations[0], stations.at(-1)].map((name) => own.indexOf(name ?? '')); return km > 0 && a !== undefined && b !== undefined && a >= 0 && b - a > stations.length - 1 },
}
test('车次先数字后字母，快车跟着慢车；键上的短名都不重样，放得下', () => {
  assert.deepEqual(LINES, ['1', '2', '3', '4', '5', '6', '6x', '7', '7x', 'a', 'af', 'b', 'c', 'd', 'e', 'f', 'fx', 'g', 'j', 'z', 'l', 'm', 'n', 'q', 'r', 'w', 'gs', 'fs', 'h', 'si'])
  const shorts = network.lines.map(({ id, name }) => text.atlas.short(id, name.zh).trim())
  assert.deepEqual(shorts, ['1', '2', '3', '4', '5', '6', '<6>', '7', '<7>', 'A', 'A 远洛', 'B', 'C', 'D', 'E', 'F', '<F>', 'G', 'J', 'Z', 'L', 'M', 'N', 'Q', 'R', 'W', '42 街', '富兰克林', '洛克威', '斯岛'])
})

test('首页短程：30 个车次各一趟，标题说的特色查得到；练习五条线都在', () => {
  assert.ok(cityHas('metro-rides'))
  assert.deepEqual(rides().map(({ id }) => id), LINES)
  for (const ride of rides()) {
    assert.equal(ride.colour, inkOf(ride.line))
    for (const sight of ride.sights) assert.ok(CHECKS[sight]?.(ride), `${ride.id} 说有 ${sight}，资料里没有：${layersOf(ride).join('/')}`)
  }
  assert.deepEqual(drillRides().map(({ line }) => line), ['1', '7', 'a', 'l', 'q'])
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
test('30 趟短程都开得完，停得准', () => {
  for (const ride of rides()) {
    const { opened, worstM } = drive(ride)
    assert.equal(opened, ride.stations.length - 1, ride.id)
    assert.ok(worstM <= 0.5, `${ride.id} 差 ${worstM}`)
  }
})

test('来源页写明查到哪一天、只做工作日白天、地标只画了一部分；MTA 和 OpenStreetMap 两家的署名都在，画面角上也有', async () => {
  const { cutoff, attribution, more = [], sources } = await read(NEWYORK.sources) as SourceList
  assert.match(cutoff ?? '', /资料截至 2026 年 12 月 25 日。只做工作日白天.*地标只画了一部分，外形是示意/)
  assert.equal(attribution, 'MTA 开放数据，data.ny.gov')
  assert.deepEqual(more.map((own) => [own.attribution, own.license]), [['© OpenStreetMap contributors', 'ODbL 1.0']])
  const credit = dataCredit()
  assert.deepEqual([credit.attribution, credit.more?.map((own) => own.attribution)], [attribution, ['© OpenStreetMap contributors']])
  assert.equal(cityCredit(), 'MTA 开放数据，data.ny.gov；© OpenStreetMap contributors')
  assert.equal(new Set(sources.map(({ url, title }) => `${url} ${title}`)).size, sources.length)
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
