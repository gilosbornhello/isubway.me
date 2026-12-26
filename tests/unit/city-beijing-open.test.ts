import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { sectionsIn } from '../../src/app/handbook-sections.ts'
import { inkOf } from '../../src/app/metro-stations.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { cityHas, resetCity, viewOnlyOf } from '../../src/line/city-facts.ts'
import { bareGround, loadNetwork } from '../../src/line/city-network-load.ts'
import { linesFor, routesFor } from '../../src/line/joined-lines.ts'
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
import { createCity } from '../../src/world/city.ts'
import { playTexts } from '../../tools/city-play.ts'

// 北京开放以后，界面和驾驶要用的每一份都是北京的。27 条线能开，S1 线是磁浮，先只能看。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const fileOf = (name: keyof typeof BEIJING.files): Promise<unknown> => read(BEIJING.files[name] ?? assert.fail(name))
resetCity()
// 地标另有 city-sights-open 用例查，这里照没有地标资料开
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = BEIJING.files
await openEntry({ ...BEIJING, files }, read)
const network = await loadNetwork(read), routes = createShanghaiRoutes(network), LINES = network.lines.map(({ id }) => id), DRIVEN = LINES.filter((line) => line !== 's1')
after(() => resetCity())

test('四份玩法资料和重推的一字不差，格式和来源都合格', async () => {
  const texts = playTexts('beijing')
  for (const [name, text] of Object.entries(texts)) assert.ok(await readFile(new URL(`../../data/beijing/${name}.json`, import.meta.url), 'utf8') === text, name)
  const fleets = await fileOf('metro-fleets') as { fleets: Record<string, { line: string }> }
  assert.deepEqual(cabProblems(await fileOf('metro-cabs'), network, new Map(Object.entries(fleets.fleets).map(([id, { line }]) => [id, line]))), [])
  assert.deepEqual(fleetProblems(fleets, network), [])
  assert.deepEqual(rideProblems(await fileOf('metro-rides'), network, routes), [])
  assert.deepEqual(soundProblems(await fileOf('metro-sound'), ['A', 'B', 'D', 'LRV']), [])
})

test('自动化等级照查到的写；没有查到的先按有司机开；S1 线写明为什么不能开', () => {
  const levelsOf = (level: string) => LINES.filter((line) => lineCabOf(line).way.value === level)
  assert.deepEqual(levelsOf('GoA4'), ['3', '12', '17', '19', 'yanfang', 'daxing-airport'])
  assert.deepEqual(levelsOf('GoA3'), [])
  assert.deepEqual(dutyLines().map(({ ride }) => ride.line), levelsOf('GoA4'))
  for (const line of ['11', '13']) assert.equal(lineCabOf(line).way.level, 'unknown', line)
  assert.equal(lineCabOf('xijiao').way.level, 'inferred')
  assert.equal(lineCabOf('xijiao').signal.level, 'unknown')
  assert.deepEqual([lineCabOf('18').topKmh.value, lineCabOf('18').topKmh.level], [80, 'inferred'], '一份写 80，一份写 100，先照低的')
  for (const line of LINES) {
    const { cab, front } = lineCabOf(line)
    assert.deepEqual([cab.level, front.level, cabLookOf(cab.value).look.level], ['inferred', 'inferred', 'inferred'], line)
    assert.match(cab.note ?? '', /不是这批车的样子/)
    if (line === 's1') assert.match(viewOnlyOf(line) ?? '', /车浮在轨道上，没有轮子/)
    else assert.equal(viewOnlyOf(line), null)
    assert.equal(lineNote(line), null, '上海的线路说明不能搬过来')
  }
  assert.ok(wayOf('GoA4').manual)
})

