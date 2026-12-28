import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroRoute, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { validateNetwork } from '../../src/line/shanghai-validate.ts'
import type { AddStop, Corrections, NotServed } from '../../tools/shanghai-corrections.ts'
import { buildNetwork } from '../../tools/shanghai-network.ts'
import { readCorrections } from '../../tools/shanghai-packs.ts'
import { decodeGeo, type SourceFile } from '../../tools/shanghai-source.ts'
import { plainShanghai } from '../helpers/plain-network.ts'
import { MOVED, rawAt } from './shanghai-berths.shared.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const net: ShanghaiNetwork = read('shanghai/network.json')
const metro: SourceFile = read('shanghai/source/metro.json')
const { origin } = read('lines/cn-shanghai-1/alignment.seed.json')
const HEAD = { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' }
const untouched = buildNetwork(metro, origin, HEAD)
const routes = createShanghaiRoutes({ ...net, hash: undefined }).drawn // 核停靠位置和公开轨道对不对得上，拿地图上的原线比；圆顺后的线由 round-tracks.test.ts 核

const CENTRE = 5308162425, CONSTRUCTION = 12140828498
const LINE9 = [214629, 7451834], LINE14 = [10557250, 10557251]
const nameOf = (n: Pick<ShanghaiNetwork, 'stations'>, id: string) => n.stations.find((s) => s.id === id)?.name.zh ?? assert.fail(id)
const byRelation = (n: Pick<ShanghaiNetwork, 'routes'>, id: number): MetroRoute => n.routes.find((r) => r.relation === id) ?? assert.fail(String(id))
const names = (n: Pick<ShanghaiNetwork, 'routes' | 'stations'>, id: number) => byRelation(n, id).stops.map((s) => nameOf(n, s.station))
const counts = (n: Pick<ShanghaiNetwork, 'lines'>) => Object.fromEntries(n.lines.map((l) => [l.id, l.stations.length]))

test('原图事实没有动：不套用纠错时，9 号线 34 站、14 号线 31 站', () => {
  assert.equal(metro.snapshot.sha256, '11a3618b66bd540742bef51fe2be91a1e19263cd070720c7acbe2be9bbb2acc4')
  assert.deepEqual([counts(untouched)['9'], counts(untouched)['14']], [34, 31])
  assert.ok(!metro.elements.some((e) => e.id === CENTRE || e.tags['name'] === '金吉路'))
  for (const id of LINE14) assert.ok(names(untouched, id).includes('龙居路'))
  assert.deepEqual(untouched.amendments, [])
})

test('证据子集：保留查询、时间、哈希；真站点、施工点和道路分得开', () => {
  const local: SourceFile = read('shanghai/source/corrections/jinji-local.json'), area: SourceFile = read('shanghai/source/corrections/jinji-area.json')
  for (const { snapshot } of [local, area]) {
    assert.match(snapshot.sha256, /^[0-9a-f]{64}$/)
    assert.equal(snapshot.osmBase, '2026-12-23T13:42:01Z')
    assert.match(snapshot.query, /^\[out:json\]/)
  }
  const at = (id: number) => local.elements.find((e) => e.id === id) ?? assert.fail(String(id))
  assert.deepEqual(at(CENTRE).at, [312666619, 1216247128])
  assert.deepEqual([at(CENTRE).tags['railway'], at(CENTRE).tags['station'], at(CONSTRUCTION).tags['railway']], ['station', 'subway', 'construction'])
  assert.deepEqual(area.elements.find((e) => e.type === 'relation')?.stops?.[0], [CENTRE, 'station'])
})

test('9 号线：两个方向各 35 站，金桥、金吉路、金海路相邻', () => {
  const [east, west] = LINE9.map((id) => names(net, id))
  assert.deepEqual([east?.length, west?.length, counts(net)['9']], [35, 35, 35])
  const at = east?.indexOf('金吉路') ?? -1
  assert.deepEqual(east?.slice(at - 1, at + 2), ['金桥', '金吉路', '金海路'])
  assert.deepEqual(west, [...(east ?? [])].reverse())
  assert.deepEqual(net.stations.find((s) => s.id === '9/jinji-road')?.name, { zh: '金吉路', en: 'Jinji Road' })
})

test('金吉路停靠位置：独立算出的垂足相同，标推定，不编节点编号', () => {
  const project = createProjection(origin).toLocal, centre = project({ lat: 31.2666619, lon: 121.6247128 })
  const found = LINE9.map((id) => {
    const info = byRelation(net, id), route = routes.route(info.id), stop = route.stop('9/jinji-road')
    assert.equal(stop.node, null)
    assert.deepEqual([stop.placed?.level, stop.placed?.source, stop.placed?.centre], ['inferred', 'osm-jinji', `node/${CENTRE}`])
    // 不用生成器和运行时的代码：从原始轨道逐段求垂足
    const relation = metro.elements.find((e) => e.type === 'relation' && e.id === id) ?? assert.fail()
    const raw = (relation.ways ?? []).flatMap((way, k) => unpackLine(metro.elements.find((e) => e.type === 'way' && e.id === way)?.line ?? []).slice(k === 0 ? 0 : 1)).map((p) => project(decodeGeo(p)))
    let along = 0, best = { m: 0, offsetM: Infinity }
    raw.slice(1).forEach((b, i) => {
      const a = raw[i] ?? assert.fail(), dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy)
      const t = Math.max(0, Math.min(1, ((centre.x - a.x) * dx + (centre.y - a.y) * dy) / length ** 2))
      const offsetM = Math.hypot(centre.x - a.x - dx * t, centre.y - a.y - dy * t)
      if (offsetM < best.offsetM) best = { m: along + length * t, offsetM }
      along += length
    })
    assert.ok(Math.abs(stop.m - best.m) <= 0.05, `${info.id} ${stop.m} 与 ${best.m}`)
    assert.ok(Math.abs((stop.placed?.offsetM ?? NaN) - best.offsetM) <= 0.02 && best.offsetM < 30, `离站中心 ${best.offsetM} m`)
    const pose = route.poseAt(stop.m)
    assert.ok(Math.abs(Math.hypot(pose.x - centre.x, -pose.z - centre.y) - best.offsetM) <= 0.02)
    assert.equal(pose.structure, 'underground')
    assert.equal(route.nextStop(route.stop('9/jinqiao').m)?.station, id === LINE9[0] ? '9/jinji-road' : '9/taierzhuang-road')
    assert.equal(route.nextStop(stop.m)?.station, id === LINE9[0] ? '9/jinhai-road' : '9/jinqiao')
    return pose
  })
  const [a, b] = found
  assert.ok(a && b && Math.hypot(a.x - b.x, a.z - b.z) < 60 && Math.cos(a.headingRad - b.headingRad) < -0.99, '两个方向在同一处，朝向相反')
})

