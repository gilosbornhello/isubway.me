import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { looksFor } from '../../src/app/metro-stations.ts'
import { lineCabOf, shapeOfTrain, trainOf, trainsOf, type Train } from '../../src/line/metro-cabs.ts'
import { bareRows } from '../../src/line/gate-gaps.ts'
import { servicesOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, type OtherTrain } from '../../src/world/exterior.ts'
import { berthOf, createRoutePath, facingHalts, mateHalts, strayStops, withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { planMetroCrowd } from '../../src/world/metro-crowd.ts'
import { gateRows } from '../../src/world/station-gates.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { doorOf, layoutTrain } from '../../src/world/station.ts'
import { heights, IN, network, routes } from './metro-platforms.shared.ts'
import { styles } from './station-layout.shared.ts'

// 长短车共用的站台：站台门照停这座站的最长的车固定，短车靠车头停，只开对着车门的几扇，够不着的一段不站人。

const lines = new Set(network.lines.map(({ id }) => id)), all = network.routes.filter(({ line }) => lines.has(line)), SHARED = all.filter(({ line }) => line === '5' || line === '8')
const shapeFor = (id: string, train: Train) => shapeOfTrain(train, routes.route(id).info.line)
/** 开着这列车时走的路，和驾驶时一样 */
function pathFor(id: string, train: Train): ExteriorPath {
  const route = routes.route(id), back = routes.route(route.info.opposite), along = heights.along(id)
  const own = createRoutePath(route, along, berthOf(shapeFor(id, train)), designStops(route, back, along, looksFor(route.info, undefined, styles)))
  const mated = withMate(own, route, back, heights.along(back.id)), halts = mateHalts(mated, route, back), strays = strayStops(mated, route, back, halts, train.fleet.lengthM)
  return { ...mated, strays, facing: facingHalts(route, back, halts, strays) }
}
const isShared = (line: string, station: string): boolean => lineCabOf(line).stand?.stations.includes(station) ?? false
const least = (values: readonly number[], at: number): number => Math.min(...values.map((m) => Math.abs(m - at)))

test('哪些站长短车都停，和各交路的车对得上；站台照其中最长的那种', () => {
  for (const line of lines) {
    const lengths = new Map<string, Set<number>>()
    for (const { id, stops } of all.filter((route) => route.line === line)) for (const { station } of stops) {
      const own = lengths.get(station) ?? new Set<number>()
      lengths.set(station, own)
      const services = servicesOf(id)
      if (services.length === 0 || services.some((service) => service.stops.includes(station))) for (const { fleet } of trainsOf(id)) own.add(fleet.lengthM)
    }
    const { stand } = lineCabOf(line), mixed = [...lengths].filter(([, own]) => own.size > 1).map(([station]) => station)
    assert.deepEqual([...stand?.stations ?? []].sort(), mixed.sort(), line)
    if (stand) for (const station of stand.stations) assert.equal(trainOf(stand.route, null).fleet.lengthM, Math.max(...lengths.get(station) ?? []), station)
  }
})

/** 名单照资料抄一份锁住：多一座、少一座都不过，免得拿它绕开门数核对 */
const LOCKED: Readonly<Record<string, readonly string[]>> = {
  5: ['xinzhuang', 'chunshen-road', 'yindu-road', 'zhuanqiao', 'beiqiao', 'jianchuan-road', 'dongchuan-road'],
  8: [
    'shiguang-road', 'nenjiang-road', 'xiangyin-road', 'huangxing-park', 'middle-yanji-road', 'huangxing-road', 'jiangpu-road', 'anshan-xincun',
    'siping-road', 'quyang-road', 'hongkou-football-stadium', 'north-xizang-road', 'zhongxing-road', 'qufu-road', 'peoples-square', 'dashijie',
    'laoximen', 'lujiabang-road', 'south-xizang-road', 'china-art-museum', 'yaohua-road', 'chengshan-road', 'yangsi', 'oriental-sports-center',
    'lingzhao-xincun', 'luheng-road', 'pujiang-town', 'jiangyue-road', 'lianhang-road', 'shendu-highway',
  ],
}
test('共用站名单锁住：5 号线 7 座，8 号线 30 座，别的线没有', () => {
  for (const line of lines) assert.deepEqual([...lineCabOf(line).stand?.stations ?? []].sort(), (LOCKED[line] ?? []).map((station) => `${line}/${station}`).sort(), line)
  assert.deepEqual([LOCKED[5]?.length, LOCKED[8]?.length], [7, 30])
})

test('换车不换站台门：两个方向、每座共用站、每种车，门排得一样，每扇车门都正对一扇；只有一种车停的站照自己的车', (t) => {
  let shared = 0, worstM = 0
  for (const { id, line, stops } of SHARED) {
    const seen = new Map<string, string>(), longest = lineCabOf(line).stand?.route ?? ''
    for (const train of trainsOf(id)) {
      const path = pathFor(id, train), { doors } = layoutTrain(shapeFor(id, train))
      for (const { station } of stops) {
        const { m, index } = routes.route(id).stop(station), hall = hallOf(path, index, m), rows = gateRows(path, hall, doors), own = rows.filter(({ isOwn }) => isOwn)
        if (hall.gate && !hall.isNarrow) assert.ok(own.length > 0, `${station} 没有自己这排门`)
        for (const { centresM } of own) for (const doorM of doors) {
          const awayM = least(centresM, m - doorM)
          worstM = Math.max(worstM, awayM)
          assert.ok(awayM <= 1e-6, `${id} ${station} ${train.fleet.id} 的门离站台门 ${awayM.toFixed(2)} m`)
        }
        const most = isShared(line, station) ? layoutTrain(shapeFor(longest, trainOf(longest, null))).doors.length : doors.length
        for (const { centresM } of own) assert.equal(centresM.length, most, `${id} ${station}`)
        const drawn = JSON.stringify([hall.fromM, hall.toM, rows.map(({ lateral, centresM }) => [lateral, centresM])])
        if (isShared(line, station)) { shared++; assert.equal(drawn, seen.get(station) ?? drawn, `${id} ${station} 换了车，门就挪了`) }
        seen.set(station, drawn)
      }
    }
  }
  // 5 号线 7 座站 4 条交路，8 号线 30 座站两个方向各两种车
  assert.equal(shared, 7 * 4 + 30 * 2 * 2)
  t.diagnostic(`共 ${shared} 次，最远差 ${worstM} m`)
})

test('16 号线两种车一样长，站台门只有一套：两个方向、每座站、换车不挪，两种车的每扇门都正对一扇', () => {
  const sixteen = all.filter(({ line }) => line === '16')
  assert.equal(sixteen.length, 2)
  for (const { id, stops } of sixteen) {
    const trains = trainsOf(id), drawn = trains.map((train) => {
      const path = pathFor(id, train), vehicle = shapeFor(id, train), { cars, doors } = layoutTrain(vehicle), halfM = doorOf(vehicle).widthM / 2
      assert.equal(doors.length, 18, train.fleet.id)
      // 两头和两列车相接的地方要让出驾驶室
      for (const m of doors) assert.ok(cars.some(({ frontM, rearM, cab }) => m - halfM > frontM + (cab === 'front' ? 1.6 : 0) && m + halfM < rearM - (cab === 'rear' ? 1.6 : 0)), `${train.fleet.id} ${m} 的门碰到车端`)
      return stops.map(({ station, m }, index) => {
        const rows = gateRows(path, hallOf(path, index, m), doors), own = rows.filter(({ isOwn }) => isOwn)
        assert.ok(own.length > 0, station)
        for (const { centresM } of own) { assert.equal(centresM.length, 18, station); for (const doorM of doors) assert.ok(least(centresM, m - doorM) < 1e-6, `${station} ${train.fleet.id}`) }
        return rows.map(({ lateral, centresM }) => [lateral, centresM])
      })
    })
    assert.deepEqual(trains.map(({ fleet }) => fleet.id), ['16-6a', '16-3x2'])
    assert.deepEqual(drawn[1], drawn[0], id)
  }
})
test('以前站台弯、门会碰到车的六座站，现在两边都画站台门', () => {
  const six = ['1/hanzhong-road', '1/shanghai-south-railway-station', '11/fengqiao-road', '11/jiao-tong-university', '11/taopu-xincun', '12/jinhai-road']
  for (const station of six) for (const { id } of all.filter(({ stops }) => stops.some((stop) => stop.station === station))) {
    assert.deepEqual(bareRows(id, station), [], `${id} ${station}`)
    const train = trainOf(id, null), { m, index } = routes.route(id).stop(station), rows = gateRows(pathFor(id, train), hallOf(pathFor(id, train), index, m), layoutTrain(shapeFor(id, train)).doors)
    assert.ok(rows.some(({ isOwn }) => isOwn) && rows.every(({ centresM }) => centresM.length > 0), `${id} ${station}`)
  }
})

/** 停准开门后，离开关着位置的站台门扇在哪 */
function movedAt(id: string, station: string, train: Train, others: (path: ExteriorPath) => readonly OtherTrain[], door: number): number {
  const path = pathFor(id, train), { m } = routes.route(id).stop(station), exterior = createExterior({ path, vehicle: shapeFor(id, train), uniforms: createCityUniforms() })
  const leaves = exterior.group.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'gates')
  const show = (doorProgress: number, trains: readonly OtherTrain[]) => {
    exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress, doorSide: 'both', timeS: 0, visits: [], ...IN, others: trains })
    const matrix = new Matrix4()
    return Array.from({ length: leaves?.count ?? 0 }, (_, i) => { leaves?.getMatrixAt(i, matrix); return new Vector3().setFromMatrixPosition(matrix) })
  }
  const shut = show(0, []), now = show(door, others(path))
  exterior.dispose()
  assert.ok(shut.length > 0, station)
  return now.filter((at, i) => at.distanceTo(shut[i] ?? at) > 0.5).length
}
test('开门只开对着车门的几扇，短车后面的关着不动；对面来的短车也一样', () => {
  const cases = [['5-xinzhuang-to-minhang-development-zone', '5/chunshen-road', '4c'], ['5-xinzhuang-to-fengxian-xincheng', '5/chunshen-road', '6c'], ['8-shiguang-road-to-shendu-highway', '8/peoples-square', '7c'], ['8-shiguang-road-to-shendu-highway', '8/peoples-square', '6c'], ['8-shendu-highway-to-shiguang-road', '8/peoples-square', '6c']] as const
  for (const [id, station, cars] of cases) {
    const train = trainsOf(id).find(({ fleet }) => fleet.id.endsWith(cars))
    assert.ok(train, `${id} 没有 ${cars}`)
    const rows = gateRows(pathFor(id, train), hallOf(pathFor(id, train), routes.route(id).stop(station).index, routes.route(id).stop(station).m), layoutTrain(shapeFor(id, train)).doors).filter(({ isOwn }) => isOwn).length
    assert.equal(movedAt(id, station, train, () => [], 1), rows * layoutTrain(shapeFor(id, train)).doors.length * 2, `${id} ${cars}`)
  }
  // 对面停着 4 节的车：露天站看得见它，只有它够得着的开
  const id = 'fake', mine = '5-xinzhuang-to-minhang-development-zone', back = routes.route(routes.route(mine).info.opposite), short = trainOf(back.id, null), shape = shapeFor(back.id, short), station = '5/chunshen-road'
  const facing = (path: ExteriorPath): readonly OtherTrain[] => [{ id, fleet: short.fleet.id, shape, way: 'opposite', frontM: path.facing?.get(routes.route(mine).stop(station).m) ?? NaN, speedMs: 0, door: 1, doorSide: null, shown: 1 }]
  const path = pathFor(mine, trainOf(mine, null)), { index, m } = routes.route(mine).stop(station), far = gateRows(path, hallOf(path, index, m), layoutTrain(shape).doors).filter(({ isOwn }) => !isOwn)
  assert.ok(far.length > 0 && far.every(({ thereM, centresM }) => thereM !== null && centresM.length === 24))
  assert.equal(movedAt(mine, station, trainOf(mine, null), facing, 0), far.length * layoutTrain(shape).doors.length * 2)
})

