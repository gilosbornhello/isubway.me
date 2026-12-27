import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { createTrackHeights, type Roof, type TrackHeights } from '../../src/world/city-heights.ts'
import { sizeOf } from '../../src/world/city-streets.ts'
import { dressCity } from '../../src/world/city-style.ts'
import type { Flat, Point } from '../../src/world/city-geometry.ts'
import { clearCrossings, clearWays as clearing, createTrackRoom, KEEP_M, keptClear as keeping, LEVEL_M, lowTracks, SPLIT_ID, WALK_M } from '../../src/world/street-clear.ts'
import { createRuns, moversNear, settleRuns } from '../../src/world/street-flow.ts'
import { gateQueues } from '../../src/world/street-gates.ts'
import { entrancesOf, footprints, furnish } from '../../src/world/street-furnish.ts'
import { lotsOf, sideParked } from '../../src/world/street-lots.ts'
import { createNet, waysOfTiles, type Road, type Way } from '../../src/world/street-net.ts'
import { footwaysOf, peopleNear } from '../../src/world/street-people.ts'
import { roadGeometry } from '../../src/world/street-paint.ts'
import { turned, turnedTile } from '../../src/world/street-side.ts'
import { readRise } from '../../tools/city-rise.ts'

// 轨道的地盘里没有路、人行道、人、车、停车位和立着的东西。五座城全部交路每 5 米查一遍，本线、对向和车站其余股道都算。
// 查的时候照画出来的三角形、人和车的位置量，不问总关自己。

const DATA = new URL('../../data/', import.meta.url), SIDES: Readonly<Record<string, 'left' | 'right'>> = { tokyo: 'left' }
const kindOf = () => ({ id: 'avenue', lampM: 30, front: {} }) as unknown as Way['kind'] // 这里只用到编号和灯距
const json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as T
after(() => { dressCity(null) })
/** 分步的一口气走完 */
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const clearWays = (...own: Parameters<typeof clearing>) => drain(clearing(...own)), keptClear = (...own: Parameters<typeof keeping>) => drain(keeping(...own))

interface Post extends Point { readonly label: string }
/** 每座城全部交路每 5 米一个点，y 是画出来的轨面高度 */
function posts(network: MetroNetwork, heights: TrackHeights): Post[] {
  const routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const main = network.routes.flatMap(({ id, stops, through }) => [undefined, ...(through ? through.services : [])].flatMap((service) => {
    const route = routes.route(id, service), at = heights.along(id, service), out: Post[] = []
    for (let m = 0, k = 0; m <= route.lengthM; m += 5) { while ((stops[k]?.m ?? Infinity) <= m) k++; const { x, z } = route.poseAt(m), y = at(m); if (y > -LEVEL_M) out.push({ x, y, z, label: `${id} ${Math.round(m)} m ${names.get(stops[Math.max(0, k - 1)]?.station ?? '')}到${names.get(stops[Math.min(k, stops.length - 1)]?.station ?? '')}` }) }
    return out
  }))
  // 站里其余股道，有没有车走都算；没有自己的高低，照旁边最近一处的
  const beside = network.routes.flatMap(({ id }) => besideTracks(network, id)).filter(({ structure }, i, all) => structure !== 'underground' && all.findIndex(({ station, way }) => station === all[i]?.station && way === all[i]?.way) === i).flatMap(({ station, line }) => line.flatMap((b, i) => {
    const a = line[i - 1] ?? b, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 5))
    return Array.from({ length: n }, (_, k): Post => { const x = a.x + (b.x - a.x) * (k + 1) / n, z = a.z + (b.z - a.z) * (k + 1) / n, by = main.reduce((best, p) => { const awayM = Math.hypot(p.x - x, p.z - z); return awayM < best.awayM ? { awayM, y: p.y } : best }, { awayM: Infinity, y: 0 }); return { x, y: by.y, z, label: `${names.get(station)}其余股道` } })
  }))
  return [...main, ...beside]
}
const CELL = 40, key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
function indexed<T extends Flat>(list: readonly T[]) {
  const cells = new Map<string, T[]>()
  for (const own of list) { const at = key(own.x, own.z), there = cells.get(at); if (there) there.push(own); else cells.set(at, [own]) }
  return { cells, near: (x: number, z: number) => { const out: T[] = []; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) out.push(...cells.get(key(x + i * CELL, z + j * CELL)) ?? []); return out } }
}
const toEdge = (p: Flat, a: Flat, b: Flat) => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) }

