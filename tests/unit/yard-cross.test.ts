import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { Flat, Point } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { openTracks } from '../../src/world/city-viaducts.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { planMainRail, type MainRailData, type MainRailPlan, type MainTrack } from '../../src/world/main-rail.ts'
import { readRise } from '../../tools/city-rise.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 车辆段、存车线、国铁的股道和正线：要么接在一起、一样高，要么一上一下、车碰不着。上海全部交路每 2 m 看一处，量的是真画出来的轨面。

/** 两边道床各半宽 1.75 m，车身半宽 1.55 m */
const REACH_M = 3.3
/** 差这么点还看得出是同一层；差到这么多，车和梁才错得开：场线在底下、在上面 */
const LEVEL_M = 0.05, BELOW_M = 6.5, ABOVE_M = 5.7
type Side = { readonly a: Spot; readonly b: Spot; readonly id: number }
type Spot = MainRailPlan['runs'][number]['spots'][number]
const DATA = new URL('../../data/shanghai/', import.meta.url)
// 数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('network.json', DATA), 'utf8')) as ShanghaiNetwork, heights = createTrackHeights(network, readRise('shanghai')), open = openTracks(network, heights)
const runsOf = (isLayered: boolean): Point[][] => openTracks(network, heights, METRO_LOW_M, undefined, isLayered)
const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('streets', DATA))), []).map((tile) => ({ ...tile, buildings: [] }))
function planOf(isLayered: boolean): MainRailPlan {
  const room = metroRoom(runsOf(isLayered)), near = tiles.filter(({ rail }) => rail?.tracks.some(({ points }) => points.some((p) => room.hits(p, 300, -99, 99))))
  return planMainRail(railDataOf(near, metroCover(open), () => true, metroBeside(open), room))
}
const CELL_M = 20, keyOf = (i: number, j: number) => `${i},${j}`, cellOf = (v: number) => Math.floor(v / CELL_M)
function sidesBy(plan: MainRailPlan): (at: Flat) => readonly Side[] {
  const cells = new Map<string, Set<Side>>()
  for (const { track: { id }, spots } of plan.runs) spots.forEach((b, i) => {
    const a = spots[i - 1], count = a ? Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 10) : 0
    if (!a) return
    const own: Side = { a, b, id }
    for (let k = 0; k <= count; k++) for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      const t = count ? k / count : 0, key = keyOf(cellOf(a.x + (b.x - a.x) * t) + u, cellOf(a.z + (b.z - a.z) * t) + v), list = cells.get(key)
      if (list) list.add(own); else cells.set(key, new Set([own]))
    }
  })
  return ({ x, z }) => [...cells.get(keyOf(cellOf(x), cellOf(z))) ?? []]
}
/** 哪几股在正线的车身、轨面范围里：每条交路、每股只记一处 */
function clashes(plan: MainRailPlan): { readonly bad: readonly string[]; readonly met: ReadonlySet<number> } {
  const routes = createShanghaiRoutes(network), near = sidesBy(plan), bad = new Map<string, string>(), met = new Set<number>()
  for (const { id } of network.routes) {
    const { lengthM } = routes.route(id), { frame } = createRoutePath(routes.route(id), heights.along(id))
    for (let m = 1; m < lengthM; m += 2) {
      const at = frame.at(m), sin = Math.sin(at.heading), cos = Math.cos(at.heading), along = (p: Flat) => (p.x - at.x) * sin - (p.z - at.z) * cos
      if (at.y < METRO_LOW_M) continue
      for (const { a, b, id: own } of near(at)) {
        const from = along(a), to = along(b), t = from / (from - to)
        if ((from < 0) === (to < 0) || Math.abs((a.x + (b.x - a.x) * t - at.x) * cos + (a.z + (b.z - a.z) * t - at.z) * sin) > REACH_M) continue
        const upM = a.y + (b.y - a.y) * t - at.y
        met.add(own)
        if (Math.abs(upM) > LEVEL_M && upM > -BELOW_M && upM < ABOVE_M) bad.set(`${id} ${own}`, `${id} ${m} m：股道 ${own} 比正线高 ${upM.toFixed(2)} m`)
      }
    }
  }
  return { bad: [...bad.values()], met }
}

