import assert from 'node:assert/strict'
import { test } from 'node:test'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { roamLooks } from '../../src/app/atlas-stops.ts'
import { fleetOf, shapeOf, trainOf } from '../../src/line/metro-fleet.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { berthOf, createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { heights, IN, network, pointsOf, routes, sidesIn, wantedAt, yellowOf } from './metro-platforms.shared.ts'

// 全网漫游的列车：和全网驾驶是同一种车，站台、停车点和镜头跟着车长走。
const roamed = roamingOf(network).routes
const pathOf = (id: string) => {
  const route = routes.route(id), { lookOf } = roamLooks(route.info)
  return { ...createRoutePath(route, heights.along(id), berthOf(trainOf(id).shape), route.info.stops.map(({ station }) => lookOf(station))), isShut: true }
}

test('漫游 44 条交路的车与全网驾驶逐条相同：编组、车长、车宽、车门和走行方式', () => {
  assert.equal(roamed.length, 44)
  for (const { id } of roamed) {
    const fleet = fleetOf(id), { id: own, shape } = trainOf(id)
    assert.equal(own, fleet.id, id)
    assert.deepEqual(shape, shapeOf(fleet), id)
    assert.deepEqual([shape.formation.length, shape.lengthM, shape.widthM, shape.isTyred], [fleet.cars, fleet.lengthM, fleet.widthM, fleet.type === 'APM'], id)
  }
  const cars = (line: string) => [...new Set(roamed.filter((route) => route.line === line).map(({ id }) => trainOf(id).shape.formation.length))].sort()
  assert.deepEqual([cars('1'), cars('3'), cars('pujiang')], [[8], [6], [4]])
})

test('每条交路：整列车停在站台里，镜头对着车身中部，站台侧不变，不单独画右侧车门', () => {
  for (const { id } of roamed) {
    const { shape } = trainOf(id), path = pathOf(id), { berth } = path, stop = path.stopsM[1] ?? 0, { frame } = path
    assert.ok(berth && berth.behindM >= shape.lengthM && berth.behindM < shape.lengthM + 6 && berth.isGuideway === shape.isTyred, id)
    const { train, middle } = zoomSceneOf(path, stop, eyeOf(frame, stop)), wanted = frame.at(stop - shape.lengthM / 2)
    assert.deepEqual([train.x, train.z, middle.x, middle.z], [frame.at(stop).x, frame.at(stop).z, wanted.x, wanted.z], id)
    const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
    exterior.update({ frontM: stop, doorProgress: 0, origin: frame.at(stop), ...IN })
    assert.equal(sidesIn(yellowOf(pointsOf(exterior.way, path, stop))), wantedAt(id, routes.route(id).info.stops[1]?.station ?? ''), id)
    assert.equal(exterior.group.children.some(({ name }) => name === 'doors-right'), false, id)
    exterior.dispose()
  }
})
