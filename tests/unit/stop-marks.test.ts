import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { gatesFor, worldOf } from '../../src/app/metro-events-world.ts'
import type { TripSetup } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { mateKeyOf } from '../../src/app/mate.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { tapeKeyOf } from '../../src/app/tape-key.ts'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { AUTO_PLAY, autoLevelOf, trainOf } from '../../src/line/metro-cabs.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf } from '../../src/line/metro-fleet.ts'
import type { ServiceId } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { loadLine } from '../../src/line/load.ts'
import { createProjection } from '../../src/line/shanghai-geo.ts'
import { createSampleLink } from '../../src/line/shanghai-sample.ts'
import { createShanghaiRoutes, type ShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { isMoved, markProblems, pathKey, slimMarks, stopMarks, type MarkPack } from '../../src/line/stop-marks.ts'
import { decodeGeo, type SourceFile } from '../../tools/shanghai-source.ts'
import { markOf, RULE } from '../../tools/stop-marks.ts'

// 停车点往前挪到站台前端：资料写全、整列车在站台里、两个方向对得上；旧录带照原来的停靠点放，走回同一处。

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))
const network = read('data/shanghai/network.json') as ShanghaiNetwork, pack = read('data/shanghai/stop-marks.json') as MarkPack, routes = createShanghaiRoutes(network), driven = network.routes.filter(({ line }) => line !== 'maglev')
const paths = driven.flatMap((info) => [undefined, ...(info.through?.services.slice(0, 1) ?? [])].map((service) => ({ info, service, key: pathKey(info.id, service !== undefined), route: routes.route(info.id, service) })))
const markAt = (key: string, station: string) => pack.routes[key]?.[station] ?? assert.fail(`${key} ${station}`)
/** 地图上错开着画、要再查的几座：外形比列车短得多，两边只能各照自己的外形 */
const SHORT_SHAPE = ['2/hongqiao-railway-station']

test('每条交路每座站都有一行，写明等级和来源；坏的报得出来', () => {
  assert.deepEqual(markProblems(pack, network.routes), [])
  assert.equal(pack.network, network.hash)
  const id = driven[0]?.id ?? assert.fail(), { [id]: own, ...rest } = pack.routes, [station] = Object.keys(own ?? {}), spoil = (mark: object) => markProblems({ ...pack, routes: { ...rest, [id]: { ...own, [station ?? '']: mark } } }, network.routes)
  assert.match(markProblems({ ...pack, routes: rest }, network.routes).join(), /没有停车点资料/)
  assert.match(spoil({ aheadM: 40, level: 'unknown', source: 'centre-rule' }).join(), /未知的，不能挪/)
  assert.match(spoil({ aheadM: -3, level: 'inferred', source: 'centre-rule' }).join(), /不对/)
  assert.match(spoil({ aheadM: 3, level: 'inferred', source: '没有' }).join(), /没有写全/)
  assert.match(markProblems({ ...pack, tails: {} }, network.routes).join(), /挪出了轨道/)
})

test('挪多少的规则：有外形的摆正，同一处的挪半列车长，说不清的不挪', () => {
  const at = (gapM: number | null, shape?: [number, number], lengthM = 140) => { const { aheadM, level } = markOf({ lengthM, gapM, platform: shape ? { way: 1, backM: shape[0], frontM: shape[1] } : null }); return [aheadM, level] }
  assert.deepEqual([at(0, [-70, 70]), at(0, [-80, 100]), at(140, [-140, 0]), at(0, [-90, 110], 140)], [[70, 'public'], [80, 'inferred'], [0, 'public'], [80, 'inferred']])
  assert.deepEqual([at(2), at(30), at(RULE.sameM + 2), at(140), at(null)], [[69, 'inferred'], [55, 'inferred'], [0, 'unknown'], [0, 'unknown'], [0, 'unknown']])
  assert.deepEqual(at(150, [-160, -10]), [0, 'public'], '已经停过头的不往后退')
})

test('里程表和线形不动：每处等于原停靠点加挪的数；原来的停靠点还拿得到', () => {
  for (const { info, service, key, route } of paths) {
    const drawn = routes.drawn.route(info.id, service), raw = service === undefined ? info.stops : info.through?.stops ?? assert.fail()
    assert.deepEqual([route.isDrawn, drawn.isDrawn, route.lengthM, route.endM >= route.lengthM], [false, true, drawn.lengthM, true])
    route.info.stops.forEach(({ station, m }, i) => {
      assert.equal(drawn.info.stops[i]?.m, raw[i]?.m)
      assert.equal(m, (raw[i]?.m ?? NaN) + markAt(key, station).aheadM)
      const { x, z } = route.poseAt(route.loop ? m : Math.min(m, route.endM))
      assert.ok(Number.isFinite(x + z))
      if (m <= route.lengthM) { const at = drawn.poseAt(m); assert.ok(Math.hypot(at.x - x, at.z - z) < 1e-6) }
    })
  }
})

