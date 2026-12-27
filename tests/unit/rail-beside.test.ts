import assert from 'node:assert/strict'
import { test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { clockOf, watchTraffic } from '../../src/app/metro-traffic-run.ts'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import type { ServiceId } from '../../src/line/metro-fleet.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { laidBeside } from '../../src/line/round-tracks.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { openTracks } from '../../src/world/city-viaducts.ts'
import { mateBreaks, platformSides, withMate } from '../../src/world/exterior-path.ts'
import { createExterior, createRoutePath, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { BESIDE_QUADS, MATE_QUADS } from '../../src/world/exterior-way.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createBesides, joined } from '../../src/world/rail-beside.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { berthAt, heights, IN, network, routes } from './metro-platforms.shared.ts'
import { intrusions } from './rail-mate.shared.ts'
import { styles } from './station-layout.shared.ts'

// 站里没有车走的几股：位置照资料，栏板、桥墩、支柱、站台都给它让开。和 atlas.ts 里配的一样。
function pathOf(id: string, service: ServiceId = 'all'): ExteriorPath {
  const route = routes.route(id, service), other = routes.route(route.info.opposite, service), along = heights.along(id, service), supply = supplyOf(route.info.line)
  const path = withMate(createRoutePath(route, along, berthAt(id), designStops(route, other, along, looksFor(route.info, service, styles))), route, other, heights.along(other.id, service))
  const besides = createBesides(path, besideTracks(network, id, service), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
  return { ...path, ...(besides && { besides }), ...(supply && { supply }) }
}
const DOWN = '16-longyang-road-to-dishui-lake', stopM = (id: string, station: string, service?: ServiceId) => routes.route(id, service).stop(station).m
const lineOf = (own: number | null) => own ?? assert.fail('这里应该有这一股')

test('16 号线三座越行站：普通车和大站车看到的都是四股，位置和另一种走法的中线重合', () => {
  for (const service of ['all', 'express'] as const) for (const station of ['16/east-hangtou', '16/wild-animal-park', '16/east-huinan']) {
    const path = pathOf(DOWN, service), m = stopM(DOWN, station, service) - 60, here = path.besides?.list.filter((own) => own.offsetAt(m) !== null) ?? []
    assert.equal(here.length, 2, `${service} ${station}`)
    const all = [0, lineOf(path.mate?.offsetAt(m) ?? null), ...here.map((own) => lineOf(own.offsetAt(m)))].sort((a, b) => a - b)
    for (const [i, off] of all.entries()) if (i > 0) assert.ok(off - (all[i - 1] ?? 0) > 4, `${station} ${all.join()}`)
    const across = service === 'express' ? undefined : 'express'
    for (const own of here) { const { x, z } = own.frame.at(m); assert.ok([DOWN, routes.route(DOWN).info.opposite].some((id) => routes.route(id, across).project(x, z).offsetM < 0.05), station) }
  }
})

test('普通车停的站台挨着越行的正线，对面那座岛在另一条正线和对向中间', () => {
  const path = pathOf(DOWN), m = stopM(DOWN, '16/east-hangtou'), range = { fromM: m - 140, toM: m + 10 }, { besides } = path
  const facing = besides?.stopAt(range, { sides: [-1], isIsland: true }, 1.5) ?? assert.fail()
  assert.equal(facing.stop.kind, 'island')
  assert.ok(facing.stop.leastM > 7 && facing.stop.leastM < 12)
  const [island, ...more] = besides?.islandsIn(range, [-1]) ?? []
  assert.equal(more.length, 0)
  assert.ok(island && Math.abs(island.left(m - 60) - lineOf(path.mate?.offsetAt(m - 60) ?? null)) < 1e-6)
})

test('江杨北路、美兰湖没用上的一股在站台对面，外侧才有站台；它两头接着别的股道，不和它们叠着画', () => {
  for (const [id, station] of [['3-north-jiangyang-road-to-shanghai-south-railway-station', '3/north-jiangyang-road'], ['7-meilan-lake-to-huamu-road', '7/meilan-lake']] as const) {
    const path = pathOf(id), m = stopM(id, station), { besides } = path, [only, ...more] = besides?.list ?? []
    assert.ok(only && more.length === 0, station)
    const off = lineOf(only.offsetAt(m)), side = off > 0 ? -1 : 1
    assert.ok(Math.abs(off) > 4 && Math.abs(off) < 6, `${off}`)
    assert.equal(besides?.stopAt({ fromM: m - 5, toM: m + 15 }, { sides: [side], isIsland: false }, 1.5)?.stop.kind, 'across')
    assert.equal(besides?.isFree(m, 0, off > 0 ? 1 : -1), false)
    for (let at = only.fromM; at <= only.toM; at += 1) assert.ok(besides?.gapM(at, lineOf(only.offsetAt(at)), 1, true) !== undefined && Math.abs(lineOf(only.offsetAt(at))) > 0.14)
  }
})

test('别的线、别的站不受影响', () => {
  assert.equal(pathOf('4-inner').besides, undefined)
  for (const own of pathOf(DOWN).besides?.list ?? []) assert.ok(own.toM - own.fromM < 460)
})

test('几股道的限界里都没有栏板、柱子、站台；块数装得下', (t) => {
  let most = 0
  const UP = '16-dishui-lake-to-longyang-road', wanted = [...[DOWN, UP].flatMap((id) => ['16/east-hangtou', '16/wild-animal-park', '16/east-huinan', '16/longyang-road'].flatMap((station) => (['all', 'express'] as const).map((service) => [id, station, service] as const))),
    ...['3-shanghai-south-railway-station-to-north-jiangyang-road', '3-north-jiangyang-road-to-shanghai-south-railway-station'].map((id) => [id, '3/north-jiangyang-road', 'all'] as const), ...['7-huamu-road-to-meilan-lake', '7-meilan-lake-to-huamu-road'].map((id) => [id, '7/meilan-lake', 'all'] as const)]
  for (const [id, station, service] of wanted) {
    const path = pathOf(id, service), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), m = stopM(id, station, service), { lengthM } = routes.route(id, service)
    for (const by of [-300, -150, -60, 0, 120, 240]) for (const isCab of [true, false]) {
      const at = m + by
      if (at < 0 || at > lengthM) continue
      exterior.update({ frontM: at, doorProgress: 0, origin: path.frame.at(at), ...IN, isCab })
      most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
      const bad = [exterior.way, ...exterior.halls.filter(({ visible }) => visible)].flatMap((mesh) => intrusions(mesh, path, at))
      assert.equal(bad.length, 0, `${id} ${service} ${station} ${by} ${isCab}：${JSON.stringify(bad.slice(0, 4))}`)
    }
    exterior.dispose()
  }
  t.diagnostic(`最多 ${most} 块`)
  assert.ok(most < (WAY_QUADS + MATE_QUADS + BESIDE_QUADS) * 0.85, `最多 ${most}`)
})

test('越行站的站台收在自己的股道和正线中间，不再另画示意的越行线', () => {
  for (const service of ['all', 'express'] as const) for (const station of ['16/east-hangtou', '16/wild-animal-park', '16/east-huinan']) {
    const path = pathOf(DOWN, service), index = routes.route(DOWN, service).info.stops.findIndex((own) => own.station === station), hall = hallOf(path, index, stopM(DOWN, station, service))
    assert.equal(hall.bypassM, null)
    assert.ok(path.besides?.list.some((own) => own === hall.mate), `${service} ${station}`)
    assert.ok(hall.sides.every(({ nearM, farM }) => farM - nearM >= 3), JSON.stringify(hall.sides.map(({ nearM, farM }) => [nearM, farM])))
  }
})

test('全城那一份：大站车走的正线、没有车走的两股都有桥面或路基', () => {
  const lines = openTracks(network, heights), before = openTracks({ routes: network.routes.map(({ through: _, ...own }) => own), tracks: network.tracks, hash: network.hash }, heights)
  assert.deepEqual(lines.slice(0, before.length), before)
  for (const { station, way, points, structure } of network.stationTracks ?? []) {
    if (structure === 'underground') continue
    const [first] = laidBeside(network, points), near = first && lines.some((line) => line.some((p) => Math.hypot(p.x - first.x, p.z - first.z) < 0.05))
    assert.ok(near, `${station} ${way}`)
  }
})

test('地图切成几截的一股接成一整股，岔开的、地下的不接', () => {
  const piece = (from: number, to: number, x0: number, x1: number, structure: 'elevated' | 'underground' = 'elevated') => ({ station: 'a', way: from, structure, level: null, source: '', nodes: [from, to], line: [{ x: x0, z: 0 }, { x: x1, z: 0 }] }) as unknown as Parameters<typeof joined>[0][number] // 只放用得到的几项
  const xs = (tracks: Parameters<typeof joined>[0]) => joined(tracks).map(({ line }) => line.map(({ x }) => x))
  assert.deepEqual(xs([piece(2, 3, 20, 30), piece(1, 2, 10, 20), piece(4, 3, 40, 30)]), [[10, 20, 30, 40]])
  assert.deepEqual(xs([piece(1, 2, 10, 20), piece(2, 3, 20, 30, 'underground')]), [[10, 20]])
  assert.equal(xs([piece(1, 2, 10, 20), piece(2, 3, 20, 30), piece(2, 4, 20, 31)]).length, 3)
})

test('对面来车只走画出来的对向轨道：不上站里其余股道，不碰本线，不穿中间的岛式站台', () => {
  const STOPS = [['16/east-hangtou', DOWN, true], ['16/wild-animal-park', DOWN, true], ['16/east-huinan', DOWN, true], ['16/longyang-road', DOWN, true], ['3/north-jiangyang-road', '3-north-jiangyang-road-to-shanghai-south-railway-station', false], ['7/meilan-lake', '7-meilan-lake-to-huamu-road', false]] as const
  for (const [station, down, isMixed] of STOPS) for (const service of isMixed ? ['all', 'express'] as const : ['all'] as const) for (const id of [down, routes.route(down, service).info.opposite]) {
    const path = pathOf(id, service), m0 = stopM(id, station, service), at = `${id} ${service} ${station}`, mate = path.mate ?? assert.fail(at), besides = path.besides ?? assert.fail(at), index = routes.route(id, service).info.stops.findIndex((own) => own.station === station)
    assert.ok(besides.list.some((own) => own.stopM === m0), at)
    const { fromM, toM } = hallOf(path, index, m0), islands = besides.islandsIn({ fromM, toM }, platformSides(path, index))
    let seen = 0
    for (let m = fromM - 300; m <= toM + 300; m += 3) {
      const there = mate.thereOf(m), train = there === null ? null : mate.trainAt(there, m)
      if (!train) continue
      seen++
      const own = path.frame.at(m), offM = (train.x - own.x) * Math.cos(own.heading) + (train.z - own.z) * Math.sin(own.heading), here = `${at} ${m - m0} 车在 ${offM}`
      // 压在画出来的那一股上
      const drawn = mate.offsetAt(m)
      if (drawn !== null) assert.ok(Math.abs(offM - drawn) < 0.15, `${here} 轨道在 ${drawn}`)
      if (m < fromM || m > toM) continue
      // 车宽 3 m 上下，两股中线隔 3.4 m 才各走各的
      assert.ok(Math.abs(offM) >= 3.39, here)
      for (const idle of besides.list) { const by = idle.offsetAt(m); if (by !== null) assert.ok(Math.abs(by - offM) >= 3.39, `${here} 其余股道在 ${by}`) }
      for (const { left, right } of islands) assert.ok(offM + 1.5 < left(m) + 1.6 || offM - 1.5 > right(m) - 1.6, `${here} 岛在 ${left(m)} 到 ${right(m)}`)
    }
    // 龙阳路大站车、江杨北路、美兰湖的站里两个方向走同一股，对面的车在外面等着，这里量不到
    if (mate.stopAt(index, m0) !== null) assert.ok(seen > 20, `${at} 只看到 ${seen} 处`)
  }
})

test('照车流开过来的对面的车一节不少：快到终点、两个方向合用一股的地方也不会只剩半列', () => {
  for (const [station, down] of [['16/east-hangtou', DOWN], ['3/north-jiangyang-road', '3-north-jiangyang-road-to-shanghai-south-railway-station'], ['7/meilan-lake', '7-meilan-lake-to-huamu-road']] as const) for (const id of [down, routes.route(down).info.opposite]) {
    const path = pathOf(id), route = routes.route(id), { cars } = layoutTrain(shapeOfTrain(trainOf(route.info.opposite, null), route.info.line)), trainM = cars.at(-1)?.rearM ?? 0, m0 = stopM(id, station), { mate } = path
    assert.ok(mate, id)
    const traffic = watchTraffic({ routes, route, stations: route.info.stops.map((own) => own.station), clock: clockOf('day', null), seed: 1, breaks: mateBreaks(path, route, routes.route(route.info.opposite), trainM) })
    let seen = 0
    for (const byM of [-800, -400, -200, 0, 200, 400]) for (let timeS = 0; timeS < 1200; timeS += 12) {
      const frontM = m0 + byM
      if (frontM < 100 || frontM > route.lengthM) continue
      for (const train of traffic.at(timeS, frontM, [])) if (train.way === 'opposite' && train.shown === 1) {
        seen++
        for (const car of cars) for (const m of [car.frontM, car.rearM]) assert.ok(mate.trainAt(train.frontM - m, frontM), `${id} 我在 ${byM}，${timeS} 秒，对面车头 ${train.frontM}，差 ${m} 米处不见了`)
      }
    }
    assert.ok(seen > 40, `${id} ${seen}`)
  }
})