interface Found { readonly 路面: Set<string>; readonly 人: Set<string>; readonly 车: Set<string>; readonly 停车位: Set<string>; readonly 立着的: Set<string> }
/** 照街道层的次序搭一遍，再拿轨道上的点去量。isOpen 关掉总关，用来看查不查得出 */
function survey(rails: readonly (readonly Point[])[], tiles: readonly StreetTile[], all: readonly Post[], isOpen = false, roofs: readonly Roof[] = [], gates_: readonly Roof[] = []): Found {
  const level = all.filter(({ y }) => Math.abs(y) <= LEVEL_M), spots = level.map((p) => ({ ...turned(p), label: p.label })), low = indexed(spots), lower = indexed(level.filter(({ y }) => y <= WALK_M).map((p) => ({ ...turned(p), label: p.label }))), whole = indexed(all.map((p) => ({ ...turned(p), label: p.label })))
  const lines = rails.map((line) => line.map((p) => turned(p))), room = createTrackRoom(isOpen ? [] : lines, roofs, gates_.map(({ a, b }) => ({ a: turned(a), b: turned(b) }))), flipped = tiles.map(turnedTile), built = footprints(tiles), isBuilt = (p: Flat) => built(turned(p))
  // 只留离轨道 60 米以内的路，结果和整城搭一样，快得多
  const isBy = (points: readonly Flat[]) => points.some((b, i) => { const a = points[i - 1] ?? b, n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 20) + 1; return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n })).some((p) => whole.near(p.x, p.z).length > 0) })
  const raised = new Set(flipped.flatMap(({ roads }) => roads.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id)))
  const { ways, fences } = clearWays(waysOfTiles(flipped, kindOf).filter(({ points }) => isBy(points)), room, isBuilt, raised), seen = flipped.flatMap(({ spots: own }) => own), { gates, aprons } = entrancesOf(seen, ways, () => true, () => false)
  const isFree = (p: Flat, spareM: number) => !room.touches(p, spareM) && !room.isGate?.(p) && !isBuilt(p), lots = lotsOf(flipped, (p) => whole.near(p.x, p.z).length > 0, isFree, kindOf), rest = clearWays([...lots.ways, ...aprons], room)
  const net = createNet([...ways, ...rest.ways], { signals: new Set(tiles.flatMap(({ junctions }) => junctions.filter(({ signals }) => signals).flatMap(({ id }) => [id, id + SPLIT_ID]))) })
  const found: Found = { 路面: new Set(), 人: new Set(), 车: new Set(), 停车位: new Set(), 立着的: new Set() }
  // 只走人的小路，高架矮一点也过得去
  for (const [own, isOwn] of [[low, (road: Road) => road.paint !== 'path'], [lower, (road: Road) => road.paint === 'path']] as const) {
    const { geometry } = drain(roadGeometry(net, isOwn, isOwn)), at = geometry.getAttribute('position').array, index = geometry.index?.array ?? []
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => { const v = (index[i + k] ?? 0) * 3; return { x: at[v] ?? 0, z: at[v + 2] ?? 0 } })
      if (!a || !b || !c) continue
      for (let x = Math.floor((Math.min(a.x, b.x, c.x) - KEEP_M) / CELL); x <= Math.floor((Math.max(a.x, b.x, c.x) + KEEP_M) / CELL); x++) for (let z = Math.floor((Math.min(a.z, b.z, c.z) - KEEP_M) / CELL); z <= Math.floor((Math.max(a.z, b.z, c.z) + KEEP_M) / CELL); z++) for (const p of own.cells.get(`${x},${z}`) ?? []) {
        const side = (u: Flat, v: Flat) => (v.x - u.x) * (p.z - u.z) - (v.z - u.z) * (p.x - u.x), [s, t, u] = [side(a, b), side(b, c), side(c, a)], isIn = (s > 0 && t > 0 && u > 0) || (s < 0 && t < 0 && u < 0)
        if (isIn || Math.min(toEdge(p, a, b), toEdge(p, b, c), toEdge(p, c, a)) < KEEP_M) { if (!isUnder(turned(p), gates_, KEEP_M * 1.5, 18)) found.路面.add(p.label) }
      }
    }
  }
  const mark = (set: Set<string>, p: Flat, near = low) => { for (const own of near.near(p.x, p.z)) if (Math.hypot(own.x - p.x, own.z - p.z) < KEEP_M) set.add(own.label) }
  const furniture = drain(furnish(net, [...seen.filter(({ kind }) => kind !== 'subwayEntrance'), ...gates], () => true)), runs = createRuns(net), queues = gateQueues(ways, room, (p) => !room.touches(p, 1) && !isBuilt(p)), footways = { ...clearCrossings(footwaysOf(net, isBuilt), room), waits: queues.people }, tide = { night: 0, busy: 1 }
  drain(settleRuns(runs))
  const stops = furniture.stops.filter((stop) => !room.touches(stop, 3)), centres = new Map(spots.map((p) => [`${Math.round(p.x / 300)},${Math.round(p.z / 300)}`, p]))
  for (const focus of centres.values()) for (const timeS of [40, 95]) {
    for (const body of peopleNear(footways, stops, focus, 230, timeS, tide)) mark(found.人, body, lower)
    for (const car of moversNear(runs, focus, 230, timeS, tide)) mark(found.车, car)
  }
  const parked = [...lots.cars, ...queues.cars, ...sideParked(net.roads, isFree)]
  for (const car of parked) mark(found.停车位, car)
  for (const own of [...keptClear([...furniture.fixtures, ...parked], room, sizeOf, (p) => isFree(p, 0.3)), ...fences, ...rest.fences]) {
    const { tallM } = sizeOf(own), topM = own.y + tallM
    for (const p of whole.near(own.x, own.z)) if (Math.hypot(p.x - own.x, p.z - own.z) < KEEP_M - 0.05 && (Math.abs(p.y) <= LEVEL_M || (topM > p.y - 2 && own.y < p.y + 4.5))) found.立着的.add(`${own.kind} ${p.label}`)
  }
  return found
}
function open(city: string): { readonly rails: Point[][]; readonly tiles: StreetTile[]; readonly all: Post[]; readonly roofs: readonly Roof[]; readonly gates: readonly Roof[]; readonly network: MetroNetwork } {
  dressCity(city === 'shanghai' ? null : json<StreetStyle>(`${city}/street-style.json`), SIDES[city] ?? 'right')
  const network = json<MetroNetwork>(`${city}/network.json`), heights = createTrackHeights(network, readRise(city)), all = posts(network, heights), wanted = new Set(all.flatMap(({ x, z }) => [-60, 60].flatMap((dx) => [-60, 60].map((dz) => `t${Math.floor((x + dx) / TILE_M)}_${Math.floor((z + dz) / TILE_M)}.bin`))))
  const tiles = readdirSync(new URL(`${city}/streets/tiles/`, DATA)).filter((name) => wanted.has(name)).map((name) => { const [i = 0, j = 0] = name.slice(1, -4).split('_').map(Number); return drain(decodeTile(inflateRawSync(readFileSync(new URL(`${city}/streets/tiles/${name}`, DATA))), i, j)) })
  return { rails: lowTracks(network, heights), tiles, all, roofs: heights.roofs, gates: heights.gateRoofs, network }
}