test('终点站照尾轨接出去：接得上，不折回，停车点都在轨道上', () => {
  for (const id of Object.keys(pack.tails)) {
    const route = routes.route(id), { aheadM, m } = route.stop(route.info.stops.at(-1)?.station ?? '')
    assert.ok(aheadM > 0 && m > route.lengthM && m <= route.endM, id)
    const spots = Array.from({ length: Math.floor(route.endM - route.lengthM) + 40 }, (_, i) => route.poseAt(route.endM - i))
    spots.slice(1).forEach((at, i) => { const before = spots[i] ?? assert.fail(); assert.ok(Math.abs(Math.hypot(at.x - before.x, at.z - before.z) - 1) < 0.05, `${id} ${at.m}`); assert.ok(Math.abs(at.headingRad - before.headingRad) < 0.06, `${id} ${at.m} 拐得太急`) })
  }
})

test('挪过的地方有外形的，整列车都在站台里；两个方向的列车首尾对齐', (t) => {
  let checked = 0, worstM = 0, across = 0
  for (const { info, service, key, route } of paths) {
    const lengthM = fleetOf(info.id).lengthM, back = routes.route(info.opposite, service)
    for (const { station } of route.info.stops) {
      const { m, aheadM } = route.stop(station)
      const { platformM } = markAt(key, station)
      if (aheadM === 0) continue
      if (platformM && !SHORT_SHAPE.includes(station) && platformM[1] - platformM[0] >= lengthM - RULE.shortM) {
        const outM = Math.max(platformM[0] - (aheadM - lengthM), aheadM - platformM[1]), shortM = Math.max(0, lengthM - (platformM[1] - platformM[0]))
        assert.ok(outM <= shortM + 6, `${key} ${station} 伸出外形 ${outM} 米`)
        worstM = Math.max(worstM, outM); checked++
      }
      const facing = back.info.stops.find((stop) => stop.station === station)
      if (!facing || SHORT_SHAPE.includes(station)) continue
      // 本线的车头和对向的车尾，沿线应当在同一处
      const head = route.poseAt(m), rear = back.poseAt(back.loop ? facing.m - lengthM : Math.max(0, facing.m - lengthM)), offM = Math.abs((head.x - rear.x) * Math.sin(head.headingRad) - (head.z - rear.z) * Math.cos(head.headingRad))
      if (!back.loop && facing.m < lengthM) continue
      assert.ok(offM <= RULE.shortM + 3, `${key} ${station} 两个方向差 ${offM.toFixed(1)} 米`)
      across++
    }
  }
  t.diagnostic(`对外形 ${checked} 处，最多伸出 ${worstM} 米；两个方向对齐 ${across} 处`)
  assert.ok(checked > 100 && across > 500)
})

test('网页带的一份只少了没有挪的站，算出来的停车点一样', () => {
  const slim = slimMarks(pack)
  for (const [key, own] of Object.entries(pack.routes)) for (const [station, { aheadM }] of Object.entries(own)) assert.equal(slim.routes[key]?.[station]?.aheadM ?? 0, aheadM)
  assert.deepEqual(Object.keys(slim.tails), Object.keys(pack.tails))
  assert.deepEqual(stopMarks().routes, pack.routes)
})

// ---- 旧记录 ----