test('短车停站，从开门到关门，够不着的几扇站台门一直没动过', () => {
  let shut = 0
  for (const { id, line, stops } of SHARED) for (const train of trainsOf(id)) {
    const path = pathFor(id, train), vehicle = shapeFor(id, train), { doors } = layoutTrain(vehicle), longest = lineCabOf(line).stand?.route ?? '', most = layoutTrain(shapeFor(longest, trainOf(longest, null))).doors
    if (most.length === doors.length) continue
    const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() }), leaves = exterior.group.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'gates'), matrix = new Matrix4()
    // 挑头、中、尾三座站，各看开到不同程度的样子
    const shared = stops.filter(({ station }) => isShared(line, station))
    for (const stop of [shared[0], shared[Math.floor(shared.length / 2)], shared.at(-1)]) {
      if (!stop) continue
      const { m, index } = routes.route(id).stop(stop.station), hall = hallOf(path, index, m), own = gateRows(path, hall, doors).filter(({ isOwn }) => isOwn), origin = path.frame.at(m)
      const show = (doorProgress: number) => {
        exterior.update({ frontM: m, origin, doorProgress, doorSide: 'both', timeS: 0, visits: [], ...IN })
        return Array.from({ length: leaves?.count ?? 0 }, (_, i) => { leaves?.getMatrixAt(i, matrix); return new Vector3().setFromMatrixPosition(matrix) })
      }
      /** 离哪扇站台门最近，只看自己这一侧 */
      const beyond = own.flatMap(({ frame, lateral, centresM }) => centresM.filter((at) => least(doors, m - at) > 1).map((at) => { const [x, , z] = frame.at(at).place(lateral, 0); return new Vector3(x - origin.x, 0, z - origin.z) }))
      assert.equal(beyond.length, own.length * (most.length - doors.length), stop.station)
      const closed = show(0), isBeyond = closed.map((leaf) => beyond.some((at) => Math.hypot(at.x - leaf.x, at.z - leaf.z) < 1.5))
      assert.equal(isBeyond.filter(Boolean).length, beyond.length * 2, stop.station)
      for (const door of [0.2, 0.5, 1, 0.5, 0.2]) show(door).forEach((leaf, i) => { if (isBeyond[i]) { shut++; assert.ok(leaf.distanceTo(closed[i] ?? leaf) < 1e-6, `${id} ${stop.station} 够不着的门开了`) } })
    }
    exterior.dispose()
  }
  assert.ok(shut > 0)
})