for (const city of ['shanghai', 'shenzhen', 'guangzhou', 'beijing', 'tokyo']) test(`${city}：全部交路每 5 米，轨道的地盘里没有路、人行道、人、车、停车位和立着的东西`, (t) => {
  const { rails, tiles, all } = open(city), found = survey(rails, tiles, all)
  t.diagnostic(`${all.length} 处，其中贴地 ${all.filter(({ y }) => Math.abs(y) <= LEVEL_M).length} 处，${tiles.length} 格街道`)
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([what, set]) => [what, [...set as Set<string>].slice(0, 12)])), { 路面: [], 人: [], 车: [], 停车位: [], 立着的: [] })
})

/** 平桥底下的一截，顺着轨道的弯量，两头各放宽 marginM */
const isUnder = (p: Flat, roofs: readonly Roof[], marginM: number, sideM: number) => roofs.some((roof) => [...roof.via ?? [], roof.b].some((b, i) => { const a = i === 0 ? roof.a : roof.via?.[i - 1] ?? roof.a, dx = b.x - a.x, dz = b.z - a.z, longM = Math.hypot(dx, dz), alongM = ((p.x - a.x) * dx + (p.z - a.z) * dz) / longM; return alongM > -marginM && alongM < longM + marginM && Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / longM < sideM }))
test('纽约路堑上的平桥：每处横路都从桥上通过，有路就有桥；桥以外的路堑里没有路、人、车', (t) => {
  const { rails, tiles, all, roofs, network } = open('newyork'), { cuts = [], lids = [] } = readRise('newyork') ?? {}
  assert.equal(cuts.length, 159)
  // 轨道段接头处取整会差两米。这七处轨道没低到能盖桥，路照旧断开：Sterling Place 两股各三处，Eastchester Road 一处
  assert.deepEqual(cuts.filter(([track, m]) => !lids.some(([own, from, to]) => own === track && m > from - 3 && m < to + 3)).map((own) => own.join()), ['966,20', '966,27', '966,35', '2264,28', '2264,37', '2264,43', '2457,256'])
  // 桥两边 KEEP_M 以内碰得到桥上的路，不算
  const found = survey(rails, tiles, all.filter((p) => !isUnder(p, roofs, KEEP_M, 14)), false, roofs)
  t.diagnostic(`${roofs.length} 截，${all.length} 处`)
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([what, set]) => [what, [...set as Set<string>].slice(0, 12)])), { 路面: [], 人: [], 车: [], 停车位: [], 立着的: [] })
  const raised = new Set(tiles.flatMap(({ roads }) => roads.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id))), isBy = (p: Flat) => roofs.some(({ a }) => Math.hypot(a.x - p.x, a.z - p.z) < 700), before = waysOfTiles(tiles, kindOf).filter(({ points }) => points.some(isBy)), { ways } = clearWays(before, createTrackRoom(rails, roofs), footprints(tiles), raised)
  const crosses = (list: readonly Way[], a: Flat, b: Flat) => list.filter(({ points }) => points.some((q, i) => { const p = points[i - 1], side = (u: Flat, v: Flat, w: Flat) => (v.x - u.x) * (w.z - u.z) - (v.z - u.z) * (w.x - u.x); return p !== undefined && side(a, b, p) > 0 !== side(a, b, q) > 0 && side(p, q, a) > 0 !== side(p, q, b) > 0 }))
  const lost: string[] = [], shut: string[] = []
  let streets = 0
  for (const [i, { a, b }] of roofs.entries()) for (const way of crosses(before, a, b)) {
    const kept = crosses(ways, a, b).filter(({ id }) => id % SPLIT_ID === way.id % SPLIT_ID), name = `${lids[i]?.join()} ${way.name ?? way.paint}`
    if (way.paint === 'street') streets++
    if (kept.length === 0) lost.push(name)
    else if (way.paint === 'street' && !way.isShut && kept.some(({ isShut }) => isShut)) shut.push(name)
  }
  t.diagnostic(`车行路 ${streets} 条次，桥通但别处断开所以不放车的 ${shut.length} 条次：${shut.join('；')}`)
  assert.ok(streets >= 30 && network.tracks.length > 0)
  // 皇后区大桥的引道另一头撞上高架，照旧整座不画
  assert.deepEqual(lost.filter((name) => !name.endsWith('Queensboro Bridge')), [])
})

