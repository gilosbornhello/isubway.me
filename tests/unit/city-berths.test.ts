import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CityNetwork, CityPack } from '../../src/line/city-pack.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { packLine, unpackLine, type Pair } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../../src/line/shanghai-route.ts'
import { berthDoorProblems, readCityBerths, type CityBerthRecord, type CityBerths } from '../../tools/city-berths.ts'
import { overtureElement, overtureNodes, type OvertureSegment } from '../../tools/city-berths-overture.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readFiles, readCity } from '../../tools/city-packs.ts'
import { readStructures, withStructures } from '../../tools/track-structures.ts'
import { cityOf } from '../helpers/city.ts'

// 外城换股道：小交路停中间股道，登记写在各城的 berths.json。广州 3 号线体育西路是头一处。
const files = readFiles('guangzhou'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files), limits = files.limits as LimitPack
const source = readCity('guangzhou', 'source/metro') as CitySourceFile, berths = readCityBerths('guangzhou') ?? assert.fail()
// 敷设照结构资料补过，两边补成一样再比
const plain = withStructures(buildCityNetwork(source, pack) as CityNetwork, readStructures('guangzhou')), routes = createShanghaiRoutes(network), old = createShanghaiRoutes(plain) // 只用轨道和停靠点，用不到校验值
const IN = '3-tonghe-to-tiyu-xilu', OUT = '3-tiyu-xilu-to-tonghe', STATION = '3/tiyu-xilu'
const lineOf = ({ routes: own, tracks }: Pick<CityNetwork, 'routes' | 'tracks'>, id: string) => (own.find((route) => route.id === id) ?? assert.fail(id)).tracks.map((index) => tracks[index] ?? assert.fail())

test('体育西路小交路：两个方向停同一股中间股道，在两条正线之间，两侧开门', () => {
  const arrive = routes.route(IN), back = routes.route(OUT), stop = arrive.poseAt(arrive.stop(STATION).m), start = back.poseAt(back.stop(STATION).m)
  // 正线两股：全程交路两个方向的停车点
  const aside = (main: RouteGeometry) => { const foot = main.project(stop.x, stop.z), at = main.poseAt(foot.m); return (at.x - stop.x) * Math.cos(stop.headingRad) + (at.z - stop.z) * Math.sin(stop.headingRad) }
  const sides = ['3-airport-north-to-haibang', '3-haibang-to-airport-north'].map((id) => aside(routes.route(id)))
  assert.ok(sides.some((m) => m < -8) && sides.some((m) => m > 8), sides.join())
  assert.ok(back.project(stop.x, stop.z).offsetM < 0.05 && arrive.project(start.x, start.z).offsetM < 0.05, '到达和发车是同一股')
  assert.ok(Math.cos(stop.headingRad - start.headingRad) < -0.99)
  for (const id of [IN, OUT]) assert.equal(city.sideOf(id, STATION), 'both', id)
})

test('中线从头连到尾，没有急折，两头留够；停车点还在站台上', () => {
  for (const id of [IN, OUT]) {
    const parts = lineOf(network, id).map(({ points }) => unpackLine(points)), route = network.routes.find((own) => own.id === id) ?? assert.fail()
    parts.slice(1).forEach((own, i) => { assert.deepEqual(own[0], parts[i]?.at(-1), `${id} 第 ${i + 1} 段`) })
    assert.ok(route.checks.sharpestTurnDeg < 10, `${id} ${route.checks.sharpestTurnDeg}`)
    const at = routes.route(id).stop(STATION).m, behindM = id === IN ? route.lengthM - at : at
    assert.ok(behindM > 200, `${id} 站外只有 ${behindM} m`)
    // 别的站停在原来的地方，站台里程只跟着前面走的路变
    for (const { station } of route.stops) if (station !== STATION) {
      const now = routes.route(id), was = old.route(id), a = now.poseAt(now.stop(station).m), b = was.poseAt(was.stop(station).m)
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.02 && a.structure === b.structure, `${id} ${station}`)
    }
  }
})

