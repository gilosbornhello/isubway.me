import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { createSim, type SimEvent, type SimState } from '../../src/core/index.ts'
import { alightersFor, BODY_RADIUS_M, boardersFor, createCrowd, CROWD_SIZES, peopleAt, planCrowd, ridersAt, visitsOf, type DoorVisit, type Person } from '../../src/world/crowd.ts'
import { DOOR, footprintOf, ISLAND, layoutTrain, type StationPlan } from '../../src/world/station.ts'
import { drive, createDriver, IDLE, line as route, options, vehicle } from '../helpers/autodriver.ts'
import { plans, rulerOf } from './visual-station.shared.ts'
import { frame, near, plainMaterials } from './visual-tunnel.shared.ts'

// T10 退回修改：F09 要求乘客上下。下车的人与上车的人走不同的客门，同样只由车门事件、时刻和车头里程算出

const { doors } = layoutTrain(vehicle)
const [first = assert.fail(), second = assert.fail(), last = assert.fail()] = plans
const stops = plans.map(({ stopM }) => stopM)
const DOOR_LATERAL_M = -vehicle.widthM / 2
const SIZES = Object.values(CROWD_SIZES)
const ERRORS_M = [-0.25, -0.1, 0, 0.1, 0.25, 0.6, 1, 1.5]
const crowdOf = (plan: StationPlan, total: number = CROWD_SIZES.normal) => planCrowd(plan, { doors, total })
const visit = (plan: StationPlan, errorM = 0, closeS: number | null = null): DoorVisit => ({ station: plan.index, frontM: plan.stopM + errorM, openS: 100, closeS })
const isInDoorway = ({ lateral }: Person) => Math.abs(lateral - DOOR_LATERAL_M) < BODY_RADIUS_M + 0.03
const isInside = ({ lateral }: Person) => lateral > DOOR_LATERAL_M + BODY_RADIUS_M
const isOut = ({ lateral }: Person) => lateral + BODY_RADIUS_M < ISLAND.edgeM
const closest = (people: readonly Person[]) => Math.min(...people.flatMap((a, i) => people.slice(i + 1).map((b) => Math.hypot(a.m - b.m, a.lateral - b.lateral))))
const nearestDoor = (person: Person, frontM: number) => doors.reduce((best, doorM, i) => Math.abs(frontM - doorM - person.m) < Math.abs(frontM - (doors[best] ?? NaN) - person.m) ? i : best, 0)

test('人数：始发站没有人下车，后两站有；候车和上车的人数不变', () => {
  assert.deepEqual(SIZES.map(alightersFor), [4, 6, 8])
  for (const plan of plans) for (const total of SIZES) {
    const { people, riders } = crowdOf(plan, total)
    assert.equal(riders.length, plan === first ? 0 : alightersFor(total))
    assert.equal(people.length, total)
    assert.equal(people.filter((person) => person.route !== null).length, boardersFor(total))
  }
})

test('门没开完：下车的人站在车里门边，跟着车走，一步不动', () => {
  for (const plan of [second, last]) for (const total of SIZES) {
    const crowd = crowdOf(plan, total), far = ridersAt(crowd, null, 40, plan.stopM - 30), here = ridersAt(crowd, null, 90, plan.stopM)
    for (const [i, person] of here.entries()) {
      assert.ok(isInside(person), '没有站在车里')
      near(person.height, DOOR.bottomM, 1e-9)
      near(person.m - (far[i]?.m ?? NaN), 30, 1e-9)
      assert.deepEqual([person.stride, person.walkedM], [0, 0])
    }
    assert.deepEqual(ridersAt(crowd, visit(plan), 99.99, plan.stopM), here)
  }
})

test('上下车走不同的客门，每个门都整个对着站台', () => {
  for (const plan of [second, last]) for (const total of SIZES) {
    const { people, riders } = crowdOf(plan, total)
    const boarding = new Set(people.flatMap((person) => (person.route ? [person.route.doorM] : []))), alighting = new Set(riders.map((rider) => rider.route.doorM))
    assert.ok([...alighting].every((doorM) => !boarding.has(doorM)), '同一个门又上又下')
    assert.equal(alighting.size, riders.length / 2, '一个门两个人')
  }
})

