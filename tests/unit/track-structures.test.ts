import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CITIES } from '../../src/line/cities.ts'
import type { CityNetwork } from '../../src/line/city-pack.ts'
import { sourceGaps } from '../../src/line/city-pack.ts'
import { packLine, unpackLine, type Pair } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroRoute, ShanghaiNetwork, Track } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { alongBridge, kindOf, pick, spansOf, structuresOf, type Found, type Piece } from '../../tools/city-structures.ts'
import type { OsmPack } from '../../tools/street-pbf.ts'
import { lengthOf, readStructures, withCuttings, withStructures, type StructureFile } from '../../tools/track-structures.ts'
import { plainCity, plainShanghai } from '../helpers/plain-network.ts'

// H1：把隧道、桥、路堑按位置套到股道上。只切不挪；上下叠着的两层各套各的。
const track = (way: number, points: readonly Pair[]): Track => ({ way, structure: 'unknown', level: 'public', source: 'own', layerTag: null, points: packLine([...points]) })
const file = (ways: StructureFile['ways']): StructureFile => ({ schema: 'itrain.track-structures/1', note: '', sources: { map: {} }, source: 'map', ways })
const routeOf = (id: string, opposite: string, tracks: number[], lengthM: number): MetroRoute => ({ id, opposite, line: 'x', loop: null, stops: [], tracks, lengthM }) as unknown as MetroRoute // 只用得到这几格
const there: Pair[] = [[0, 0], [30_000, 0], [60_000, 1000], [100_000, 1000]], back = [...there].reverse()
const network = { sources: {}, tracks: [track(1, there), track(2, back)], routes: [routeOf('out', 'in', [0], 1000), routeOf('in', 'out', [1], 1000)] }
const whole = lengthOf(there)

test('切开：头一截留在原来的下标，次序顺着走，长度一分不差；反方向存的同一份也对', () => {
  const spans = [[200, 'elevated', 1], [455, 'cutting', 2], [whole, 'underground', 3]] as const
  const cut = withStructures(network, file([1, 2].map((way) => ({ way, lengthM: Math.round(whole * 100) / 100, spans })))), kinds = (id: number) => (cut.routes[id]?.tracks ?? []).map((i) => { const own = cut.tracks[i]; return own?.isCutting ? 'cutting' : own?.structure })
  assert.deepEqual([kinds(0), kinds(1)], [['elevated', 'cutting', 'underground'], ['underground', 'cutting', 'elevated']])
  assert.deepEqual([cut.routes[0]?.tracks[0], cut.routes[1]?.tracks[0]], [0, 1])
  for (const [i, line] of [there, back].entries()) {
    const parts = (cut.routes[i]?.tracks ?? []).map((k) => unpackLine(cut.tracks[k]?.points ?? []))
    assert.deepEqual([parts[0]?.[0], parts.at(-1)?.at(-1)], [line[0], line.at(-1)])
    parts.slice(1).forEach((own, k) => { assert.deepEqual(own[0], parts[k]?.at(-1)) })
    assert.ok(Math.abs(parts.reduce((sum, own) => sum + lengthOf(own), 0) - whole) < 0.001)
  }
  assert.ok(cut.tracks.every(({ level, source }) => level === 'inferred' && source === 'map'))
})
test('站台在路堑里的几截改成路堑：只改写明的里程，依据跟着换；里程超出就不收', () => {
  const plain = file([{ way: 1, lengthM: Math.round(whole * 100) / 100, spans: [[200, 'cutting', 1], [300, 'underground', 1], [whole, 'surface', 2]] }]), change = (fromM: number, toM: number) => withCuttings(plain, { sources: { book: {} }, stations: [{ station: 's', source: 'book', note: '站台露天', pieces: [[1, fromM, toM]] }] })
  assert.deepEqual(change(200, 400).ways[0]?.spans, [[200, 'cutting', 1], [300, 'cutting', 1, 's'], [400, 'cutting', 2, 's'], [whole, 'surface', 2]])
  const { tracks, sources } = withStructures(network, change(200, 400))
  assert.deepEqual(tracks.filter(({ note }) => note === '站台露天').map(({ structure, isCutting, source }) => [structure, isCutting, source]), [['surface', true, 'book'], ['surface', true, 'book']])
  assert.deepEqual(Object.keys(sources), ['map', 'book'])
  assert.throws(() => change(900, 5000), /要重做/)
})
test('编号不在线网里、长度对不上，都不收', () => {
  assert.throws(() => withStructures(network, file([{ way: 9, lengthM: 1, spans: [[1, 'surface', 0]] }])), /不在线网里/)
  assert.throws(() => withStructures(network, file([{ way: 1, lengthM: 900, spans: [[900, 'surface', 0]] }])), /要重做/)
})

