import assert from 'node:assert/strict'
import { test } from 'node:test'
import { soundOf, STEEL_TRAIN } from '../../src/audio/params.ts'
import { createCaller, createCalls, type CallTrip } from '../../src/app/metro-calls.ts'
import { createRideSound } from '../../src/app/metro-sound.ts'
import { createMetroSim, type MetroState } from '../../src/core/metro.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf, type ServiceId } from '../../src/line/metro-fleet.ts'
import { trainSoundOf } from '../../src/line/metro-sound.ts'
import { soundProblems } from '../../src/line/metro-sound-check.ts'
import { SOUND_CONFIG } from '../../src/line/metro-sound.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import raw from '../../data/shanghai/network.json'

// 全网的声音和报站：19 条线 44 个方向都按各自的车、线路高低、停站和开门侧来。

const network = raw as unknown as ShanghaiNetwork, routes = createShanghaiRoutes(network)
const own = new Set(network.lines.map(({ id }) => id)), all = network.routes.filter(({ line }) => own.has(line))
const nameOf = (id: string): string => network.stations.find((station) => station.id === id)?.name.zh ?? assert.fail(id)
const lineOf = (id: string): string => network.lines.find((line) => line.id === id)?.name.zh ?? assert.fail(id)
function tripOf(id: string, { service: called, from, to }: { readonly service?: ServiceId; readonly from?: string; readonly to?: string } = {}) {
  const route = routes.route(id), service = called ? serviceOf(id, called) : serviceOf(id, 'all'), plan = planTrip(route, from, to, service?.stops), sides = sidesOf(id, plan.stations, service?.id)
  const trip: CallTrip = { plan, sides, lineName: lineOf(route.info.line), loop: route.info.loop, terminal: nameOf(route.info.stops.at(-1)?.station ?? ''), serviceName: service && service.id !== 'all' ? service.name : null, nameOf, transfersAt: () => [] }
  return { route, plan, sides, trip }
}

test('声音资料：每个数都有等级和来源；44 个方向都配得上车', () => {
  assert.deepEqual(soundProblems(SOUND_CONFIG), [])
  assert.equal(all.length, 44)
  for (const { id } of all) {
    const fleet = fleetOf(id), sound = trainSoundOf(fleet)
    assert.deepEqual([sound.cars, sound.isTyred], [fleet.cars, fleet.type === 'APM'], id)
    assert.ok(sound.motorHzPerMs > 1 && sound.inverterHz > 300 && Math.abs(sound.carLengthM - fleet.lengthM / fleet.cars) < 1)
  }
  const broken = structuredClone(SOUND_CONFIG) as { classes: Record<string, Record<string, { level: string }>> }
  const fact = broken.classes.A?.gearRatio
  assert.ok(fact)
  fact.level = 'measured'
  assert.ok(soundProblems(broken).length > 0, '没有实测，不能写实测')
})

/** 从仿真里拿某一刻，再改几样 */
function rideAt(id: string, m: number, changes: Partial<MetroState> = {}) {
  const { route, plan, sides } = tripOf(id), rules = rulesOf(fleetOf(id)), sim = createMetroSim(plan.stopsM, rules, undefined, sides), state = { ...sim.save(), x: m, door: 'closed' as const, opened: null, stop: 1, ...changes }
  const now = createMetroSim(plan.stopsM, rules, state, sides).snapshot(), sound = createRideSound({ route, fleet: fleetOf(id), rules })
  return sound.momentOf(now, state.drive, 0)
}

test('44 个方向：起步、惰行、制动都有对得上的声音，惰行有滚动声', () => {
  for (const { id } of all) {
    const { plan } = tripOf(id), rules = rulesOf(fleetOf(id)), m = ((plan.stopsM[0] ?? 0) + (plan.stopsM[1] ?? 0)) / 2, train = trainSoundOf(fleetOf(id))
    const pull = rideAt(id, m, { v: 10, drive: rules.startAccelMs2 }), coast = rideAt(id, m, { v: 10 }), brake = rideAt(id, m, { v: 10, drive: -rules.serviceBrakeMs2 }), slow = rideAt(id, m, { v: 1, drive: -0.6 })
    assert.ok(pull.tractionRatio > 0.7 && pull.tractionRatio <= 1 && pull.brakeRatio === 0, id)
    assert.deepEqual([coast.tractionRatio, coast.brakeRatio, brake.tractionRatio, brake.brakeRatio, brake.electricShare], [0, 0, 0, 1, 1], id)
    assert.ok(slow.electricShare < 0.2, '快停下时换成空气制动')
    assert.ok(soundOf(coast, train).rollLevel > 0.05 && soundOf(coast, train).motorLevel === 0, `${id} 惰行没有滚动声`)
    assert.ok([pull, coast, brake, slow].every(({ cover, room, viaduct }) => [cover, room, viaduct].every((share) => share >= 0 && share <= 1)))
  }
})

