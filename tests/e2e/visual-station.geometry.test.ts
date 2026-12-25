import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh } from 'three'
import { contains } from '../../src/world/frame.ts'
import { INNER_RADIUS_M } from '../../src/world/materials.ts'
import { createStationSegment, drawBoards, drawFloors, drawStructure, ISLAND, planStations, signCells, type StationPlan } from '../../src/world/station.ts'
import { measureLocally, plans, rulerOf, type Spot } from './visual-station.shared.ts'
import { checkFacing, frame, line, near, plainMaterials, record, segments, type Drawn } from './visual-tunnel.shared.ts'

// T10 第一步：站台布局和实体结构。几何在 Node 里算，三座站从头查到尾。

const plain = { parts: plainMaterials.parts, floor: plainMaterials.bed, signs: plainMaterials.ring }
const drawn = new Map(plans.map((plan) => {
  const parts = segments.filter(({ fromM, toM }) => fromM < plan.toM && toM > plan.fromM)
  return [plan, {
    structure: parts.flatMap((range) => record((pen) => drawStructure(pen, frame, range, plan))),
    floors: parts.flatMap((range) => record((pen) => drawFloors(pen, frame, range, plan))),
  }] as const
}))
const of = (plan: StationPlan) => drawn.get(plan) ?? assert.fail()
function spotsOf(plan: StationPlan, quads: readonly Drawn[]): Spot[] {
  const measure = rulerOf(plan)
  return quads.flatMap(({ corners }) => corners.map(({ at }) => measure(at)))
}
/** 逐块、逐点在各自的截面上精确地量 */
function quadsOf(plan: StationPlan, quads: readonly Drawn[]): Spot[][] {
  const measure = rulerOf(plan)
  return quads.map(({ corners }) => corners.map(({ at }) => measureLocally(at, measure(at).m)))
}
const localSpotsOf = (plan: StationPlan, quads: readonly Drawn[]): Spot[] => quadsOf(plan, quads).flat()
const stationMiddle = ({ fromM, toM }: StationPlan): number => (fromM + toM) / 2

test('三站布局取自线路包：站台 186 m，停车点比站台端多 1.21 m，都标明是中性方案', () => {
  assert.deepEqual(plans.map(({ name }) => name.zh), ['徐家汇', '衡山路', '常熟路'])
  for (const [i, { platform, stopM, isNeutral }] of plans.entries()) {
    const station = line.stations[i] ?? assert.fail()
    assert.deepEqual([platform.fromM, platform.toM, stopM], [station.platformFromM.value, station.platformToM.value, station.stopM.value])
    near(platform.toM - platform.fromM, 186, 1e-9)
    near(stopM - platform.toM, 1.21, 1e-6)
    assert.equal(isNeutral, true)
  }
})

test('开门侧不在左边的站画不了，直接报错，不画错边', () => {
  const [first, ...rest] = line.stations
  assert.ok(first)
  assert.throws(() => planStations({ ...line, stations: [{ ...first, doorSide: { ...first.doorSide, value: 'right' } }, ...rest] }), /左侧/)
})

test('三站靠灯色和立柱排列分得开', () => {
  const looks = plans.map(({ scheme, columns }) => ({ tint: scheme.tint, rows: new Set(columns.map(({ lateral }) => lateral)).size, isRound: scheme.column.isRound, everyM: scheme.column.everyM }))
  const warmth = ([red, , blue]: readonly [number, number, number]) => red / blue
  for (const [i, a] of looks.entries()) for (const b of looks.slice(i + 1)) {
    // 红蓝之比差一成以上，才看得出冷暖不同
    assert.ok(Math.abs(warmth(a.tint) / warmth(b.tint) - 1) > 0.1, '灯色太接近')
    assert.ok(a.rows !== b.rows || a.isRound !== b.isRound, '立柱排列一样')
    assert.notEqual(a.everyM, b.everyM)
  }
})