test('金吉路停靠位置的误差：与四个出入口的平均位置沿线相差约 29 m', () => {
  const area: SourceFile = read('shanghai/source/corrections/jinji-area.json')
  const gates = area.elements.filter((e) => e.tags['railway'] === 'subway_entrance').map((e) => createProjection(origin).toLocal(decodeGeo(e.at ?? assert.fail())))
  assert.equal(gates.length, 4)
  const mean = (pick: (p: { x: number; y: number }) => number) => gates.reduce((sum, p) => sum + pick(p), 0) / gates.length
  for (const id of LINE9) {
    const route = routes.route(byRelation(net, id).id), differenceM = Math.abs(route.project(mean((p) => p.x), -mean((p) => p.y)).m - route.stop('9/jinji-road').m)
    assert.ok(differenceM > 27 && differenceM < 31, `${route.id} 相差 ${differenceM} m`)
  }
})

test('14 号线：两个方向各 30 站，龙居路只作过站，不能停也不能选', () => {
  for (const id of LINE14) {
    const info = byRelation(net, id), list = names(net, id)
    assert.equal(list.length, 30)
    assert.ok(!list.includes('龙居路'))
    const at = list.indexOf('歇浦路')
    assert.ok([list[at - 1], list[at + 1]].includes('云山路'))
    const [pass] = info.passes
    assert.deepEqual([info.passes.length, pass?.name.zh, pass?.level, pass?.source], [1, '龙居路', 'public', 'gov-line14-longju'])
    const route = routes.route(info.id)
    assert.throws(() => route.stop('14/longju-road'), /不停/)
    assert.notEqual(route.nearestStop(pass?.m ?? 0).station, '14/longju-road')
    assert.ok(route.poseAt(pass?.m ?? NaN), '轨道还在，车照样开过去')
  }
  assert.equal(counts(net)['14'], 30)
  assert.ok(!net.stations.some((s) => s.name.zh === '龙居路'))
  assert.throws(() => routes.transfersAt('14/longju-road'), /没有车站/)
  assert.ok(net.routes.every((r) => LINE14.includes(r.relation) || r.passes.length === 0))
})

