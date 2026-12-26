import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { inkOf } from '../../src/app/metro-stations.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { cityHas, resetCity, viewOnlyOf } from '../../src/line/city-facts.ts'
import { bareGround, loadNetwork } from '../../src/line/city-network-load.ts'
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
import { text } from '../../src/ui/text.zh.ts'
import { createCity } from '../../src/world/city.ts'
import { playTexts } from '../../tools/city-play.ts'

// 广州开放以后，界面和驾驶要用的每一份都是广州的，24 条线都能开。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const fileOf = (name: keyof typeof GUANGZHOU.files): Promise<unknown> => read(GUANGZHOU.files[name] ?? assert.fail(name))
resetCity()
// 地标另有 city-sights-open 用例查，这里照没有地标资料开
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = GUANGZHOU.files
await openEntry({ ...GUANGZHOU, files }, read)
const network = await loadNetwork(read), routes = createShanghaiRoutes(network), LINES = network.lines.map(({ id }) => id)
after(() => resetCity())

test('四份玩法资料和重推的一字不差，格式和来源都合格', async () => {
  const texts = playTexts('guangzhou')
  for (const [name, text] of Object.entries(texts)) assert.ok(await readFile(new URL(`../../data/guangzhou/${name}.json`, import.meta.url), 'utf8') === text, name)
  const fleets = await fileOf('metro-fleets') as { fleets: Record<string, { line: string }> }
  assert.deepEqual(cabProblems(await fileOf('metro-cabs'), network, new Map(Object.entries(fleets.fleets).map(([id, { line }]) => [id, line]))), [])
  assert.deepEqual(fleetProblems(fleets, network), [])
  assert.deepEqual(rideProblems(await fileOf('metro-rides'), network, routes), [])
  assert.deepEqual(soundProblems(await fileOf('metro-sound'), ['A', 'APM', 'B', 'D', 'L']), [])
})

test('自动化等级照查到的写；7、18、22 号线车上有人值守', () => {
  const levelsOf = (level: string) => LINES.filter((line) => lineCabOf(line).way.value === level)
  assert.deepEqual(levelsOf('GoA4'), ['10', '11', '12w', '12e', 'apm', 'f3'])
  assert.deepEqual(levelsOf('GoA3'), ['7', '18', '22'])
  assert.deepEqual(dutyLines().map(({ ride }) => ride.line), ['7', '10', '11', '12w', '12e', '18', '22', 'apm', 'f3'])
  assert.equal(lineCabOf('f3').way.level, 'inferred')
  for (const line of LINES) {
    const { cab, front } = lineCabOf(line)
    assert.deepEqual([cab.level, front.level, cabLookOf(cab.value).look.level], ['inferred', 'inferred', 'inferred'], line)
    assert.match(cab.note ?? '', /不是这批车的样子/)
    assert.equal(viewOnlyOf(line), null)
    assert.equal(lineNote(line), null, '上海的线路说明不能搬过来')
  }
  assert.ok(wayOf('GoA4').manual)
})

/** 手抄的车型和供电，和资料分开写 */
const CARS: Readonly<Record<string, readonly string[]>> = { A: ['1', '2', '8', '11', '12w', '12e', '13'], B: ['3', '3b', '7', '9', '10', '14', '14b', '21', 'gf', 'f2', 'f3'], L: ['4', '5', '6'], D: ['18', '22'], APM: ['apm'] }
const THIRD_RAIL = ['4', '5', '6', '14', '14b', '21', 'apm']
test('车：4、5、6 号线是直线电机车，18、22 号线能到 160，APM 是胶轮小车；大小、声音、供电都取得出', () => {
  for (const { id, line } of network.routes) {
    const fleet = fleetOf(id), [train] = trainsOf(id), sound = trainSoundOf(fleet)
    assert.ok(CARS[fleet.type]?.includes(line), `${id} ${fleet.type}`)
    assert.match(fleet.name, /^\d 节( [ABD] 型车|直线电机车|胶轮小车)$/)
    const shape = shapeOfTrain(train ?? assert.fail(), line)
    assert.ok(shape.carLengthM[fleet.type] && Number.isInteger(shape.doorsPerCar) && sound.motorHzPerMs > 0, id)
    assert.equal(sound.isTyred, line === 'apm', id)
    assert.equal(fleet.topKmh === 160, ['18', '22'].includes(line), id)
    assert.equal(powerOf(line)?.value, THIRD_RAIL.includes(line) ? 'third-rail' : 'catenary', line)
    assert.equal(shape.mark, /^\d+$/.test(line) ? line : undefined)
  }
  assert.equal(new Set(LINES.map(inkOf)).size, 24, '每条线一种颜色')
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
  branch: ({ line, from, to }) => { const trunk = line.replace(/b$/, ''); return network.routes.filter((own) => own.line.replace(/b$/, '') === trunk && own.stops.some(({ station }) => nameOf(station) === nameOf(from))).some(({ stops }) => !stops.some(({ station }) => nameOf(station) === nameOf(to))) },
}
test('线路按线号排，支线跟在后面，佛山的在最后', () => {
  assert.deepEqual(LINES, ['1', '2', '3', '3b', '4', '5', '6', '7', '8', '9', '10', '11', '12w', '12e', '13', '14', '14b', '18', '21', '22', 'apm', 'gf', 'f2', 'f3'])
  assert.deepEqual(network.lines.filter(({ id }) => !/^\d+$/.test(id)).map(({ id, name }) => text.atlas.short(id, name.zh)), ['3 号支线', '12 号西段', '12 号东段', '知识城支线', 'APM ', '广佛', '佛山 2 号', '佛山 3 号'])
})
test('首页短程：24 条线各一趟，标题说的特色查得到；练习五条线都在', () => {
  assert.ok(cityHas('metro-rides'))
  assert.deepEqual(rides().map(({ id }) => id), LINES)
  for (const ride of rides()) {
    assert.equal(ride.colour, inkOf(ride.line))
    for (const sight of ride.sights) assert.ok(CHECKS[sight]?.(ride), `${ride.id} 说有 ${sight}，资料里没有：${layersOf(ride).join('/')}`)
  }
  assert.equal(rideOf('pujiang'), null)
  assert.deepEqual(drillRides().map(({ line }) => line), ['1', '4', '6', '18', 'apm'])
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
test('24 趟短程都开得完，停得准', () => {
  for (const ride of rides()) {
    const { opened, worstM } = drive(ride)
    assert.equal(opened, ride.stations.length - 1, ride.id)
    assert.ok(worstM <= 0.5, `${ride.id} 差 ${worstM}`)
  }
})

test('来源总表写明查到哪一天，哪两段那时还没有开', async () => {
  const { cutoff, sources } = await read(GUANGZHOU.sources) as { readonly cutoff?: string; readonly sources: readonly unknown[] }
  assert.match(cutoff ?? '', /资料截至 2026 年 12 月 25 日。12 号线中间一段、13 号线天河公园往西/)
  assert.ok(sources.length > 100)
})

test('街景：每两站恰好登记一次，环线接回起点的那段也有；整座城搭得完，每个坐标都是数', async () => {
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