/** 手抄的车型和供电，和资料分开写 */
const CARS: Readonly<Record<string, readonly string[]>> = { A: ['3', '11', '12', '14', '16', '17', '19'], B: ['1', '2', '4', '5', '6', '7', '8', '9', '10', '13', '15', '18', 'fangshan', 'changping', 'yizhuang', 'yanfang'], D: ['daxing-airport'], LRV: ['xijiao'], maglev: ['s1'] }
const WIRED = ['3', '6', '11', '12', '14', '16', '17', '19', 'daxing-airport', 'xijiao']
test('车：大兴机场线能到 160，西郊线是有轨电车；大小、声音、供电都取得出', () => {
  for (const { id, line } of network.routes) {
    const fleet = fleetOf(id), [train] = trainsOf(id)
    assert.ok(CARS[fleet.type]?.includes(line), `${id} ${fleet.type}`)
    assert.match(fleet.name, /^\d 节( [ABD] 型车|有轨电车|磁浮车)$/)
    const shape = shapeOfTrain(train ?? assert.fail(), line)
    assert.ok(shape.carLengthM[fleet.type] && Number.isInteger(shape.doorsPerCar), id)
    if (line !== 's1') assert.ok(trainSoundOf(fleet).motorHzPerMs > 0 && !trainSoundOf(fleet).isTyred, id)
    assert.equal(fleet.topKmh === 160, line === 'daxing-airport', id)
    assert.equal(powerOf(line)?.value, WIRED.includes(line) ? 'catenary' : 'third-rail', line)
    assert.equal(shape.mark, /^\d+$/.test(line) ? line : undefined)
  }
  assert.equal(new Set(LINES.map(inkOf)).size, 28, '每条线一种颜色')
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
test('线路按线号排，贯通的跟在一起，只能看的在最后', () => {
  assert.deepEqual(LINES, ['1', 'batong', '2', '3', '4', 'daxing', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', 'fangshan', 'changping', 'yizhuang', 'yanfang', 'daxing-airport', 'xijiao', 's1'])
})
test('八通线、大兴线没有自己的车，开的是 1、4 号线贯通过来的交路，两条线一起突出', () => {
  for (const [line, through] of [['1', 'batong'], ['4', 'daxing']] as const) {
    const own = routesFor(network, line)
    assert.equal(own.length, 2)
    assert.deepEqual(routesFor(network, through), own)
    for (const route of own) assert.deepEqual(linesFor(network, route), [line, through])
    assert.equal(own[0]?.id, rideOf(through)?.route)
  }
  for (const line of LINES) assert.ok(routesFor(network, line).length > 0, line)
  assert.deepEqual(linesFor(network, routesFor(network, '2')[0] ?? assert.fail()), ['2'])
  const sections = sectionsIn(network.routes, routes), countOf = (line: string) => sections.filter((own) => own.line === line).length
  assert.deepEqual([countOf('1'), countOf('batong'), countOf('4'), countOf('daxing')], [21, 13, 23, 11])
})
test('2、10 号线：内环外环各一条，都接得回起点', () => {
  for (const line of ['2', '10']) {
    const own = routesFor(network, line)
    assert.deepEqual(own.map(({ loop }) => loop).sort(), ['inner', 'outer'], line)
    assert.deepEqual(own.map(({ stops }) => stops.length), line === '2' ? [18, 18] : [45, 45])
  }
})
test('首页短程：能开的 27 条线各一趟，标题说的特色查得到；练习五条线都在', () => {
  assert.ok(cityHas('metro-rides'))
  assert.deepEqual(rides().map(({ id }) => id), DRIVEN)
  for (const ride of rides()) {
    assert.equal(ride.colour, inkOf(ride.line))
    for (const sight of ride.sights) assert.ok(CHECKS[sight]?.(ride), `${ride.id} 说有 ${sight}，资料里没有：${layersOf(ride).join('/')}`)
  }
  assert.equal(rideOf('pujiang'), null)
  assert.deepEqual(drillRides().map(({ line }) => line), ['1', '6', '14', '17', 'fangshan'])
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
test('27 趟短程都开得完，停得准', () => {
  for (const ride of rides()) {
    const { opened, worstM } = drive(ride)
    assert.equal(opened, ride.stations.length - 1, ride.id)
    assert.ok(worstM <= 0.5, `${ride.id} 差 ${worstM}`)
  }
})

test('来源总表写明查到哪一天，哪些那时还没有开', async () => {
  const { cutoff, sources } = await read(BEIJING.sources) as { readonly cutoff?: string; readonly sources: readonly unknown[] }
  assert.match(cutoff ?? '', /资料截至 2026 年 12 月 25 日。22 号线和 14 号线红庙站/)
  assert.ok(sources.length > 90)
})

test('街景：每两站恰好登记一次，两条环线接回起点的那段也有；整座城搭得完，每个坐标都是数', async () => {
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
