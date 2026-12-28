import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { InstancedMesh } from 'three'
import { gatesFor, worldOf } from '../../src/app/metro-events-world.ts'
import { looksFor, withBareGates } from '../../src/app/metro-stations.ts'
import { createMetroSim, type MetroCommand } from '../../src/core/metro.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareRows, GAP_CONFIG, isBare, isUngated, rowIdOf, type GateGaps } from '../../src/line/gate-gaps.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { gateOf } from '../../src/line/metro-gates.ts'
import { doorLine } from '../../src/ui/metro-doors.ts'
import { bareSentence } from '../../src/ui/power-note.ts'
import { createRoutePath } from '../../src/world/exterior.ts'
import { metroPeopleAt, planMetroCrowd } from '../../src/world/metro-crowd.ts'
import { drawnRows, gateRows } from '../../src/world/station-gates.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { GAPS_URL, gapsOf, gapsText, measureGaps } from '../../tools/gate-gaps.ts'
import { berthAt, heights, IN, network, routes } from './metro-platforms.shared.ts'
import { exteriorAt } from './station-halls.shared.ts'
import { styles } from './station-layout.shared.ts'

// 会伸进车体的站台门先不画，那几站按没有站台门的规则走。

const listed = (GAP_CONFIG as { readonly routes: GateGaps }).routes
/** 真的名单会随站台重算变短、变空，看画面和规则的几条另给一份：1 号线往莘庄，徐家汇左边的门先不画 */
const SOUTH = '1-fujin-road-to-xinzhuang', BARE = '1/xujiahui', WHOLE = '1/lianhua-road', LIST: GateGaps = { [SOUTH]: { [BARE]: { left: -0.5 } } }
const raw = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
/** 别的资料都是上海的，只换名单 */
const withList = (routes: GateGaps): void => resetCity({ id: 'test', files: { 'metro-doors': raw('metro-doors'), 'metro-gates': raw('metro-gates'), 'metro-fleets': raw('metro-fleets'), 'gate-gaps': { routes } } })
/** 和开车时走同一条路，名单也照用 */
function drivenPath(id: string, list?: GateGaps) {
  const route = routes.route(id), plain = looksFor(route.info, undefined, styles), known = new Map(route.info.stops.map(({ station }) => [station, plain.lookOf(station)] as const))
  if (list) withList(list)
  const chosen = withBareGates(id, { ...plain, lookOf: (station) => known.get(station) ?? assert.fail(station) }), looks = new Map([...known.keys()].map((station) => [station, chosen.lookOf(station)] as const))
  resetCity()
  return createRoutePath(route, heights.along(id), berthAt(id), designStops(route, routes.route(route.info.opposite), heights.along(id), { ...plain, lookOf: (station) => looks.get(station) ?? assert.fail(station) }))
}
afterEach(() => resetCity())

test('全网画出来的门，离停稳和进出站的车体都不小于 0；名单和重算的一样', async (t) => {
  const all = await measureGaps(), drawn = all.filter(({ route, station, row }) => !bareRows(route, station).includes(row))
  for (const { route, station, row, gapM } of drawn) assert.ok(gapM >= 0, `${route} ${station} ${row} 伸进车体 ${-gapM} m`)
  assert.equal(readFileSync(GAPS_URL, 'utf8'), gapsText(gapsOf(all)))
  // 每条交路每座有站台门的站，自己这一侧都量到了，没有漏
  const seen = new Set(all.filter(({ row, gapM }) => !row.startsWith('far') && Number.isFinite(gapM)).map(({ route, station }) => `${route} ${station}`))
  for (const { id, stops } of network.routes) for (const { station } of stops) if (gateOf(station, id)) assert.ok(seen.has(`${id} ${station}`), `${id} ${station} 没有量`)
  // 市域机场线后加，也照页面上的线网量
  assert.equal([...seen].filter((own) => own.startsWith('airport-')).length, 14)
  t.diagnostic(`${all.length} 排，画 ${drawn.length} 排，离车体最近 ${Math.min(...drawn.map(({ gapM }) => gapM)).toFixed(3)} m`)
})

test('同一排门在两个方向里要么都画，要么都不画', () => {
  for (const [route, own] of Object.entries(listed)) for (const [station, rows] of Object.entries(own)) for (const row of ['left', 'right'] as const) {
    if (rows[row] === undefined) continue
    const { opposite } = routes.route(route).info, path = drivenPath(opposite), index = path.looks?.findIndex((_, i) => routes.route(opposite).info.stops[i]?.station === station) ?? -1
    if (index < 0) continue
    const hall = hallOf(path, index, path.stopsM[index] ?? 0), { doors } = layoutTrain(shapeOf(fleetOf(opposite)))
    for (const seen of drawnRows(path, hall, doors)) if (!seen.isOwn) assert.notEqual(rowIdOf({ side: seen.into < 0 ? 1 : -1, isOwn: true }), row, `${opposite} 在 ${station} 还看得到对面那一排`)
  }
})

