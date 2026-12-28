import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inkOf } from '../../src/app/metro-stations.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { sidesOf, stationFormOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf } from '../../src/line/metro-fleet.ts'
import { rideProblems, tripOf } from '../../src/line/metro-rides-check.ts'
import { lineCount, lineRides, optionalRides, rides, RIDES_CONFIG, rideOf, type Ride, type RideSight } from '../../src/line/metro-rides.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { open, routes as openRoutes } from './airport.shared.ts'

const RIDES = rides()

// 首页 19 趟示范短程：每条线恰好一趟，站名、方向、停站和资料一致，说的特色在资料里查得到，真的能开完。
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), city = read<ShanghaiCity>('city'), routes = createShanghaiRoutes(network)
const huangpu = createCityMask({ ...city, rivers: city.rivers.filter(({ id }) => id === 'huangpu'), landmarks: [] }, read<ShanghaiCorridor>('corridor'), network)
// 站和交路带上后加的线，好核对它们可选的那一段；「每条线一趟」仍只管 19 条线
const withAdded = { ...open, lines: network.lines, separateLines: open.lines.slice(network.lines.length) }
const LINES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', 'pujiang']

/** 起讫之间每隔 20 m 看一次：分层依次怎么变，在哪一层过江 */
function pathOf({ route: id, ...ride }: Ride) {
  const route = routes.route(id), { stopsM } = tripOf(routes, { route: id, ...ride }), layers: string[] = [], crossings = new Set<string>()
  for (let m = stopsM[0] ?? 0; m <= (stopsM.at(-1) ?? 0); m += 20) {
    const { x, z, structure } = route.poseAt(m)
    if (layers.at(-1) !== structure) layers.push(structure)
    if (huangpu.coverAt(x, z) === 'river') crossings.add(structure)
  }
  return { route, layers, crossings }
}
/** 每一种特色怎么从资料里核对 */
const CHECKS: Readonly<Record<RideSight, (ride: Ride) => boolean>> = {
  elevated: (ride) => pathOf(ride).layers.join() === 'elevated',
  underground: (ride) => pathOf(ride).layers.join() === 'underground',
  descend: (ride) => { const { layers } = pathOf(ride); return layers[0] === 'elevated' && layers.at(-1) === 'underground' },
  climb: (ride) => { const { layers } = pathOf(ride); return layers[0] === 'underground' && layers.at(-1) === 'elevated' },
  underRiver: (ride) => pathOf(ride).crossings.has('underground'),
  overRiver: (ride) => pathOf(ride).crossings.has('elevated'),
  sharedTrack: ({ line, route }) => network.routes.some((other) => other.line !== line && other.tracks.some((track) => routes.route(route).info.tracks.includes(track))),
  branch: ({ line, from, to }) => network.routes.filter((own) => own.line === line && own.stops.some(({ station }) => station === from)).some(({ stops }) => !stops.some(({ station }) => station === to)),
  hub: ({ line, from }) => new Set(routes.transfersAt(from).map((other) => other.line).filter((other) => other !== line)).size >= 2,
  origin: ({ route, from }) => routes.route(route).info.stops[0]?.station === from,
  terminus: ({ route, to }) => routes.route(route).info.stops.at(-1)?.station === to,
  sameLevel: ({ to }) => stationFormOf(to)?.form === 'same-level',
  fanRoof: ({ to }) => stationFormOf(to)?.form === 'fan-roof',
  driverless: ({ route }) => fleetOf(route).isDriverless,
  express: ({ service, passes }) => service === 'express' && passes.length === 3,
}

test('19 条线各一趟，次序和线网相同；站名、方向、里程、颜色都和资料对得上', () => {
  assert.deepEqual(rideProblems(RIDES_CONFIG, withAdded, openRoutes), [])
  assert.deepEqual(RIDES.map(({ id }) => id), LINES)
  for (const { id, line, colour, stations } of RIDES) {
    assert.deepEqual([line, colour], [id, inkOf(id)])
    assert.ok(id === '16' || stations.length === 2 || stations.length === 3, `${id} 应开一两个区间`)
  }
  assert.deepEqual(RIDES.find(({ id }) => id === '16')?.passes, ['周浦东', '鹤沙航城', '航头东'])
  assert.deepEqual(RIDES.find(({ id }) => id === 'pujiang')?.stations, ['沈杜公路', '三鲁公路', '闵瑞路'])
})

test('能开的线一个次序：18 条、浦江线，第 20 条磁浮，第 21 条机场线；和线网并进来的次序相同，条数是数出来的；过江段不是一条线', () => {
  assert.deepEqual(lineRides().map(({ id }) => id), [...LINES, 'maglev', 'airport'])
  assert.deepEqual(open.lines.map(({ id }) => id), lineRides().map(({ id }) => id), '全网驾驶、上海全网、司机手册照线网列')
  assert.equal(lineCount(), '21 条线')
  assert.deepEqual(optionalRides().filter((ride) => !lineRides().includes(ride)).map(({ id }) => id), ['5-bridge'])
})

