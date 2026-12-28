import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { looksFor } from '../../src/app/metro-stations.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import type { TripSetup } from '../../src/app/journal.ts'
import { gatesFor, gatesOf, worldOf } from '../../src/app/metro-events-world.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { stepAuto, switchOn, AUTO_OFF, type AutoPlan } from '../../src/core/metro-auto.ts'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { createMetroSim, type MetroCommand, type MetroEvent } from '../../src/core/metro.ts'
import { AUTO_PLAY, trainsOf } from '../../src/line/metro-cabs.ts'
import { METRO_RULES, planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { GATE_CONFIG, gateCounts, gateOf, gateProblems } from '../../src/line/metro-gates.ts'
import { deskOf, guideOf } from '../../src/ui/metro-guide.ts'
import { gateSentence } from '../../src/ui/power-note.ts'
import { metroPeopleAt, planMetroCrowd, type MetroVisit } from '../../src/world/metro-crowd.ts'
import { gateRows } from '../../src/world/station-gates.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { IN, network, routes } from './metro-platforms.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'
import { styles } from './station-layout.shared.ts'

// 站台门：资料逐站列名，车停准才开，停偏了人不上下、照样能关门开走，自动停车都停得进去。

const NORTH = '1-xinzhuang-to-fujin-road', WEST = '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute'
const LINES = network.lines.map(({ id }) => ({ id, stations: network.stations.filter((own) => own.id.startsWith(`${id}/`)).map((own) => own.id), routes: network.routes.filter((own) => own.line === id) }))
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }

test('资料逐站核对：1 号线地面、高架是半高，2 号线市中心地下站也是半高，3 号线全是半高，10 号线高架站也是高的；没有登记的磁浮不画', () => {
  assert.deepEqual(gateProblems(GATE_CONFIG, LINES), [])
  assert.deepEqual([gateCounts('1'), gateCounts('2')], [{ high: 15, half: 13, none: 0, unknown: 0 }, { high: 12, half: 19, none: 0, unknown: 0 }])
  const kindOf = (station: string) => { const own = gateOf(station); return own && [own.isHigh, own.heightM] }
  assert.deepEqual(['1/xujiahui', '1/xinzhuang', '1/lianhua-road', '2/longyang-road', '2/songhong-road', '2/zhangjiang-hi-tech-park', '2/haitiansan-road', '3/chifeng-road', '10/jilong-road', '6/wuzhou-avenue', 'maglev/longyang-road'].map(kindOf), [[true, 2.5], [false, 1.5], [false, 1.2], [false, 1.5], [false, 1.5], [true, 2.5], [false, 1.5], [false, 1.5], [true, 2.5], [false, 1.2], null])
  assert.match(gateSentence('1'), /15 站是高的，13 站是半高的（公开，二手）/)
  assert.match(gateSentence('maglev'), /没有画/)
  assert.equal(gateCounts('maglev'), null)
  assert.deepEqual(LINES.filter(({ id }) => gateCounts(id) === null), [], '地铁各线都登记了')
  // 嘉定北只有往迪士尼的站台是高的：另写的一条盖过整站，不重复数
  assert.deepEqual(['11-north-jiading-to-disney-resort', '11-disney-resort-to-north-jiading', ''].map((route) => gateOf('11/north-jiading', route)?.isHigh), [true, false, false])
})

test('坏资料早报：漏一座、写两次、没有这座站、等级和高度不对', () => {
  const bad = (change: (rows: Record<string, unknown>[]) => void): string => { const data = structuredClone(GATE_CONFIG) as { lines: Record<string, Record<string, unknown>[]> }; change(data.lines['1'] ?? []); return gateProblems(data, LINES).join() }
  assert.match(bad((rows) => rows.push({ ...rows[0], stations: ['xujiahui'], routes: ['2-nowhere'] })), /交路不对/)
  const stations = (row: Record<string, unknown> | undefined) => row?.stations as string[]
  assert.match(bad((rows) => stations(rows[0]).pop()), /没有写/)
  assert.match(bad((rows) => stations(rows[0]).push('xinzhuang')), /写了两次/)
  assert.match(bad((rows) => stations(rows[0]).push('nowhere')), /没有车站/)
  assert.match(bad((rows) => { Object.assign(rows[1] ?? {}, { heightM: 2.5 }) }), /高度不对/)
  assert.match(bad((rows) => { Object.assign(rows[1] ?? {}, { level: 'unknown' }) }), /等级不对/)
  assert.match(bad((rows) => { Object.assign(rows[1] ?? {}, { source: 'nobody' }) }), /没有写全/)
})

