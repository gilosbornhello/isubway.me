import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { createSim, type SimEvent } from '../../src/core/index.ts'
import { boardersFor, BODY_RADIUS_M, createCrowd, CROWD_SIZES, peopleAt, planCrowd, visitsOf, type DoorVisit, type Person } from '../../src/world/crowd.ts'
import { DOOR, footprintOf, ISLAND, layoutTrain } from '../../src/world/station.ts'
import { drive, createDriver, IDLE, line as route, options, vehicle } from '../helpers/autodriver.ts'
import { plans, rulerOf } from './visual-station.shared.ts'
import { frame, near, plainMaterials } from './visual-tunnel.shared.ts'

// T10 第四步：站台上的人。位置是里程、时刻和车门事件的纯函数，不记历史

const { doors } = layoutTrain(vehicle)
const first = plans[0] ?? assert.fail()
const DOOR_LATERAL_M = -vehicle.widthM / 2
const crowdOf = (plan = first, total: number = CROWD_SIZES.normal) => planCrowd(plan, { doors, total })
const visit = (plan = first, errorM = 0, openS = 0, closeS: number | null = null): DoorVisit => ({ station: plan.index, frontM: plan.stopM + errorM, openS, closeS })
/** 身子碰到门扇所在的平面 */
const isInDoorway = ({ lateral }: Person) => Math.abs(lateral - DOOR_LATERAL_M) < BODY_RADIUS_M + 0.03
const closest = (people: readonly Person[]) => Math.min(...people.flatMap((a, i) => people.slice(i + 1).map((b) => Math.hypot(a.m - b.m, a.lateral - b.lateral))))

test('停站记录：只从车门事件得来；始发站一开始门就开着', () => {
  const events: SimEvent[] = [
    { type: 'doorClosing', tick: 499, station: 0, early: false },
    { type: 'arrived', tick: 5000, station: 1, errorM: -2, decelAtStop: 0.3, realigned: false },
    { type: 'arrived', tick: 5500, station: 1, errorM: 0.2, decelAtStop: 0.1, realigned: true },
    { type: 'doorOpened', tick: 5999, station: 1, override: false },
  ]
  const stops = plans.map(({ stopM }) => stopM)
  assert.deepEqual(visitsOf(events, stops), [
    { station: 0, frontM: stops[0], openS: 0, closeS: 10 },
    { station: 1, frontM: (stops[1] ?? NaN) + 0.2, openS: 120, closeS: null },
  ])
  assert.deepEqual(visitsOf(events.slice(0, 3), stops).length, 1, '门没开完不算')
  assert.deepEqual(visitsOf([], stops), [{ station: 0, frontM: stops[0], openS: 0, closeS: null }])
})

test('人数：默认 24，另有 12 和 40 两档；上车 8 至 15 人；3 种体型 × 4 套配色都用上', () => {
  assert.deepEqual(CROWD_SIZES, { low: 12, normal: 24, high: 40 })
  assert.deepEqual([12, 24, 40].map(boardersFor), [8, 12, 15])
  for (const plan of plans) for (const total of Object.values(CROWD_SIZES)) {
    const { people } = crowdOf(plan, total)
    assert.equal(people.length, total)
    assert.equal(people.filter(({ route }) => route !== null).length, boardersFor(total))
    assert.equal(new Set(people.map(({ body, palette }) => `${body}/${palette}`)).size, 12)
  }
})

