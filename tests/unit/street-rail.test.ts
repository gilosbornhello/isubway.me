import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { decodeTile, pointId, STEP_M, TILE_FORMAT, TILE_FORMAT_RAIL, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import type { WholeArea } from '../../tools/street-areas.ts'
import { encodeTile, type DraftBuilding, type DraftTile, type DraftTrack, type Step } from '../../tools/street-encode.ts'
import { clearRail, edgeOf, housed, ownersOf, readStrips } from '../../tools/street-rail.ts'
import { areaOf, isInRing, isSimple } from '../../tools/street-shape.ts'

const steps = (m: number) => Math.round(m / STEP_M)
const track = (points: Step[], own: Partial<DraftTrack> = {}): DraftTrack => ({ points, usage: 'main', role: 'through', power: 'overhead', direction: 'unknown', bridge: false, tunnel: false, layer: 0, ends: [false, false], ...own })
const empty: DraftTile = { i: 0, j: 0, buildings: [], roads: [], junctions: [], spots: [], areas: [] }
const read = (bytes: Uint8Array, i = 0, j = 0): StreetTile => { for (const own = decodeTile(inflateRawSync(bytes), i, j); ;) { const step = own.next(); if (step.done) return step.value } }
const across = (z: number): Step[] => [[0, steps(z)], [steps(400), steps(z)]]

test('国铁：股道、道岔、站台写进去的读出来一样，两头和道岔同号', () => {
  const tile = read(encodeTile({ ...empty, rail: {
    tracks: [track([[0, 0], [400, 40]], { name: '京沪线', ends: [false, true], direction: 'forward', bridge: true, layer: 2 }), track([[400, 40], [800, 60]], { usage: 'unknown', role: 'siding', power: 'unknown', ref: '3', tunnel: true, layer: -1, ends: [true, false] })],
    points: [{ kind: 'switch', level: 'public', at: [400, 40] }, { kind: 'buffer', level: 'public', at: [800, 60] }, { kind: 'switch', level: 'inferred', at: [0, 0] }],
    platforms: [{ isArea: true, points: [[500, 80], [500, 100], [700, 100], [700, 80]], layer: 0, ref: '3;4' }, { isArea: false, points: [[10, 10], [90, 10]], layer: -1 }],
  } }))
  const [main, siding] = [tile.rail?.tracks.find((t) => t.name === '京沪线'), tile.rail?.tracks.find((t) => t.ref === '3')], joint = pointId(400, 40)
  assert.deepEqual({ ...main, id: 0 }, { id: 0, points: [{ x: 0, z: 0 }, { x: 100, z: 10 }], usage: 'main', role: 'through', power: 'overhead', direction: 'forward', bridge: true, tunnel: false, layer: 2, name: '京沪线', ends: [-1, joint] })
  assert.deepEqual([siding?.usage, siding?.role, siding?.power, siding?.tunnel, siding?.layer, siding?.name, siding?.ends], ['unknown', 'siding', 'unknown', true, -1, undefined, [joint, -1]])
  assert.deepEqual(tile.rail?.points.map(({ id, kind, level }) => [id, kind, level]).sort(), [[joint, 'switch', 'public'], [pointId(800, 60), 'buffer', 'public'], [pointId(0, 0), 'switch', 'inferred']].sort())
  assert.deepEqual(tile.rail?.platforms.map(({ shape, ref, layer, points }) => [shape, ref, layer, points.length]).sort(), [['area', '3;4', 0, 4], ['line', undefined, -1, 2]])
})

test('股道归谁：写进去的读出来一样，没有的就没有这一项', () => {
  const tile = read(encodeTile({ ...empty, rail: { tracks: [track(across(0), { ref: '1', owner: 'national', power: 'none' }), track(across(10), { ref: '2', owner: 'private', ends: [true, true] }), track(across(20), { ref: '3', power: 'none' })], points: [], platforms: [] } }))
  const of = (ref: string) => tile.rail?.tracks.find((own) => own.ref === ref)
  assert.deepEqual(['1', '2', '3'].map((ref) => [of(ref)?.owner, of(ref)?.power]), [['national', 'none'], ['private', 'overhead'], [undefined, 'none']])
  assert.equal('owner' in (of('3') ?? {}), false)
})

test('股道归谁：先看经营者，没写的照同名，同名不止一家或两边都沾的不认', () => {
  const way = (tags: Record<string, string>) => ({ id: 1, refs: [1, 2], tags: { railway: 'rail', ...tags } }), jr = '東日本旅客鉄道 (East Japan Railway)'
  const of = ownersOf([way({ name: '山手線', operator: jr }), way({ name: '本線', operator: jr }), way({ name: '本線', operator: '京成電鉄' })], { national: ['旅客鉄道'], private: ['京成電鉄'] })
  assert.deepEqual([of({ operator: jr }), of({ operator: '京成電鉄' }), of({ name: '山手線' }), of({ name: '本線' }), of({ name: '山手線', operator: '別の会社' }), of({ operator: '東日本旅客鉄道;京成電鉄' }), of({})], ['national', 'private', 'national', undefined, undefined, undefined, undefined])
})

test('国铁：没有国铁的格子还是原来的写法，读出来没有这一项', () => {
  const plain = encodeTile(empty)
  assert.equal(inflateRawSync(plain)[0], TILE_FORMAT)
  assert.equal(inflateRawSync(encodeTile({ ...empty, rail: { tracks: [], points: [], platforms: [] } }))[0], TILE_FORMAT_RAIL)
  assert.equal('rail' in read(plain), false)
})

test('国铁：标签照原文分类，没写的是 unknown，地铁和军用专线不收', () => {
  const own = (tags: Record<string, string>) => edgeOf({ id: 1, refs: [1, 2, 3], tags: { railway: 'rail', ...tags } })
  assert.deepEqual([own({})?.usage, own({})?.role, own({})?.power, own({})?.direction], ['unknown', 'through', 'unknown', 'unknown'])
  const yard = own({ usage: 'industrial', service: 'yard', electrified: 'no', oneway: '-1', 'railway:track_ref': '12', bridge: 'yes', layer: '1' })
  assert.deepEqual([yard?.usage, yard?.role, yard?.power, yard?.direction, yard?.ref, yard?.bridge, yard?.layer, yard?.nodes], ['industrial', 'yard', 'none', 'forward', '12', true, 1, [3, 2, 1]])
  assert.equal(own({ tunnel: 'building_passage' })?.tunnel, false, '从站房底下过不是隧道')
  assert.equal(own({ railway: 'subway' }), null)
  assert.equal(own({ usage: 'military' }), null)
})

test('铁路用地：股道外扩，空当填满，人画过的地方让开，桥和隧道不补', () => {
  const tracks = [track(across(0)), track(across(20)), track(across(200), { bridge: true }), track(across(300), { tunnel: true, layer: -1 })]
  const drawn: Step[] = [[steps(200), steps(-100)], [steps(200), steps(100)], [steps(500), steps(100)], [steps(500), steps(-100)]]
  const area: WholeArea = { osm: 'way/1', kind: 'park', name: undefined, shape: { outer: drawn, holes: [] }, ring: drawn, m2: 60_000 }
  const { areas, strips } = readStrips(tracks, [area]), has = (x: number, z: number) => areas.some(({ ring }) => isInRing(ring, steps(x) + 0.1, steps(z) + 0.1))
  assert.equal(strips.length, 1)
  assert.ok(areas.every(({ kind, isStrip, ring }) => kind === 'railway' && isStrip && isSimple(ring) && areaOf(ring) > 0))
  assert.deepEqual([has(100, 0), has(100, 10), has(100, 25), has(100, 45), has(100, -20)], [true, true, true, false, false])
  assert.deepEqual([has(203, 10), has(300, 10)], [true, false], '往地块底下只伸一点')
  assert.deepEqual([has(100, 200), has(100, 300)], [false, false])
})

test('压着国铁股道的：机器认的外框去掉，没写高度的棚子抬高，人画的楼不动', () => {
  const ring: Step[] = [[40, -40], [40, 40], [200, 40], [200, -40]]
  const building = (own: Partial<DraftBuilding>, osm = 'way/1'): DraftBuilding & { osm: string } => ({ osm, ring, heightM: 3.5, heightLevel: 'inferred', use: 'shed', useLevel: 'public', ...own })
  const built = { buildings: [building({ outlineLevel: 'inferred', use: 'house' }, 'overture/a'), building({}, 'way/2'), building({ heightLevel: 'public' }), building({ use: 'works', heightM: 10 })], seen: { given: 1, used: 1, overlapsMapped: 0, onRoad: 0, onRail: 0, onWater: 0, tooSmall: 0 } }
  const fixes = clearRail([track(across(0))], built)
  assert.deepEqual(fixes.map(({ osm, what }) => [osm, what]), [['overture/a', 'national-rail-dropped'], ['way/2', 'canopy-raised']])
  assert.match(fixes[1]?.note ?? '', /3\.5 m 抬到 9 m/)
  assert.deepEqual(built.buildings.map(({ use, heightM }) => [use, heightM]), [['shed', 9], ['shed', 3.5], ['works', 10]])
  assert.deepEqual([built.seen.used, built.seen.onRail], [0, 1])
})

test('上海：上海火车站、上海南站、中潭路外面有股道，底下是铁路用地', () => {
  const tileAt = (x: number, z: number): StreetTile => { const i = Math.floor(x / TILE_M), j = Math.floor(z / TILE_M); return read(readFileSync(new URL(`../../data/shanghai/streets/tiles/t${i}_${j}.bin`, import.meta.url)), i, j) }
  for (const [name, x, z] of [['上海火车站', 1146, -4975 + 50], ['上海火车站东', 1146 + 150, -4975 + 100], ['上海南站', -1521, 5709 - 50], ['中潭路北', -603 - 150, -5534 - 200]] as const) {
    const tile = tileAt(x, z), strip = tile.areas.filter(({ kind, outlineReason }) => kind === 'railway' && outlineReason === 'tracks')
    assert.ok(tile.rail && tile.rail.tracks.length > 0, `${name}没有股道`)
    assert.ok(strip.some(({ ring }) => isInRing(ring.map((p): Step => [p.x, p.z]), x, z)), `${name}底下不是铁路用地`)
  }
  assert.ok([tileAt(700, -5100), tileAt(900, -4900)].flatMap(({ rail }) => rail?.platforms ?? []).filter(({ ref }) => ref?.includes(';')).length >= 6, '上海站的站台')
})

test('车辆段：写了 metroYards 才收场线，正线、渡线和隧道里的不收，第三轨的写明头上没有接触网', () => {
  const own = (tags: Record<string, string>, withYards = true) => edgeOf({ id: 1, refs: [1, 2], tags: { railway: 'subway', service: 'yard', ...tags } }, withYards)
  assert.equal(own({}, false), null)
  assert.deepEqual([own({})?.owner, own({})?.role, own({})?.power], ['metro', 'yard', 'unknown'])
  assert.equal(own({ electrified: 'rail' })?.power, 'none')
  assert.equal(own({ electrified: 'contact_line' })?.power, 'overhead')
  assert.deepEqual([own({ tunnel: 'yes' }), own({ service: 'crossover' }), own({ service: '' }), own({ railway: 'monorail' })], [null, null, null, null])
  assert.equal(edgeOf({ id: 1, refs: [1, 2], tags: { railway: 'rail', service: 'yard' } }, true)?.owner, undefined, '国铁的还是国铁')
})

test('车辆段：点名的联络线没标用途也收，当牵出线；没写 metroYards 照旧不收', () => {
  const way = { id: 7, refs: [1, 2], tags: { railway: 'subway', bridge: 'yes', layer: '4' } }
  assert.deepEqual([edgeOf(way, true), edgeOf(way, false, true)], [null, null])
  const own = edgeOf(way, true, true)
  assert.deepEqual([own?.owner, own?.role, own?.layer, own?.bridge], ['metro', 'spur', 4, true])
})

test('车辆段：场线进库就截到墙上，墙上一个门洞；库改成厂房，写明的用途和站房不动', () => {
  const ring: Step[] = [[steps(100), steps(-30)], [steps(100), steps(30)], [steps(300), steps(30)], [steps(300), steps(-30)]]
  const hall = (own: Partial<DraftBuilding> = {}): DraftBuilding => ({ ring, heightM: 17.5, heightLevel: 'inferred', use: 'slab', useLevel: 'inferred', ...own })
  const yard = track(across(0), { owner: 'metro', role: 'yard', ends: [true, true] }), inside: DraftTrack = track([[steps(150), 0], [steps(200), 0]], { owner: 'metro', role: 'yard' })
  const points = [{ kind: 'switch', level: 'public', at: [steps(150), 0] }, { kind: 'switch', level: 'public', at: [0, 0] }] as const, rail = { tracks: [yard, inside, track(across(5))], points: points.map((own) => ({ ...own, at: [own.at[0], own.at[1]] as Step })), platforms: [] }
  const own = hall(), out = housed(rail, [own])
  assert.deepEqual([out.halls, own.use, own.useLevel, own.heightM], [1, 'works', 'inferred', 10])
  const [west, east, national] = out.tracks
  assert.equal(out.tracks.length, 3, '全在库里的一股不收，国铁的照旧')
  assert.deepEqual([west?.ends, east?.ends, national?.points], [[true, false], [false, true], across(5)])
  const near = (at: number | undefined, m: number) => assert.ok(at !== undefined && Math.abs(at - steps(m)) <= 1, `${at} 应在 ${m} 米`)
  near(west?.points.at(-1)?.[0], 100); near(east?.points[0]?.[0], 300)
  assert.deepEqual(out.points.map(({ kind, level }) => [kind, level]).sort(), [['door', 'inferred'], ['door', 'inferred'], ['switch', 'public']])
  const block = hall({ ring: [[steps(20), steps(20)], [steps(20), steps(40)], [steps(60), steps(40)], [steps(60), steps(20)]] }), land = { outer: [[steps(-10), steps(-90)], [steps(-10), steps(90)], [steps(410), steps(90)], [steps(410), steps(-90)]] as Step[], holes: [] }
  housed(rail, [block], [land]); assert.deepEqual([block.use, block.heightM], ['works', 10], '场子里没写用途的楼不当住宅')
  const outside = hall({ ring: block.ring }); housed(rail, [outside]); assert.equal(outside.use, 'slab', '场子外面的不动')
  const station = hall({ use: 'station', useLevel: 'public' }), told = hall({ use: 'office', useLevel: 'public', heightM: 30, heightLevel: 'public' })
  assert.equal(housed(rail, [station]).tracks[0]?.points.length, 2)
  housed(rail, [told])
  assert.deepEqual([told.use, told.heightM], ['office', 30])
})