const piece = (kind: Piece['kind'], ay: number, dx: 1 | -1 = 1): Piece => ({ ax: dx > 0 ? 0 : 100, ay, dx, dy: 0, longM: 100, kind })
test('上下叠着的两层：各认自己那个方向的一股，不套到另一层上', () => {
  const upper = piece('elevated', 0.2), lower = piece('surface', 0, -1), all = [upper, lower]
  assert.equal(pick(50, 0, 1, 0, [upper, lower], all)?.kind, 'elevated')
  assert.equal(pick(50, 0, -1, 0, [upper, lower], all)?.kind, 'surface')
  // 本车次的股道没套上，旁边两层写的又不一样，就不猜
  assert.equal(pick(50, 0, 1, 0, [], all), null)
  assert.equal(pick(50, 0, 1, 0, [], [upper])?.kind, 'elevated')
})
test('横向差过 5 m 的不套；另核过的才放宽', () => {
  const far = [piece('elevated', 5.2)]
  assert.equal(pick(50, 0, 1, 0, far, far), null)
  assert.equal(pick(50, 0, 1, 0, far, [], 8)?.kind, 'elevated')
})
test('站表也说不出的几段放宽到 20 m：只认本车次同方向的，别的线近一些也不认；已经知道的照旧 5 m', () => {
  // 本线在 12 m 外，前半地下、后半高架；别的线在 7 m 外，写地面
  const spots: Pair[] = [[0, 12], [500, 12], [1000, 12], [0, -7], [1000, -7]], way = (id: number, refs: number[], tags: Record<string, string>) => ({ id, refs, tags })
  const relation = (id: number, ref: string, ids: number[]) => ({ id, tags: { ref }, members: ids.map((own) => ({ type: 'way' as const, ref: own, role: '' })) })
  const osm: OsmPack = {
    nodes: [], ways: [way(1, [0, 1], { tunnel: 'yes' }), way(2, [1, 2], { bridge: 'yes' }), way(3, [3, 4], {})], relations: [relation(1, 'X', [1, 2]), relation(2, 'Y', [3])],
    at: (id) => { const own = spots[id]; return own ? { lon: own[0], lat: own[1] } : null },
  }
  const laid = (structure: Track['structure']) => structuresOf({ tracks: [{ ...track(1, [[0, 0], [100_000, 0]]), structure }], routes: [routeOf('out', 'in', [0], 1000)] }, osm, ({ lon, lat }) => ({ x: lon, y: lat }))
  assert.deepEqual(laid('unknown').flatMap(({ spans }) => spans), [[500, 'underground', 12], [1000, 'elevated', 12]])
  assert.deepEqual(laid('underground'), [])
})
test('桥套到一半、线形偏开了，顺着同一股桥认到桥头；到洞口就停，不隔着空的跳过去', () => {
  const near: Found = { kind: 'elevated', offM: 2 }, far: Found = { kind: 'elevated', offM: 9 }, dark: Found = { kind: 'underground', offM: 1 }
  const cells = [near, null, null, null, dark, null, near], back = [null, null, near]
  alongBridge(cells, [near, far, far, null, null, null, near])
  assert.deepEqual(cells, [near, far, far, null, dark, null, near])
  alongBridge(back, [null, far, near])
  assert.deepEqual(back, [null, far, near])
})
test('标签：盖着的低层算隧道，路堑单算；隧道边上认错的露天短截不要', () => {
  assert.deepEqual([kindOf({ tunnel: 'yes', cutting: 'yes' }), kindOf({ covered: 'yes', layer: '-1' }), kindOf({ bridge: 'viaduct' }), kindOf({ cutting: 'yes' }), kindOf({ bridge: 'no' })], ['underground', 'underground', 'elevated', 'cutting', 'surface'])
  const cells = (count: number, own: Found | null): (Found | null)[] => Array.from({ length: count }, () => own), dark: Found = { kind: 'underground', offM: 1 }
  assert.deepEqual(spansOf([...cells(80, dark), ...cells(20, { kind: 'surface', offM: 4.9 })], 250), [[250, 'underground', 4.9]])
  assert.equal(spansOf([...cells(80, dark), ...cells(20, { kind: 'surface', offM: 1 })], 250).length, 2)
})

