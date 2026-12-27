import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { sourceGaps } from '../../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { RealRoad } from '../../src/line/street-tiles.ts'
import type { PartStyle, StreetStyle } from '../../src/line/street-style.ts'
import { styleProblems, type Known } from '../../src/line/street-style-check.ts'
import { realBody, type BuildingUse, type FrontWall, type RealShape } from '../../src/world/building-body.ts'
import { frontsOf } from '../../src/world/building-fronts.ts'
import { partMaterial, wallMaterial, type BuildingUniforms } from '../../src/world/building-material.ts'
import { KIND, roofGroups, TRIANGLES, wallGroups, type Group } from '../../src/world/building-parts.ts'
import { STYLES } from '../../src/world/building-styles.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { FACE } from '../../src/world/street-kit.ts'
import { dyesOf, FIXTURES, fixtureOf, paintOf, type FixtureKind } from '../../src/world/street-models.ts'
import { roadPaint } from '../../src/world/street-paint.ts'
import { furnish } from '../../src/world/street-furnish.ts'
import { createNet, waysOfTiles } from '../../src/world/street-net.ts'
import { bridgeAt, layBridges, legsOf, lowOf, ownBridges, partsOf } from '../../src/world/bridge-style.ts'
import { bridgeRuns, levelled, openTracks, thinned } from '../../src/world/city-viaducts.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { boxMaterial } from '../../src/world/city-building.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import { Vector4 } from 'three'

// 每座城自己的楼和路：资料齐不齐，照着画出来的对不对；没有资料的上海和原来一样。

const READY = ['newyork', 'tokyo', 'moscow', 'hongkong', 'singapore', 'london', 'osaka', 'bangkok', 'kualalumpur'] as const
/** 只写了几类楼，其余照上海的城 */
const PARTLY = ['guangzhou', 'beijing', 'shenzhen'] as const
const USES: readonly BuildingUse[] = ['house', 'lane', 'slab', 'tower', 'office', 'shop', 'mall', 'school', 'hospital', 'works', 'station', 'public', 'shed', 'other', 'crown']
const KNOWN: Known = { styles: STYLES, uses: USES, kinds: Object.keys(KIND), faces: Object.keys(FACE), fixtures: Object.keys(FIXTURES) }
const fileOf = (city: string): URL => new URL(`../../data/${city}/street-style.json`, import.meta.url), read = (city: string): unknown => JSON.parse(readFileSync(fileOf(city), 'utf8'))
const styleOf = (city: string): StreetStyle => read(city) as StreetStyle // 格式由下面第一条用例查
const networkOf = (city: string): MetroNetwork => JSON.parse(readFileSync(new URL(`../../data/${city}/network.json`, import.meta.url), 'utf8')) as MetroNetwork // 格式由线网的用例查
afterEach(() => { dressCity(null); layBridges(undefined, networkOf('newyork')) })

test('街道样子的资料齐全、来源写全、压缩后不超过 30 KB；上海没有这份', () => {
  for (const city of [...READY, ...PARTLY]) {
    assert.deepEqual(styleProblems(read(city), city, KNOWN), [])
    assert.deepEqual(sourceGaps(`${city}/street-style.json`, read(city)), [])
    assert.ok(gzipSync(readFileSync(fileOf(city))).length <= 30_000)
  }
  assert.ok(!existsSync(fileOf('shanghai')), '上海照原来的画')
})
test('开放的城，入口和清单都登记了街道样子', () => {
  for (const { id, files } of [GUANGZHOU, SHENZHEN]) {
    const { files: listed } = JSON.parse(readFileSync(new URL(`../../data/${id}/manifest.json`, import.meta.url), 'utf8')) as { readonly files: readonly { readonly name: string }[] } // 清单由 city-build.ts 写
    assert.ok(files['street-style'] && listed.some(({ name }) => name === 'street-style'), id)
  }
})
test('写坏了查得出来', () => {
  const broken = (change: (own: StreetStyle & Record<string, never>) => void): string[] => { const own = structuredClone(styleOf('newyork')) as StreetStyle & Record<string, never>; change(own); return styleProblems(own, 'newyork', KNOWN) }
  assert.match(broken((own) => { Object.assign(own.buildings.types[0] ?? {}, { level: '真实' }) }).join(), /没写等级/)
  assert.match(broken((own) => { Object.assign(own.buildings.types[0] ?? {}, { draw: '宫殿' }) }).join(), /不认识/)
  assert.match(broken((own) => { Object.assign(own.buildings, { types: own.buildings.types.slice(0, 3) }) }).join(), /没有合适的类/)
  assert.match(broken((own) => { Object.assign(own.shops, { words: ['DELI'] }) }).join(), /32 个/)
  assert.match(broken((own) => { Object.assign(own.roads, { centre: '黄' }) }).join(), /颜色/)
})