// ---- 仿真 ----

/** 停在离第二站 offM 的地方，门关着 */
function stoppedAt(offM: number, gateM: number | null) {
  const from = createMetroSim([0, 1000, 2000], METRO_RULES).save()
  return createMetroSim([0, 1000, 2000], METRO_RULES, { ...from, x: 1000 + offM, stop: 1, door: 'closed' }, undefined, { gateM: () => gateM })
}
test('停偏了门照样开、开好就能关，车能开走；停准的仍要等人上下完；没有站台门的站结果逐位不变', () => {
  const ride = (offM: number, gateM: number | null) => {
    const sim = stoppedAt(offM, gateM), events: MetroEvent[] = [], step = (own: Partial<MetroCommand>, count = 1) => { for (let i = 0; i < count; i++) events.push(...sim.step({ ...IDLE, ...own })) }
    step({ door: 'open' }); step({}, 130); step({ door: 'close' }); step({}, 160); step({ handle: 1000 }, 100)
    return { sim, types: events.map((event) => (event.type === 'doorRefused' ? event.reason : event.type)) }
  }
  assert.deepEqual(ride(1.2, 0.3).types, ['doorOpened', 'doorClosed', 'departed'])
  assert.ok(ride(1.2, 0.3).sim.snapshot().v > 0)
  assert.deepEqual(ride(0.2, 0.3).types, ['doorOpened', 'boarding'])
  assert.equal(ride(1.2, null).sim.hash(), ride(1.2, 5).sim.hash())
  const last = createMetroSim([0, 1000], METRO_RULES, { ...stoppedAt(1.2, 0.3).save() }, undefined, { gateM: () => 0.3 })
  let hasFinished = false
  for (let i = 0; i < 3000; i++) hasFinished ||= last.step({ ...IDLE, door: i === 0 ? 'open' : 'none' }).some(({ type }) => type === 'finished')
  assert.ok(hasFinished, '终点站停偏了也要能收尾')
})

test('没对准时说清怎么办：先慢速对准，对准以后才说开门；硬开了也说能关门走', () => {
  const doors = { side: 'left', chooses: false, gateM: 0.3 } as const, say = (offM: number, own = doors) => { const now = stoppedAt(offM, 0.3).snapshot(); return { line: guideOf(now, 0, '甲', null, METRO_RULES, null, own)[1], ...deskOf(now, 0, true, METRO_RULES, own) } }
  const short = say(-0.8), over = say(1.4), ok = say(0.2)
  assert.match(short.line, /离站台门还差 0\.8 m。按住 F/)
  assert.match(over.line, /超过站台门 1\.4 m。按住 F/)
  assert.ok(short.ready.includes('creep') && !short.lamps.aligned)
  assert.match(ok.line, /停准了/)
  assert.ok(ok.lamps.aligned && !ok.ready.includes('creep'))
  const sim = stoppedAt(1.4, 0.3)
  sim.step({ ...IDLE, door: 'open' })
  for (let i = 0; i < 200; i++) sim.step(IDLE)
  assert.match(guideOf(sim.snapshot(), 0, '甲', null, METRO_RULES, null, doors)[1], /乘客上不来。按 R 关门/)
  const crept = stoppedAt(1.4, 0.3)
  for (let i = 0; i < 1500; i++) crept.step({ ...IDLE, creep: true })
  assert.ok(Math.abs(crept.snapshot().stop.distanceM) <= 0.05)
})

