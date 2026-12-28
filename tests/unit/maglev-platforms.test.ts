import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MeshBasicMaterial } from 'three'
import { looksFor } from '../../src/app/metro-stations.ts'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createExteriorHalls, HALL_QUADS } from '../../src/world/exterior-halls.ts'
import { berthOf, createRoutePath, drawnSides, withMate } from '../../src/world/exterior-path.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, WEST } from './maglev.shared.ts'
import { styles } from './station-layout.shared.ts'

// 龙阳路是一岛两侧：两条轨道中间一座岛，外面各一座侧式站台，从哪个方向看都是三座。机场站两座侧式，照旧。
const heights = createTrackHeights(open, readRise('shanghai')), routes = createShanghaiRoutes(open), shape = shapeOfTrain(trainOf(EAST, null), 'maglev')
function pathOf(id: string) {
  const route = routes.route(id), opposite = routes.route(route.info.opposite)
  return withMate(createRoutePath(route, heights.along(id), berthOf(shape), designStops(route, opposite, heights.along(id), looksFor(route.info, undefined, styles))), route, opposite, heights.along(opposite.info.id))
}

test('龙阳路三座站台都在，岛夹在两条轨道中间，哪一座都不碰车', () => {
  for (const [id, index] of [[EAST, 0], [WEST, 1]] as const) {
    const path = pathOf(id), hall = hallOf(path, index, path.stopsM[index] ?? NaN), trackM = Math.abs(hall.trackM ?? NaN), halfM = shape.widthM / 2
    assert.ok(Math.abs(trackM - 12.08) < 0.2, `两线中心距 ${trackM}，资料是 12.08`)
    assert.deepEqual([...drawnSides(path, index)], [-1, 1])
    assert.equal(hall.sides[0]?.side, id === EAST ? -1 : 1, '开门的那座排在最前')
    const island = hall.sides.find(({ isIsland }) => isIsland), outer = hall.sides.find(({ isIsland }) => !isIsland)
    assert.ok(island && outer && hall.across)
    assert.deepEqual([island.side, outer.side, hall.across.side], [-1, 1, -1])
    assert.ok(island.nearM > halfM && trackM - island.farM > halfM && outer.nearM > halfM && hall.across.nearM - trackM > halfM)
    assert.deepEqual([outer.farM - outer.nearM, hall.across.farM - hall.across.nearM].map((wideM) => Number(wideM.toFixed(2))), [7, 7], '侧式站台资料是 7.0')
    assert.ok(Math.abs(island.farM - island.nearM - 8.28) < 0.6, `岛宽 ${island.farM - island.nearM}，资料是 8.28`)
  }
})

test('机场站和地铁的站不受影响，还是只画停靠的那座', () => {
  for (const [id, index] of [[EAST, 1], [WEST, 0]] as const) {
    const path = pathOf(id)
    assert.deepEqual([[...drawnSides(path, index)], hallOf(path, index, path.stopsM[index] ?? NaN).sides.length], [[1], 1])
  }
  for (const route of open.routes) if (route.line !== 'maglev') { const looks = looksFor(route, undefined, styles); assert.ok(route.stops.every(({ station }) => looks.lookOf(station).isTwin === undefined), route.id) }
})

test('三座站台画得下', (t) => {
  for (const [id, index] of [[EAST, 0], [WEST, 1]] as const) {
    const path = pathOf(id), stopM = path.stopsM[index] ?? NaN, halls = createExteriorHalls(path, new MeshBasicMaterial(), [10, 20, 30], { plain: 0, room: 1, wall: 2 })
    halls.update(stopM, { fromM: stopM - 200, toM: stopM + 50 }, path.frame.at(stopM))
    const most = Math.max(...halls.meshes.map(({ geometry }) => geometry.drawRange.count / 6).filter(Number.isFinite))
    assert.ok(most > 1000 && most < HALL_QUADS * 0.9, `用了 ${most} 块，一共 ${HALL_QUADS}`)
    t.diagnostic(`${most} / ${HALL_QUADS} 块`)
    halls.dispose()
  }
})