test('候车：站在黄线以内的站台上，不碰柱子、楼梯、长椅，也不互相碰', () => {
  for (const plan of plans) for (const total of Object.values(CROWD_SIZES)) {
    const people = peopleAt(crowdOf(plan, total), null, 0, 0)
    assert.ok(closest(people) >= 0.6, `${plan.name.zh} ${total} 人站得太近：${closest(people)}`)
    for (const { m, lateral, height } of people) {
      near(height, ISLAND.heightM, 1e-9)
      assert.ok(m > plan.platform.fromM + 1 && m < plan.platform.toM - 1, `${m} 不在站台上`)
      assert.ok(lateral + BODY_RADIUS_M <= ISLAND.edgeM - 0.9 && lateral - BODY_RADIUS_M >= ISLAND.farEdgeM + 0.9, `${lateral} 越过黄线`)
      for (const block of [...plan.columns.map(footprintOf), ...plan.stairs, ...plan.benches]) {
        const isApart = m + BODY_RADIUS_M <= block.fromM || m - BODY_RADIUS_M >= block.toM || Math.abs(lateral - block.lateral) >= block.halfWidthM + BODY_RADIUS_M
        assert.ok(isApart, `${plan.name.zh} ${m.toFixed(1)},${lateral.toFixed(2)} 穿进了 ${JSON.stringify(block)}`)
      }
    }
  }
})

test('上车：门开完才起步，走着进去，不跳、不挤、不碰门框；停够了 12 人全部进车', () => {
  for (const plan of plans) for (const errorM of [-0.25, 0, 0.25, 1.5]) for (const total of Object.values(CROWD_SIZES)) {
    const crowd = crowdOf(plan, total), stay = visit(plan, errorM, 100), waiting = peopleAt(crowd, null, 0, 0)
    assert.deepEqual(peopleAt(crowd, stay, 99.9, stay.frontM), waiting, '门没开完不动')
    let before = peopleAt(crowd, stay, 100, stay.frontM), inside = 0
    for (let nowS = 100.05; nowS < 125; nowS += 0.05) {
      const now = peopleAt(crowd, stay, nowS, stay.frontM)
      assert.ok(closest(now) >= 0.42, `${plan.name.zh} 误差 ${errorM} ${total} 人 ${nowS.toFixed(2)} s 挤在一起：${closest(now)}`)
      for (const [i, person] of now.entries()) {
        const last = before[i] ?? assert.fail(), stepM = Math.hypot(person.m - last.m, person.lateral - last.lateral)
        assert.ok(stepM <= 1.45 * 0.05, `一步 ${stepM} m`)
        if (isInDoorway(person)) assert.ok(doors.some((doorM) => Math.abs(stay.frontM - doorM - person.m) + BODY_RADIUS_M < DOOR.widthM / 2), '碰到门框')
      }
      before = now
      inside = now.filter(({ lateral }) => lateral > DOOR_LATERAL_M + BODY_RADIUS_M).length
    }
    assert.equal(inside, boardersFor(total), '没有全部上车')
  }
})

test('随时关门：用真实内核的车门开度验算，门一动，门口就没有人；来不及的留在黄线以内', () => {
  const stops = plans.map(({ stopM }) => stopM)
  let stayed = 0, went = 0
  for (let pressTick = 0; pressTick < 700; pressTick += 23) {
    const sim = createSim(route, vehicle, options), events: SimEvent[] = [], crowd = crowdOf(first, CROWD_SIZES.high)
    for (let tick = 0; tick < pressTick + 400; tick++) {
      events.push(...sim.step({ ...IDLE, door: tick === pressTick ? 'close' : 'none' }))
      const now = sim.snapshot(), people = peopleAt(crowd, visitsOf(events, stops)[0] ?? null, now.tick * 0.02, now.train.x)
      if (now.doors.progress < 1) assert.ok(!people.some(isInDoorway), `第 ${pressTick} 步按关门，第 ${tick} 步门口还有人`)
      if (tick < pressTick + 399) continue
      assert.equal(now.doors.locked, true)
      for (const { lateral } of people) {
        const isIn = lateral > DOOR_LATERAL_M + BODY_RADIUS_M
        assert.ok(isIn || lateral + BODY_RADIUS_M < ISLAND.edgeM - 0.58, `停在黄线外 ${lateral}`)
        if (isIn) went++
        else stayed++
      }
    }
  }
  assert.ok(stayed > 0 && went > 0)
})

