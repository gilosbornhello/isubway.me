import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { createRuns, moversNear, VEHICLE_M } from '../../src/world/street-flow.ts'
import { furnish } from '../../src/world/street-furnish.ts'
import { createNet, isEntering, laneKey, lanesOf, milesOf, nearestOn, spotOn, waysOfTiles, type Road } from '../../src/world/street-net.ts'
import { roadGeometry, type Paving } from '../../src/world/street-paint.ts'
import { footwaysOf, peopleNear } from '../../src/world/street-people.ts'
import { turned, turnedAll, turnedLines, turnedTile, turnPaving } from '../../src/world/street-side.ts'
import { SAMPLE, SIGNALS } from './street-net.shared.ts'

// 车靠哪边走：车、箭头、灯和过街的人要一起换边。东京、香港、伦敦、新加坡、曼谷、大阪这些靠左的城都走这一条。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork, kind = createStreetScenes(network).kinds.find(({ id }) => id === 'avenue') ?? assert.fail()
afterEach(() => { dressCity(null) })
const done = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const DAY = { night: 0, busy: 1 }, SIDES = ['right', 'left'] as const
/** 靠左的城，双向分开的大路和靠右的城正好左右相反，所以地图也翻过来给 */
const mirrored = (tile: StreetTile): StreetTile => { const own = ({ x, z }: Flat): Flat => ({ x, z: -z }); return { ...tile, roads: tile.roads.map((road) => ({ ...road, points: road.points.map(own) })), junctions: tile.junctions.map((node) => ({ ...node, at: own(node.at) })), spots: tile.spots.map((spot) => ({ ...spot, at: own(spot.at) })) } }

/** 和 city-streets.ts 摆一批的次序一样，出来的都是画面上的位置 */
function street(side: (typeof SIDES)[number]) {
  dressCity(null, side)
  const world = side === 'left' ? mirrored(SAMPLE) : SAMPLE, net = createNet(waysOfTiles([turnedTile(world)], () => kind), { signals: SIGNALS }), runs = createRuns(net), footways = footwaysOf(net), furniture = done(furnish(net, turnedTile(world).spots, () => true)), at = { x: 150, z: side === 'left' ? -150 : 150 }
  return {
    world, net, lines: turnedLines(net.roads), lamps: turnedAll(furniture.lamps), poles: turnedAll(furniture.fixtures).filter((own) => own.kind === 'signalPole'), paving: turnPaving(done(roadGeometry(net, () => true, () => true))),
    cars: (timeS: number) => turnedAll(moversNear(runs, turned(at), 700, timeS, DAY)), people: (timeS: number) => [...peopleNear(footways, furniture.stops, turned(at), 700, timeS, DAY)].map(turned),
  }
}
/** 顺着 turnRad 看，点在右手边多远 */
const rightOf = (p: Flat, from: Flat, turnRad: number): number => (p.z - from.z) * Math.cos(turnRad) - (p.x - from.x) * Math.sin(turnRad)
const sideOf = { right: 1, left: -1 } as const