test('侧向过岔限速 35，写推定；出了岔照旧；两个方向都能从头开到尾', () => {
  for (const id of [IN, OUT]) {
    const berth = network.berths?.find(({ route }) => route === id) ?? assert.fail(id), [span] = berth.turnouts.spans, { rows } = limits.routes[id] ?? assert.fail(id)
    assert.deepEqual([berth.level, berth.turnouts.level, berth.turnouts.kmh, berth.path], ['public', 'inferred', 35, 'main'])
    const [fromM, toM] = span ?? assert.fail(id), kmhAt = (m: number) => rows.find(([to]) => m <= to)?.[1] ?? assert.fail(`${id} ${m}`)
    assert.equal(kmhAt((fromM + toM) / 2), 35)
    assert.ok(kmhAt(fromM - 300) > 80 && kmhAt(toM + 150) > 80, id)
    assert.ok(rows.some(([, kmh, , from]) => kmh === 35 && from === 'inferred-cap'))
    const trip = city.ride(id)
    assert.ok(trip.opened > 0 && trip.worstM <= 0.5)
  }
})

test('没登记的交路一项不变', () => {
  const shapeOf = (net: Pick<CityNetwork, 'routes' | 'tracks'>, id: string) => { const { tracks: _tracks, ...route } = net.routes.find((own) => own.id === id) ?? assert.fail(id); return JSON.stringify([route, lineOf(net, id)]) }
  for (const { id } of plain.routes) assert.equal(shapeOf(network, id) === shapeOf(plain, id), ![IN, OUT].includes(id), id)
  assert.equal(plain.berths, undefined)
  assert.equal(readCityBerths('shenzhen'), null)
})

test('登记坏了就报出来：没有这条交路、接不上、写重、缺轨道、急折', () => {
  const spoil = (change: (record: { -readonly [key in keyof CityBerthRecord]: CityBerthRecord[key] }, own: { file: { records: CityBerthRecord[] }; evidence: CityBerths['evidence'] }) => void) => () => {
    const own = structuredClone(berths) as unknown as Parameters<typeof change>[1]; change(own.file.records[0] ?? assert.fail(), own) // 坏样例要改只读的项
    return buildCityNetwork(source, pack, own as unknown as CityBerths)
  }
  assert.doesNotThrow(spoil(() => {}))
  assert.throws(spoil((own) => { own.route = '3-nowhere-to-nowhere' }), /没有交路 3-nowhere-to-nowhere/)
  assert.throws(spoil((own) => { own.after = 1 }), /节点 1 不在原来的中线上/)
  assert.throws(spoil((own) => { own.path = [...own.path].reverse() }), /接不上/)
  assert.throws(spoil((own) => { own.station = '同和' }), /离原来的停车点/)
  assert.throws(spoil((_, { file }) => { file.records.push(file.records[0] ?? assert.fail()) }), /写重/)
  assert.throws(spoil((own, { evidence }) => { evidence.elements = evidence.elements.filter(({ id }) => id !== own.path[0]?.way) }), /615862159/)
  assert.throws(spoil((_, { evidence }) => { const { line } = evidence.elements.find(({ id }) => id === 896169166) ?? assert.fail(); if (line) { line[4] = (line[4] ?? 0) + 3000; line[6] = (line[6] ?? 0) - 3000 } }), /急折/)
})

test('登记的开门侧和车门资料不一样就拦下', () => {
  assert.deepEqual(berthDoorProblems('guangzhou', files.doors, network), [])
  const doors = structuredClone(files.doors) as { lines: unknown }, text = JSON.stringify(doors).replace(/"side":"both"/g, '"side":"left"')
  assert.match(berthDoorProblems('guangzhou', JSON.parse(text), network).join(), /体育西路|line3-tiyu-xilu-arrive.*both.*left/)
})

// 成都 19 号线龙泉山隧道有一段地图没画线形。登记写在用例里，不靠那座城登记了什么
const LONG = '19-jinxing-to-tianfu-international-airport-north', SHORT = '19-jinxing-to-tianfu-railway-station', cd = readFiles('chengdu').pack as CityPack, cdSource = readCity('chengdu', 'source/metro') as CitySourceFile, cdPlain = buildCityNetwork(cdSource, cd)
const INNER: { type: 'way'; id: number; tags: Record<string, string>; marks: [number, number][]; line: number[] } = { type: 'way', id: 1227149638, tags: { railway: 'subway', tunnel: 'yes', layer: '-3' }, marks: [[0, 9024957018], [4, 9071111389]], line: [304598176, 1040374061, -27202, 10012, -19817, 7098, -23672, 8479, -28109, 9877] }
const wayOf = (id: number) => cdSource.elements.find((own) => own.type === 'way' && own.id === id) ?? assert.fail(String(id))
/** 一条换股道登记；换的是哪条交路、从哪到哪、走哪条轨道由各条用例写 */
const chengdu = (route: string, station: string, after: number, before: number, way: typeof INNER): CityBerths => {
  const [record] = berths.file.records, own = { ...(record ?? assert.fail()), id: 'line19-test', route, station, after, before, path: [{ way: way.id, from: after, to: before }], turnout: { kmh: 35, ways: [], source: 'gb-50157-turnout', note: '用例' } }
  return { file: { ...berths.file, records: [own] }, evidence: { ...berths.evidence, elements: [way] } }
}
const routeIn = (net: Pick<CityNetwork, 'routes'>, id: string) => net.routes.find((own) => own.id === id) ?? assert.fail(id)