const box = (w: number, d: number): RealShape['ring'] => [{ x: 0, z: 0 }, { x: 0, z: d }, { x: w, z: d }, { x: w, z: 0 }]
const shapes: readonly RealShape[] = USES.flatMap((use, i) => [4, 9, 14, 22, 40, 90, 200].map((heightM, k) => ({ id: i * 1000 + k * 37 + 5, ring: box(8 + k * 5, 14 + i), heightM, use })))
const groupsOf = (shape: RealShape, faces?: (wall: FrontWall) => boolean): readonly Group[] => { const body = realBody(shape, faces); return body ? [...wallGroups(body, 1), ...roofGroups(body, 1)] : [] }
const uniforms = createCityUniforms(), own: BuildingUniforms = { forms: { value: null as never }, signs: { value: null }, partScale: { value: 1 }, realM: { value: 0 } }
/** 画面用到的一切：楼、部件、街具、车色、着色器 */
const everything = (): string => JSON.stringify([shapes.map((shape) => [realBody(shape, () => true), groupsOf(shape, () => true)]), (Object.keys(FIXTURES) as FixtureKind[]).map((kind) => [fixtureOf(kind), dyesOf(kind, 0.4)]), (['sedan', 'taxi', 'bus', 'ebike'] as const).map((kind) => paintOf(kind, 0.3)), [roadPaint(uniforms, { value: new Vector4() }), wallMaterial(uniforms, own), partMaterial(uniforms, own)].map(({ fragmentShader, vertexShader }) => [fragmentShader, vertexShader])])