test('立柱、楼梯、长椅都在站台上，让出边缘，互不重叠', () => {
  for (const { name, platform, columns, stairs, benches } of plans) {
    assert.ok(columns.length >= 12 && stairs.length >= 2 && benches.length >= 3, name.zh)
    const wide = [...stairs, ...benches].map(({ fromM, toM, lateral, halfWidthM }) => ({ fromM, toM, left: lateral - halfWidthM, right: lateral + halfWidthM }))
    const boxes = [...wide, ...columns.map(({ m, lateral, halfM }) => ({ fromM: m - halfM, toM: m + halfM, left: lateral - halfM, right: lateral + halfM }))]
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.fromM > platform.fromM && a.toM < platform.toM, `${name.zh} 出了站台`)
      assert.ok(a.right < ISLAND.edgeM - 1.5 && a.left > ISLAND.farEdgeM + 1.5, `${name.zh} 太靠边`)
      for (const b of boxes.slice(i + 1)) assert.ok(a.toM < b.fromM || b.toM < a.fromM || a.right < b.left || b.right < a.left, `${name.zh} ${a.fromM} 和 ${b.fromM} 叠在一起`)
    }
  }
})

test('结构：正面朝外，不侵入两侧列车的限界，边缘齐到 −1.6 m', () => {
  for (const plan of plans) {
    const { structure, floors } = of(plan), all = [...structure, ...floors]
    checkFacing(all, plan.name.zh)
    let mouths = 0
    for (const quad of quadsOf(plan, all)) for (const { m, lateral, height } of quad) {
      const isInside = (centreM: number) => !(Math.abs(lateral - centreM) > 1.55 || height > 4.2 || height < 0.02), where = `${plan.name.zh} ${m.toFixed(3)} 侵入限界：${lateral}, ${height}`
      assert.ok(!isInside(0), where)
      if (!isInside(ISLAND.farTrackM)) continue
      // 对面限界里只许有两头墙上画的洞口：整块平贴在离端头 0.06 m 的那个面上
      const planeM = m < stationMiddle(plan) ? plan.fromM + 0.06 : plan.toM - 0.06
      for (const corner of quad) near(corner.m, planeM, 1e-6, where)
      mouths++
    }
    assert.ok(mouths > 0, '两头应当有对面的洞口')
    const top = localSpotsOf(plan, all).filter(({ m, height, lateral }) => m < plan.platform.toM + 0.01 && Math.abs(height - ISLAND.heightM) < 1e-3 && lateral > -1.7)
    near(Math.max(...top.map(({ lateral }) => lateral)), ISLAND.edgeM, 1e-6, `${plan.name.zh} 站台边`)
    near(Math.min(...top.map(({ m }) => m)), plan.platform.fromM, 1e-6, '站台起点')
    assert.ok(Math.max(...top.map(({ m }) => m)) >= plan.platform.toM - 1e-6, '站台终点')
  }
})

test('站台面：两侧边缘处处齐到 1e-6 m，从起点到终点首尾相接，正好在起点和终点断开', () => {
  for (const plan of plans) {
    const quads = quadsOf(plan, of(plan).floors), { fromM, toM } = plan.platform
    for (const edgeM of [ISLAND.edgeM, ISLAND.farEdgeM]) {
      const onEdge = quads.flatMap((quad) => {
        const at = quad.filter(({ lateral }) => Math.abs(lateral - edgeM) < 0.01)
        for (const { lateral } of at) near(lateral, edgeM, 1e-6, `${plan.name.zh} 边缘`)
        const ms = at.map(({ m }) => m)
        return at.length === 0 ? [] : [{ fromM: Math.min(...ms), toM: Math.max(...ms), heights: at.map(({ height }) => height) }]
      }).sort((a, b) => a.fromM - b.fromM)
      const deck = onEdge.filter((piece) => piece.toM < toM + 0.01)
      near(deck[0]?.fromM ?? NaN, fromM, 1e-6, '起点')
      near(deck.at(-1)?.toM ?? NaN, toM, 1e-6, '终点')
      deck.slice(1).forEach((piece, i) => near(piece.fromM, deck[i]?.toM ?? NaN, 1e-6, '中间断开'))
      for (const { heights } of deck) for (const height of heights) near(height, ISLAND.heightM, 1e-6, '站台面')
      near(onEdge[deck.length]?.fromM ?? NaN, toM, 1e-6, '端部从终点接着画')
    }
  }
})