test('上海：车辆段和国铁的股道不压正线，接着的一样高，跨着的错得开；不带层号就量得出来', (t) => {
  const plan = planOf(true), { bad, met } = clashes(plan)
  assert.deepEqual(bad, [])
  assert.ok(met.size > 30, `只有 ${met.size} 股挨着正线`)
  assert.ok(clashes(planOf(false)).bad.length > 15, '改前的画法也查不出毛病，这条就没在查东西')
  t.diagnostic(`${met.size} 股挨着或跨过正线`)
})

test('上海：场线让开正线以后，还是接得上、爬得动', () => {
  const now = planOf(true), before = planOf(false)
  /** 同一个接头上几股轨面最多差多少 */
  const stepsOf = ({ runs }: MainRailPlan): ReadonlyMap<number, number> => {
    const at = new Map<number, number[]>()
    for (const { track: { ends, points }, spots } of runs) ends.forEach((node, i) => {
      const p = i ? points.at(-1) : points[0], s = i ? spots.at(-1) : spots[0]
      if (node >= 0 && p && s && Math.hypot(p.x - s.x, p.z - s.z) < 2) at.set(node, [...at.get(node) ?? [], s.y])
    })
    return new Map([...at].map(([node, ys]) => [node, Math.max(...ys) - Math.min(...ys)]))
  }
  const old = stepsOf(before)
  for (const [node, stepM] of stepsOf(now)) assert.ok(stepM <= (old.get(node) ?? 0) + 0.05, `接头 ${node} 台阶 ${stepM.toFixed(2)} m，原来 ${(old.get(node) ?? 0).toFixed(2)} m`)
  for (const { track, spots } of now.runs) if (track.owner === 'metro') spots.slice(1).forEach((b, i) => { const a = spots[i] ?? b; assert.ok(Math.abs(b.y - a.y) <= 0.0351 * (b.m - a.m) + 0.02, `${track.id} ${a.m.toFixed(0)} m 太陡`) })
  // 国铁一处不动
  const national = ({ runs }: MainRailPlan) => runs.filter(({ track }) => track.owner !== 'metro').map(({ track, spots }) => [track.id, spots.map(({ y }) => y)])
  assert.deepEqual(national(now), national(before))
})

test('场线小角度跨过正线：层号高的从上面过，低的从底下过；正线没带层号的城照旧', () => {
  const plan = (layer: number, its?: number): readonly Spot[] => {
    const lead: MainTrack = { id: 1, points: [{ x: -150, z: 700 }, { x: 150, z: -700 }], power: 'none', bridge: true, tunnel: false, layer, ends: [-1, -1], owner: 'metro' }, data: MainRailData = { tracks: [lead], points: [], platforms: [], roadsOn: () => [], coverAt: () => Infinity, isRoofed: () => false, metro: metroRoom([[{ x: 0, y: 11, z: 900 }, { x: 0, y: 11, z: -900 }].map((p) => ({ ...p, ...(its !== undefined && { layer: its }) }))]) }
    return planMainRail(data).runs.flatMap(({ spots }) => spots)
  }
  const middle = (spots: readonly Spot[]): number => spots.reduce((best, p) => (Math.hypot(p.x, p.z) < Math.hypot(best.x, best.z) ? p : best)).y
  assert.ok(middle(plan(5, 3)) - 11 > ABOVE_M)
  assert.ok(11 - middle(plan(1, 2)) > BELOW_M)
  assert.ok(Math.abs(middle(plan(1)) - 11) < 0.5)
  assert.ok(runsOf(false).flat().every((p) => !('layer' in p)))
})

test('上海：罗山路两股场线从 11 号线上面过去，接到 16 号线的轨面，不断在半空', () => {
  const links = planOf(true).runs.filter(({ track: { layer, owner } }) => owner === 'metro' && layer === 4), main = open.flat().filter(({ y }) => Math.abs(y - 20.8) < 0.01)
  assert.equal(links.length, 2)
  for (const { track: { id, ends }, spots } of links) {
    assert.equal(ends.filter((node) => node >= 0).length, 1, `${id} 有一头要接着场线`)
    const end = ends[0] < 0 ? spots[0] : spots.at(-1)
    assert.ok(end && Math.abs(end.y - 20.8) < 0.02 && main.some(({ x, z }) => Math.hypot(x - end.x, z - end.z) < 6), `${id} 没有接到 16 号线`)
    assert.ok(spots.every(({ y }) => y > 18), `${id} 压到了 11 号线`)
  }
})