test('东京的电线杆立在路边、隔三十米左右一根，线从一根拉到下一根；埋了线的地方没有', () => {
  dressCity(styleOf('tokyo'), 'left')
  const alley = (z: number) => ({ id: 5, points: [{ x: 9000, z }, { x: 9300, z }], class: 'residential', widthM: 4, lanes: 1, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [-1, -1] }) as unknown as RealRoad, kind = { id: 'town', lampM: 40, busShare: 0, truckShare: 0, carsPerKm: 5, front: {} } as never
  const placed = (own: RealRoad, dx: number) => { const road = { ...own, points: own.points.map(({ x, z }) => ({ x: x + dx, z: -z })) }, work = furnish(createNet(waysOfTiles([{ key: 't', roads: [road], buildings: [], areas: [], junctions: [], spots: [], box: [0, 0, 1, 1] }], () => kind)), [], () => true); for (;;) { const step = work.next(); if (step.done) return step.value.fixtures } }
  const all = placed(alley(3000), 0), poles = all.filter((own) => own.kind === 'wirePole'), wires = all.filter((own) => own.kind === 'wire')
  assert.ok(poles.length >= 9 && wires.length === poles.length - 1, `${poles.length} 根杆，${wires.length} 段线`)
  wires.forEach((wire, i) => { const [a, b] = [poles[i], poles[i + 1]]; assert.ok(a && b && Math.abs(Math.hypot(a.x - b.x, a.z - b.z) - (wire.size?.[0] ?? 0)) < 0.01 && Math.abs((a.x + b.x) / 2 - wire.x) < 0.01) })
  assert.equal(placed(alley(3000), -5050).filter((own) => own.kind === 'wirePole').length, 0, '银座的线已经埋了')
})
test('没有自己资料的城，换来换去还是原来那一套；着色器里没有混进别城的东西', () => {
  const before = everything()
  dressCity(styleOf('newyork'))
  assert.notEqual(everything(), before)
  dressCity(null)
  assert.equal(everything(), before)
  assert.ok(!/undefined|\[object/.test(before))
})
for (const city of READY) test(`${city}：每种用途、高矮的楼都有样子，颜色和层高在资料里，附件不出墙`, () => {
  const style = styleOf(city)
  dressCity(style)
  assert.ok(!/undefined|NaN|\[object/.test(everything()))
  for (const shape of shapes) {
    const body = realBody(shape), type = body?.look.own
    assert.ok(body && type && type.uses.includes(shape.use) && shape.heightM >= type.heightM[0] && shape.heightM < type.heightM[1], `${shape.use} ${shape.heightM}`)
    assert.equal(body.look.cooled + body.look.period, 0)
    for (const { data, onWall } of groupsOf(shape)) for (let i = 0; i < data.length; i += 16) { const [x = 0, z = 0, y = 0, , w = 0, h = 0] = data.slice(i, i + 6); assert.ok(w > 0 && h > 0 && y >= -0.2 && x > -0.5 && z > -0.5, `${type.id} ${[x, z, y, w, h]}`); if (onWall) assert.ok(y + h < body.topM + 2, `${type.id} 高到 ${y + h}`) }
  }
})
for (const city of PARTLY) test(`${city}：只有写了的几类楼换样子，圈外的楼、路、街具和招牌同上海一样`, () => {
  const style = read(city) as PartStyle, spots = [{ x: 0, z: 0 }, ...style.buildings.types.flatMap(({ within = [] }) => within.map(([x, z]) => ({ x, z })))] // 格式由第一条用例查
  const street = { id: 1, points: [], class: 'tertiary', widthM: 10, lanes: 2, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [-1, -1] }
  // 又长又薄的墙、特别大的石台、长长的朝房，也各来一个
  const samples: readonly RealShape[] = [...shapes, { id: 9001, ring: box(40, 3), heightM: 7, use: 'other' }, { id: 9002, ring: box(120, 7), heightM: 10, use: 'works' }, { id: 9003, ring: box(80, 50), heightM: 7, use: 'other' }, { id: 9004, ring: box(200, 14), heightM: 7, use: 'other' }]
  const bodies = () => spots.flatMap((at) => { const road = { ...street, points: [{ x: at.x - 60, z: at.z + 26 }, { x: at.x + 90, z: at.z + 26 }] } as unknown as RealRoad; return samples.map((shape) => realBody({ ...shape, ring: shape.ring.map(({ x, z }) => ({ x: x + at.x, z: z + at.z - 14 })) }, frontsOf([road]))) }) // 路上别的字段这里用不到
  const before = bodies(), paint = (): string => JSON.stringify([(Object.keys(FIXTURES) as FixtureKind[]).map((kind) => [fixtureOf(kind), dyesOf(kind, 0.4)]), (['sedan', 'taxi', 'bus', 'ebike'] as const).map((kind) => paintOf(kind, 0.3)), roadPaint(uniforms, { value: new Vector4() }).fragmentShader])
  const plain = paint()
  dressCity(style)
  assert.equal(paint(), plain)
  const used = new Set<string>()
  bodies().forEach((body, i) => {
    const type = body?.look.own
    if (!type) { assert.deepEqual(body?.look, before[i]?.look); return }
    used.add(type.id)
    if (type.within) assert.ok(body && type.within.some(([x, z, reachM]) => Math.hypot(x - body.x, z - body.z) < reachM), type.id)
    for (const { data } of wallGroups(body, 1)) for (let k = 0; k < data.length; k++) assert.ok(Number.isFinite(data[k]))
  })
  assert.deepEqual([...used].sort(), style.buildings.types.map(({ id }) => id).sort())
})
test('联排屋窄边朝街：朝街的一面是正面，有台阶；背着街的是背面', () => {
  dressCity(styleOf('newyork'))
  const road = { id: 1, points: [{ x: -40, z: 26 }, { x: 60, z: 26 }], class: 'residential', widthM: 10, lanes: 1, oneway: true, bridge: false, tunnel: false, layer: 0, ends: [-1, -1] } as unknown as RealRoad
  const body = realBody({ id: 77, ring: box(6, 14), heightM: 11, use: 'house' }, frontsOf([road]))
  assert.deepEqual(body?.walls.map(({ role, outZ }) => [role, Math.round(outZ)]).sort(), [[0, 1], [1, -1], [2, 0], [2, 0]].map(([role, out]) => [role, out]))
})
test('有了附件，三角形不比原来多一成：一件在多大一圈里看得见就算多少', () => {
  const count = (): number => { let sum = 0; for (const shape of shapes) for (const { shape: form, data } of groupsOf(shape)) for (let i = 7; i < data.length; i += 16) sum += TRIANGLES[form] * ((data[i] ?? 0) / 100) ** 2; return sum }, before = count()
  dressCity(styleOf('newyork'))
  assert.ok(count() <= before * 1.1, `${Math.round(count())} 比 ${Math.round(before)}`)
})

test('人行道窄，门前的台阶往回收，行人走的那一条让出来', () => {
  dressCity(styleOf('newyork'))
  for (const gapM of [2.6, 3, 3.5, 5]) {
    const road = { id: 1, points: [{ x: -40, z: 14 + gapM + 5 }, { x: 60, z: 14 + gapM + 5 }], class: 'residential', widthM: 10, lanes: 1, oneway: true, bridge: false, tunnel: false, layer: 0, ends: [-1, -1] } as unknown as RealRoad
    let seen = 0
    for (let id = 1; id < 30; id++) for (const { data, onWall, outZ } of ((body) => (body ? wallGroups(body, 1) : []))(realBody({ id, ring: box(18, 14), heightM: 11, use: 'house' }, frontsOf([road])))) if (onWall && outZ > 0.9) for (let i = 0; i < data.length; i += 16) {
      const [y = 0, deepM = 0] = [data[i + 2], data[i + 6]]
      if (y < 2.4 && deepM > 0.25) { seen++; assert.ok(gapM - deepM >= Math.min(2.1, gapM - 0.45), `人行道 ${gapM} 米，台阶伸出 ${deepM.toFixed(2)}`) }
    }
    assert.ok(seen > 0)
  }
})
test('纽约的高架：皇后大道一段是拱，运河上和海边两段包着混凝土，其余是钢排架；没有资料就不走这里', () => {
  const network = networkOf('newyork'), style = styleOf('newyork'), at = (line: string, station: string) => { const route = createShanghaiRoutes(network).route(network.routes.find((own) => own.line === line)?.id ?? ''); return route.poseAt(route.stop(`${line}/${station}`).m) }
  const tracks = levelled(openTracks(network, createTrackHeights(network))), bridges = bridgeRuns(tracks), run = <T>(work: Generator<void, T>): T => { for (;;) { const own = work.next(); if (own.done) return own.value } }
  assert.equal(bridgeAt(at('7', '111-st')), null)
  assert.equal(run(ownBridges(tracks, thinned)), null)
  const plain = boxMaterial(uniforms, 'pier').fragmentShader
  layBridges(style.bridges, network)
  const kinds = style.bridges?.kinds ?? {}, isKind = (line: string, station: string, name: string): void => { assert.equal(bridgeAt(at(line, station))?.kind, kinds[name], `${line} ${station}`) }
  isKind('7', '40-st-lowery-st', 'arch'); isKind('7x', 'mets-willets-point', 'steel'); isKind('7', '74-st-broadway', 'steel'); isKind('f', 'smith-9-sts', 'cased'); isKind('af', 'beach-44-st', 'cased'); isKind('j', 'marcy-av', 'steel')
  assert.notEqual(boxMaterial(uniforms, 'pier').fragmentShader, plain)
  const made = run(ownBridges(tracks, thinned))
  assert.ok(made && made.decks.length >= bridges.length && made.piers.length > 5000)
  for (const { points, depths, halfM } of made.decks) { assert.ok(points.every(({ x, y, z }) => Number.isFinite(x + y + z)) && halfM > 0); if (depths) assert.equal(depths.length, points.length) }
  for (const { heightM, northSouthM, eastWestM, x, z } of made.piers) assert.ok(heightM > 0 && northSouthM > 0 && eastWestM > 0 && Number.isFinite(x + z))
  layBridges(undefined, network)
  assert.equal(boxMaterial(uniforms, 'pier').fragmentShader, plain)
})
test('拱在跨中浅、柱子处深；柱子托住两边的股道；一段桥按种类分得干净', () => {
  const network = networkOf('newyork'), { bridges } = styleOf('newyork'), arch = bridges?.kinds.arch, steel = bridges?.kinds.steel
  assert.ok(arch && steel)
  assert.equal(lowOf(arch, arch.everyM * 3), arch.lowM[1]); assert.equal(lowOf(arch, arch.everyM * 2.5), arch.lowM[0])
  assert.deepEqual(legsOf(steel, [-8, 0]).map((m) => Math.round(m * 100) / 100), [-8.7, 0.7])
  layBridges(bridges, network)
  const route = createShanghaiRoutes(network).route(network.routes.find((own) => own.line === '7')?.id ?? ''), parts = partsOf((m) => route.poseAt(m), { fromM: route.stop('7/52-st').m, toM: route.stop('7/33-st-rawson-st').m })
  assert.deepEqual(parts?.map(({ kind }) => (kind === arch ? 'arch' : 'steel')), ['steel', 'arch'])
})