test('两头的墙：平贴在离端头 0.03 m 的面上，从对面侧墙到本线隧道口外，到顶', () => {
  for (const plan of plans) for (const planeM of [plan.fromM + 0.03, plan.toM - 0.03]) {
    const wall = quadsOf(plan, of(plan).structure).filter((quad) => quad.every(({ m }) => Math.abs(m - planeM) < 0.005)).flat()
    assert.ok(wall.length > 0, `${plan.name.zh} ${planeM} 没有端墙`)
    for (const { m } of wall) near(m, planeM, 1e-6, '端墙不平')
    const laterals = wall.map(({ lateral }) => lateral), heights = wall.map(({ height }) => height)
    near(Math.min(...laterals), ISLAND.farWallM, 1e-6, '左边')
    near(Math.max(...laterals), -INNER_RADIUS_M - 0.01, 1e-6, '右边')
    near(Math.max(...heights), 4.8, 1e-6, '顶')
    assert.ok(Math.min(...heights) < -0.3, '底')
  }
})

test('显卡收到的就是这些顶点：缓冲区里每个数都等于双精度坐标减原点后的 Math.fround', () => {
  const segment = createStationSegment({ frame, plans, cells: signCells(line), materials: plain }), [structure, floors] = segment.objects
  assert.ok(structure instanceof Mesh && floors instanceof Mesh)
  for (const plan of plans) for (const range of segments.filter(({ fromM, toM }) => fromM < plan.toM && toM > plan.fromM)) {
    const origin = frame.at(range.fromM)
    segment.fill(range, origin)
    const drawnAgain: readonly (readonly [Mesh, readonly Drawn[]])[] = [
      [structure, [...record((pen) => drawStructure(pen, frame, range, plan)), ...record((pen) => drawBoards(pen, frame, range, plan))]],
      [floors, record((pen) => drawFloors(pen, frame, range, plan))],
    ]
    for (const [mesh, quads] of drawnAgain) {
      const expected = quads.flatMap(({ corners }) => corners.flatMap(({ at: [x, y, z] }) => [Math.fround(x - origin.x), Math.fround(y - origin.y), Math.fround(z - origin.z)]))
      assert.equal(mesh.geometry.drawRange.count, quads.length * 6)
      const { array } = mesh.geometry.getAttribute('position')
      const wrong = expected.findIndex((value, i) => array[i] !== value)
      assert.equal(wrong, -1, `${plan.name.zh} ${range.fromM} 第 ${wrong} 个数：${array[wrong]} 应为 ${expected[wrong]}`)
    }
  }
  segment.dispose()
})

test('站台门的资料未知，所以不画：边缘 1 m 以内，站台面到门高之间什么都没有', () => {
  for (const [i, plan] of plans.entries()) {
    assert.deepEqual([line.stations[i]?.platformDoors.value, line.stations[i]?.platformDoors.level], [null, 'unknown'])
    const blocking = spotsOf(plan, of(plan).structure).filter(({ m, lateral, height }) =>
      contains(plan.platform, m) && lateral > ISLAND.edgeM - 1 && lateral < ISLAND.edgeM + 0.01 && height > ISLAND.heightM + 0.05 && height < 3.5)
    assert.deepEqual(blocking, [], plan.name.zh)
  }
})

test('站内会发光的只有顶上的灯，每 60 m 之内都有', () => {
  for (const plan of plans) {
    const spots = spotsOf(plan, of(plan).structure.filter(({ finish }) => finish.glow > 0.8))
    assert.ok(spots.every(({ height }) => height > 3.9), `${plan.name.zh} 灯不在顶上`)
    for (let m = plan.platform.fromM; m + 60 <= plan.platform.toM; m += 60) assert.ok(spots.some((spot) => spot.m >= m && spot.m < m + 60), `${m} 没有灯`)
  }
})