test('有没画线形段的交路也能换股道：那一段还标着没画，折点原样，里程跟着前面多走的路变', () => {
  const made = buildCityNetwork(cdSource, cd, chengdu(LONG, '正兴湾', 9024957018, 9071111389, INNER)), was = routeIn(cdPlain, LONG), now = routeIn(made, LONG), [[fromM, toM] = assert.fail()] = now.unshaped ?? assert.fail('没画的那段丢了'), [[oldFrom, oldTo] = assert.fail()] = was.unshaped ?? assert.fail()
  assert.notEqual(now.lengthM, was.lengthM)
  assert.ok(Math.abs(fromM - oldFrom - (now.lengthM - was.lengthM)) < 0.03 && Math.abs(toM - oldTo - (now.lengthM - was.lengthM)) < 0.03, `${fromM} ${toM}`)
  assert.deepEqual([now.unshaped?.length, now.checks.longestSegmentM], [1, was.checks.longestSegmentM])
  const drawn = (net: Pick<CityNetwork, 'routes' | 'tracks'>) => lineOf(net, LONG).find(({ way }) => way === 817180643)
  assert.deepEqual(drawn(made), drawn(cdPlain))
  const others = (net: Pick<CityNetwork, 'routes' | 'tracks'>) => net.routes.filter(({ id }) => id !== LONG).map(({ tracks: _tracks, ...own }) => [own, lineOf(net, own.id)])
  assert.deepEqual(others(made), others(cdPlain))
})

test('小交路截不到没画线形的那段，换了股道也不标', () => {
  const now = routeIn(buildCityNetwork(cdSource, cd, chengdu(SHORT, '正兴湾', 9024957018, 9071111389, INNER)), SHORT), was = routeIn(cdPlain, SHORT)
  assert.equal(now.unshaped, undefined)
  assert.ok(Math.abs(now.lengthM - was.lengthM) > 0.01 && Math.abs(now.lengthM - was.lengthM) < 5)
})

test('接的正线在地图上画反了，照线网掉过头的方向认，也换得过去', () => {
  const back = '19-tianfu-international-airport-north-to-jinxing', west: typeof INNER = { ...INNER, id: 1227149637, marks: [[0, 9024957031], [4, 9071111384]], line: [304598934, 1040375876, -27642, 9600, -19794, 7011, -23726, 8403, -28053, 10209] }
  assert.ok(cdPlain.findings.some(({ route, kind, note }) => route === back && kind === 'flipped-way' && note.includes('974589115')))
  const made = buildCityNetwork(cdSource, cd, chengdu(back, '正兴湾', 9071111384, 9024957031, west)), points = lineOf(made, back).map((own) => unpackLine(own.points))
  points.slice(1).forEach((own, i) => { assert.deepEqual(own[0], points[i]?.at(-1), `第 ${i + 1} 段`) })
  assert.ok(lineOf(made, back).some(({ way }) => way === west.id) && routeIn(made, back).checks.sharpestTurnDeg <= routeIn(cdPlain, back).checks.sharpestTurnDeg)
})