test('全程自动驾驶：到站开门后有人上车，离站后上了车的人随车走，站台上的人不动', () => {
  const sim = createSim(route, vehicle, options), stops = plans.map(({ stopM }) => stopM), second = plans[1] ?? assert.fail()
  const events = drive(sim, createDriver(), ({ phase, stop }) => phase === 'dwell' && stop.stationIndex === 1)
  const opened = visitsOf(events, stops).at(-1) ?? assert.fail()
  assert.equal(opened.station, 1)
  near(opened.frontM, sim.snapshot().train.x, 1e-9, '以实际停下的位置为准')
  events.push(...drive(sim, createDriver(), ({ train, phase }) => phase === 'running' && train.v > 3))
  const { train, tick } = sim.snapshot(), shut = visitsOf(events, stops).at(-1) ?? assert.fail(), crowd = crowdOf(second)
  const here = peopleAt(crowd, shut, tick * 0.02, train.x), there = peopleAt(crowd, shut, tick * 0.02, train.x + 7)
  const moved = here.map(({ m }, i) => (there[i]?.m ?? NaN) - m)
  assert.equal(moved.filter((m) => Math.abs(m - 7) < 1e-9).length, 12)
  assert.equal(moved.filter((m) => m === 0).length, 12)
})

test('不记历史：时刻停住就不动，跳回去和当初一样，换一批对象也一样', () => {
  const crowd = crowdOf(), stay = visit(first, 0.1, 0, 6), at = (nowS: number) => peopleAt(crowd, stay, nowS, stay.frontM)
  const early = at(3)
  at(9)
  assert.deepEqual(at(3), early)
  assert.deepEqual(peopleAt(crowdOf(), stay, 3, stay.frontM), early)
  assert.notDeepEqual(at(3.5), early)
})

test('画法：3 种体型各一次、影子一次；脚踩在站台上，换原点不动', () => {
  const crowd = createCrowd({ frame, plans, doors, total: 24, materials: { people: plainMaterials.parts, shadow: plainMaterials.parts } })
  const meshes = crowd.objects.filter((object): object is InstancedMesh => object instanceof InstancedMesh)
  assert.equal(crowd.objects.length, 4)
  const bodies = meshes.filter(({ name }) => name.startsWith('body')), matrix = new Matrix4()
  assert.equal(bodies.length, 3)
  for (const plan of plans) for (const originM of [plan.stopM, plan.stopM - 150]) {
    const origin = frame.at(originM), measure = rulerOf(plan)
    crowd.place({ plan, visit: null, timeS: 0, frontM: plan.stopM, origin })
    const spots = bodies.flatMap((mesh) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix)
      near(matrix.determinant(), 1, 1e-4)
      const { x, y, z } = new Vector3().applyMatrix4(matrix)
      return measure([x + origin.x, y + origin.y, z + origin.z])
    }))
    assert.equal(spots.length, 24)
    const people = peopleAt(crowdOf(plan), null, 0, 0)
    for (const spot of spots) {
      near(spot.height, ISLAND.heightM, 0.01, '脚离了地')
      assert.ok(people.some(({ m, lateral }) => Math.hypot(m - spot.m, lateral - spot.lateral) < 0.01))
    }
  }
  for (const { geometry } of bodies) {
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox ?? assert.fail()
    near(min.y, 0, 0.002)
    assert.ok(max.y > 1.5 && max.y < 1.85, `身高 ${max.y}`)
    assert.ok(max.x <= BODY_RADIUS_M + 0.03 && min.x >= -BODY_RADIUS_M - 0.03, `肩宽 ${max.x}`)
    // 封闭形体的有向体积为正，说明面都朝外
    const at = geometry.getAttribute('position'), corner = (i: number) => new Vector3().fromBufferAttribute(at, geometry.index?.getX(i) ?? NaN)
    let sixVolumes = 0
    for (let i = 0; i < (geometry.index?.count ?? 0); i += 3) sixVolumes += corner(i).dot(corner(i + 1).cross(corner(i + 2)))
    assert.ok(sixVolumes / 6 > 0.03 && sixVolumes / 6 < 0.15, `体积 ${sixVolumes / 6}`)
  }
  crowd.dispose()
})