test('辅助进站停下来都在 0.3 米以内：1、2 号线的每一种车、每一站，推到哪里、快慢都一样', (t) => {
  let worstM = 0
  for (const id of [NORTH, WEST]) for (const { fleet } of trainsOf(id)) for (const handle of [1000, 600, 300]) {
    const { stopsM } = planTrip(routes.route(id)), sim = createMetroSim(stopsM, rulesOf(fleet))
    for (let i = 0; i < 600_000 && !sim.snapshot().finished; i++) {
      const { v, door, stop, assisting, needNeutral } = sim.snapshot(), isThere = v === 0 && door.state === 'closed' && Math.abs(stop.distanceM) < 3
      // 一直推着，辅助进站自己收；停下以后回零、开门、关门
      for (const event of sim.step({ ...IDLE, assist: true, handle: needNeutral || isThere || door.state !== 'closed' ? 0 : handle, door: isThere ? 'open' : door.boarded === 1 && !assisting ? 'close' : 'none' })) if (event.type === 'arrived') {
        worstM = Math.max(worstM, Math.abs(event.errorM))
        assert.ok(Math.abs(event.errorM) <= 0.3, `${id} ${fleet.id} 第 ${event.stop} 站差 ${event.errorM}`)
      }
    }
    assert.ok(sim.snapshot().finished, `${id} ${fleet.id} ${handle} 没有开完`)
  }
  t.diagnostic(`最多差 ${worstM.toFixed(3)} m`)
})

test('照平时的方式开：差一点也自己挪到 0.3 米以内才开门', () => {
  for (const level of ['GoA2', 'GoA4'] as const) for (const offM of [-2.5, -0.9, 0.6, 2.5]) {
    const sim = stoppedAt(offM, 0.3), plan: AutoPlan = { level, rules: METRO_RULES, play: AUTO_PLAY, stops: 3, gatesM: [0.3, 0.3, 0.3] }
    let state = switchOn(AUTO_OFF, sim.snapshot(), 0), openedAt = Infinity
    for (let i = 0; i < 3000 && openedAt === Infinity; i++) { const next = stepAuto(state, sim.snapshot(), sim.save().drive, i % 50 === 0, plan); state = next.state; if (sim.step(next.command).some(({ type }) => type === 'doorOpened')) openedAt = Math.abs(sim.snapshot().stop.distanceM) }
    assert.ok(openedAt <= 0.3, `${level} ${offM}：${openedAt}`)
  }
  assert.deepEqual(gatesOf(['1/xujiahui', 'maglev/longyang-road']), [0.3, null])
})

// ---- 回放 ----

