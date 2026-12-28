import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inferredOf, limitsOf } from '../../src/line/metro-limits.ts'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { openTracks, verges } from '../../src/world/city-viaducts.ts'
import { looksFor } from '../../src/app/metro-stations.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { berthOf, createRoutePath, withMate } from '../../src/world/exterior-path.ts'
import { planMetroCrowd } from '../../src/world/metro-crowd.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, pack, WEST } from './maglev.shared.ts'
import { styles } from './station-layout.shared.ts'

// 试玩以后改的几处：龙阳路关着门的一侧没有人排队、不另搭棚；地面段没有道砟；进基地的道岔看得见岔出去的那根梁。
const heights = createTrackHeights(open, readRise('shanghai')), routes = createShanghaiRoutes(open), shape = shapeOfTrain(trainOf(EAST, null), 'maglev')
function hallAt(id: string, index: number) {
  const route = routes.route(id), opposite = routes.route(route.info.opposite)
  const path = withMate(createRoutePath(route, heights.along(id), berthOf(shape), designStops(route, opposite, heights.along(id), looksFor(route.info, undefined, styles))), route, opposite, heights.along(opposite.info.id))
  return hallOf(path, index, path.stopsM[index] ?? NaN)
}

test('龙阳路：没有人排在关着的门前；开门的一侧、岛上等对面车的还在', () => {
  for (const [id, index] of [[EAST, 0], [WEST, 1]] as const) {
    const hall = hallAt(id, index), { doors } = layoutTrain(shape), crowd = planMetroCrowd({ hall, doors, halfM: shape.widthM / 2, isTerminus: false }), openSide = hall.look.side === 'left' ? -1 : 1
    assert.ok(crowd.waiting.length > 0 && crowd.waiting.every(({ side }) => side === openSide), `${id} 关着门的一侧有人排队`)
    const shut = hall.sides.find(({ side }) => side !== openSide) ?? assert.fail(), there = crowd.standing.filter(({ lateral }) => Math.sign(lateral) === shut.side && Math.abs(lateral) < shut.farM)
    assert.equal(there.length > 0, shut.isIsland === true, `${id} 关着门的那座：岛上有人等对面的车，侧式的没有人`)
    assert.ok(there.every(({ lateral }) => Math.abs(lateral) > (shut.nearM + shut.farM) / 2), '岛上的人在靠对面的一半')
  }
})

test('龙阳路有整座大顶，站台上不另搭棚；机场站的棚照旧', () => {
  for (const [id, index] of [[EAST, 0], [WEST, 1]] as const) for (const { roof } of hallAt(id, index).sides) assert.ok(roof.toM - roof.fromM <= 0)
  for (const [id, index] of [[EAST, 1], [WEST, 0]] as const) for (const { roof } of hallAt(id, index).sides) assert.ok(roof.toM - roof.fromM > 50)
})

const lines = openTracks(open, heights), beams = lines.filter((line) => line[0]?.isBeam)
const lengthOf = (line: readonly { readonly x: number; readonly z: number }[]): number => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - (line[i]?.x ?? 0), p.z - (line[i]?.z ?? 0)), 0)

test('磁浮贴着地走的一段没有路基道砟；高架下的绿化带和别的线照旧', () => {
  const low = beams.filter((line) => (line[line.length >> 1]?.y ?? 0) <= 4)
  assert.ok(low.length > 0, '没有地面段可看')
  assert.equal(verges(beams).length, beams.length - low.length)
  const others = lines.filter((line) => !line[0]?.isBeam)
  assert.equal(verges(others).length, others.length)
})

test('进基地的一股：从道岔会动的那一头接着往外走，起头就让得开车，一路不再碰正线', () => {
  const [spur] = pack.stationTracks ?? [], own = pack.switches?.[WEST]?.find(({ isBack, isMate }) => !isBack && !isMate) ?? assert.fail(), seen = pack.switches?.[EAST]?.find(({ isBack, isMate }) => isBack && isMate) ?? assert.fail()
  assert.ok(spur && spur.level === 'inferred' && spur.usedBy.length === 0)
  const idle = openTracks({ ...open, stationTracks: [spur] }, heights).at(-1) ?? assert.fail()
  assert.ok(idle[0]?.isBeam && lengthOf(idle) > 200)
  const route = routes.route(WEST), frame = createRoutePath(route, heights.along(WEST), berthOf(shape)).frame, at = frame.at(own.toM), head = idle[0]
  assert.ok(Math.abs(Math.hypot(head.x - at.x, head.z - at.z) - Math.abs(own.reachM)) < 0.3, '梁头没有对上道岔')
  assert.ok(own.reachM > shape.widthM + 0.3, `${own.reachM} 让不开车`)
  assert.equal(seen.reachM, -own.reachM, '从对面看，左右相反')
  assert.ok(Math.abs(seen.toM - seen.fromM - (own.toM - own.fromM)) < 0.2)
  for (let m = own.fromM; m < own.toM + 600; m += 10) { const p = frame.at(m), least = Math.min(...idle.map(({ x, z }) => Math.hypot(x - p.x, z - p.z))); assert.ok(least > shape.widthM + 0.3, `${m} 处只有 ${least}`) }
})

test('限速推定还是公开，看每一段写的来源：磁浮部分是推定', () => {
  assert.equal(inferredOf(limitsOf(EAST)), 'partly')
  assert.equal(inferredOf({ rows: [[100, 60, 0]] as never }), true) // 只看来源那一格
  assert.equal(inferredOf({ rows: [[100, 60, 0, 'inferred-cap'], [200, 60, 0, 'map-cap']] as never }), true)
  assert.equal(inferredOf({ rows: [[100, 60, 0, 'S1']] as never }), false)
})
