import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { unpackMoves, type PierPack } from '../../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { Flat, Point } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { bridgeRuns, levelled, openTracks, piersAlong } from '../../src/world/city-viaducts.ts'
import { berthOf, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { mainRailAround, PART, planMainRail } from '../../src/world/main-rail.ts'
import { overheadOf } from '../../src/world/power-draw.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createLineMap } from '../../src/world/street-deck.ts'
import { standPier } from '../../src/world/street-piers.ts'
import { readRise } from '../../tools/city-rise.ts'
import { openNetwork } from '../../tools/open-network.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 轨道从轨道上面过的地方，梁底和底下的接触线、承力索、柱子、门架要隔得开。正线、场线都查，量的是真画出来的。

/** 带电的线离梁底至少这么远。直流 1500 V 的静态空气间隙 */
const AIR_M = 0.14
const DATA = new URL('../../data/shanghai/', import.meta.url)
// 数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('network.json', DATA), 'utf8')) as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), open = openTracks(network, heights)
const room = metroRoom(openTracks(network, heights, METRO_LOW_M, undefined, true)), tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('streets', DATA))), []).filter(({ rail }) => rail?.tracks.some(({ points }) => points.some((p) => room.hits(p, 300, -99, 99))))
const plan = planMainRail(railDataOf(tiles.map((tile) => ({ ...tile, buildings: [] })), metroCover(open), () => true, metroBeside(open), room))

interface Girder { readonly a: Point; readonly b: Point; readonly halfM: number; readonly id: string }
const CELL_M = 20, cells = new Map<string, Set<Girder>>(), keyOf = (x: number, z: number): string => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
/** 梁底：正线在轨面下 2.1 m，场线在轨面下 1.7 m */
function lay(line: readonly Point[], downM: number, halfM: number, id: string): void {
  line.slice(1).forEach((b, i) => {
    const a = line[i] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 8)), own: Girder = { a: { ...a, y: a.y - downM }, b: { ...b, y: b.y - downM }, halfM, id }
    if (Math.max(own.a.y, own.b.y) > 1) for (let k = 0; k <= count; k++) for (const u of [-4, 4]) for (const v of [-4, 4]) { const key = keyOf(a.x + (b.x - a.x) * k / count + u, a.z + (b.z - a.z) * k / count + v), list = cells.get(key); if (list) list.add(own); else cells.set(key, new Set([own])) }
  })
}
open.forEach((line, i) => lay(line, 2.1, 2.7, `正线 ${i}`))
for (const { track, spots } of plan.runs) if (track.bridge) lay(spots, 1.7, 2.6, `股道 ${track.id}`)
/** at 正上方、比 leastY 高的最低梁底 */
const over = ({ x, z }: Flat, leastY: number): number => [...cells.get(keyOf(x, z)) ?? []].reduce((low, { a, b, halfM }) => {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t
  return y > leastY && Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < halfM ? Math.min(low, y) : low
}, Infinity)

test('车辆段和国铁的接触线、承力索不穿梁，门架不立在桥底下', (t) => {
  const sites: Flat[] = []
  for (const { track, spots } of plan.runs) if (track.power === 'overhead') spots.slice(1).forEach((b, i) => {
    const a = spots[i] ?? b, count = Math.max(1, Math.ceil((b.m - a.m) / 3))
    for (let k = 0; k <= count; k++) { const p = { x: a.x + (b.x - a.x) * k / count, z: a.z + (b.z - a.z) * k / count }; if (over(p, a.y + 2.5) < a.y + 9 && !sites.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 60)) sites.push(p) }
  })
  assert.ok(sites.length >= 10, `只有 ${sites.length} 处`)
  const wrong: string[] = []
  let least = Infinity, lowest = Infinity
  for (const site of sites) {
    const { quads, boxes } = mainRailAround(plan, site), isClose = (p: Flat): boolean => Math.hypot(p.x - site.x, p.z - site.z) < 90
    for (const { corners: [a, b], part } of quads) if (part === PART.wire && isClose(a)) for (let k = 0; k <= 6; k++) {
      const p = { x: a.x + (b.x - a.x) * k / 6, z: a.z + (b.z - a.z) * k / 6 }, y = a.y + (b.y - a.y) * k / 6, gapM = over(p, y - 3.4) - y
      least = Math.min(least, gapM)
      if (gapM < AIR_M) wrong.push(`线 ${p.x.toFixed(0)},${p.z.toFixed(0)} ${gapM.toFixed(2)}`)
    }
    for (const own of boxes) if (own.high < 0.5 && own.wide > 4 && isClose(own)) for (let c = -own.wide / 2; c <= own.wide / 2; c += 1) { const p = { x: own.x + Math.cos(own.heading) * c, z: own.z + Math.sin(own.heading) * c }; if (over(p, own.y - 5.5) < own.y + own.high) wrong.push(`门架 ${p.x.toFixed(0)},${p.z.toFixed(0)}`) }
  }
  for (const { track, spots } of plan.runs) if (track.power === 'overhead') for (const p of spots) { const y = over(p, p.y + 2.5); if (y < Infinity) lowest = Math.min(lowest, y - p.y) }
  t.diagnostic(`${sites.length} 处；最近 ${least.toFixed(2)} m；梁底最低高出轨面 ${lowest.toFixed(2)} m`)
  assert.deepEqual(wrong, [])
  assert.ok(lowest > 4.5, `梁底只高出轨面 ${lowest.toFixed(2)} m，压低了线也过不去`)
})