test('北京西郊线的平交道口：路和小巷接通，道口边没有围挡；轨道的地盘里没有人、车、停车位和立着的东西', (t) => {
  const { rails, tiles, all, gates } = open('beijing'), rows = readRise('beijing')?.gates ?? [], tram = all.filter((p) => gates.some(({ a }) => Math.hypot(a.x - p.x, a.z - p.z) < 400)), near = tiles.filter(({ box }) => tram.some(({ x, z }) => x > box[0] - 60 && x < box[2] + 60 && z > box[1] - 60 && z < box[3] + 60))
  assert.equal(gates.length, 27)
  // 路面只在道口铺过轨道；人、车和立着的东西在道口也不放宽
  const found = survey(rails, near, tram, false, [], gates)
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([what, set]) => [what, [...set as Set<string>].slice(0, 12)])), { 路面: [], 人: [], 车: [], 停车位: [], 立着的: [] })
  const room = createTrackRoom(rails, [], gates), raised = new Set(near.flatMap(({ roads }) => roads.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id))), before = waysOfTiles(near, kindOf), { ways, fences } = clearWays(before, room, footprints(near), raised)
  const middles = gates.map(({ a, b }) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 })), over = (list: readonly Way[], p: Flat) => list.filter(({ points }) => points.some((b, i) => toEdge(p, points[i - 1] ?? b, b) < 0.5))
  for (const [i, p] of middles.entries()) {
    const own = over(ways, p), name = rows[i]?.join()
    assert.ok(over(before, p).length > 0 && own.length > 0, `${name} 路断了`)
    assert.ok(own.every(({ isShut }) => isShut), `${name} 还放着车和人`)
    assert.deepEqual(fences.filter((f) => Math.hypot(f.x - p.x, f.z - p.z) < 12 || (f.size?.[0] ?? 9) < 0.7 && Math.hypot(f.x - p.x, f.z - p.z) < 20), [], `${name} 边上有围挡`)
  }
  const { cars, people } = gateQueues(ways, room, (p) => !room.touches(p, 1))
  t.diagnostic(`${gates.length} 处，等着的车 ${cars.length} 辆、人 ${people.length} 个`)
  assert.ok(cars.length > 4 && people.length > 10)
  for (const own of [...cars, ...people]) assert.ok(!room.isGate?.(own) && !room.touches(own), `等着的站进了轨道 ${own.x},${own.z}`)
})