test('纠错只动停靠：全部轨道、总长和其余线路与原图逐项相同', () => {
  // 套结构资料之前的线网。套上以后一字不差，由 track-structures.test.ts 对全部线核对
  const net = plainShanghai(read('shanghai/network.json'))
  // 换股道的轨道只接在后面，原来的一段不动
  assert.deepEqual(net.tracks.slice(0, untouched.tracks.length), untouched.tracks)
  assert.deepEqual([...new Set(net.berths?.map(({ route }) => route))].sort(), Object.keys(MOVED).sort())
  for (const route of net.routes) {
    const before = byRelation(untouched, route.relation)
    const moved = MOVED[route.id]
    if (moved) {
      // 没换的轨道编号、次序照旧，总长只差写死的那一点，没换股道的站跟着平移
      assert.deepEqual([route.id, route.loop, route.tracks.filter((i) => i < untouched.tracks.length)], [before.id, before.loop, before.tracks.filter((i) => !moved.goneTracks.includes(i))])
      assert.ok(Math.abs(route.lengthM - before.lengthM - moved.longerM) < 0.005, `${route.id} ${route.lengthM - before.lengthM}`)
      assert.deepEqual(route.stops.map(({ station }) => station), before.stops.map(({ station }) => station))
      assert.deepEqual(route.stops.filter(({ node }) => node === null).map(({ station }) => station), moved.swaps.map(({ station }) => station))
      route.stops.forEach(({ node, m }, i) => { const was = before.stops[i] ?? assert.fail(); if (node !== null) { assert.equal(node, was.node); assert.ok(Math.abs((rawAt(route.id, m) ?? assert.fail()) - was.m) < 0.015, `${route.id} ${node}`) } })
      continue
    }
    assert.deepEqual([route.id, route.tracks, route.lengthM, route.loop], [before.id, before.tracks, before.lengthM, before.loop])
    if (![...LINE9, ...LINE14].includes(route.relation)) assert.deepEqual(route, before)
    // 去掉补的、放回过站的，就是原图那一串
    const back = [...route.stops.filter((s) => s.node !== null), ...route.passes].sort((p, q) => p.m - q.m).map(({ node, m }) => [node, m])
    assert.deepEqual(back, before.stops.map(({ node, m }) => [node, m]))
  }
})

