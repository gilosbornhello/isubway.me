import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { OtherTrain } from '../../src/world/exterior.ts'
import { facingHalts, mateHalts, strayStops, withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { gateRows } from '../../src/world/station-gates.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { heights, IN, routes } from './metro-platforms.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'

// 对面那一排站台门：照对向列车现在停的地方摆，车画出来了、停在那里、开着门才开。车不出现的站一直关着。

function visit(id: string, station: string, strayed = false) {
  const route = routes.route(id), back = routes.route(route.info.opposite), { m, index } = route.stop(station), shape = shapeOf(fleetOf(id)), other = shapeOf(fleetOf(back.id))
  const mated = withMate(styledPath(id), route, back, heights.along(back.id)), halts = mateHalts(mated, route, back), strays = strayed ? [m] : strayStops(mated, route, back, halts, shape.lengthM)
  const path: ExteriorPath = { ...mated, strays, facing: facingHalts(route, back, halts, strays) }, hall = hallOf(path, index, m), rows = gateRows(path, hall, layoutTrain(shape).doors), far = rows.filter(({ isOwn }) => !isOwn)
  const frontM = halts[back.info.stops.findIndex((own) => own.station === station)] ?? 0
  const train: OtherTrain = { id: '对向 1', fleet: fleetOf(back.id).id, shape: other, way: 'opposite', frontM, speedMs: 0, door: 1, doorSide: null, shown: 1 }
  /** 自己停准了但门关着，看有几扇门离开了关着的地方 */
  const moved = (others: readonly OtherTrain[]): number => {
    const exterior = exteriorAt(path, id), leaves = exterior.group.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'gates')
    const show = (trains: readonly OtherTrain[]) => {
      exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress: 0, doorSide: null, timeS: 0, visits: [], ...IN, others: trains })
      const matrix = new Matrix4()
      return Array.from({ length: leaves?.count ?? 0 }, (_, i) => { leaves?.getMatrixAt(i, matrix); return new Vector3().setFromMatrixPosition(matrix) })
    }
    const shut = show([]), now = show(others)
    exterior.dispose()
    return now.filter((at, i) => at.distanceTo(shut[i] ?? at) > 0.5).length
  }
  return { path, m, far, train, moved }
}
const CHIFENG = ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3/chifeng-road'] as const

test('露天站：对面的门对着对向列车的车门，车停着开门它才开，车没到、没停在那里、没开门都关着', () => {
  for (const [id, station] of [CHIFENG, ['4-inner', '4/zhongtan-road']] as const) {
    const { path, m, far, train, moved } = visit(id, station), doors = layoutTrain(train.shape).doors, count = far.reduce((sum, { centresM }) => sum + centresM.length * 2, 0)
    assert.ok(far.length > 0 && count > 20, station)
    for (const { centresM } of far) for (const at of centresM) assert.ok(doors.some((back) => Math.abs((path.mate?.ownOf(train.frontM - back, m) ?? Infinity) - at) < 0.6), `${station} ${at} 没有对着车门`)
    assert.equal(moved([train]), count, station)
    assert.deepEqual([moved([{ ...train, frontM: train.frontM - 30 }]), moved([{ ...train, door: 0 }])], [0, 0], station)
  }
})
test('对向列车停不进去、整趟不出现的站，对面的门一直关着；地下看不见对向列车，也不对着空轨道开', () => {
  const { far, train, moved } = visit(...CHIFENG, true)
  assert.ok(far.length > 0 && far.every(({ thereM }) => thereM === null))
  assert.equal(moved([train]), 0)
  const under = visit('1-xinzhuang-to-fujin-road', '1/xujiahui')
  assert.ok(under.far.length > 0)
  assert.equal(under.moved([under.train]), 0)
})