test('楼梯一级一级往上，洞口没有吊顶挡着', () => {
  for (const plan of plans) {
    const spots = spotsOf(plan, of(plan).structure)
    for (const { fromM, toM, lateral, halfWidthM, hole } of plan.stairs) {
      const within = (marginM: number) => spots.filter((spot) => spot.m > fromM - 0.01 && spot.m < toM + 0.01 && Math.abs(spot.lateral - lateral) < halfWidthM + marginM)
      assert.ok(new Set(within(0.01).map(({ height }) => height.toFixed(2))).size > 20, `${plan.name.zh} 级数不够`)
      const ceiling = within(-0.05).filter(({ m, height }) => m > hole.fromM + 0.1 && m < hole.toM - 0.1 && Math.abs(height - ISLAND.ceilingM) < 0.02)
      assert.equal(ceiling.length, 0, `${plan.name.zh} 洞口被吊顶挡住`)
    }
  }
})

test('楼梯正好 30 级：每级踏面高 0.16 m、深 0.3 m，从梯脚起一级接一级，每级一块踢面', () => {
  for (const plan of plans) for (const { footM, rise, lateral, halfWidthM } of plan.stairs) {
    const full = quadsOf(plan, of(plan).structure).filter((quad) => {
      const laterals = quad.map((spot) => spot.lateral)
      return Math.abs(Math.min(...laterals) - lateral + halfWidthM) < 1e-3 && Math.abs(Math.max(...laterals) - lateral - halfWidthM) < 1e-3 && quad.every(({ m }) => (m - footM) * rise > -1e-3 && (m - footM) * rise < 9.001)
    }).map((quad) => {
      const out = quad.map(({ m }) => (m - footM) * rise), heights = quad.map(({ height }) => height)
      return { fromM: Math.min(...out), toM: Math.max(...out), low: Math.min(...heights), high: Math.max(...heights) }
    })
    const treads = full.filter(({ low, high }) => high - low < 1e-3 && low > ISLAND.heightM + 0.01 && low < 5.95).sort((a, b) => a.low - b.low)
    const risers = full.filter(({ fromM, toM, low, high }) => toM - fromM < 1e-3 && high - low < 0.5).sort((a, b) => a.low - b.low)
    assert.deepEqual([treads.length, risers.length], [30, 30], plan.name.zh)
    treads.forEach((tread, i) => {
      for (const height of [tread.low, tread.high]) near(height, ISLAND.heightM + (i + 1) * 0.16, 1e-6, `第 ${i + 1} 级踏面`)
      near(tread.fromM, i * 0.3, 1e-6, `第 ${i + 1} 级起`)
      near(tread.toM, (i + 1) * 0.3, 1e-6, `第 ${i + 1} 级止`)
    })
    risers.forEach((riser, i) => {
      for (const m of [riser.fromM, riser.toM]) near(m, i * 0.3, 1e-6, `第 ${i + 1} 级踢面`)
      near(riser.low, ISLAND.heightM + i * 0.16, 1e-6, '踢面底')
      near(riser.high, ISLAND.heightM + (i + 1) * 0.16, 1e-6, '踢面顶')
    })
  }
})

test('分段反复重填：装得下，缓冲区一直是同一块；没有车站的段不占绘制', () => {
  const segment = createStationSegment({ frame, plans, cells: signCells(line), materials: plain })
  const buffers = () => segment.objects.flatMap((object) => (object instanceof Mesh ? Object.values(object.geometry.attributes) : []))
  const before = buffers()
  for (const range of segments) {
    segment.fill(range, frame.at(range.fromM))
    const hasStation = plans.some(({ fromM, toM }) => fromM < range.toM && toM > range.fromM)
    assert.equal(segment.objects.some(({ visible }) => visible), hasStation, `${range.fromM}`)
  }
  assert.deepEqual(buffers().map((buffer, i) => buffer === before[i]), before.map(() => true))
  segment.dispose()
})
