import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sourceGaps, type CityNetwork } from '../../src/line/city-pack.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { berthsOf } from '../../src/line/stop-marks.ts'
import { createTrackHeights, HEIGHT_M } from '../../src/world/city-heights.ts'
import { levelled, openTracks } from '../../src/world/city-viaducts.ts'
import { GRADE } from '../../src/world/track-settle.ts'
import { readRise } from '../../tools/city-rise.ts'
import { levelSourceOf, profileOf } from '../../tools/track-levels.ts'

// 正线和正线上下错开的四处：照地图层号谁在上面谁就高，站台放平，坡不陡，平面和停车点不动。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as CityNetwork, rise = readRise('shanghai') ?? assert.fail(), source = levelSourceOf('shanghai') ?? assert.fail()
const { levels: _, ...without } = rise, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, rise), old = createTrackHeights(network, without)
const lengths = network.tracks.map(({ points }) => { const path = pathPoints(points); return path.reduce((sum, b, i) => { const a = path[i - 1]; return a ? sum + Math.hypot(b.x - a.x, b.z - a.z) : 0 }, 0) }), nameOf = (id: string) => network.stations.find((own) => own.id === id)?.name.zh ?? id
interface Spot { readonly route: string; readonly line: string; readonly track: number; readonly m: number; readonly x: number; readonly z: number; readonly y: number; readonly was: number }
/** 每段轨道隔 2 m 一点，几条交路共用的只出一次 */
const spots = ((): Spot[] => {
  const seen = new Set<number>()
  return network.routes.flatMap(({ id, line, tracks }) => {
    const route = routes.route(id), now = heights.along(id), was = old.along(id)
    let fromM = 0
    return tracks.flatMap((track) => {
      const startM = fromM, longM = lengths[track] ?? 0
      fromM += longM
      if (seen.has(track)) return []
      seen.add(track)
      return Array.from({ length: Math.ceil(longM / 2) }, (_, i): Spot => { const m = startM + i * 2, { x, z } = route.poseAt(m); return { route: id, line, track, m, x, z, y: now(m), was: was(m) } })
    })
  })
})()
const CELL_M = 10, keyOf = (x: number, z: number): string => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
function cellsOf<T extends { readonly x: number; readonly z: number }>(all: readonly T[]): (at: T) => T[] {
  const cells = new Map<string, T[]>()
  for (const p of all) { const key = keyOf(p.x, p.z), list = cells.get(key); if (list) list.push(p); else cells.set(key, [p]) }
  return ({ x, z }) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(keyOf(x + i * CELL_M, z + j * CELL_M)) ?? []))
}