test('差异记录：来源、两侧邻站、改前改后的站数和站距、什么时候撤回', () => {
  assert.deepEqual(net.amendments.map((a) => [a.id, a.kind, a.line]), [['line9-jinji-road', 'stop-added', '9'], ['line14-longju-road', 'stop-not-served', '14']])
  const expected = { 'line9-jinji-road': [34, 35, 1, 2], 'line14-longju-road': [31, 30, 2, 1] } as Record<string, number[]>
  for (const a of net.amendments) {
    assert.ok(a.undoWhen && a.note && a.evidence.length > 0)
    for (const id of [a.source, ...a.evidence]) assert.ok(net.sources[id], id)
    assert.equal(a.routes.length, 2)
    for (const r of a.routes) {
      assert.deepEqual([r.stopsBefore, r.stopsAfter, r.spacingBeforeM.length, r.spacingAfterM.length], expected[a.id])
      const sum = (list: number[]) => list.reduce((p, q) => p + q, 0)
      assert.ok(Math.abs(sum(r.spacingBeforeM) - sum(r.spacingAfterM)) < 0.03, '站距拆合前后总长相同')
    }
  }
  assert.match(net.sources['gov-line9-jinji']?.url ?? '', /^https:\/\/www\.shio\.gov\.cn\//)
  assert.match(net.sources['gov-line14-longju']?.url ?? '', /^https:\/\/www\.pudong\.gov\.cn\//)
  assert.ok(!net.findings.some((f) => f.kind === 'suspected-missing-station'))
  assert.ok(net.findings.some((f) => f.line === '9' && f.kind === 'missing-station-resolved'))
})

type Damage = (c: Corrections, add: AddStop, pass: NotServed) => void
const bad: [name: string, message: RegExp, damage: Damage][] = [
  ['误用施工节点', /不是运营中的地铁站/, (_, add) => { add.centre.node = CONSTRUCTION }],
  ['误用道路', /没有节点/, (_, add) => { add.centre.node = 47327390 }],
  ['站点与登记的名字不同', /名称/, (_, add) => { add.name.zh = '金杨路' }],
  ['站区里没有这个站点', /站区/, (c) => { c.evidence['jinji-area']?.elements.forEach((e) => { if (e.stops) e.stops = e.stops.slice(1) }) }],
  ['站中心离轨道太远', /离轨道/, (c) => { c.evidence['jinji-local']?.elements.forEach((e) => { if (e.id === CENTRE) e.at = [312766619, 1216247128] }) }],
  ['垂足落在区间外', /不在.*之间/, (c) => { c.evidence['jinji-local']?.elements.forEach((e) => { if (e.id === CENTRE) e.at = [312631000, 1216072300] }) }],
  ['两侧的站并不相邻', /不相邻/, (_, add) => { add.between = ['金桥', '顾唐路'] }],
  ['只补一个方向', /没有站序相反的对向交路/, (_, add) => { add.relations = [214629] }],
  ['过站节点对不上', /没有停靠点/, (_, __, pass) => { pass.nodes = [7116961123] }],
  ['过站名称对不上', /名称/, (_, __, pass) => { pass.name.zh = '云山路' }],
  ['把首末站登记成过站', /首末站/, (_, __, pass) => { pass.nodes = LINE14.flatMap((id) => (metro.elements.find((e) => e.id === id)?.stops ?? []).map(([node]) => node)).filter((node) => metro.elements.find((e) => e.id === node)?.tags['name'] === '封浜'); pass.name.zh = '封浜' }],
  ['关系不存在', /没有用上/, (_, add) => { add.relations = [...add.relations, 1] }],
]
for (const [name, message, damage] of bad) {
  test(`纠错拦下：${name}`, () => {
    const corrections = readCorrections()
    const add = corrections.records.find((r) => r.kind === 'stop-added') ?? assert.fail(), pass = corrections.records.find((r) => r.kind === 'stop-not-served') ?? assert.fail()
    damage(corrections, add, pass)
    assert.throws(() => buildNetwork(metro, origin, HEAD, corrections), message)
  })
}

test('快照以后自己补上了金吉路：停下，提醒撤掉纠错', () => {
  const source = structuredClone(metro)
  for (const node of source.elements.filter((e) => e.tags['name'] === '金海路')) node.tags['name'] = '金吉路'
  assert.throws(() => buildNetwork(source, origin, HEAD, readCorrections()), /已有/)
})

const badPacks: [rule: string, name: string, damage: (stops: MetroRoute, line14: MetroRoute, n: ShanghaiNetwork) => void][] = [
  ['shape', '推定停靠点丢了说明', (r) => { Reflect.deleteProperty(r.stops.find((s) => s.node === null) ?? {}, 'placed') }],
  ['shape', '推定停靠点冒充有节点', (r) => { Object.assign(r.stops.find((s) => s.node === null) ?? {}, { node: 1 }) }],
  ['provenance', '推定停靠点标成公开', (r) => { Object.assign(r.stops.find((s) => s.node === null)?.placed ?? {}, { level: 'public' }) }],
  ['mileage', '推定停靠点越过下一站', (r) => { Object.assign(r.stops.find((s) => s.node === null) ?? {}, { m: r.lengthM + 5 }) }],
  ['mileage', '过站点不在轨道折点上', (_, r) => { Object.assign(r.passes[0] ?? {}, { m: 5000.123 }) }],
  ['reference', '过站又出现在停靠里', (_, r, n) => { const [pass] = r.passes; n.stations.push({ id: '14/longju-road', line: '14', name: pass?.name ?? assert.fail(), nameEnLevel: 'public', aliases: [] }) }],
  ['reference', '差异记录的依据没有登记', (_, __, n) => { n.amendments[0]?.evidence.push('nowhere') }],
  ['count', '差异记录与实际站数不符', (_, __, n) => { Object.assign(n.amendments[0]?.routes[0] ?? {}, { stopsAfter: 34 }) }],
]
for (const [rule, name, damage] of badPacks) {
  test(`线网校验拦下：${name}`, () => {
    const copy = structuredClone(net)
    damage(byRelation(copy, 214629), byRelation(copy, 10557250), copy)
    const rules: string[] = validateNetwork(copy).map((p) => p.rule)
    assert.ok(rules.includes(rule), `得到 ${rules.join('、') || '无问题'}`)
  })
}