test('紧急制动全靠空气，报紧急；该刹没刹报一声，辅助进站已经在刹就不报', () => {
  const id = all[0]?.id ?? '', { plan } = tripOf(id), stopM = plan.stopsM[1] ?? 0
  const urgent = rideAt(id, stopM - 300, { v: 15, drive: -1.3, emergency: true })
  assert.deepEqual([urgent.alarm, urgent.brakeRatio, urgent.electricShare], ['emergency', 1, 0])
  assert.equal(rideAt(id, stopM - 100, { v: 15 }).alarm, 'overspeed')
  assert.equal(rideAt(id, stopM - 100, { v: 15, assisting: true, drive: -0.2 }).alarm, null)
  assert.equal(rideAt(id, stopM - 900, { v: 15 }).alarm, null)
})

test('进出洞、进站、上桥都跟着里程连续变化，1 m 里不跳', () => {
  for (const id of ['1', '3', '11', '16', 'pujiang'].flatMap((line) => all.filter((route) => route.line === line).slice(0, 1).map((route) => route.id))) {
    const { route } = tripOf(id), covers = new Set<number>(), sound = createRideSound({ route, fleet: fleetOf(id), rules: rulesOf(fleetOf(id)) })
    let last: ReturnType<typeof sound.placeAt> | null = null
    for (let m = 0; m < Math.min(route.lengthM, 30_000); m += 1) {
      const place = sound.placeAt(m)
      if (last) for (const key of ['cover', 'room', 'viaduct'] as const) assert.ok(Math.abs(place[key] - last[key]) < 0.06, `${id} ${m} ${key}`)
      last = place
      covers.add(Math.round(place.cover))
    }
    const kinds = new Set(route.structures.filter(({ fromM }) => fromM < 30_000).map(({ structure }) => structure === 'underground'))
    assert.equal(covers.size, kinds.size, `${id} 的地下和露天`)
  }
})

test('洞口以画面为准：坡道埋到 5 m 才算进洞，声音跟着挪过去', () => {
  const own = all.map(({ id }) => tripOf(id)).find(({ route }) => route.structures.some(({ structure, fromM }, i) => structure === 'underground' && i > 0 && fromM > 1000)) ?? assert.fail()
  const { route, plan } = own, i = route.structures.findIndex(({ structure }, at) => structure === 'underground' && at > 0), edgeM = route.structures[i]?.fromM ?? NaN, options = { route, fleet: fleetOf(route.id), rules: rulesOf(fleetOf(route.id)) }
  // 分界处刚好与路面平，往里每 30 m 深 1 m，所以洞口在 150 m 以后
  const sound = createRideSound({ ...options, depthAt: (m) => (m - edgeM) / 30 }), plain = createRideSound(options)
  assert.ok(Math.abs(plain.placeAt(edgeM).cover - 0.5) < 0.05)
  assert.equal(sound.placeAt(edgeM + 100).cover, 0)
  assert.ok(Math.abs(sound.placeAt(edgeM + 150).cover - 0.5) < 0.1)
  assert.equal(sound.placeAt(edgeM + 200).cover, 1)
})

test('曲率照线路走向算：急弯处大，直线段接近 0，环线过接头不出怪值', () => {
  const loop = all.find((route) => route.loop) ?? assert.fail(), { route } = tripOf(loop.id), sound = createRideSound({ route, fleet: fleetOf(loop.id), rules: rulesOf(fleetOf(loop.id)) })
  const near = [-60, -20, 0, 20, 60].map((d) => sound.placeAt(route.lengthM + d).curvature)
  assert.ok(near.every((value) => Math.abs(value) < 1 / 120), near.join())
  const list = Array.from({ length: Math.floor(route.lengthM / 20) }, (_, i) => Math.abs(sound.placeAt(i * 20).curvature))
  assert.ok(Math.max(...list) > 1 / 700 && list.filter((value) => value < 1 / 2000).length > list.length / 4)
})

// ---- 报站 ----

test('44 个方向逐站：下一站是停站表里的下一站，开门侧和资料一致，不知道的不提哪一侧', () => {
  let unknown = 0
  for (const { id } of all) {
    const { trip, plan, sides } = tripOf(id), calls = createCalls(trip)
    assert.ok(calls.begin().includes(trip.lineName), id)
    for (let stop = 0; stop + 1 < plan.stations.length; stop++) {
      const says = calls.next(stop + 1), side = sides[stop + 1] ?? null
      assert.ok(says.startsWith(`下一站${nameOf(plan.stations[stop + 1] ?? '')}`), says)
      const heard = [/左侧/.test(says), /右侧/.test(says), /两侧/.test(says)]
      assert.deepEqual(heard, [side === 'left', side === 'right', side === 'both'], `${id} ${says}`)
      if (side === null) { unknown++; assert.doesNotMatch(says, /[左右两]侧/) }
    }
    assert.match(calls.arrived(plan.stations.length - 1), /终点/)
  }
  assert.ok(unknown > 0, '资料里本来就有不知道的，要真的走到')
})