test('叠着的两层不并成一样高：上面写高架、下面写地面', () => {
  const rise: TrackRise = { schema: 'itrain.city-track-rise/1', network: '', platforms: { x: [0, 0] }, roads: [], waters: [] }
  const laid = (upper: Track['structure'], lower: Track['structure']) => createTrackHeights({ tracks: [{ ...track(1, there), structure: upper }, { ...track(2, back), structure: lower }], routes: network.routes }, rise)
  const two = laid('elevated', 'surface'), one = laid('surface', 'surface')
  assert.ok(two.along('out')(500) - two.along('in')(500) > 8)
  assert.equal(one.along('out')(500), one.along('in')(500))
})

/** 键按字母排好，才能逐字比 */
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).filter(([, own]) => own !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, own]) => [key, sorted(own)])) : value)
const read = <T>(city: string, name: string): T => JSON.parse(readFileSync(new URL(`../../data/${city}/${name}.json`, import.meta.url), 'utf8')) as T
test('纽约：站序、里程、线长和没切以前一样，只是轨道切细了', () => {
  const after = read<CityNetwork>('newyork', 'network'), before = plainCity('newyork', after.hash)
  assert.equal(JSON.stringify(sorted(after)), JSON.stringify(sorted(withStructures(before, readStructures('newyork')))))
  const bare = ({ tracks, through, ...rest }: MetroRoute) => ({ ...rest, tracks: tracks.length > 0, through: through && { ...through, tracks: through.tracks.length > 0 } })
  assert.equal(JSON.stringify(after.routes.map(bare)), JSON.stringify(before.routes.map(bare)))
  assert.deepEqual(after.stations, before.stations)
  const [a, b] = [createShanghaiRoutes(before), createShanghaiRoutes(after)]
  for (const { id } of before.routes) assert.equal(Math.round(a.route(id).lengthM * 100), Math.round(b.route(id).lengthM * 100), id)
})
for (const [city, name] of [['moscow', '莫斯科'], ['nanjing', '南京'], ['hangzhou', '杭州'], ['chongqing', '重庆'], ['london', '伦敦'], ['zhengzhou', '郑州'], ['tianjin', '天津'], ['beijing', '北京'], ['tokyo', '东京'], ['guangzhou', '广州']] as const) test(`${name}：补上的结构只把轨道切细，站序、里程和线长一样`, () => {
  const after = read<CityNetwork>(city, 'network'), before = plainCity(city, after.hash)
  assert.equal(JSON.stringify(sorted(after)), JSON.stringify(sorted(withStructures(before, readStructures(city)))))
  assert.deepEqual(after.stations, before.stations)
  for (const [index, route] of before.routes.entries()) assert.ok(Math.abs((after.routes[index]?.lengthM ?? 0) - route.lengthM) < 0.01, route.id)
})
test('纽约：每一段写了横向差，超过 5 m 的都写了理由，最多 20 m；威尔逊大道两个方向不在同一层', () => {
  const own = readStructures('newyork') ?? assert.fail('没有'), data = read<ShanghaiNetwork>('newyork', 'network'), routes = createShanghaiRoutes(data)
  assert.deepEqual(sourceGaps('newyork/track-structures.json', own), [])
  // 站表也说不出是什么的几段，和顺着一股桥认到桥头的，放宽到 20 m；别的照旧 5 m
  const open = new Set(plainCity('newyork', data.hash).tracks.filter(({ structure }) => structure === 'unknown').map(({ way }) => way))
  for (const { way, spans, note } of own.ways) for (const [, kind, offM] of spans) assert.ok(kind === null ? offM === null : offM !== null && offM <= (note ? 8 : open.has(way) || kind === 'elevated' ? 20 : 5), String(way))
  for (const { note } of data.tracks) { const offM = Number(/横向最多差 ([\d.]+) m/.exec(note ?? '')?.[1] ?? 0); if (offM > 5) assert.match(note ?? '', /两份线形在这里偏得多/) }
  assert.deepEqual(data.tracks.filter(({ structure }) => structure === 'unknown'), [])
  const at = (id: string) => { const route = routes.route(id); return route.poseAt((route.info.stops.find(({ station }) => station.endsWith('/wilson-av')) ?? assert.fail(id)).m - 60).structure }
  // 曼哈顿桥布鲁克林一头：四股在同一处进洞
  const bridge = own.ways.find(({ way }) => way === 1283)?.spans.find(([, kind]) => kind === 'elevated')?.[0] ?? 0
  assert.ok(Math.abs(bridge - 908) < 25, String(bridge))
  assert.deepEqual([at('l-8-av-canarsie-to-canarsie-rockaway-pkwy'), at('l-canarsie-rockaway-pkwy-to-8-av-canarsie')], ['elevated', 'surface'])
})
test('在线的几座城没有写未知的敷设；照地图标签补的只补原来的未知，写明标签和理由', () => {
  for (const { id } of CITIES) assert.deepEqual(read<CityNetwork>(id, 'network').tracks.filter(({ structure }) => structure === 'unknown').map(({ way }) => way), [], id)
  const plain = { shanghai: plainShanghai(read<ShanghaiNetwork>('shanghai', 'network')), ...Object.fromEntries(['beijing', 'tokyo', 'guangzhou', 'moscow'].map((city) => [city, plainCity(city, '')])) }
  for (const [city, { tracks }] of Object.entries(plain)) {
    const own = readStructures(city) ?? assert.fail(city), was = new Map(tracks.map(({ way, structure }) => [way, structure]))
    assert.deepEqual(sourceGaps(`${city}/track-structures.json`, own), [])
    for (const { way, note, source = own.source } of own.ways) if (source === 'osm-structure') { assert.equal(was.get(way), 'unknown', `${city} ${way}`); assert.match(note ?? '', /^地图：.*推定$/) }
  }
})
test('莫斯科：和地图标签说法不同的只有卢日尼基大桥北头一股，两种说法都写着；两股在同一处进洞', () => {
  const own = readStructures('moscow') ?? assert.fail('没有'), [odd, ...rest] = own.ways.filter(({ source }) => source !== undefined && source !== own.source)
  assert.deepEqual([odd?.way, odd?.source, rest.length], [104174701, 'twin-track', 0])
  assert.match(odd?.note ?? '', /地图：tunnel=yes.*并排的另一股.*推定$/)
  const { tracks } = read<CityNetwork>('moscow', 'network'), endOf = (way: number, isLast: boolean) => { const track = tracks.find((own) => own.way === way && own.structure === 'elevated') ?? assert.fail(String(way)); return unpackLine(track.points).at(isLast ? -1 : 0) ?? assert.fail(String(way)) }
  const [a, b] = [endOf(104174701, true), endOf(82203805, false)]
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) / 100 < 30)
})
test('上海：11 号线昌吉东路照地面画，两种说法都写着，西边照旧上高架', () => {
  const data = read<ShanghaiNetwork>('shanghai', 'network'), heights = createTrackHeights(data, read<TrackRise>('shanghai', 'track-rise')), own = readStructures('shanghai') ?? assert.fail('没有')
  assert.equal(JSON.stringify(sorted(data)), JSON.stringify(sorted(withStructures(plainShanghai(data), own))))
  const sourced = own.ways.filter(({ source }) => source === undefined)
  assert.equal(sourced.length, 2)
  for (const { note } of sourced) assert.match(note ?? '', /地图把站台一段写成高架.*车站条目写地面车站/)
  for (const route of data.routes) { const stop = route.stops.find(({ station }) => station === '11/east-changji-road'); if (!stop) continue; const y = heights.along(route.id)(stop.m); assert.ok(y > 0.5 && y < 1.2, `${route.id} ${y}`) }
  assert.ok(heights.along('11-disney-resort-to-huaqiao')(64_500) > 10)
})
