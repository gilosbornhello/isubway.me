import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3, type Mesh } from 'three'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { besideRoute, planTraffic } from '../../src/line/metro-traffic.ts'
import { flowAt } from '../../src/core/metro-traffic.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, createRoutePath, type ExteriorPath, type OtherTrain } from '../../src/world/exterior.ts'
import { besideOf, mateBreaks, withMate } from '../../src/world/exterior-path.ts'
import { berthAt, heights, network, routes, sided } from './metro-platforms.shared.ts'
import { matedPath } from './rail-mate.shared.ts'

// G3：别的车压在画出来的轨道上，站台断轨的地方不去，画得省。

const ids = network.routes.filter(({ line }) => line !== 'maglev').map(({ id }) => id), paths = new Map<string, ExteriorPath>()
const pathOf = (id: string): ExteriorPath => {
  const known = paths.get(id)
  if (known) return known
  const route = routes.route(id), beside = besideRoute(routes, route), made = { ...matedPath(id), ...(beside && { beside: besideOf(beside, heights.along(beside.id), routes.route(route.info.opposite)) }) }
  paths.set(id, made)
  return made
}
const breaksOf = (id: string) => { const back = routes.route(routes.route(id).info.opposite); return mateBreaks(pathOf(id), routes.route(id), back, fleetOf(back.id).lengthM) }
const otherOf = (id: string, way: OtherTrain['way'], frontM: number): OtherTrain => { const train = trainOf(id, null); return { fleet: train.fleet.id, shape: shapeOfTrain(train, routes.route(id).info.line), way, frontM, speedMs: 10, door: 0, doorSide: null, shown: 1 } }

test('对向车的里程换过来再换回去差不到 0.2 米；露天的车正压在对向中线上，共用一座桥时和自己齐平', () => {
  let worst = 0, count = 0
  for (const id of ids) {
    const path = pathOf(id), { mate } = path, route = routes.route(id)
    for (let m = 150; m < route.lengthM - 150; m += 170) {
      const there = mate?.thereOf(m) ?? null
      if (there === null || path.groundY - path.frame.at(m).y > 5) continue
      const own = mate?.ownOf(there, m - 260) ?? null
      if (own === null) continue
      worst = Math.max(worst, Math.abs(own - m))
      const train = mate?.trainAt(there, m - 260), track = mate?.frame.at(m)
      if (!train || !track) continue
      count++
      assert.ok(Math.hypot(train.x - track.x, train.z - track.z) < 0.05 && Math.abs(train.y - track.y) < 0.2, `${id} ${m}`)
    }
  }
  assert.ok(count > 800 && worst < 0.2, `${count} 点，差 ${worst}`)
})

test('断轨的六处：对向车整列都不进没有轨道的一段，时刻和别的站一样', () => {
  const found = ids.flatMap((id) => [...breaksOf(id)].map(([stop, cut]) => ({ id, stop, cut })))
  assert.equal(found.length, 6, found.map(({ id, stop }) => `${id} ${stop}`).join('，'))
  for (const { id } of found) {
    const route = routes.route(id), breaks = breaksOf(id), path = pathOf(id), back = routes.route(route.info.opposite), lengthM = fleetOf(back.id).lengthM
    const planned = (own?: typeof breaks) => planTraffic({ routes, route, plan: { stations: route.info.stops.map(({ station }) => station) }, clockS: 27000, departS: 27030, seed: 5, breaks: own }).flows[0] ?? assert.fail()
    const cut = planned(breaks), whole = planned()
    assert.deepEqual(cut.options.run.departS, whole.options.run.departS)
    const holes = path.stopsM.flatMap((stopM, i) => { const stop = path.mate?.stopAt(i, stopM); return stop?.kind === 'blocked' && path.groundY - path.frame.at(stopM).y < 5 ? [stop] : [] })
    for (let s = 0; s < 1500; s += 3) for (const { x, shown = 1 } of flowAt(cut.options, 27000 + s)) for (const { fromM, toM } of holes) {
      const front = path.mate?.ownOf(x, (fromM + toM) / 2) ?? null, tail = path.mate?.ownOf(x - lengthM, (fromM + toM) / 2) ?? null
      if (front === null || tail === null || shown === 0) continue
      assert.ok(tail <= fromM + 0.5 || front >= toM - 0.5, `${id} ${s} 秒：${front.toFixed(0)} 到 ${tail.toFixed(0)} 压进 ${fromM.toFixed(0)} 到 ${toM.toFixed(0)}`)
    }
  }
})

test('16 号线大站车走自己的中线：惠南东、野生动物园的对向轨道照旧断着，对向车整列收在外面', () => {
  let shut = 0
  for (const id of ['16-dishui-lake-to-longyang-road', '16-longyang-road-to-dishui-lake']) {
    const route = routes.route(id, 'express'), back = routes.route(route.info.opposite, 'express'), lengthM = fleetOf(back.id).lengthM
    const path = withMate(createRoutePath(route, heights.along(id, 'express'), berthAt(id), sided(id).looks), route, back, heights.along(back.id, 'express')), breaks = mateBreaks(path, route, back, lengthM)
    assert.ok(route.isThrough)
    const flow = planTraffic({ routes, route, plan: { stations: route.info.stops.map(({ station }) => station) }, clockS: 27000, departS: 27030, seed: 5, breaks }).flows[0] ?? assert.fail()
    for (const station of ['16/east-huinan', '16/wild-animal-park']) {
      const i = route.info.stops.findIndex((own) => own.station === station), hole = path.mate?.stopAt(i, path.stopsM[i] ?? 0) ?? assert.fail()
      assert.equal(hole.kind, 'blocked')
      assert.ok(breaks.has(back.info.stops.findIndex((own) => own.station === station)), station)
      shut++
      for (let s = 0; s < 1500; s += 3) for (const { x, shown = 1 } of flowAt(flow.options, 27000 + s)) {
        const middleM = (hole.fromM + hole.toM) / 2, front = path.mate?.ownOf(x, middleM) ?? null, tail = path.mate?.ownOf(x - lengthM, middleM) ?? null
        if (front !== null && tail !== null && shown > 0) assert.ok(tail <= hole.fromM + 0.5 || front >= hole.toM - 0.5, `${id} ${station} ${s} 秒`)
      }
    }
  }
  assert.equal(shut, 4)
})