type Marked = Pick<TripSetup, 'gatesM'>
const STATIONS = ['1/xujiahui', '1/hengshan-road', '1/changshu-road'], quiet = () => undefined
const LIMITS = [{ fromM: 0, toM: 5000, kmh: 60 }], planAt = (stopM: number) => ({ stations: STATIONS, stopsM: [200, stopM, 2500], passes: [] }), watchOf = (plan: ReturnType<typeof planAt>) => createLimitWatch({ mode: 'limits', plan, limits: LIMITS, lengthM: 140, rules: METRO_RULES })
/** 关门、牵引、制动停下，开门，才上了一会儿客就按关门，再牵引。照 gates 的规则走 */
function rideWith(stopM: number, gates: Marked, lastMs = 90_000) {
  const plan = planAt(stopM), tape = createMetroTape(), run = createMetroRun({ plan, rules: METRO_RULES, watch: watchOf(plan), tape, ...worldOf(undefined, undefined, gates), assist: false, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  const keys = [['close', 0, 200], ['traction', 6000, 14_000], ['brake', 16_000, 60_000], ['openLeft', 62_000, 62_200], ['close', 66_000, 66_200], ['traction', 72_000, 80_000]] as const
  for (let ms = 0; ms < lastMs; ms += 20) {
    for (const [action, fromMs, toMs] of keys) { if (ms === fromMs) run.press(action, action, ms); if (ms === toMs) run.release(action, action, ms) }
    run.frame(ms)
  }
  return { now: run.now, tape: { text: tape.write(), hash: run.hash() }, film: (own: Marked) => filmTrip({ plan, rules: METRO_RULES, sides: STATIONS.map(() => null), watch: watchOf(plan), ...worldOf(undefined, undefined, own), tape: { text: tape.write(), hash: run.hash() } }) }
}
/** 照这样开，车停在哪里；把第二站放在它前面 1.2 米，就是停偏了 */
const offStopM = (): number => rideWith(2000, {}, 61_000).now.x + 1.2

test('旧记录没有站台门的记号：照旧规则放，走回同一处；画面上也不多出站台门', () => {
  const old = rideWith(offStopM(), {}), marked = gatesFor(STATIONS)
  assert.equal(old.now.door.state, 'open', '旧规则：上客没完关不了门')
  assert.deepEqual(old.film({})?.run.now, old.now)
  assert.equal(old.film(marked), null, '拿新规则放就走不到同一处，所以要分开')
  const { info } = routes.route(NORTH), gateIn = (hasGates: boolean) => looksFor(info, undefined, styles, undefined, hasGates).lookOf('1/xujiahui').gate
  assert.deepEqual([gateIn(false), gateIn(true)?.isHigh], [undefined, true])
})
test('新记录带着站台门的记号：照新规则放，走回同一处；记号存得下、读得回，没有站台门的线不记', () => {
  const marked = gatesFor(STATIONS), own = rideWith(offStopM(), marked)
  assert.deepEqual(marked, { gatesM: [0.3, 0.3, 0.3] })
  assert.ok(own.now.door.state === 'closed' && own.now.stop.index === 2, '新规则：停偏了没有人上，随时能关门开走')
  assert.deepEqual(own.film(marked)?.run.now, own.now)
  assert.equal(own.film({}), null)
  assert.deepEqual(gatesFor(['maglev/longyang-road']), {})
  const kept = new Map<string, string>(), store = createJournalStore(() => ({ get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) }, removeItem: (key) => { kept.delete(key) } }))
  const plain: TripSetup = { route: NORTH, service: null, from: '1/xujiahui', to: '1/changshu-road', train: 'x', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } }
  for (const setup of [{ ...plain, gatesM: [0.3, null] }, plain]) {
    assert.ok(store.saveDuty({ setup, startS: 28800, departS: 28830, legs: [], tape: { key: 'k', text: '', hash: 'start' }, pilot: null, where: { line: '1', from: 'a', to: 'b', station: 'b', isAt: false, lateS: 0 } }))
    assert.deepEqual(store.loadDuty()?.setup, setup)
  }
})

// ---- 画面 ----

function sceneOf(id: string, station: string) {
  const path = styledPath(id), { m, index } = routes.route(id).stop(station), shape = shapeOf(fleetOf(id)), { doors } = layoutTrain(shape), hall = hallOf(path, index, m), exterior = exteriorAt(path, id), side = path.looks?.[index]?.side ?? null
  const leaves = exterior.group.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'gates')
  const show = (frontM: number, doorProgress: number) => {
    exterior.update({ frontM, origin: path.frame.at(m), doorProgress, doorSide: side, timeS: 0, visits: [], ...IN })
    const matrix = new Matrix4(), at = new Vector3()
    return Array.from({ length: leaves?.count ?? 0 }, (_, i) => { leaves?.getMatrixAt(i, matrix); at.setFromMatrixPosition(matrix); return at.clone() })
  }
  return { path, m, hall, doors, exterior, show, side, halfM: shape.widthM / 2 }
}
test('门立在停准时的车门前面；停准才跟着车门开，停偏 2 米不动，对面那一排一直关着', () => {
  for (const [id, station] of [[NORTH, '1/xujiahui'], [NORTH, '1/lianhua-road'], [WEST, '2/lujiazui']] as const) {
    const { path, m, hall, doors, exterior, show } = sceneOf(id, station), [own, far] = gateRows(path, hall, doors), shut = show(m, 0), open = show(m, 1), off = show(m - 2, 1)
    assert.ok(own && far, station)
    assert.deepEqual(own.centresM, doors.map((back) => m - back).filter((at) => at > hall.fromM + 1).sort((a, b) => a - b))
    assert.equal(shut.length, 2 * (own.centresM.length + far.centresM.length))
    const count = own.centresM.length * 2
    shut.forEach((at, i) => { const by = at.distanceTo(open[i] ?? at); if (i < count) assert.ok(Math.abs(by - 1) < 0.02, `${station} 门扇滑了 ${by}`); else assert.equal(by, 0) })
    off.forEach((at, i) => assert.ok(at.distanceTo(shut[i] ?? at) < 1e-3, `${station} 停偏了还开`))
    exterior.dispose()
  }
})