test('换股道的位置落在没画线形的一段里就报错，不拿登记的轨道补出线形', () => {
  // 隧道那条轨道起，一直换到三岔站外；中间那段补一个折点，冒充查到了线形
  const ways = [817180643, 817180638, 851979233, 1104083090, 817180642, 817180641, 815453132, 815453131, 964512800, 1393428080, 964249991], points: Pair[] = []
  for (const way of ways) {
    const line = unpackLine(wayOf(way).line ?? assert.fail()), last = points.at(-1), first = unpackLine(wayOf(ways[1] ?? 0).line ?? assert.fail())
    // 头一条看它哪一头接着第二条，往后的看哪一头接着前一条
    const isBack = last ? String(line[0]) !== String(last) : first.some((point) => String(point) === String(line[0]))
    if (isBack) line.reverse()
    points.push(...line.slice(last ? 1 : 0))
  }
  const at = points.findIndex((point, i) => { const next = points[i + 1]; return next !== undefined && Math.hypot(next[0] - point[0], (next[1] - point[1]) * 0.86) / 90 > 3000 }), a = points[at] ?? assert.fail(), b = points[at + 1] ?? assert.fail()
  points.splice(at + 1, 0, [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)])
  const made: typeof INNER = { ...INNER, id: 1, marks: [[0, 7632069441], [points.length - 1, 8919123716]], line: packLine(points) }
  assert.throws(() => buildCityNetwork(cdSource, cd, chengdu(LONG, '三岔', 7632069441, 8919123716, made)), /落在没画线形的一段里/)
})

// 提取包没收的渡线从 Overture 补。坐标手抄自 2026-12-16.0 版 way/1220951406，中间一点是郑州莲湖站北自己编号的接点
const crossover: OvertureSegment = { id: 'x', class: 'subway', rec: ['w1220951406@1'], shape: '{"type":"LineString","coordinates":[[113.5350129,34.72491],[113.5350976,34.7252892],[113.5350922,34.7260013]]}', rail_flags: [{ values: ['is_tunnel'], between: null }], level_rules: [{ value: -1, between: null }] }

test('Overture 的渡线：坐标一位不差才认节点，桥隧和层照它写', () => {
  const placed = overtureNodes([{ id: -2, at: [347252892, 1135350976], note: '用例' }, { id: -3, at: [347252893, 1135350976], note: '差一位' }]), { element, note } = overtureElement(1220951406, [crossover], placed)
  assert.deepEqual(element.marks, [[1, -2]])
  assert.deepEqual(element.tags, { railway: 'subway', tunnel: 'yes', layer: '-1' })
  assert.deepEqual(unpackLine(element.line ?? assert.fail())[1], [347252892, 1135350976])
  assert.deepEqual(note, { way: 1220951406, version: 1, id: 'x' })
})

test('Overture 的线段说不清是哪一条、只写了一段桥隧、编号写错，都报出来', () => {
  const none = new Map<number, Pair>(), read = (change: Partial<OvertureSegment>, way = 1220951406) => () => overtureElement(way, [{ ...crossover, ...change }], none)
  assert.throws(read({}, 122095140), /都没有 way\/122095140/)
  assert.throws(read({ rec: ['w1220951406@1', 'w7@1'] }), /不是单独一条线段/)
  assert.throws(() => overtureElement(1220951406, [crossover, crossover], none), /不是单独一条线段/)
  assert.throws(read({ rail_flags: [{ values: ['is_tunnel'], between: [0, 0.5] }] }), /只写了一段/)
  assert.throws(read({ shape: '{"type":"Point","coordinates":[1,2]}' }), /不是一条折线/)
  assert.throws(() => overtureNodes([{ id: 5, at: [0, 0], note: '' }]), /负整数/)
  assert.throws(() => overtureNodes([{ id: -1, at: [0, 0], note: '' }, { id: -1, at: [0, 1], note: '' }]), /写重/)
})

test('补了线段的四座城：五座折返站换过股道，登记和车门资料一样，来源写明哪几条是补的', () => {
  for (const [id, records, ways] of [['tianjin', 1, [1466166319]], ['zhengzhou', 1, [1220951405, 1220951406, 1220951407]], ['dalian', 2, [813842533, 1152757000]], ['chongqing', 1, [1112341020]]] as const) {
    const own = readFiles(id), net = own.network as CityNetwork, { overture } = readCityBerths(id)?.evidence ?? assert.fail(id)
    assert.equal(net.berths?.length, records, id)
    assert.deepEqual(overture?.segments.map(({ way }) => way), ways, id)
    assert.deepEqual(berthDoorProblems(id, own.doors, net), [], id)
    for (const way of ways) assert.ok(net.sources['osm-berths']?.caveat?.includes(`way/${way}`), `${id} ${way}`)
  }
})
