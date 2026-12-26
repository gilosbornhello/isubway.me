import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sourceGaps } from '../../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { createTrackHeights, HEIGHT_M } from '../../src/world/city-heights.ts'
import { createRoutePath, withMate } from '../../src/world/exterior-path.ts'
import { GRADE, OVER_M, settle, type Link, type Node } from '../../src/world/track-settle.ts'

// H1：五座城的轨道高低。坡不超过上限，站台放平，写着地面的站不沉进槽里，桥底下的路过得去。
const CITIES = ['beijing', 'guangzhou', 'shanghai', 'shenzhen', 'tokyo'] as const
const url = (city: string, name: string): URL => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = <T>(city: string, name: string): T => JSON.parse(readFileSync(url(city, name), 'utf8')) as T
function visit(city: string) {
  const network = read<ShanghaiNetwork>(city, 'network'), rise = read<TrackRise>(city, 'track-rise')
  return { network, rise, routes: createShanghaiRoutes(network), heights: createTrackHeights(network, rise) }
}
const of = new Map(CITIES.map((city) => [city, visit(city)] as const)), cityOf = (city: (typeof CITIES)[number]) => of.get(city) ?? assert.fail(city)

/** 一条直线：每 25 m 一个点 */
function line(kinds: readonly Node['structures'][number][], overM: Readonly<Record<number, number>> = {}, flat: readonly number[] = []): number[] {
  const nodes = kinds.map((kind, i): Node => ({ structures: [kind], overM: overM[i] ?? -Infinity })), links = kinds.slice(1).map((_, i): Link => ({ a: i, b: i + 1, longM: flat.includes(i) ? 0 : 25 }))
  return settle(nodes, links, HEIGHT_M)
}
const many = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value)

test('规则：地面段离洞口够远就在地面上，坡只留必要的一截', () => {
  const ys = line([...many(20, 'underground' as const), ...many(40, 'surface' as const)])
  assert.ok((ys[21] ?? 0) < 0)
  // 洞口 −5.4 m 爬到 0.8 m 要 207 m，9 格以后就该平了
  for (const y of ys.slice(30)) assert.equal(y, HEIGHT_M.surface)
  ys.slice(1).forEach((y, i) => assert.ok(Math.abs(y - (ys[i] ?? y)) <= 25 * GRADE + 1e-9))
})
test('规则：短桥底下有路就抬到够净高，没有路不抬；站台上没有坡', () => {
  const kinds = [...many(30, 'surface' as const), 'elevated' as const, 'elevated' as const, ...many(30, 'surface' as const)]
  assert.ok((line(kinds, { 30: OVER_M.car })[30] ?? 0) >= OVER_M.car - 1e-9)
  const flat = line(kinds, { 30: OVER_M.car }, [20, 21, 22, 23])
  assert.equal(flat[20], flat[24])
})
test('同样的输入两次结果一样', () => {
  const { network, rise, heights } = cityOf('beijing'), again = createTrackHeights(network, rise)
  for (const { id, lengthM } of network.routes) { const a = heights.along(id), b = again.along(id); for (let m = 0; m < lengthM; m += 200) assert.equal(a(m), b(m)) }
})