test('关掉总关查得出来：北京四惠到四惠东，路面、人和车都在轨道里', () => {
  const { rails, tiles, all } = open('beijing'), here = all.filter(({ label }) => /^1-pingguoyuan.*四惠到四惠东/.test(label))
  const west = Math.min(...here.map(({ x }) => x)) - 300, east = Math.max(...here.map(({ x }) => x)) + 300, near = tiles.filter(({ box }) => box[2] > west && box[0] < east)
  assert.ok(here.length > 100)
  const open_ = survey(rails, near, here, true), shut = survey(rails, near, here)
  assert.ok(open_.路面.size > 20 && open_.人.size > 0, `路面 ${open_.路面.size}，人 ${open_.人.size}`)
  assert.equal(shut.路面.size + shut.人.size + shut.车.size + shut.停车位.size + shut.立着的.size, 0)
})

const straight = (y: number) => createTrackRoom([[{ x: -1000, y, z: 0 }, { x: 1000, y, z: 0 }]])
const road = (id: number, points: readonly (readonly [number, number])[], ends: readonly [number, number], more: Partial<Way> = {}): Way => ({ id, points: points.map(([x, z]) => ({ x, z })), rank: 4, paint: 'street', fwd: 1, back: 1, halfM: 5.7, laneM: 3.5, bikeM: 2.2, parkM: 0, medianM: 0, walkL: 3, walkR: 3, gapL: 0, kind: kindOf(), salt: 1, name: null, ends, ...more })