for (const side of SIDES) {
  const sign = sideOf[side]
  test(`靠${side === 'left' ? '左' : '右'}行：双向路上的车都在自己那一边，单行路顺着画线走`, () => {
    const { cars, net, lines } = street(side), two = net.roads.map((road, i) => ({ road, line: { points: lines[i]?.points ?? [], at: road.at } })).filter(({ road }) => road.paint === 'street')
    let seen = 0
    for (let timeS = 0; timeS < 90; timeS += 9) for (const car of cars(timeS)) for (const { road, line } of two) {
      const m = nearestOn(line, car), p = spotOn(line, m), along = Math.cos(car.turnRad - p.turnRad)
      if (m < road.cut[0] + 6 || m > road.lengthM - road.cut[1] - 6 || Math.hypot(car.x - p.x, car.z - p.z) > road.halfM || Math.abs(along) < 0.97) continue
      seen++
      if (road.back === 0) assert.ok(along > 0, `${road.name} 上有车逆行`)
      else assert.ok(rightOf(car, p, car.turnRad) * sign > 0.8, `${road.name ?? road.id} 上有车走错了边`)
    }
    assert.ok(seen > 200, `只看到 ${seen} 辆`)
  })
  test(`靠${side === 'left' ? '左' : '右'}行：最外一条车道的箭头和车转向同一边，路面朝上`, () => {
    const { net, paving } = street(side)
    let turns = 0
    for (const node of net.nodes.values()) for (const { enter } of node.arms) {
      if (!enter || node.kind !== 'cross') continue
      const way = isEntering(enter), to = node.moves.get(laneKey({ road: enter.road, way, lane: lanesOf(enter.road, way) - 1 })), marks = enter.road.turns[enter.end]
      if (!to || (marks & 1) === 0) continue
      const heading = (road: Road, end: 0 | 1, out: boolean): number => { const line = { points: turnedAll(road.points), at: road.at }, p = spotOn(line, end === 0 ? 1 : road.lengthM - 1); return p.turnRad + ((end === 0) === out ? 0 : Math.PI) }, bend = Math.sin(heading(to.road, to.way === 1 ? 0 : 1, true) - heading(enter.road, enter.end, false))
      turns++
      assert.ok(bend * sign > 0.7, '外侧车道转错了方向')
    }
    assert.ok(turns >= 2, `只有 ${turns} 处转弯`)
    checkPaving(paving, sign, net.roads)
  })
  test(`靠${side === 'left' ? '左' : '右'}行：灯立在来车靠的那一边，灯面朝着来车`, () => {
    const { lamps, poles, cars, net, lines } = street(side), carLamps = lamps.filter(({ walks }) => walks === null)
    assert.ok(poles.length >= 8 && carLamps.length === poles.length * 3)
    // 杆子在路外；灯臂往路中间伸，所以灯在杆子的另一边
    for (const [i, pole] of poles.entries()) for (const lamp of carLamps.slice(i * 3, i * 3 + 2)) assert.ok(rightOf(lamp, pole, pole.turnRad) * sign < -2, '灯臂伸到路外去了')
    for (const pole of poles) for (const [i, line] of lines.entries()) { const road = net.roads[i]; if (road?.paint === 'street') { const own = { points: line.points, at: milesOf(line.points) }, m = nearestOn(own, pole), p = spotOn(own, m); if (m > road.cut[0] && m < road.lengthM - road.cut[1]) assert.ok(Math.hypot(pole.x - p.x, pole.z - p.z) > road.halfM, '灯杆立在车道里') } }
    // 等灯的车正前方有灯朝着它
    const waiting = [...Array(10).keys()].flatMap((k) => cars(k * 9)).filter((car) => car.speedMs < 0.2)
    assert.ok(waiting.length > 20)
    const facing = waiting.filter((car) => carLamps.some((lamp) => { const aheadM = (lamp.x - car.x) * Math.cos(car.turnRad) + (lamp.z - car.z) * Math.sin(car.turnRad); return aheadM > 0 && aheadM < 130 && Math.abs(rightOf(lamp, car, car.turnRad)) < 16 && Math.cos(lamp.turnRad - car.turnRad) > 0.9 }))
    assert.ok(facing.length > waiting.length * 0.9, `${waiting.length} 辆等灯，只有 ${facing.length} 辆看得见灯`)
  })
  test(`靠${side === 'left' ? '左' : '右'}行：过街的人不和车撞在一起`, () => {
    const { cars, people, net, lines } = street(side)
    let crossing = 0
    for (let timeS = 0; timeS < 170; timeS += 2.3) {
      const all = cars(timeS).filter(({ shown }) => shown > 0.6)
      for (const body of people(timeS)) {
        const isOnRoad = net.roads.some((road, i) => { if (road.paint !== 'street') return false; const line = { points: lines[i]?.points ?? [], at: road.at }, m = nearestOn(line, body), p = spotOn(line, m); return m > road.cut[0] && m < road.lengthM - road.cut[1] && Math.hypot(p.x - body.x, p.z - body.z) < road.halfM - 0.1 })
        if (!isOnRoad) continue
        crossing++
        for (const car of all) { const ahead = (body.x - car.x) * Math.cos(car.turnRad) + (body.z - car.z) * Math.sin(car.turnRad); assert.ok(Math.abs(ahead) > VEHICLE_M[car.kind] / 2 || Math.abs(rightOf(body, car, car.turnRad)) > 0.7, `${timeS.toFixed(1)} 秒有人和 ${car.kind} 撞上`) }
      }
    }
    assert.ok(crossing > 50, `只有 ${crossing} 人次过街`)
  })
}
/** 车道、箭头和停止线全照着每个点记的「离中线多远」画：右为正。靠左行时它在画面上的左边 */
function checkPaving({ geometry }: Paving, sign: number, roads: readonly Road[]): void {
  const at = geometry.getAttribute('position'), plan = geometry.getAttribute('plan'), lanes = geometry.getAttribute('lanes'), index = geometry.index ?? assert.fail()
  let checked = 0
  const lines = roads.filter(({ back, paint }) => paint === 'street' && back > 0).map((road) => ({ points: turnedAll(road.points), at: road.at, road }))
  for (let i = 0; i < at.count; i++) {
    const off = plan.getX(i), p = { x: at.getX(i), z: at.getZ(i) }, half = plan.getW(i)
    if (lanes.getY(i) < 1 || Math.abs(Math.abs(off) - half) > 0.01 || at.getY(i) !== 0) continue
    const line = lines.find((own) => { const m = nearestOn(own, p); return Math.abs(own.road.halfM - half) < 0.01 && Math.abs(Math.hypot(spotOn(own, m).x - p.x, spotOn(own, m).z - p.z) - half) < 0.05 && Math.abs(m - own.road.cut[0] - plan.getY(i)) < 0.5 })
    if (!line) continue
    const q = spotOn(line, nearestOn(line, p))
    checked++
    assert.ok(rightOf(p, q, q.turnRad) * off * sign > 0, '标线画反了')
  }
  assert.ok(checked > 20, `只核对了 ${checked} 个点`)
  // 有的路口形状凹，中间那一把扇形本来就有几小片朝下，所以按面积看
  let upM2 = 0, downM2 = 0
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)], up = (at.getZ(b) - at.getZ(a)) * (at.getX(c) - at.getX(a)) - (at.getX(b) - at.getX(a)) * (at.getZ(c) - at.getZ(a))
    if ([a, b, c].every((k) => Math.abs(at.getY(k)) < 0.001)) { if (up > 0) upM2 += up / 2; else downM2 -= up / 2 }
  }
  // 路面材质两面都画，原来的次序就是这一面；两边的城要一样
  assert.ok(upM2 < downM2 * 0.01, `和原来同一面的 ${downM2.toFixed(0)} 平方米，反了的 ${upM2.toFixed(0)} 平方米`)
}

test('清单里写的方向和 pack.json 一样；靠右的城清单里没有这一项', () => {
  const root = new URL('../../data/', import.meta.url), lefts: string[] = []
  for (const city of readdirSync(root)) {
    const file = (name: string): URL => new URL(`${city}/${name}.json`, root)
    if (!existsSync(file('pack')) || !existsSync(file('manifest'))) continue
    const pack = JSON.parse(readFileSync(file('pack'), 'utf8')) as { readonly roadSide: { readonly value: string } }, manifest = JSON.parse(readFileSync(file('manifest'), 'utf8')) as { readonly roadSide?: string }
    assert.equal(manifest.roadSide, pack.roadSide.value === 'left' ? 'left' : undefined, city)
    if (manifest.roadSide) lefts.push(city)
  }
  assert.ok(lefts.includes('tokyo'))
})