test('名单上的一排不画，别的照画；别处一个不少', () => {
  const path = drivenPath(SOUTH, LIST), { doors } = layoutTrain(shapeOf(fleetOf(SOUTH)))
  const rowsAt = (station: string) => { const { m, index } = routes.route(SOUTH).stop(station), hall = hallOf(path, index, m); return { all: gateRows(path, hall, doors).map(rowIdOf), drawn: drawnRows(path, hall, doors).map(rowIdOf), hall, m } }
  assert.ok(rowsAt(BARE).all.includes('left') && !rowsAt(BARE).drawn.includes('left'))
  assert.deepEqual(rowsAt(WHOLE).drawn, rowsAt(WHOLE).all)
  const exterior = exteriorAt(path, SOUTH), leaves = exterior.group.children.find((child): child is InstancedMesh => child.name === 'gates')
  for (const station of [BARE, WHOLE]) {
    const { hall, m } = rowsAt(station), wanted = drawnRows(path, hall, doors).reduce((sum, { centresM }) => sum + 2 * centresM.length, 0)
    exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress: 1, doorSide: 'left', timeS: 0, visits: [], ...IN })
    assert.equal(leaves?.visible ? leaves.count : 0, wanted, station)
  }
  exterior.dispose()
})

test('没画门的一侧，上下车的人跟着车门走；画着门的一侧照旧从门洞里走', () => {
  const path = drivenPath(SOUTH, LIST), shape = shapeOf(fleetOf(SOUTH)), { doors } = layoutTrain(shape), countAt = (station: string) => {
    const { m, index } = routes.route(SOUTH).stop(station), hall = hallOf(path, index, m), side = doorOf(SOUTH, station).side, crowd = planMetroCrowd({ hall, doors, halfM: shape.widthM / 2, isTerminus: false }), still = JSON.stringify(metroPeopleAt(crowd, null, 0))
    return JSON.stringify(metroPeopleAt(crowd, { frontM: m + 1.2, side, alignS: 100, openS: 102.5, closeS: 125 }, 110)) !== still
  }
  assert.deepEqual([countAt(BARE), countAt(WHOLE)], [true, false])
})

test('规则：没画门的站停偏 1.2 米照样上下客，画着门的站不行；没给交路的和旧记录里存着的不变', () => {
  withList(LIST)
  assert.equal(doorOf(SOUTH, BARE).side, 'left')
  const { gatesM } = gatesFor([WHOLE, BARE, WHOLE], { route: SOUTH })
  assert.deepEqual(gatesM, [0.3, null, 0.3])
  assert.deepEqual(gatesFor([WHOLE, BARE]), { gatesM: [0.3, 0.3] })
  const idle: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
  const ride = (stop: number) => {
    const stopsM = [0, 1000, 2000], from = createMetroSim(stopsM, METRO_RULES).save(), sim = createMetroSim(stopsM, METRO_RULES, { ...from, x: 1001.2, stop: 1, door: 'closed' }, undefined, worldOf(undefined, undefined, { gatesM: [0.3, gatesM?.[stop] ?? null, 0.3] }).world)
    const press = (own: Partial<MetroCommand>, count: number) => Array.from({ length: count }, (_, i) => sim.step(i === 0 ? { ...idle, ...own } : idle)).flat()
    press({ door: 'open' }, 131)
    // 上客没完不让关门；站台门没开、没有人上的，随时能关
    return press({ door: 'close' }, 2).map((event) => (event.type === 'doorRefused' ? event.reason : event.type))
  }
  assert.ok(ride(1).includes('boarding'), '没画门：照常上客')
  assert.ok(!ride(0).includes('boarding'), '画着门：没对准不上客')
})

test('页面写明这一侧的门还没画；没有这种站的不写', () => {
  withList(LIST)
  const fact = doorOf(SOUTH, BARE)
  assert.match(doorLine(fact, true, isBare(SOUTH, BARE, fact.side)), /这一侧的门还没画/)
  assert.doesNotMatch(doorLine(doorOf(SOUTH, WHOLE), true, isBare(SOUTH, WHOLE, doorOf(SOUTH, WHOLE).side)), /还没画/)
  assert.match(bareSentence(SOUTH, [WHOLE, BARE]), /1 站，这一侧的门还没画/)
  assert.equal(bareSentence(SOUTH, [WHOLE]), '')
})

test('两侧都开门的，只剩一侧有门也照站台门的规则走；别的城没有名单，一排都不少', () => {
  withList(LIST)
  assert.equal(isUngated(SOUTH, BARE, 'both'), false)
  assert.equal(isBare(SOUTH, BARE, 'both'), true)
  resetCity({ id: 'elsewhere', files: {} })
  assert.deepEqual(bareRows(SOUTH, BARE), [])
})