test('横穿轨道的路在两侧断开，断口有围挡，前一个路口起就不放车和人；两边都断的一截不留', () => {
  // 1 是岔得开的路口，2 只是换了个名字：断口在 b 上，a 也不放车
  const a = road(1, [[0, 200], [0, 100]], [1, 2]), b = road(2, [[0, 100], [0, -100]], [2, 3]), side = [road(3, [[0, 200], [200, 200]], [1, -1]), road(4, [[0, 200], [-200, 200]], [1, -1])]
  const { ways, fences } = clearWays([a, b, ...side], straight(0)), cut = ways.filter(({ cutEnds }) => cutEnds)
  assert.equal(cut.length, 2)
  for (const way of cut) assert.ok(way.points.every(({ z }) => Math.abs(z) >= KEEP_M) && way.isShut, '退到地盘外面，不放车')
  assert.ok(ways.find(({ id }) => id === 1)?.isShut, '前一段也不放车')
  assert.ok(side.every(({ id }) => !ways.find((way) => way.id === id)?.isShut), '岔得开的照常')
  assert.ok(fences.length >= 2 && fences.every(({ kind, z }) => kind === 'hoarding' && Math.abs(z) > KEEP_M))
  const net = createNet(ways)
  assert.ok(createRuns(net).every(({ road: own }) => !own.isShut) && footwaysOf(net).walks.every(({ points }) => points.every(({ z }) => z > 150)))
})
test('高架下和深埋的隧道上面，路照常穿过', () => {
  for (const y of [11, -11]) { const way = road(1, [[0, 200], [0, -200]], [-1, -1]); assert.deepEqual(clearWays([way], straight(y)), { ways: [way], fences: [] }) }
})
test('桥底下净高够走人、不够走车：小路照常，车行路断开', () => {
  const street = road(1, [[0, 200], [0, -200]], [-1, -1]), path = road(2, [[50, 200], [50, -200]], [-1, -1], { paint: 'path', fwd: 0, back: 0, halfM: 1.5, walkL: 0, walkR: 0 })
  const cutAt = (y: number) => { const { ways } = clearWays([street, path], straight(y)); return [1, 2].map((id) => ways.find((way) => way.id === id)?.cutEnds !== undefined || !ways.some((way) => way.id === id)) }
  assert.deepEqual([cutAt(4.7), cutAt(3), cutAt(6.9)], [[true, false], [true, true], [false, false]])
})
test('顺着轨道的路：先去掉靠轨道的人行道，再往外挪；外面是楼就收窄；都不行才断开', () => {
  const way = road(1, [[-300, 9], [300, 9]], [-1, -1]), room = straight(0), edge = (own: Way) => Math.min(...own.points.map(({ z }) => z)) - own.halfM - own.walkL
  const [free] = clearWays([way], room).ways, [tight] = clearWays([way], room, ({ z }) => z > 19).ways
  assert.ok(free && tight)
  assert.deepEqual([free.walkL, free.walkR, free.halfM], [0, 3, 5.7])
  assert.ok(edge(free) >= KEEP_M && free.cutEnds === undefined)
  assert.ok(tight.halfM < free.halfM && edge(tight) >= KEEP_M && tight.cutEnds === undefined, '收窄了，没有断')
  assert.ok(clearWays([way], room, ({ z }) => z > 8).ways.every((own) => own.points.every(({ z }) => z - own.halfM >= KEEP_M)))
})
test('写明在上面过的只画到桥头，整座桥和接着的桥都不画', () => {
  const { ways, fences } = clearWays([road(1, [[0, 200], [0, 60]], [1, 2]), road(2, [[0, 60], [0, 20]], [2, 3]), road(5, [[0, 20], [0, -60]], [3, 4]), road(3, [[0, -60], [0, -200]], [4, -1])], straight(0), undefined, new Set([2, 5]))
  assert.deepEqual(ways.map(({ id, isShut }) => [id, isShut]), [[1, true], [3, true]])
  assert.ok(fences.length > 0)
})
test('立杆顶进高架桥面的挪开，挪不开就不要；矮的留着', () => {
  const lamp = { kind: 'lamp', x: 0, y: 0, z: 1.5, turnRad: 0, tone: 0.5 } as const, room = straight(11), tall = () => ({ tallM: 10, wideM: 1 }), low = () => ({ tallM: 3, wideM: 1 })
  assert.ok((keptClear([lamp], room, tall, () => true)[0]?.z ?? 0) >= KEEP_M)
  assert.deepEqual(keptClear([lamp], room, tall, () => false), [])
  assert.deepEqual(keptClear([lamp], room, low, () => false), [lamp])
})
