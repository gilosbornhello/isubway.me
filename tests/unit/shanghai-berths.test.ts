import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { tapeKeyOf } from '../../src/app/tape-key.ts'
import { limitAt } from '../../src/core/metro-atc.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { METRO_RULES, planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf, type ServiceId } from '../../src/line/metro-fleet.ts'
import { limitProblems, limitPack, limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { createProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { readBerths, type BerthRecord, type Berths } from '../../tools/shanghai-berths.ts'
import { capRows } from '../../tools/metro-limits.ts'
import { buildNetwork } from '../../tools/shanghai-network.ts'
import { decodeGeo } from '../../tools/shanghai-source.ts'
import { readCitySources, readCorrections } from '../../tools/shanghai-packs.ts'
import { drivable, driveTrip, tripFrom } from './metro-limits.shared.ts'
import { plainShanghai } from '../helpers/plain-network.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const net = read('shanghai/network.json') as ShanghaiNetwork, { origin } = read('lines/cn-shanghai-1/alignment.seed.json')
const HEAD = { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' }
const metro = readCitySources().metro, build = (berths?: Berths) => buildNetwork(metro, origin, HEAD, readCorrections(), berths)
const plain = plainShanghai(net), before = build(), old = createShanghaiRoutes(before), routes = createShanghaiRoutes({ ...net, hash: undefined }) // 核停在哪一股，拿地图上的原线比；圆顺以后还在同一股上由 round-tracks.test.ts 核
const JIANGYANG = '3-shanghai-south-railway-station-to-north-jiangyang-road', MEILAN = '7-huamu-road-to-meilan-lake', LAKE = '16-longyang-road-to-dishui-lake', CITY = '16-dishui-lake-to-longyang-road'
const BYPASSED = ['16/east-hangtou', '16/wild-animal-park', '16/east-huinan'], FAST = ['express', 'direct'] as const

/** 新停车点在原来停车点的左右多远，按行车方向，右边为正 */
function asideOf(now: RouteGeometry, station: string): number {
  const was = old.route(now.id), a = was.poseAt(was.stop(station).m), b = now.poseAt(now.stop(station).m)
  return (b.x - a.x) * Math.cos(a.headingRad) + (b.z - a.z) * Math.sin(a.headingRad)
}

test('江杨北路、美兰湖终到：停在反方向发车的那一股上，站台在左边，原来那一股让到右边', () => {
  for (const [id, station] of [[JIANGYANG, '3/north-jiangyang-road'], [MEILAN, '7/meilan-lake']] as const) {
    const route = routes.route(id), stop = route.stop(station), { x, z, headingRad } = route.poseAt(stop.m), back = routes.route(route.info.opposite), foot = back.project(x, z)
    assert.ok(foot.offsetM < 0.05, `${station} 离对面那一股 ${foot.offsetM} m`)
    assert.ok(Math.cos(headingRad - back.poseAt(foot.m).headingRad) < -0.99, '同一股，朝向相反')
    assert.ok(asideOf(route, station) < -4 && asideOf(route, station) > -6)
    assert.equal(doorOf(id, station).side, 'left')
    assert.deepEqual([stop.node, stop.placed?.level], [null, 'inferred'])
    // 车尾也已经在这一股上，不横在渡线上
    assert.ok(back.project(route.poseAt(stop.m - 140).x, route.poseAt(stop.m - 140).z).offsetM < 0.05)
  }
})

test('16 号线三座越行站：普通车停外侧站线，大站车和直达车走正线；站台在两股之间', () => {
  for (const id of [LAKE, CITY]) for (const station of BYPASSED) {
    const slow = routes.route(id), fast = routes.route(id, 'express')
    assert.ok(asideOf(slow, station) > 8 && asideOf(slow, station) < 13, `${id} ${station} ${asideOf(slow, station)}`)
    assert.ok(Math.abs(asideOf(fast, station)) < 0.02)
    assert.deepEqual([doorOf(id, station, 'all').side, ...FAST.map((service) => doorOf(id, station, service).side)], ['left', 'right', 'right'])
  }
  assert.equal(routes.route(LAKE, 'express'), routes.route(LAKE, 'direct'))
  assert.equal(routes.route(LAKE, 'all'), routes.route(LAKE))
  assert.equal(routes.route(JIANGYANG, 'express'), routes.route(JIANGYANG), '没有另一条中线的，什么开法都是同一条')
  // 往龙阳路的大站车就是原来那条中线
  assert.deepEqual([routes.route(CITY, 'express').lengthM, routes.route(CITY, 'express').info.stops], [old.route(CITY).lengthM, old.route(CITY).info.stops])
})

test('大站车、直达车从龙阳路 2 号站台那一股发车，过渡线到出站的正线', () => {
  const fast = routes.route(LAKE, 'direct'), arriving = routes.route(CITY, 'direct'), { m } = fast.stop('16/longyang-road'), at = fast.poseAt(m)
  assert.ok(arriving.project(at.x, at.z).offsetM < 0.05)
  assert.ok(Math.abs(asideOf(fast, '16/longyang-road')) > 5)
  const later = fast.poseAt(m + 600)
  assert.ok(old.route(LAKE).project(later.x, later.z).offsetM < 0.05)
})

test('没登记的交路一项不变；轨道只在后面加；中线处处连通', () => {
  assert.deepEqual(plain.tracks.slice(0, before.tracks.length), before.tracks)
  const moved = new Set(net.berths?.map(({ route }) => route))
  assert.deepEqual([...moved].sort(), [CITY, LAKE, JIANGYANG, MEILAN].sort())
  for (const [i, route] of plain.routes.entries()) {
    if (moved.has(route.id)) continue
    const { checks: { oppositeStopMaxM, ...checks }, ...rest } = route, { checks: { oppositeStopMaxM: was, ...wasChecks }, ...wasRest } = before.routes[i] ?? assert.fail()
    assert.deepEqual([rest, checks], [wasRest, wasChecks], route.id)
    // 对面的站挪了，只有「两个方向相距多远」这一项会跟着变
    if (![...moved].includes(route.opposite)) assert.equal(oppositeStopMaxM, was)
  }
  for (const id of moved) for (const service of [undefined, 'express']) {
    const route = routes.route(id, service)
    for (let m = 5; m < route.lengthM; m += 5) { const a = route.poseAt(m - 5), b = route.poseAt(m); assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 5.001 && Math.cos(a.headingRad - b.headingRad) > 0.99, `${id} ${m}`) }
  }
})

test('里程变化都不大，逐站给得出', () => {
  for (const { id } of drivable) for (const { station, m } of routes.route(id).info.stops) assert.ok(Math.abs(m - old.route(id).stop(station).m) < 3, `${id} ${station}`)
  assert.equal(net.berths?.length, 9)
  for (const berth of net.berths ?? []) for (const source of [berth.source, berth.turnouts.source, ...berth.evidence]) assert.ok(net.sources[source], `${berth.id} ${source}`)
})

test('侧向过岔的限速：普通车过站线 40，终到过渡线 35；大站车从正线开过去不受它管，不停站通过 80，出了站照旧 120', () => {
  const at = (id: string, service: ServiceId, station: string, byM: number): number => {
    const route = routes.route(id, service), plan = planTrip(route, undefined, undefined, serviceOf(id, service)?.stops)
    return limitAt(tripLimits(limitsOf(id), plan, false), route.stop(station).m + byM, 140)
  }
  for (const id of [LAKE, CITY]) for (const station of BYPASSED) assert.deepEqual([at(id, 'all', station, 0), at(id, 'express', station, 0)], [40, 80], `${id} ${station}`)
  assert.deepEqual([at(LAKE, 'express', '16/longyang-road', 300), at(LAKE, 'all', '16/longyang-road', 300)], [40, 120])
  assert.deepEqual([at(LAKE, 'express', '16/east-hangtou', 400), at(LAKE, 'express', '16/east-hangtou', -300)], [120, 120])
  // 只压低，不抬高
  assert.deepEqual(capRows([[100, 120, null], [200, 60, 250], [400, 120, null]], [{ route: 'x', fromM: 50, toM: 300, kmh: 80, source: 'x' }]), [[50, 120, null], [100, 80, null, 'inferred-cap'], [200, 60, 250], [300, 80, null, 'inferred-cap'], [400, 120, null]])
  assert.deepEqual([at(JIANGYANG, 'all', '3/north-jiangyang-road', -230), at(MEILAN, 'all', '7/meilan-lake', -190)], [35, 35])
  const wanted = drivable.map(({ id }) => { const { lengthM } = routes.route(id), fast = routes.route(id, 'express'); return { id, lengthM, topKmh: limitsOf(id).topKmh, ...(fast.isThrough && { throughM: fast.lengthM }) } })
  assert.deepEqual(limitProblems(limitPack(), wanted), [])
  const { through: _, ...bare } = limitsOf(LAKE)
  assert.deepEqual(limitProblems({ ...limitPack(), routes: { ...limitPack().routes, [LAKE]: bare } }, wanted), [`${LAKE} 大站车 没有限速`])
})

test('站里其余股道：换过股道的站各股齐全，本线和对向以外的几股挑得出来，中线取自公开轨道', () => {
  const waysOf = (id: string, station: string, service?: string) => besideTracks(net, id, service).filter((own) => own.station === station).map(({ way }) => way).sort()
  assert.deepEqual([waysOf(JIANGYANG, '3/north-jiangyang-road'), waysOf(routes.route(JIANGYANG).info.opposite, '3/north-jiangyang-road')], [[49733595], [49733595]])
  assert.deepEqual([waysOf(MEILAN, '7/meilan-lake'), waysOf(routes.route(MEILAN).info.opposite, '7/meilan-lake')], [[48981629], [48981629]])
  // 四股道的站：普通车停外侧两股，看得见里面两股正线；快车走里面两股，看得见外侧两股站线
  const four = { '16/east-hangtou': [[299283080, 428368110], [428368103, 428368104]], '16/wild-animal-park': [[299283080, 428368110], [428368105, 428368106]], '16/east-huinan': [[245469865, 425957293], [428368119, 428368120]] }
  for (const [station, [main, side]] of Object.entries(four)) for (const id of [LAKE, CITY]) assert.deepEqual([waysOf(id, station), waysOf(id, station, 'express')], [main, side], `${id} ${station}`)
  assert.deepEqual([waysOf(LAKE, '16/longyang-road'), waysOf(LAKE, '16/longyang-road', 'direct')], [[1025550799], [1551970385]])
  assert.deepEqual(besideTracks(net, '4-inner'), [])
  const { toLocal } = createProjection(net.origin), ways = new Map([...metro.elements, ...readBerths().evidence.elements].filter(({ type }) => type === 'way').map((way) => [way.id, way]))
  for (const { way, part: [from, to], nodes, points, source } of net.stationTracks ?? assert.fail()) {
    const own = ways.get(way) ?? assert.fail(String(way)), raw = unpackLine(own.line ?? []).slice(from, to + 1).map((p) => toLocal(decodeGeo(p))), line = unpackLine(points)
    assert.equal(line.length, raw.length)
    line.forEach(([x, y], i) => { const p = raw[i] ?? assert.fail(); assert.ok(Math.hypot(x / 100 - p.x, y / 100 - p.y) <= 0.01) })
    assert.deepEqual(nodes, [from, to].map((at) => own.marks?.find(([index]) => index === at)?.[1]))
    assert.ok(net.sources[source])
  }
})

/** 从头开到尾，照提示按限速开 */
function fullTrip(id: string, service: ServiceId, from?: string, to?: string) {
  const route = routes.route(id, service), plan = planTrip(route, from, to, serviceOf(id, service)?.stops), fleet = fleetOf(id), trip = tripFrom(plan, tripLimits(limitsOf(id), plan, false), fleet.lengthM, rulesOf(fleet))
  return { plan, ...driveTrip(trip), report: trip.watch.report() }
}
test('大站车、直达车在自己的中线上从头开到尾：不触发防护，每站停得下', (t) => {
  for (const id of [LAKE, CITY]) for (const service of FAST) {
    const { plan, interventions, events, seconds, report } = fullTrip(id, service)
    assert.deepEqual([plan.isThrough, interventions], [true, 0])
    assert.equal(report.stops.filter(({ errorM }) => errorM !== null).length, plan.stations.length - 1)
    assert.equal(events.filter(({ type }) => type === 'skipped' || type === 'endBrake').length, 0)
    t.diagnostic(`${id} ${service} ${Math.round(seconds)} 秒`)
  }
  t.diagnostic(`首页短程 ${fullTrip(LAKE, 'express', '16/luoshan-road', '16/xinchang').seconds.toFixed(1)} 秒`)
})

test('登记坏了就报出来，不悄悄不生效', () => {
  const spoil = (change: (record: BerthRecord, berths: Berths) => void) => () => { const berths = structuredClone(readBerths()), [first] = berths.file.records; change(first ?? assert.fail(), berths); return build(berths) }
  assert.throws(spoil((_, { evidence }) => { evidence.elements = evidence.elements.filter(({ id }) => id !== 835607528) }), /835607528/)
  assert.throws(spoil((own) => { own.after = 1 }), /节点 1 不在原来的中线上/)
  assert.throws(spoil((own) => { own.path.reverse() }), /接不上/)
  assert.throws(spoil((own) => { own.path.pop(); own.before = 632017451 }), /没有接回|次序反了/)
  assert.throws(spoil((own) => { own.station = '友谊西路' }), /江杨北路不在换过的中线上/)
  assert.throws(spoil((own) => { own.relation = 1 }), /没有关系 1/)
  assert.throws(spoil((own) => { own.turnout.ways = [1] }), /侧向过岔/)
  assert.throws(spoil((_, { evidence }) => { const way = evidence.elements.find(({ id }) => id === 49733595); if (way?.line) way.line[2] = (way.line[2] ?? 0) + 5000 }), /不一样/)
})

test('换过股道以后，以前的录带对不上：钥匙跟着线网走，不会从错的位置接着开', () => {
  // 上一版 network.json 的校验值，提交 a0a914b
  const oldHash = '4c24a4a997c6e4fffa0291cffa1737a39b947f3e2aa62565694d7fb93b958cd6', keyOf = (hash: string) => tapeKeyOf(hash, { train: 'x', route: LAKE }, METRO_RULES)
  assert.notEqual(oldHash, net.hash)
  assert.notEqual(keyOf(oldHash), keyOf(net.hash))
  assert.equal(keyOf(net.hash), keyOf(net.hash))
})

test('换上去的轨道逐点取自公开轨道，误差不超过 1 cm；结构有标签的照标签，没有的标推定', () => {
  const { toLocal } = createProjection(net.origin), ways = new Map([...metro.elements, ...readBerths().evidence.elements].filter(({ type }) => type === 'way').map((way) => [way.id, way])), added = plain.tracks.filter(({ part }) => part)
  assert.equal(added.length, plain.tracks.length - before.tracks.length)
  for (const { way, part, points, structure, level, note } of added) {
    const [from, to] = part ?? assert.fail(), own = ways.get(way) ?? assert.fail(String(way)), raw = unpackLine(own.line ?? []).map((p) => toLocal(decodeGeo(p))), line = unpackLine(points)
    assert.equal(line.length, Math.abs(to - from) + 1)
    line.forEach(([x, y], i) => { const p = raw[from + Math.sign(to - from) * i] ?? assert.fail(); assert.ok(Math.hypot(x / 100 - p.x, y / 100 - p.y) <= 0.01, `${way} ${i}`) })
    if (own.tags['bridge']) assert.deepEqual([structure, level], ['elevated', 'public'])
    else if (own.tags['tunnel'] === 'yes') assert.deepEqual([structure, level], ['underground', 'public'])
    else { assert.equal(level, 'inferred'); assert.ok(note) }
  }
})