for (const city of CITIES) {
  test(`${city}：资料写了来源，对得上现在的线网`, () => {
    const { network, rise } = cityOf(city)
    assert.deepEqual([rise.schema, rise.network], ['itrain.city-track-rise/1', network.hash])
    assert.deepEqual(sourceGaps(`${city}/track-rise.json`, rise), [])
    for (const [track, atM, road] of rise.roads) assert.ok(network.tracks[track] && atM >= 0 && road in OVER_M)
    for (const [track, fromM, toM] of rise.waters) assert.ok(network.tracks[track]?.structure !== 'underground' && toM > fromM)
  })
  test(`${city}：处处不超过 30‰，不高过高架、不低过隧道`, () => {
    const { network, routes, heights } = cityOf(city)
    for (const { id } of network.routes) {
      const at = heights.along(id), { lengthM } = routes.route(id)
      for (let m = 10; m <= lengthM; m += 10) {
        const y = at(m)
        assert.ok(Math.abs(y - at(m - 10)) / 10 <= GRADE + 1e-6, `${id} ${m} ${Math.abs(y - at(m - 10)) * 100}‰`)
        assert.ok(y <= HEIGHT_M.elevated + 1e-9 && y >= HEIGHT_M.underground - 1e-9, `${id} ${m} ${y}`)
      }
    }
  })
  test(`${city}：资料没写地下的站都不在槽里`, () => {
    const { network, routes, heights } = cityOf(city)
    const sunk = new Set(network.routes.flatMap(({ id, stops }) => stops.flatMap(({ station, m }) => (routes.route(id).poseAt(m).structure !== 'underground' && heights.along(id)(m) < 0 ? [station] : []))))
    assert.deepEqual([...sunk], [])
  })
  test(`${city}：写着地下的轨道不露出地面`, () => {
    const { network, routes, heights } = cityOf(city)
    for (const { id, tracks } of network.routes) tracks.forEach((track) => {
      if (network.tracks[track]?.structure !== 'underground') return
      const at = heights.along(id), fromM = heights.startOf(id, track)
      for (let m = fromM + 10; m < routes.route(id).lengthM && routes.route(id).poseAt(m).structure === 'underground'; m += 10) assert.ok(at(m) <= 0.5, `${id} ${m} ${at(m)}`)
    })
  })
}
test('并排的两股道一样高：北京 13 号线上地一带一股写桥、一股没写', () => {
  const { network, routes, heights } = cityOf('beijing'), id = '13-xizhimen-to-dongzhimen', route = routes.route(id), back = routes.route(route.info.opposite)
  const { mate } = withMate(createRoutePath(route, heights.along(id)), route, back, heights.along(back.id)), own = heights.along(id), other = heights.along(back.id)
  let checked = 0
  for (let m = 0; m < route.lengthM; m += 20) {
    const offM = mate?.offsetAt(m) ?? null, there = mate?.thereOf(m) ?? null
    if (offM === null || there === null || Math.abs(offM) > 8 || own(m) < -5) continue
    checked++
    assert.ok(Math.abs(own(m) - other(there)) < 0.5, `${m} ${own(m)} ${other(there)}`)
  }
  assert.ok(checked > 1000)
})
test('C12、C13、C15：西郊线、安河桥北回到地面，望京西后面三座桥底下过得了车', () => {
  const { network, heights } = cityOf('beijing'), route = (line: string) => network.routes.find((own) => own.line === line) ?? assert.fail(line)
  for (const { m } of route('xijiao').stops) assert.ok(Math.abs(heights.along(route('xijiao').id)(m) - HEIGHT_M.surface) < 0.01)
  const line4 = route('4'), north = line4.stops.find(({ station }) => station.endsWith('/anheqiaobei')) ?? assert.fail('没有安河桥北')
  assert.ok(Math.abs(heights.along(line4.id)(north.m) - HEIGHT_M.surface) < 0.01)
  assert.ok(heights.waters(line4.id).some(({ fromM }) => Math.abs(fromM - north.m) < 200))
  const at13 = heights.along('13-xizhimen-to-dongzhimen')
  for (const m of [35_009, 35_162, 35_336]) assert.ok(at13(m) >= 6.6, `${m} ${at13(m)}`)
})
test('上海：两份资料说法相反的短桥不抬，莲花路、外环路、莘庄照地面站画', () => {
  const { network, rise, heights } = cityOf('shanghai')
  assert.equal(rise.held?.length, 18)
  for (const own of network.routes.filter(({ line }) => line === '1')) for (const { station, m } of own.stops) if (/\/(lianhua-road|waihuanlu|xinzhuang)$/.test(station)) assert.ok(heights.along(own.id)(m) < 3, `${station} ${heights.along(own.id)(m)}`)
})
test('没有这一份资料的城照原来的画法', () => {
  assert.deepEqual(createTrackHeights(cityOf('shanghai').network).waters('1-xinzhuang-to-fujin-road'), [])
})