test('浦江线车门宽 1.98 米：站台门跟着放宽，对着新门位，上下的人从门洞里走', () => {
  const { path, m, hall, doors, exterior, show, side, halfM } = sceneOf('pujiang-shendu-highway-to-huizhen-road', 'pujiang/puhang-road'), [own] = gateRows(path, hall, doors), shut = show(m, 0), open = show(m, 1)
  assert.ok(own && own.centresM.length === 8)
  assert.deepEqual(own.centresM, doors.map((back) => m - back).sort((a, b) => a - b))
  const slid = shut.slice(0, 16).map((at, i) => at.distanceTo(open[i] ?? at))
  assert.ok(slid.every((by) => Math.abs(by - (1.98 / 2 + 0.3)) < 0.02), slid.join())
  const crowd = planMetroCrowd({ hall, doors, halfM, isTerminus: false }), nearM = hall.sides[0]?.nearM ?? 0
  let through = 0
  for (let nowS = 100; nowS < 130; nowS += 0.1) for (const { m: at, lateral } of metroPeopleAt(crowd, { frontM: hall.stopM, side, alignS: 100, openS: 102.5, closeS: 125 }, nowS)) if (Math.abs(lateral) < nearM + 0.4 && Math.abs(lateral) > halfM) { through++; assert.ok(Math.min(...doors.map((back) => Math.abs(hall.stopM - back - at))) < 0.99) }
  assert.ok(through > 10, `${through}`)
  exterior.dispose()
})

test('有对面站台的站，对面也有一整排门：两条线每座站都是', () => {
  for (const id of [NORTH, WEST]) {
    const path = styledPath(id), { doors } = layoutTrain(shapeOf(fleetOf(id)))
    routes.route(id).info.stops.forEach(({ station, m }, index) => {
      const hall = hallOf(path, index, m), rows = gateRows(path, hall, doors), facing = hall.sides.filter(({ isIsland }) => isIsland).length + (hall.across ? 1 : 0)
      assert.equal(rows.length, hall.isNarrow ? 0 : hall.sides.length + facing, station)
      for (const { centresM } of rows) assert.ok(centresM.length > doors.length * 0.8, `${station} 一排只有 ${centresM.length} 个门`)
    })
  }
})

test('上下车的人都从站台门洞里走；停偏了一个也不上下，排队的人不挪；没有站台门的站照旧跟着车门挪', () => {
  for (const [id, station] of [[NORTH, '1/xujiahui'], [NORTH, '1/lianhua-road'], [WEST, '2/lujiazui']] as const) {
    const { hall, doors, halfM, side, exterior } = sceneOf(id, station), crowd = planMetroCrowd({ hall, doors, halfM, isTerminus: false }), nearM = hall.sides[0]?.nearM ?? 0
    const visit = (offM: number): MetroVisit => ({ frontM: hall.stopM + offM, side, alignS: 100, openS: 102.5, closeS: 125 })
    for (const offM of [-0.3, 0, 0.3]) {
      let through = 0
      for (let nowS = 100; nowS < 130; nowS += 0.1) for (const { m, lateral } of metroPeopleAt(crowd, visit(offM), nowS)) if (Math.abs(lateral) < nearM + 0.4 && Math.abs(lateral) > halfM) { through++; assert.ok(Math.min(...doors.map((back) => Math.abs(hall.stopM - back - m))) < 0.75, `${station} 有人穿过站台门的框`) }
      assert.ok(through > 20, `${station} 没有人上下`)
    }
    const still = JSON.stringify(metroPeopleAt(crowd, null, 0))
    for (let nowS = 100; nowS < 130; nowS += 1) assert.equal(JSON.stringify(metroPeopleAt(crowd, visit(1.2), nowS)), still)
    exterior.dispose()
  }
})