test('方向、支线、内外圈都说清楚；只开一段时另说开到哪里', () => {
  const says = all.map(({ id }) => createCalls(tripOf(id).trip).begin())
  const loops = all.filter(({ loop }) => loop).map(({ id }) => createCalls(tripOf(id).trip).begin())
  assert.ok(loops.some((words) => words.includes('内圈')) && loops.some((words) => words.includes('外圈')))
  for (const line of ['5', '10', '11']) assert.ok(new Set(all.filter((route) => route.line === line).map(({ id }) => createCalls(tripOf(id).trip).begin())).size >= 3, `${line} 号线的支线分不开`)
  assert.equal(new Set(says).size, 44, '每个方向说得都不一样')
  const [first] = all.filter(({ line }) => line === '3'), to = first?.stops[4]?.station
  assert.ok(first && to)
  assert.match(createCalls(tripOf(first.id, { to }).trip).begin(), new RegExp(`往${nameOf(first.stops.at(-1)?.station ?? '')}.*开到${nameOf(to)}`))
})

test('16 号线：大站车、直达车说出班次，途中不停的站要提醒，不会报成下一站', () => {
  const [route] = all.filter(({ line }) => line === '16')
  assert.ok(route)
  for (const service of ['express', 'direct'] as const) {
    const { trip, plan } = tripOf(route.id, { service }), calls = createCalls(trip)
    assert.ok(trip.serviceName && calls.begin().includes(trip.serviceName))
    const says = plan.stations.slice(1).map((_, i) => calls.next(i + 1)), passed = plan.passes.map(({ station }) => nameOf(station))
    assert.ok(says.some((words) => words.includes('不停')))
    for (const name of passed) assert.ok(!says.some((words) => words.startsWith(`下一站${name}，`)), name)
  }
  assert.ok(!createCalls(tripOf(route.id).trip).next(1).includes('不停'))
})

test('能换的线写在下一站后面，只说附近可换；环线绕完一圈说回到起点', () => {
  const [route] = all.filter(({ line }) => line === '1'), base = tripOf(route?.id ?? '')
  assert.match(createCalls({ ...base.trip, transfersAt: () => ['2 号线', '8 号线'] }).next(3), /附近可换2 号线、8 号线/)
  const loop = all.find((own) => own.loop) ?? assert.fail(), { trip, plan } = tripOf(loop.id)
  assert.match(createCalls(trip).arrived(plan.stations.length - 1), /一圈/)
})

test('什么时候报：同一站只报一次，时间到了收字幕，暂停不收，重开后可以再报', () => {
  const { trip, plan } = tripOf(all[0]?.id ?? ''), shown: (string | null)[] = [], said: string[] = []
  let tick = 0
  const caller = createCaller({ trip, now: () => tick, show: (words) => shown.push(words), say: (words) => said.push(words) }), first = nameOf(plan.stations[1] ?? '')
  caller.begin()
  assert.deepEqual([shown, said.length], [said, 1], '字幕和语音是同一句')
  caller.departed(1)
  caller.departed(1) // 站间停了再开
  assert.equal(said.length, 2)
  assert.ok(said[1]?.includes(`下一站${first}`))
  for (let i = 0; i < 100; i++) caller.update() // 暂停时步数不走
  assert.equal(shown.at(-1), said[1])
  tick = 2000
  caller.update()
  caller.update()
  assert.deepEqual([shown.at(-1), shown.length], [null, 3])
  caller.opened(1)
  assert.ok(said.at(-1)?.includes(`${first}到了`))
  caller.clear()
  caller.departed(1)
  assert.equal(said.at(-1), said[1], '重开后要能再报')
  caller.departed(plan.stations.length)
  assert.equal(said.length, 4, '终点之后没有下一站')
})

test('每种车听起来不同：胶轮、6 节、8 节', () => {
  const sounds = [...new Set(all.map(({ id }) => JSON.stringify(trainSoundOf(fleetOf(id)))))]
  assert.ok(sounds.length >= 4, sounds.join('\n'))
  assert.equal(trainSoundOf(fleetOf(all.find(({ line }) => line === '1')?.id ?? '')).motorHzPerMs.toFixed(6), STEEL_TRAIN.motorHzPerMs.toFixed(6))
})