test('3、4 号线共用的一段：另一条线的车也压在这股对向轨道上', () => {
  const id = '3-shanghai-south-railway-station-to-north-jiangyang-road', path = pathOf(id), beside = besideRoute(routes, routes.route(id)) ?? assert.fail()
  assert.equal(beside.info.line, '4')
  const exterior = createExterior({ path, vehicle: shapeOfTrain(trainOf(id, null), '3'), uniforms: createCityUniforms() }), at = beside.info.stops.find(({ station }) => station.endsWith('/zhongshan-park'))?.m ?? assert.fail(), own = path.stopsM[routes.route(id).info.stops.findIndex(({ station }) => station.endsWith('/zhongshan-park'))] ?? assert.fail()
  exterior.update({ frontM: own, doorProgress: 0, origin: path.frame.at(own), grown: 0, lidM: 6.2, isAlone: true, isCab: true, others: [otherOf(beside.id, 'beside', at + 300)] })
  const mesh = exterior.group.getObjectByName('other-trains') as InstancedMesh
  assert.ok(mesh.count >= 6)
  exterior.dispose()
})

test('别的车和自己那列同一种摆法：放在同一处，每节车的朝向和位置都一样；对向车轮子朝下、车头朝着自己', () => {
  const id = '9-shanghai-songjiang-railway-station-to-caolu', path = pathOf(id), route = routes.route(id), at = path.stopsM[routes.route(id).info.stops.findIndex(({ station }) => station === '9/dongjing')] ?? assert.fail()
  const exterior = createExterior({ path, vehicle: shapeOfTrain(trainOf(id, null), '9'), uniforms: createCityUniforms() }), there = path.mate?.thereOf(at) ?? assert.fail()
  const show = (other: OtherTrain): InstancedMesh => { exterior.update({ frontM: at, doorProgress: 0, origin: path.frame.at(at), grown: 1, lidM: 6.2, isAlone: true, others: [other] }); return exterior.group.getObjectByName('other-trains') as InstancedMesh }
  const matrix = new Matrix4(), axis = (column: number) => new Vector3().setFromMatrixColumn(matrix, column).normalize(), mesh = show(otherOf(id, 'ahead', at)), own = exterior.cars()
  assert.equal(mesh.count, own.length)
  own.forEach((car, i) => {
    mesh.getMatrixAt(i, matrix)
    for (const column of [0, 1, 2]) assert.ok(axis(column).dot(new Vector3().setFromMatrixColumn(car.matrix, column)) > 0.999, `第 ${i + 1} 节，第 ${column} 轴`)
    assert.ok(new Vector3().setFromMatrixPosition(matrix).distanceTo(new Vector3().setFromMatrixPosition(car.matrix)) < 0.1)
  })
  const facing = new Vector3().setFromMatrixColumn(own[0]?.matrix ?? assert.fail(), 2)
  show(otherOf(route.info.opposite, 'opposite', there)).getMatrixAt(0, matrix)
  assert.ok(axis(1).y > 0.99 && axis(2).dot(facing) < -0.9)
  exterior.dispose()
})

test('同时最多三趟、多三次绘制、两万个三角形；停着不画别的车时一次也不多', (t) => {
  for (const id of [ids.find((own) => own.startsWith('1-')), ids.find((own) => own.startsWith('11-')), '3-shanghai-south-railway-station-to-north-jiangyang-road'].flatMap((own) => own ?? [])) {
    const path = pathOf(id), route = routes.route(id), exterior = createExterior({ path, vehicle: shapeOfTrain(trainOf(id, null), route.info.line), uniforms: createCityUniforms() })
    const openM = Array.from({ length: Math.floor(route.lengthM / 100) }, (_, i) => i * 100).find((m) => m > 800 && [-600, -300, 0, 300, 600].every((by) => path.groundY - path.frame.at(m + by).y < 0 && path.mate?.offsetAt(m + by) != null)) ?? assert.fail(id), there = path.mate?.thereOf(openM) ?? assert.fail()
    const cost = (others: readonly OtherTrain[]) => {
      exterior.update({ frontM: openM, doorProgress: 0, origin: path.frame.at(openM), grown: 1, lidM: 6.2, isAlone: true, others })
      let calls = 0, triangles = 0
      exterior.group.traverseVisible((object) => { const mesh = object as Mesh; if (mesh.isMesh) { calls++; triangles += Math.min(mesh.geometry.drawRange.count, mesh.geometry.index?.count ?? 0) / 3 * (object instanceof InstancedMesh ? object.count : 1) } })
      return { calls, triangles }
    }
    const none = cost([]), many = cost([-900, -450, 0, 450, 900].map((by) => otherOf(route.info.opposite, 'opposite', there + by)).concat(otherOf(id, 'ahead', openM + 500)))
    t.diagnostic(`${id}：多 ${many.calls - none.calls} 次绘制，${many.triangles - none.triangles} 个三角形`)
    assert.ok(many.calls - none.calls <= 3 && many.triangles - none.triangles <= 20_000, `${many.calls - none.calls} 次，${many.triangles - none.triangles}`)
    assert.ok(exterior.passing(), '正好有一趟在旁边')
    exterior.dispose()
  }
})