test('下车全程：不跳、不碰门框、不碰柱子楼梯长椅、不与任何人重叠、不悬空，最后都站在黄线以内', () => {
  let tightest = Infinity
  for (const plan of [second, last]) for (const total of SIZES) for (const errorM of ERRORS_M) {
    const crowd = crowdOf(plan, total), stay = visit(plan, errorM), blocks = [...plan.columns.map(footprintOf), ...plan.stairs, ...plan.benches]
    let before = ridersAt(crowd, stay, 100, stay.frontM)
    for (let i = 1; i <= 700; i++) {
      const nowS = 100 + i * 0.05, now = ridersAt(crowd, stay, nowS, stay.frontM), where = `${plan.name.zh} ${total} 人 误差 ${errorM} ${nowS.toFixed(2)} s`
      const gapM = closest([...now, ...peopleAt(crowd, stay, nowS, stay.frontM)])
      tightest = Math.min(tightest, gapM)
      assert.ok(gapM >= 2 * BODY_RADIUS_M, `${where} 重叠：${gapM}`)
      for (const [k, person] of now.entries()) {
        const old = before[k] ?? assert.fail(), { m, lateral, height } = person
        assert.ok(Math.hypot(m - old.m, lateral - old.lateral) <= 1.45 * 0.05, `${where} 跳了`)
        if (isInDoorway(person)) assert.ok(doors.some((doorM) => Math.abs(stay.frontM - doorM - m) + BODY_RADIUS_M < DOOR.widthM / 2), `${where} 碰到门框`)
        if (isInside(person)) near(height, DOOR.bottomM, 1e-9, `${where} 车里`)
        else if (isOut(person)) near(height, ISLAND.heightM, 1e-9, `${where} 站台上`)
        else assert.ok(height >= ISLAND.heightM && height <= DOOR.bottomM, `${where} 悬空`)
        if (!isOut(person)) continue
        assert.ok(m - BODY_RADIUS_M > plan.platform.fromM && m + BODY_RADIUS_M < plan.platform.toM, `${where} 出了站台`)
        for (const block of blocks) {
          assert.ok(m + BODY_RADIUS_M <= block.fromM || m - BODY_RADIUS_M >= block.toM || Math.abs(lateral - block.lateral) >= block.halfWidthM + BODY_RADIUS_M, `${where} 穿进了 ${JSON.stringify(block)}`)
        }
      }
      before = now
    }
    for (const { lateral, stride } of before) {
      assert.equal(stride, 0, '还没站定')
      assert.ok(lateral + BODY_RADIUS_M <= ISLAND.edgeM - 0.9 && lateral - BODY_RADIUS_M >= ISLAND.farEdgeM + 0.9, `停在 ${lateral}`)
    }
  }
  assert.ok(tightest < 2, '根本没有靠近过，这个检查没有用')
})

/** 真实内核开到第 index 站停准，还没按开门 */
function arriveAt(index: number): { readonly state: SimState; readonly events: readonly SimEvent[] } {
  const sim = createSim(route, vehicle, options)
  const events = drive(sim, createDriver(), ({ phase, stop }) => phase === 'stopped' && stop.stationIndex === index)
  return { state: sim.save(), events }
}

test('真实内核：衡山路随时关门，门一动门口就没有人；来得及的下了车，来不及的留在车里随车走', () => {
  const start = arriveAt(1), crowd = crowdOf(second, CROWD_SIZES.high)
  let wentOut = 0, stayedIn = 0
  // 开门 150 步；从门刚开完那一步起，每隔 7 步试一次关门
  for (let pressTick = 150; pressTick < 420; pressTick += 7) {
    const sim = createSim(route, vehicle, options, start.state), events = [...start.events]
    let isShut = false
    for (let tick = 0; tick < pressTick + 320; tick++) {
      events.push(...sim.step({ ...IDLE, door: tick === 0 ? 'openLeft' : tick === pressTick ? 'close' : 'none' }))
      const now = sim.snapshot(), stay = visitsOf(events, stops).find(({ station }) => station === 1) ?? null
      const riders = ridersAt(crowd, stay, now.clockS, now.train.x), people = peopleAt(crowd, stay, now.clockS, now.train.x)
      if (now.doors.progress < 1) assert.ok(![...riders, ...people].some(isInDoorway), `第 ${pressTick} 步按关门，第 ${tick} 步门口还有人`)
      assert.ok(closest([...riders, ...people]) >= 2 * BODY_RADIUS_M, '重叠')
      if (!stay) assert.ok(riders.every((person) => isInside(person) && person.walkedM === 0), '门没开完就走了')
      isShut = now.doors.locked
    }
    assert.ok(isShut)
    const stay = visitsOf(events, stops).at(-1) ?? assert.fail(), { clockS, train } = sim.snapshot()
    const here = ridersAt(crowd, stay, clockS, train.x), there = ridersAt(crowd, stay, clockS, train.x + 7)
    for (const [i, person] of here.entries()) {
      near((there[i]?.m ?? NaN) - person.m, isInside(person) ? 7 : 0, 1e-9, '该随车走的随车走，下了车的不动')
      if (isInside(person)) stayedIn++
      else wentOut++
    }
  }
  assert.ok(wentOut > 0 && stayedIn > 0, `${wentOut} ${stayedIn}`)
})