test('场线的接头两边一样高，没有台阶', () => {
  const at = new Map<number, number[]>()
  for (const { track: { ends, points }, spots } of plan.runs) ends.forEach((node, i) => { const p = i ? points.at(-1) : points[0], s = i ? spots.at(-1) : spots[0]; if (node >= 0 && p && s && Math.hypot(p.x - s.x, p.z - s.z) < 2) at.set(node, [...at.get(node) ?? [], s.y]) })
  assert.ok(at.size > 300)
  assert.deepEqual([...at].filter(([, ys]) => Math.max(...ys) - Math.min(...ys) > 0.05).map(([node]) => node), [])
})

const wired = network.routes.filter(({ line }) => supplyOf(line) === 'catenary')
function pathOf(id: string): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), mated = withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id))
  return { ...mated, supply: 'catenary' }
}
test('正线的接触线、承力索离头上的正线桥、场线桥都隔得开', (t) => {
  const wrong = new Set<string>()
  let least = Infinity
  for (const { id, lengthM } of wired) {
    const path = pathOf(id), line = overheadOf(path)
    for (let m = 0; m <= lengthM; m += 2) {
      const { y: railY } = path.frame.at(m)
      if (path.groundY - railY > 1.2) continue
      for (const [x, y, z] of [line.wireAt(m), line.carrierAt(m)]) { const gapM = over({ x, z }, railY + 2.3) - y; least = Math.min(least, gapM); if (gapM < 0.3) wrong.add(`${id} ${m} ${gapM.toFixed(2)}`) }
    }
  }
  t.diagnostic(`最小 ${least.toFixed(2)} m`)
  assert.deepEqual([...wrong], [])
  assert.ok(least < 2)
})
test('正线的柱子不顶进旁边高出一截的正线桥、场线桥', (t) => {
  const wrong: string[] = []
  let count = 0
  for (const { id, lengthM } of wired) {
    const path = pathOf(id)
    // 每 30 m 一根，本线的立在对向轨道另一边，对向的也立在外侧。柱顶离轨面 6.1 m
    for (let m = 0; m < lengthM; m += 30) {
      const offM = path.mate?.offsetAt(m) ?? null
      for (const { frame, side } of [{ frame: path.frame, side: path.masts?.sideAt(m) ?? 1 }, ...(path.mate && offM !== null ? [{ frame: path.mate.frame, side: Math.sign(offM) || 1 }] : [])]) {
        const own = frame.at(m), [x, , z] = own.place(side * 4.1, 0)
        if (own.y < -1) continue
        count++
        if (over({ x, z }, own.y + 2.3) < own.y + 6.1 + 0.05) wrong.push(`${id} ${m}`)
      }
    }
  }
  t.diagnostic(`${count} 根`)
  assert.deepEqual(wrong, [])
})
test('桥墩的横梁高过底下正线的接触网；罗山路 11 号线的站台上没有 16 号线的柱子', async (t) => {
  const { network: full, rise } = await openNetwork('shanghai'), open = openTracks(full, createTrackHeights(full, rise)) // 桥墩的次序照页面上的线网
  const pack = JSON.parse(readFileSync(new URL('piers.json', DATA), 'utf8')) as PierPack, far = unpackMoves(pack.far), wrong: string[] = []
  const blocks = piersAlong(bridgeRuns(levelled(open)), { topM: 2, wideM: 2.4, thickM: 1.8, isEach: true }).flatMap((pier, i) => { const spot = far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] }), rails = createLineMap(open)
  let count = 0
  for (const { x, z, turnRad, northSouthM: wideM, baseM, heightM } of blocks) if (baseM > 0) for (let c = -wideM / 2; c <= wideM / 2; c += 0.5) {
    const p = { x: x - Math.sin(turnRad) * c, z: z + Math.cos(turnRad) * c }, under = rails.around(p, 1, 3, baseM + heightM - 1).flatMap(({ a, b }) => {
      const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t
      return y < baseM + heightM - 1 && Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z) < 1 ? [y] : []
    })
    if (under.length) { count++; if (baseM - Math.max(...under) < 6.1) wrong.push(`${x.toFixed(0)},${z.toFixed(0)} 只高 ${(baseM - Math.max(...under)).toFixed(2)}`) }
  }
  assert.deepEqual(wrong, [])
  assert.ok(count > 50)
  // 11 号线是岛式站台，在两股道中间：上行左边约 20 m 是下行
  const id = '11-disney-resort-to-north-jiading', route = routes.route(id), { frame, mate } = pathOf(id), stopM = route.stop('11/luoshan-road').m, [behindM, aheadM] = readRise('shanghai')?.platforms['11'] ?? assert.fail()
  const near = blocks.filter((own) => Math.hypot(own.x - frame.at(stopM).x, own.z - frame.at(stopM).z) < 400 && own.baseM === 0 && own.heightM > 12).map((own) => { const { m } = route.project(own.x, own.z), p = frame.at(m); return { m, offM: (own.x - p.x) * Math.cos(p.heading) + (own.z - p.z) * Math.sin(p.heading), farM: mate?.offsetAt(m) ?? 0 } }).filter(({ m }) => m > stopM - behindM && m < stopM + aheadM)
  assert.ok(near.length >= 8, `只有 ${near.length} 根`)
  for (const { m, offM, farM } of near) assert.ok(farM < -8 && (offM > 2.4 || offM < farM - 2.4), `${m.toFixed(0)} 的柱子在站台上：${offM.toFixed(1)}`)
  t.diagnostic(`横梁 ${count} 处，站旁柱子 ${near.length} 根`)
})