test('资料写错会报出来：反方向、没有的站、多停一站、站名对不上、没有依据、少一条线', () => {
  type Raw = { rides: { id: string; from: string; to: string; route: string; service?: string; stations: string[]; title: string; basis: string; source: string; km: number }[] }
  const spoil = (id: string, change: (ride: Raw['rides'][number], raw: Raw) => void): string[] => {
    const raw = structuredClone(RIDES_CONFIG) as Raw, ride = raw.rides.find((own) => own.id === id) ?? assert.fail(id)
    change(ride, raw)
    return rideProblems(raw, withAdded, openRoutes)
  }
  assert.ok(spoil('3', (ride) => { [ride.from, ride.to] = [ride.to, ride.from] }).length > 0, '起讫反了')
  assert.ok(spoil('3', (ride) => { ride.to = '3/nowhere' }).length > 0)
  assert.ok(spoil('3', (ride) => { ride.stations[1] = '曲阳路' }).length > 0)
  assert.ok(spoil('3', (ride) => { ride.route = '4-inner' }).length > 0, '别的线的交路')
  assert.ok(spoil('16', (ride) => { delete ride.service }).length > 0, '不写大站车就要停中间三站')
  assert.ok(spoil('16', (ride) => { ride.to = '16/east-hangtou' }).length > 0, '大站车不停的站不能当终点')
  assert.ok(spoil('5', (ride) => { ride.basis = '' }).length > 0)
  assert.ok(spoil('5', (ride) => { ride.source = '没有这个' }).length > 0)
  assert.ok(spoil('5', (ride) => { ride.km = 1 }).length > 0)
  assert.ok(spoil('5', (_, raw) => { raw.rides.pop() }).length > 0, '少一条线')
  assert.ok(rideProblems({}, network, routes).length > 0)
})

test('标题说的特色逐条从资料核对：高架、进洞、过江、支线、换乘、大站车', (t) => {
  for (const ride of RIDES) {
    const { layers, crossings } = pathOf(ride)
    t.diagnostic(`${ride.id}：${ride.stations.join('→')} ${ride.km} km，${layers.join('/')}${crossings.size ? `，过江 ${[...crossings].join('/')}` : ''}`)
    assert.ok(ride.sights.length > 0, `${ride.id} 没有写特色`)
    for (const sight of ride.sights) assert.ok(CHECKS[sight](ride), `${ride.id} 说有 ${sight}，资料里没有：${layers.join('/')}`)
  }
})

test('每趟都能照默认开法开完：辅助进站、一键开门，只停该停的站，开门侧都有资料', (t) => {
  for (const ride of RIDES) {
    const plan = tripOf(routes, ride), rules = rulesOf(fleetOf(ride.route)), sides = sidesOf(ride.route, plan.stations, ride.service ?? undefined)
    assert.deepEqual(plan, planTrip(routes.route(ride.route), ride.from, ride.to, ride.service ? serviceOf(ride.route, ride.service)?.stops : undefined))
    assert.ok(sides.every((side) => side !== null), `${ride.id} 有站不知道开哪边`)
    const sim = createMetroSim(plan.stopsM, rules, undefined, sides), arrived: number[] = []
    let isDone = false
    for (let i = 0; i < 60_000 && !isDone; i++) {
      const { v, door, stop, needNeutral } = sim.snapshot(), isStill = v === 0
      const wants = !isStill ? 'none' : door.state === 'closed' && stop.alignment === 'ok' ? 'open' : door.state === 'open' && door.boarded === 1 ? 'close' : 'none'
      const handle = !door.locked || needNeutral || (isStill && stop.alignment === 'ok') ? 0 : 1000
      for (const event of sim.step({ handle, emergency: false, creep: false, door: wants, assist: true })) {
        if (event.type === 'arrived') arrived.push(event.stop)
        assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(event.type), `${ride.id} ${event.type}`)
        isDone ||= event.type === 'finished'
      }
    }
    const { timeS } = sim.snapshot()
    assert.ok(isDone, `${ride.id} 没开完`)
    assert.deepEqual(arrived, plan.stations.slice(1).map((_, i) => i + 1), ride.id)
    assert.ok(timeS < 12 * 60, `${ride.id} 要 ${timeS} 秒，太长`)
    t.diagnostic(`${ride.id}：${Math.round(timeS)} 秒`)
  }
})

test('按编号取短程只认登记过的写法', () => {
  assert.equal(rideOf('3')?.to, '3/dabaishu')
  assert.equal(rideOf('pujiang')?.line, 'pujiang')
  for (const wrong of [null, '', '0', '03', '19', ' 3', '3 ', 'MAGLEV', 'PUJIANG', 'network', '__proto__', 'constructor', '<b>3</b>']) assert.equal(rideOf(wrong), null, String(wrong))
})
