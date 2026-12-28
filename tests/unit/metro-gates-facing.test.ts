import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, MeshBasicMaterial, Vector3 } from 'three'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createOtherTrains, type OtherTrains } from '../../src/world/exterior-others.ts'
import type { OtherTrain } from '../../src/world/exterior.ts'
import { facingHalts, mateHalts, strayStops, withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { gateRows } from '../../src/world/station-gates.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { heights, IN, network, routes } from './metro-platforms.shared.ts'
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

/** 车身是直的，弯道上的站台门排成弧，两头差几厘米；直的站都在 1 厘米以内 */
const FACING_OFF_M = 0.15
/** 对向的车贴着站台门停时，离它最近的门在这么远以内 */
const BESIDE_M = 6
/** 这些站对向那股轨道离这边画的站台 10 米以上，车不停在这排门前面，没有对不对齐可言。名单锁住，多一座少一座都不过 */
const APART = [
  '10/hangzhong-road', '10/longxi-road', '11/jiading-xincheng', '11/luoshan-road', '11/oriental-sports-center', '14/zhenru', '15/shanghai-south-railway-station', '15/wuzhong-road',
  '16/east-hangtou', '16/east-huinan', '16/luoshan-road', '16/wild-animal-park', '17/hongqiao-railway-station', '18/kangwen-road', '18/longyang-road', '2/hongqiao-railway-station',
  '3/baoshan-road', '5/dongchuan-road', '6/oriental-sports-center', '7/huamu-road', '9/caolu', '9/zhongchun-road',
]
/** 开这条交路时的路。地下的站也当成看得见，只为量门的位置 */
function seenPath(id: string): ExteriorPath {
  const route = routes.route(id), back = routes.route(route.info.opposite), mated = withMate(styledPath(id), route, back, heights.along(back.id)), halts = mateHalts(mated, route, back), strays = strayStops(mated, route, back, halts, fleetOf(id).lengthM)
  return { ...mated, groundY: -1000, strays, facing: facingHalts(route, back, halts, strays), ...(mated.mate && { mate: { ...mated.mate, boreAt: () => 'open' } }) }
}
test('19 条线：对向来车停在对面，从画出来的形体上量，头尾两节也在内，每扇门都对着那边的站台门', (t) => {
  const lines = new Map<string, number>(), apart = new Set<string>(), matrix = new Matrix4()
  let checked = 0, worstM = 0, worst = ''
  for (const { id, line, stops } of network.routes) {
    if (line === 'maglev') continue
    let others: OtherTrains | undefined, path: ExteriorPath | undefined
    for (const [index, { station }] of stops.entries()) {
      path ??= seenPath(id)
      const m = path.stopsM[index] ?? NaN, frontM = path.facing?.get(m)
      if (frontM === undefined) continue
      const back = routes.route(routes.route(id).info.opposite), { fleet } = trainOf(back.id, null), shape = shapeOfTrain(trainOf(back.id, null), line), origin = path.frame.at(m)
      const far = gateRows(path, hallOf(path, index, m), layoutTrain(shapeOfTrain(trainOf(id, null), line)).doors).filter(({ isOwn, thereM }) => !isOwn && thereM !== null)
      if (far.length === 0) continue
      others ??= createOtherTrains(path, new MeshBasicMaterial(), createCityUniforms())
      others.update({ trains: [{ fleet: fleet.id, shape, way: 'opposite', frontM, speedMs: 0, door: 1, doorSide: null, shown: 1 }], frontM: m, origin, toM: m + 500, glare: 0, isDark: false })
      const mesh = others.group.children.find((own): own is InstancedMesh => own instanceof InstancedMesh && own.name === 'other-trains')
      if (!mesh || mesh.count !== fleet.cars) continue
      const at = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv'), rear = mesh.geometry.getAttribute('chainM'), role = mesh.geometry.getAttribute('car'), used = mesh.geometry.drawRange.count / 6 * 4
      const gates = far.flatMap(({ frame, lateral, centresM }) => centresM.map((centre) => { const [x, , z] = frame.at(centre).place(lateral, 0); return new Vector3(x - origin.x, 0, z - origin.z) }))
      for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, matrix)
        const along = new Vector3().setFromMatrixColumn(matrix, 2).normalize(), cab = role.getX(k), holes = new Set<number>()
        // 门洞那一块每个四边形取正中，照着色器那一步挪
        for (let i = 0; i < used; i += 4) if (uv.getX(i) < 0.5 && Math.abs(at.getX(i) - shape.widthM / 2 - 0.014) < 1e-3) {
          const shift = cab > 1.5 ? rear.getX(i) : cab > 0.5 ? uv.getY(i) : 0
          holes.add((at.getZ(i) + at.getZ(i + 2)) / 2 + shift)
        }
        assert.equal(holes.size, fleet.doorsPerCar, `${id} ${station}`)
        for (const z of holes) {
          const spot = new Vector3(0, 0, z).applyMatrix4(matrix)
          if (Math.min(...gates.map((gate) => gate.clone().sub(spot).setY(0).length())) > BESIDE_M) { apart.add(station); continue }
          const awayM = Math.min(...gates.map((gate) => Math.abs(gate.clone().sub(spot).setY(0).dot(along))))
          checked++
          assert.ok(awayM < FACING_OFF_M, `${id} ${station} 对向车第 ${k + 1} 节有一扇门离站台门 ${awayM.toFixed(2)} m`)
          if (awayM > worstM) { worstM = awayM; worst = `${id} ${station} 第 ${k + 1} 节` }
        }
      }
      lines.set(line, (lines.get(line) ?? 0) + 1)
    }
    others?.dispose()
  }
  assert.equal(lines.size, 19)
  assert.deepEqual([...apart].sort(), [...APART].sort())
  t.diagnostic(`${lines.size} 条线 ${[...lines].map(([own, n]) => `${own}:${n}`).join(' ')}，${checked} 扇门，最多差 ${worstM.toFixed(3)} m：${worst}`)
})