test('人只在能上车的门前排队：短车后面够不着的一段，自己这一侧没有人', () => {
  let short = 0
  for (const { id, line, stops } of SHARED) for (const train of trainsOf(id)) {
    const path = pathFor(id, train), shape = shapeFor(id, train), { doors } = layoutTrain(shape), lastM = doors.at(-1) ?? 0
    for (const { station } of stops) {
      const { m, index } = routes.route(id).stop(station), hall = hallOf(path, index, m), sides = new Set(hall.sides.map(({ side }) => side)), crowd = planMetroCrowd({ hall, doors, halfM: shape.widthM / 2, isTerminus: false })
      if (!isShared(line, station) || m - lastM < hall.fromM + 12) continue
      short++
      // 岛式站台另一半是等对面车的，只看朝着自己这条线的半边
      for (const { m: at, lateral } of crowd.standing) if (sides.has(lateral < 0 ? -1 : 1)) {
        const platform = hall.sides.find(({ side }) => side === (lateral < 0 ? -1 : 1))
        if (platform?.isIsland && Math.abs(lateral) > (platform.nearM + platform.farM) / 2) continue
        assert.ok(at >= m - lastM - 4, `${id} ${station} 有人在车尾后面 ${(m - lastM - at).toFixed(1)} m`)
      }
      for (const { doorM, byM } of crowd.waiting) assert.ok(doors.includes(doorM) && Math.abs(byM) < 3, `${id} ${station} 有人没排在车门前`)
    }
  }
  assert.equal(short, 7 * 2 + 30 * 2)
})
