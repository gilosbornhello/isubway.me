import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { aheadsOf, reachOf, withMate } from '../../src/world/exterior-path.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { thirdRailSpans } from '../../src/world/power-draw.ts'
import { mouthsOf, WALL_BAND } from '../../src/world/rail-mouths.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'

// 场线并进正线的地方，近处画的栏板、围栏、支柱给它让开。全网十三座站旁边有这样的接头，这里各种画法各挑一处。
const read = (city: string, name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${city}/${name}.json`, import.meta.url), 'utf8'))
const network = read('shanghai', 'network') as ShanghaiNetwork, rise = read('shanghai', 'track-rise') as TrackRise, yards = rise.yards ?? assert.fail('没有场线')
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, rise)
/** 车占的地方：中线两边各这么宽，轨面以上从多高到多高 */
const CAR = { halfM: 1.5, lowM: 0.15, highM: 3.5 } as const

/** 场线上每 2 m 一处，连同走向 */
const spots = yards.flatMap((line) => Array.from({ length: line.length / 3 - 1 }, (_, i) => {
  const [x0 = 0, z0 = 0, y0 = 0, x1 = 0, z1 = 0, y1 = 0] = line.slice(i * 3, i * 3 + 6).map((v) => v / 10), longM = Math.hypot(x1 - x0, z1 - z0), count = Math.max(1, Math.ceil(longM / 2))
  return longM < 0.1 ? [] : Array.from({ length: count }, (_, k) => ({ x: x0 + (x1 - x0) * k / count, y: y0 + (y1 - y0) * k / count, z: z0 + (z1 - z0) * k / count, ux: (x1 - x0) / longM, uz: (z1 - z0) / longM }))
}).flat())

function pathOf(id: string): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), supply = supplyOf(route.info.line)
  return { ...withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id)), ...(supply && { supply }) }
}
/** 车头在 atM 时，近处画的东西有几片落在场线的车要走的地方。只数 fromM 到 toM */
function blocked(id: string, path: ExteriorPath, atM: number, fromM: number, toM: number): number {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), origin = path.frame.at(atM), ends = [path.frame.at(fromM), path.frame.at(toM)]
  exterior.update({ frontM: atM, doorProgress: 0, origin, grown: 0, lidM: 6.2, isAlone: true, isCab: false })
  const { index, drawRange } = exterior.way.geometry, position = exterior.way.geometry.getAttribute('position'), middle = { x: ((ends[0]?.x ?? 0) + (ends[1]?.x ?? 0)) / 2, z: ((ends[0]?.z ?? 0) + (ends[1]?.z ?? 0)) / 2 }
  const near = spots.filter(({ x, z }) => Math.hypot(x - middle.x, z - middle.z) < (toM - fromM) / 2)
  assert.ok(near.length > 5, `${id} ${atM} 旁边没有场线`)
  let count = 0
  for (let i = drawRange.start; i < drawRange.start + drawRange.count; i += 3) {
    const corners = [0, 1, 2].map((k) => { const v = index?.getX(i + k) ?? i + k; return [position.getX(v) + origin.x, position.getY(v) + origin.y, position.getZ(v) + origin.z] as const }), [a, b, c] = corners
    if (!a || !b || !c || Math.hypot(a[0] - middle.x, a[2] - middle.z) > toM - fromM) continue
    const steps = Math.min(24, Math.ceil(Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2])) / 0.5))
    const isIn = (u: number, v: number): boolean => {
      const [x, y, z] = [0, 1, 2].map((k) => (a[k] ?? 0) * (1 - u - v) + (b[k] ?? 0) * u + (c[k] ?? 0) * v) as [number, number, number]
      return near.some((p) => y - p.y > CAR.lowM && y - p.y < CAR.highM && Math.abs((x - p.x) * p.ux + (z - p.z) * p.uz) <= 1 && Math.abs((z - p.z) * p.ux - (x - p.x) * p.uz) < CAR.halfM)
    }
    if (Array.from({ length: steps + 1 }, (_, i) => i / steps).some((u) => Array.from({ length: steps + 1 }, (_, j) => j / steps).some((v) => u + v <= 1 && isIn(u, v)))) count++
  }
  exterior.dispose()
  return count
}

// 16 号线只量到 6992 m：再往前两股合进道岔，本线自己的第三轨离场线中线不到 1.5 m
const PLACES = [
  ['16 号线罗山路北，单独一座桥的左侧', '16-longyang-road-to-dishui-lake', 6985, 6960, 6992],
  ['10 号线高桥西，两股共一座桥的外侧', '10-hangzhong-road-to-jilong-road', 35440, 35400, 35480],
  ['5 号线剑川路，声屏障那一侧', '5-minhang-development-zone-to-xinzhuang', 6945, 6910, 6975],
  ['2 号线远东大道，场线往下走，桥面边收住', '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', 8465, 8425, 8490],
  ['10 号线高桥西，场线从旁边沉下去', '10-hangzhong-road-to-jilong-road', 35530, 35510, 35560],
  ['16 号线罗山路，场线从桥下插过去', '16-longyang-road-to-dishui-lake', 6540, 6515, 6560],
  ['17 号线徐泾北城，场线在两条正线外侧沉下去', '17-hongqiao-railway-station-to-xicen', 7510, 7480, 7540],
  ['17 号线朱家角，场线从两条正线中间沉下去', '17-hongqiao-railway-station-to-xicen', 32290, 32265, 32320],
  ['16 号线惠南东，第三轨在道岔里断开', '16-longyang-road-to-dishui-lake', 38680, 38650, 38710],
  ['17 号线徐泾北城，第三轨在道岔里断开', '17-hongqiao-railway-station-to-xicen', 7830, 7815, 7845],
  ['3 号线江杨北路，地面的围栏和支柱', '3-north-jiangyang-road-to-shanghai-south-railway-station', 500, 460, 540],
] as const
for (const [name, id, atM, fromM, toM] of PLACES) test(`${name}：场线的车要走的地方没有栏板、围栏、支柱`, () => {
  const path = pathOf(id), mouths = mouthsOf(path.frame, yards) ?? assert.fail('没认出场线')
  assert.ok(blocked(id, path, atM, fromM, toM) > 0, '不给场线时本来就碰不着，这一处查不出问题')
  assert.equal(blocked(id, { ...path, mouths }, atM, fromM, toM), 0)
})

/** 带站台造型的一份，场线让开的也算好 */
function dressed(id: string, isYard: boolean): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), along = heights.along(id), styles = createStationStyles(read('shanghai', 'metro-stations'))
  const path = withMate(createRoutePath(route, along, berthOf(shapeOf(fleetOf(id))), designStops(route, other, along, looksFor(route.info, undefined, styles))), route, other, heights.along(other.id)), mouths = isYard && mouthsOf(path.frame, yards, path.lapM)
  return mouths ? { ...path, mouths, aheadsM: aheadsOf(path, mouths) } : path
}
const stopAt = (id: string, station: string): number => { const at = routes.route(id).info.stops.findIndex((stop) => stop.station === station); assert.ok(at >= 0, station); return at }
test('站台让场线：前端收到道岔这一头，车门还都在站台上；对面的站台、岛的尾端也让', () => {
  const terminal = '8-shiguang-road-to-shendu-highway', last = stopAt(terminal, '8/shendu-highway'), free = dressed(terminal, false), kept = dressed(terminal, true)
  assert.ok(reachOf(kept, last).aheadM < reachOf(free, last).aheadM && reachOf(kept, last).aheadM >= 3)
  assert.equal(reachOf(kept, last).behindM, reachOf(free, last).behindM)
  const hallAt = (id: string, station: string, isYard: boolean) => { const path = dressed(id, isYard), i = stopAt(id, station); return hallOf(path, i, path.stopsM[i] ?? assert.fail()) }
  const north = '11-disney-resort-to-north-jiading', across = hallAt(north, '11/north-jiading', true)
  assert.ok((across.across?.toM ?? assert.fail()) < across.toM - 15)
  assert.equal(hallAt(north, '11/north-jiading', false).across?.toM, across.toM)
  const island = hallAt('2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', '2/yuandong-avenue', true), whole = hallAt('2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', '2/yuandong-avenue', false)
  assert.ok(island.tailM > whole.fromM + 5 && island.tailM < whole.fromM + 25)
  assert.equal(whole.tailM, whole.fromM)
})
test('没有场线的站台不收短，第三轨只在场线旁边多断几处', () => {
  for (const { id, line } of network.routes) {
    if (!network.lines.some((own) => own.id === line)) continue
    const free = dressed(id, false), kept = dressed(id, true), cut = free.stopsM.filter((_, i) => reachOf(free, i).aheadM !== reachOf(kept, i).aheadM).length
    assert.ok(cut <= 1, `${id} 收短了 ${cut} 座`)
    if (line !== '16' && line !== '17') continue
    const powered = { supply: 'third-rail' } as const, all = thirdRailSpans({ ...free, ...powered }), broken = thirdRailSpans({ ...kept, ...powered }), sumM = (own: typeof all) => own.reduce((sum, { fromM, toM }) => sum + toM - fromM, 0)
    assert.ok(broken.length > all.length && broken.length <= all.length + 4, `${id} ${broken.length}`)
    assert.ok(sumM(all) - sumM(broken) < 250, id)
  }
})

const straight = pathOf('16-longyang-road-to-dishui-lake').frame
test('规则：只有靠近栏板、高低又接得上的场线才让开', () => {
  const at = straight.at(20_000), put = (offM: number, upM: number) => [-30, 30].flatMap((by) => { const p = straight.at(20_000 + by); return [p.x + Math.cos(at.heading) * offM, p.z + Math.sin(at.heading) * offM, p.y + upM].map((v) => Math.round(v * 10)) })
  const hits = (offM: number, upM: number, side: -1 | 1) => mouthsOf(straight, [put(offM, upM)])?.hits(20_000, 0, side, WALL_BAND) ?? false
  assert.equal(hits(4.5, 0, 1), true)
  assert.equal(hits(4.5, 0, -1), false)
  assert.equal(hits(-4.5, -1, -1), true)
  assert.equal(hits(9, 0, 1), false)
  assert.equal(hits(4.5, -8, 1), false)
  assert.equal(hits(4.5, 8, 1), false)
})
test('每条交路都算得出来；环线绕过几圈，同一处的答案不变', () => {
  for (const { id } of network.routes) { const { frame, lapM } = createRoutePath(routes.route(id), heights.along(id)); assert.doesNotThrow(() => mouthsOf(frame, yards, lapM), id) }
  const { frame, lapM = assert.fail('4 号线不是环线') } = pathOf('4-inner'), yard = [5000, 5060].flatMap((m) => { const p = frame.at(m), [x, , z] = p.place(4.5, 0); return [x, z, p.y].map((v) => Math.round(v * 10)) }), mouths = mouthsOf(frame, [yard], lapM) ?? assert.fail('没认出场线')
  for (const lap of [-1, 0, 2]) { assert.equal(mouths.hits(5030 + lap * lapM, 0, 1, WALL_BAND), true); assert.equal(mouths.hits(6000 + lap * lapM, 0, 1, WALL_BAND), false) }
})
test('只有上海有这份场线资料', () => {
  for (const city of readdirSync(new URL('../../data', import.meta.url))) if (city !== 'shanghai' && existsSync(new URL(`../../data/${city}/track-rise.json`, import.meta.url))) assert.equal((read(city, 'track-rise') as TrackRise).yards, undefined, city)
  for (const line of yards) { assert.equal(line.length % 3, 0); assert.ok(line.length >= 6) }
})