interface OldTrip { readonly setup: Pick<TripSetup, 'route' | 'from' | 'to' | 'train' | 'gatesM'> & { readonly service: ServiceId | null }; readonly key: string; readonly text: string; readonly hash: string; readonly endM: number }
const old = (read('tests/fixtures/stops-before-marks.json') as { readonly trips: readonly OldTrip[] }).trips, quiet = () => undefined
function tripOn(from: ShanghaiRoutes, { setup }: OldTrip) {
  const route = from.route(setup.route, setup.service ?? undefined), plan = planTrip(route, setup.from, setup.to, setup.service ? serviceOf(setup.route, setup.service)?.stops : undefined), { fleet } = trainOf(setup.route, setup.train), rules = rulesOf(fleet), limits = tripLimits(limitsOf(setup.route), plan, route.loop)
  return { plan, rules, limits, fleet, line: route.info.line, sides: sidesOf(setup.route, plan.stations, setup.service ?? undefined), watch: createLimitWatch({ mode: 'limits', plan, limits, lengthM: fleet.lengthM, rules }), ...worldOf(undefined, undefined, setup) }
}
test('停车点挪之前录的带：不带记号，钥匙没有变，照原停靠点放回同一处；照新停车点放就对不上', () => {
  for (const trip of old) {
    const { setup, key, text, hash, endM } = trip, before = tripOn(routes.drawn, trip), film = filmTrip({ ...before, tape: { text, hash } })
    assert.equal(tapeKeyOf(network.hash, setup, before.rules), key, setup.route)
    assert.ok(film?.run.now.finished, setup.route)
    assert.equal(film.run.now.x, endM)
    assert.equal(film.run.tally.skipped.length, 0)
    assert.equal(filmTrip({ ...tripOn(routes, trip), tape: { text, hash } }), null, '拿新停车点放就走不到同一处，所以要分开')
    assert.notEqual(tapeKeyOf(network.hash, { ...setup, isMoved: true }, before.rules), key)
  }
})
test('现在录的带：带记号，照新停车点放回同一处', () => {
  for (const trip of old) {
    const own = tripOn(routes, trip), { plan, rules, limits, fleet } = own, { gatesM } = gatesFor(plan.stations), tape = createMetroTape(), pilot = createAutoPilot({ level: autoLevelOf(own.line), rules, play: AUTO_PLAY, stops: plan.stations.length, limits, lengthM: fleet.lengthM, ...(gatesM && { gatesM }) })
    const run = createMetroRun({ ...own, pilot, tape, assist: false, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
    run.frame(0)
    for (let ms = 100; ms < 3_600_000 && !run.now.finished; ms += 100) { run.frame(ms); if (pilot.ask(run.now)) pilot.confirm(ms + 1) }
    assert.ok(run.now.finished && Math.abs(run.now.x - (plan.stopsM.at(-1) ?? NaN)) <= 0.5, trip.setup.route)
    assert.equal(filmTrip({ ...tripOn(routes, trip), tape: { text: tape.write(), hash: run.hash() } })?.run.now.x, run.now.x)
  }
})
test('记号存得下、读得回；旧成绩的钥匙没有变，不被新的一遍盖掉；没有挪过站的交路新旧一样', () => {
  const kept = new Map<string, string>(), store = createJournalStore(() => ({ get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) }, removeItem: (key) => { kept.delete(key) } }))
  const plain: TripSetup = { route: driven[0]?.id ?? '', service: null, from: '1/xujiahui', to: '1/changshu-road', train: 'x', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } }
  for (const setup of [{ ...plain, isMoved: true as const }, plain]) {
    assert.ok(store.saveDuty({ setup, startS: 28800, departS: 28830, legs: [], tape: { key: 'k', text: '', hash: 'start' }, pilot: null, where: { line: '1', from: 'a', to: 'b', station: 'b', isAt: false, lateS: 0 } }))
    assert.deepEqual(store.loadDuty()?.setup, setup)
  }
  assert.equal(mateKeyOf(plain, false), [plain.route, 'all', '1/xujiahui', '1/changshu-road', 'x', 'easy', 'clear', 'free'].join('|'))
  assert.notEqual(mateKeyOf({ ...plain, isMoved: true }, false), mateKeyOf(plain, false))
  const still = network.routes.find(({ line }) => line === 'maglev') ?? assert.fail()
  assert.deepEqual([isMoved(still), driven.some((info) => isMoved(info))], [false, true])
})

test('挪的方向对：金吉路整列车的正中，离四个出入口平均位置还是原来停靠点那么远', () => {
  const area = read('data/shanghai/source/corrections/jinji-area.json') as SourceFile, { origin } = read('data/lines/cn-shanghai-1/alignment.seed.json') as { readonly origin: Parameters<typeof createProjection>[0] }
  const gates = area.elements.filter((e) => e.tags['railway'] === 'subway_entrance').map((e) => createProjection(origin).toLocal(decodeGeo(e.at ?? assert.fail()))), mean = (pick: (p: { readonly x: number; readonly y: number }) => number) => gates.reduce((sum, p) => sum + pick(p), 0) / gates.length
  assert.equal(gates.length, 4)
  const passing = driven.filter(({ stops }) => stops.some(({ station }) => station === '9/jinji-road'))
  assert.equal(passing.length, 2)
  for (const { id } of passing) {
    const route = routes.route(id), exitM = route.project(mean((p) => p.x), -mean((p) => p.y)).m, before = Math.abs(exitM - (routes.drawn.route(id).stop('9/jinji-road').m)), { m, aheadM } = route.stop('9/jinji-road'), after = Math.abs(exitM - (m - fleetOf(id).lengthM / 2))
    assert.ok(aheadM > 0 && Math.abs(after - before) < 2, `${id} 原来 ${before.toFixed(1)} 米，挪过以后 ${after.toFixed(1)} 米`)
  }
})

test('三站样板和全网停在同一处：样板的停车点换到全网里程上，相差不到 2 米', async () => {
  const line = await loadLine(read('data/lines/cn-shanghai-1/line.json')), link = createSampleLink(line, network, routes)
  for (const { id, stopM } of line.stations) assert.ok(Math.abs(link.toRouteM(stopM.value) - link.route.stop(`1/${id}`).m) < 2, `${id} ${link.toRouteM(stopM.value)} 与 ${link.route.stop(`1/${id}`).m}`)
})