test('资料写了来源；上面那股的层号确实比底下的大；该高的都高出够过车的一截', () => {
  assert.deepEqual(sourceGaps('shanghai/track-levels.json', source), [])
  assert.equal(source.places.length, 4)
  const near = cellsOf(spots), trackOf = (way: number): number => { const found = network.tracks.findIndex((own) => own.way === way); return found >= 0 ? found : assert.fail(`没有路径 ${way}`) }
  for (const { name, crossings } of source.places) for (const { over, under } of crossings) {
    const [up, low] = [trackOf(over), trackOf(under)] as const
    assert.ok(Number(network.tracks[up]?.layerTag) > Number(network.tracks[low]?.layerTag), `${name} ${over} ${under}`)
    // 上面的桥面半宽 2.7 m，底下的线在中线两边各摆 0.3 m
    const pairs = spots.filter(({ track }) => track === up).flatMap((p) => near(p).filter((q) => q.track === low && Math.hypot(p.x - q.x, p.z - q.z) < 3).map((q) => [p, q] as const))
    assert.ok(pairs.length > 0, `${name} 没有相交`)
    for (const [p, q] of pairs) { assert.ok(p.y - q.y > 8.3, `${name} ${p.route} ${p.m} 只高 ${(p.y - q.y).toFixed(2)}`); assert.ok(Math.abs(p.was - q.was) < 0.1, '改前不是同一高度，量错了地方') }
  }
})
test('地上的正线，不同轨道横着穿过去的，全网再没有同一高度的', () => {
  const open = spots.filter(({ y }) => y > -0.6), near = cellsOf(open), wrong = new Set<string>(), before = new Set<string>()
  const headingOf = ({ route, m }: Spot): number => routes.route(route).poseAt(m).headingRad
  /** 两股首尾共用一个点，就是真道岔，道岔前后这一截本来就一样高 */
  const endsOf = network.tracks.map(({ points }) => { const path = pathPoints(points); return [path[0], path.at(-1)].flatMap((p) => (p ? [p] : [])) }), isJoint = (p: Spot, q: Spot): boolean => (endsOf[p.track] ?? []).some((a) => (endsOf[q.track] ?? []).some((b) => Math.hypot(a.x - b.x, a.z - b.z) < 0.1 && Math.hypot(a.x - p.x, a.z - p.z) < 60))
  for (const p of open) for (const q of near(p)) if (q.track > p.track && Math.hypot(p.x - q.x, p.z - q.z) < 1.5 && Math.abs(Math.sin(headingOf(p) - headingOf(q))) > 0.1 && !isJoint(p, q)) {
    const name = `${p.track} × ${q.track}`
    if (Math.abs(p.y - q.y) < 6) wrong.add(name)
    if (Math.abs(p.was - q.was) < 6) before.add(name)
  }
  assert.deepEqual([...wrong], [])
  assert.ok(before.size >= 8, `改前只量到 ${before.size} 处，量错了地方`)
})
test('只动这四处：站台除罗山路 16 号线都不动，站台里没有坡；坡不过 30‰，变坡处顺', () => {
  const moved = new Set<string>()
  for (const { id, line, stops, lengthM } of network.routes) {
    const now = heights.along(id), was = old.along(id), [behindM, aheadM] = rise.platforms[line] ?? [0, 0]
    for (const { station, m } of stops) if (Math.abs(now(m) - was(m)) > 0.02) moved.add(`${line} ${nameOf(station)}`)
    for (const { fromM, toM } of berthsOf({ id, stops }, behindM, aheadM)) for (let m = Math.max(0, fromM + 25); m + 10 < Math.min(lengthM, toM - 25); m += 10) if (Math.abs(now(m) - was(m)) > 0.02) assert.ok(Math.abs(now(m + 10) - now(m)) < 0.01, `${id} ${m} 站台里有坡`)
    for (let m = 20; m + 20 < lengthM; m += 5) if (Math.abs(now(m) - was(m)) > 0.02) {
      const before = (now(m) - now(m - 20)) / 20, after = (now(m + 20) - now(m)) / 20
      assert.ok(Math.abs(after) <= GRADE + 1e-4, `${id} ${m} ${(after * 1000).toFixed(1)}‰`)
      assert.ok(Math.abs(after - before) < 0.016, `${id} ${m} 坡一下变了 ${((after - before) * 1000).toFixed(1)}‰`)
    }
  }
  assert.deepEqual([...moved], ['16 罗山路'])
})
test('罗山路：16 号线站台在 11 号线上面一层', () => {
  const at = (line: string): number[] => network.routes.filter((own) => own.line === line).flatMap(({ id, stops }) => stops.filter(({ station }) => nameOf(station) === '罗山路').map(({ m }) => heights.along(id)(m)))
  for (const y of at('11')) assert.ok(Math.abs(y - HEIGHT_M.elevated) < 0.01)
  for (const y of at('16')) assert.ok(Math.abs(y - 20.8) < 0.01)
})
/** 地下的线都画在同一深度，十字换乘的站台也就压在一起。这是已知的示意，另行处理；这里只锁住不再变多 */
const UNDERGROUND_CROSSED = 51
test('全网地上没有两条线的站台叠在同一高度；地下十字换乘的不变多', () => {
  interface Berth { readonly x: number; readonly z: number; readonly line: string; readonly name: string; readonly track: number; readonly y: number; readonly was: number }
  const berths = network.routes.flatMap(({ id, line, stops, tracks, lengthM }): Berth[] => {
    const route = routes.route(id), now = heights.along(id), was = old.along(id), [behindM, aheadM] = rise.platforms[line] ?? [0, 0]
    const trackAt = (m: number): number => { let end = 0; return tracks.find((track) => (end += lengths[track] ?? 0) >= m) ?? -1 }
    return berthsOf({ id, stops }, behindM, aheadM).flatMap(({ stopM, fromM, toM }) => { const name = nameOf(stops.reduce((best, own) => (Math.abs(own.m - stopM) < Math.abs(best.m - stopM) ? own : best)).station), firstM = Math.max(0, fromM); return Array.from({ length: Math.floor((Math.min(lengthM, toM) - firstM) / 3) }, (_, i) => { const m = firstM + i * 3, { x, z } = route.poseAt(m); return { x, z, line, name, track: trackAt(m), y: now(m), was: was(m) } }) })
  }), near = cellsOf(berths), found = { now: new Set<string>(), before: new Set<string>(), deep: new Set<string>() }
  for (const p of berths) for (const q of near(p)) {
    if (q.line <= p.line || q.track === p.track || Math.hypot(p.x - q.x, p.z - q.z) > 3 || (p.name === '虹桥路' && [p.line, q.line].join() === '3,4')) continue // 3、4 号线共线，站头正是两条线分开的道岔
    const name = `${p.line}、${q.line} ${p.name}`
    if (p.y < -3 && Math.abs(p.y - q.y) < 5) found.deep.add(name)
    else if (Math.abs(p.y - q.y) < 5) found.now.add(name)
    if (p.was > -3 && Math.abs(p.was - q.was) < 5) found.before.add(name)
  }
  assert.deepEqual([...found.now], [])
  assert.deepEqual([...found.before], ['11、16 罗山路'])
  assert.ok(found.deep.size <= UNDERGROUND_CROSSED, `${found.deep.size} 处`)
})
test('纵断面：直坡接圆竖曲线；太陡、竖曲线放不下的报错', () => {
  const at = profileOf([[0, 11, 0], [100, 11, 2000], [300, 16, 2000], [400, 16, 0]], 0.03, '试')
  assert.deepEqual([at(0), at(50), at(400)], [11, 11, 16])
  assert.ok(Math.abs(at(200) - 13.5) < 1e-9)
  for (let m = 1; m < 399; m++) assert.ok(Math.abs(at(m + 1) - 2 * at(m) + at(m - 1)) <= 1 / 2000 + 1e-9, `${m}`)
  assert.throws(() => profileOf([[0, 11, 0], [100, 15, 0]], 0.03, '试'), /太陡/)
  assert.throws(() => profileOf([[0, 11, 0], [20, 11, 3000], [120, 14, 3000], [200, 14, 0]], 0.03, '试'), /放不下/)
})
test('一高一低两座桥分开的地方，桥面顺着放开，没有坎', () => {
  let steepest = 0
  for (const line of levelled(openTracks(network, heights))) line.forEach((b, i) => { const a = line[i - 1]; if (!a) return; const longM = Math.hypot(b.x - a.x, b.z - a.z); if (longM > 0.5) steepest = Math.max(steepest, Math.abs(b.y - a.y) / longM) })
  assert.ok(steepest < 0.1, `${(steepest * 1000).toFixed(0)}‰`)
})