test('真实内核：关门途中和关好后再按开门都不受理，一站只开一次门，走动不会从头再来', () => {
  const start = arriveAt(1), crowd = crowdOf(second), sim = createSim(route, vehicle, options, start.state), events = [...start.events]
  let before = ridersAt(crowd, null, sim.snapshot().clockS, sim.snapshot().train.x)
  for (let tick = 0; tick < 900; tick++) {
    events.push(...sim.step({ ...IDLE, door: tick === 0 ? 'openLeft' : tick === 230 ? 'close' : tick > 230 && tick % 40 === 0 ? 'openLeft' : 'none' }))
    const { clockS, train } = sim.snapshot(), stay = visitsOf(events, stops).find(({ station }) => station === 1) ?? null
    const now = ridersAt(crowd, stay, clockS, train.x)
    now.forEach(({ m, lateral }, i) => assert.ok(Math.hypot(m - (before[i]?.m ?? NaN), lateral - (before[i]?.lateral ?? NaN)) <= 1.45 * 0.02 + 1e-9, `第 ${tick} 步跳了`))
    before = now
  }
  assert.equal(events.filter((event) => event.type === 'doorOpened' && event.station === 1).length, 1)
  assert.ok(events.filter((event) => event.type === 'doorRefused' && event.reason === 'notAvailable').length > 5)
})

test('真实内核：常熟路开完门的那一步本趟就结束，时钟停住，下车的人还站在车里', () => {
  const start = arriveAt(2), sim = createSim(route, vehicle, options, start.state), events = [...start.events]
  for (let tick = 0; tick < 400; tick++) events.push(...sim.step({ ...IDLE, door: tick === 0 ? 'openLeft' : 'none' }))
  const { phase, clockS, train } = sim.snapshot(), stay = visitsOf(events, stops).at(-1) ?? assert.fail()
  assert.equal(phase, 'finished')
  assert.equal(stay.station, 2)
  near(clockS, stay.openS, 0.021)
  assert.ok(ridersAt(crowdOf(last), stay, clockS, train.x).every((person) => isInside(person) && person.walkedM === 0))
})

test('不记历史：同一时刻结果相同，跳回去和当初一样', () => {
  const crowd = crowdOf(second), stay = visit(second, 0.1, 106), at = (nowS: number) => ridersAt(crowd, stay, nowS, stay.frontM), early = at(103)
  at(130)
  assert.deepEqual(at(103), early)
  assert.deepEqual(ridersAt(crowdOf(second), stay, 103, stay.frontM), early)
  assert.notDeepEqual(at(103.5), early)
})

test('画法：列车画出来时才画车里的人；不多一次绘制，脚踩在地板或站台上', () => {
  const crowd = createCrowd({ frame, plans, doors, total: 24, materials: { people: plainMaterials.parts, shadow: plainMaterials.parts } })
  const bodies = crowd.objects.filter((object): object is InstancedMesh => object instanceof InstancedMesh && object.name.startsWith('body')), matrix = new Matrix4()
  assert.equal(crowd.objects.length, 4)
  const drawn = (stay: DoorVisit | null, timeS: number, hasTrain: boolean) => {
    const origin = frame.at(second.stopM), measure = rulerOf(second)
    crowd.place({ plan: second, visit: stay, timeS, frontM: second.stopM, origin, hasTrain })
    return bodies.flatMap((mesh) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix)
      const { x, y, z } = new Vector3().applyMatrix4(matrix)
      return measure([x + origin.x, y + origin.y, z + origin.z])
    }))
  }
  assert.equal(drawn(null, 90, false).length, 24)
  assert.equal(drawn(null, 90, true).length, 30)
  for (const nowS of [100, 102, 104, 108, 130]) {
    const spots = drawn(visit(second), nowS, true), expected = [...ridersAt(crowdOf(second), visit(second), nowS, second.stopM), ...peopleAt(crowdOf(second), visit(second), nowS, second.stopM)]
    assert.equal(spots.length, 30)
    for (const person of expected) {
      assert.ok(spots.some(({ m, lateral, height }) => Math.hypot(m - person.m, lateral - person.lateral) < 0.01 && Math.abs(height - person.height) < 0.01), `${nowS} 少画了一个`)
    }
  }
  const [rider = assert.fail()] = ridersAt(crowdOf(second), visit(second), 100, second.stopM)
  assert.equal(nearestDoor(rider, second.stopM), 1, '最近的下车门就在镜头前')
  crowd.dispose()
})
