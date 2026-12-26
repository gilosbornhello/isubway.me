import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { decodeTile } from '../../src/line/street-tiles-codec.ts'
import { encodeTile } from '../../tools/street-encode.ts'
import { piecesOf, railMapOf, readOverture, readRails, roadTags, rowsIn } from '../../tools/street-overture.ts'

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const line = (...points: [number, number][]) => points.flatMap(([lat, lon]) => [Math.round(lat * 1e7), Math.round(lon * 1e7)])
const road = (over: object = {}) => ({ id: id(1), subtype: 'road', class: 'primary', line: line([22.5, 114], [22.5, 114.001], [22.5, 114.002]), ...over })
const denied = (heading: string, more: object = {}) => ({ access_type: 'denied', when: { heading, during: null, using: null, mode: null, recognized: null, vehicle: null, ...more } })

function withFiles<T>(files: Record<'segment' | 'base' | 'mapped', object[]>, use: (paths: { segment: string; base: string; mapped: string }) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'itrain-overture-'))
  const write = (name: string, rows: object[]) => { const path = join(dir, name); writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join('')); return path }
  try { return use({ segment: write('segment', files.segment), base: write('base', files.base), mapped: write('mapped', files.mapped) }) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('Overture 的路：桥和叠放次序在变化的地方断开，取最近的折点', () => {
  const rules = { road_flags: [{ values: ['is_bridge'], between: [0.499, 1] as const }], level_rules: [{ value: 2, between: [0.501, 1] as const }] }, own = road(rules)
  assert.deepEqual(piecesOf(own.line, [rules.road_flags, rules.level_rules]).pieces.map(({ from, to }) => [from, to]), [[0, 1], [1, 2]])
  assert.deepEqual(roadTags(own as never, 0.25), { highway: 'primary' })
  assert.deepEqual(roadTags(own as never, 0.75), { highway: 'primary', bridge: 'yes', layer: '2' })
})

test('Overture 的路：对所有车都成立的才算单行，在建的和等级不明的不收', () => {
  assert.equal(roadTags(road({ access_restrictions: [denied('backward')] }) as never, 0.5)?.['oneway'], 'yes')
  assert.equal(roadTags(road({ access_restrictions: [denied('forward')] }) as never, 0.5)?.['oneway'], '-1')
  assert.equal(roadTags(road({ access_restrictions: [denied('backward', { mode: ['foot'] })] }) as never, 0.5)?.['oneway'], undefined)
  assert.equal(roadTags(road({ access_restrictions: [denied('backward', { during: 'Mo-Fr' })] }) as never, 0.5)?.['oneway'], undefined)
  assert.equal(roadTags(road({ road_flags: [{ values: ['is_under_construction'] }] }) as never, 0.5), null)
  assert.equal(roadTags(road({ class: 'unknown' }) as never, 0.5), null)
  assert.equal(roadTags(road({ subclass: 'link' }) as never, 0.5)?.['highway'], 'primary_link')
})

test('Overture：连接点相同才算相接，坐标相同不算；信号灯认得自己的路', () => {
  const across = { id: id(2), subtype: 'road', class: 'secondary', line: line([22.499, 114.001], [22.5, 114.001], [22.501, 114.001]) }
  const at = (n: number, m: number) => ({ connector_id: id(n), at: m })
  const signal = { id: id(3), layer: 'infrastructure', kind: 'traffic_signals', tags: { highway: 'traffic_signals' }, point: line([22.5, 114.001]) }
  const hole = { id: id(4), layer: 'land_use', tags: { landuse: 'grass' }, pieces: [[line([22.5, 114], [22.5, 114.01], [22.51, 114.01]), line([22.502, 114.006], [22.502, 114.007], [22.503, 114.007])]] }
  const tower = { id: id(5), kind: 'apartments', height: 60, pieces: [[line([22.5, 114], [22.5, 114.001], [22.501, 114.001])]] }
  const read = (joined: boolean) => withFiles({ segment: [road(joined ? { connectors: [at(9, 0.5)] } : {}), joined ? { ...across, connectors: [at(9, 0.5)] } : across], base: [signal, hole], mapped: [tower] }, (paths) => readOverture(paths, () => true))
  const yes = read(true), no = read(false)
  assert.equal(yes.ways[0]?.refs[1], yes.ways[1]?.refs[1])
  assert.notEqual(no.ways[0]?.refs[1], no.ways[1]?.refs[1])
  assert.ok(yes.ways.some(({ refs }) => refs.includes(yes.nodes[0]?.id ?? -1)))
  assert.deepEqual(yes.relations[0]?.members.map(({ role }) => role), ['outer', 'inner'])
  assert.deepEqual(yes.ways.find(({ tags }) => tags['building'])?.tags, { building: 'apartments', height: '60' })
  assert.deepEqual(yes.at(yes.ways[0]?.refs[0] ?? 0), { lat: 22.5, lon: 114 })
})

test('Overture 的轨道：隧道算地下，划出去的范围不收，地上站认得出来', () => {
  const rail = (n: number, lat: number, values: string[]) => ({ id: id(n), subtype: 'rail', class: 'subway', name: '4号线', line: line([lat, 114], [lat, 114.01]), rail_flags: [{ values }] })
  const station = (n: number, lat: number) => ({ id: id(n), layer: 'infrastructure', kind: 'subway_station', name: `站${n}`, tags: { railway: 'station' }, point: line([lat, 114.005]) })
  const files = { segment: [rail(1, 22.6, ['is_bridge', 'is_passenger']), rail(2, 22.7, ['is_tunnel', 'is_passenger']), rail(3, 22.4, ['is_passenger']), rail(4, 22.65, ['is_under_construction'])], base: [station(5, 22.6), station(6, 22.7), station(7, 22.4)], mapped: [] }
  const map = railMapOf(withFiles(files, (paths) => readRails(paths, [{ south: 22, north: 22.5, west: 113, east: 115 }])), { lat: 22.6, lon: 114 }, '', '')
  assert.deepEqual(map.tracks.map(({ structure, isMain }) => [structure, isMain]), [['elevated', true], ['underground', true]])
  assert.deepEqual(map.stops.map(({ name, isOpen }) => [name, isOpen]), [['站5', true], ['站6', false]])
})

test('Overture：格式不对的行直接报错', () => {
  assert.throws(() => withFiles({ segment: [road({ id: '../x' })], base: [], mapped: [] }, (paths) => readOverture(paths, () => true)), /格式不对/)
  assert.throws(() => withFiles({ segment: [road({ line: [1, 2, 3] })], base: [], mapped: [] }, (paths) => readOverture(paths, () => true)), /格式不对/)
})

test('影像分出来的面标推定，人画的不标', () => {
  const ring: [number, number][] = [[0, 0], [0, 400], [400, 400], [400, 0]]
  const steps = decodeTile(inflateRawSync(encodeTile({ i: 0, j: 0, buildings: [], roads: [], junctions: [], spots: [], areas: [{ kind: 'farmland', ring, outlineLevel: 'inferred' }, { kind: 'school', ring }] })), 0, 0)
  let step = steps.next()
  while (!step.done) step = steps.next()
  assert.deepEqual(step.value.areas.map(({ kind, outlineLevel }) => [kind, outlineLevel]), [['farmland', 'inferred'], ['school', undefined]])
})

test('Overture 分两次取的：两份都有的要素只留先读到的，一份之内同编号的都留', () => {
  const files = (name: string) => ({ segment: [road({ name }), road({ name: `${name}又一段` })], base: [], mapped: [] })
  const names = withFiles(files('甲'), (first) => withFiles({ ...files('乙'), segment: [...files('乙').segment, road({ id: id(2), name: '丙' })] }, (second) => [...rowsIn<{ id: string; name: string }>([first.segment, second.segment])].map(({ name }) => name)))
  assert.deepEqual(names, ['甲', '甲又一段', '丙'])
})

test('Overture：桥在基础设施层又有一条线，路和股道不收第二遍，墙和水沟照收', () => {
  const twin = (n: number, kind: string, tags: object) => ({ id: id(n), kind, tags, line: road().line })
  withFiles({ segment: [road({ road_flags: [{ values: ['is_bridge'] }] })], base: [twin(5, 'bridge', { highway: 'primary', bridge: 'yes' }), twin(6, 'bridge', { railway: 'rail', bridge: 'yes' }), twin(7, 'wall', { barrier: 'wall' })], mapped: [] }, (paths) => {
    const { ways } = readOverture(paths, () => true)
    assert.deepEqual(ways.map(({ tags }) => tags['highway'] ?? tags['railway'] ?? tags['barrier']), ['primary', 'wall'])
  })
})
