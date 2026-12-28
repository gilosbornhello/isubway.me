import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, MeshBasicMaterial, Vector3, type BufferGeometry, type Mesh, type Object3D } from 'three'
import { prepareKit } from '../../src/app/maglev-part.ts'
import { autoLevelOf, shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type OtherTrain } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { lampSpotOf } from '../../src/world/exterior-train.ts'
import { railKit } from '../../src/world/rail-kit.ts'
import { createSurfaceMesh } from '../../src/world/track-mesh.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, pack, WEST } from './maglev.shared.ts'

// 磁浮的画法：梁细细一根、车抱着梁不穿进去、车头长度算在全长里、对向的车也抱着它自己那根梁。
await prepareKit(['maglev'])
const routes = createShanghaiRoutes(open), heights = createTrackHeights(open, readRise('shanghai')), route = routes.route(EAST), opposite = routes.route(WEST)
const shape = shapeOfTrain(trainOf(EAST, null), 'maglev'), path = withMate(createRoutePath(route, heights.along(EAST), berthOf(shape)), route, opposite, heights.along(WEST))
const { topHalfM, flangeM, depthM, webHalfM } = Object.fromEntries(Object.entries(pack.beam ?? {}).map(([name, { value }]) => [name, value])) as Record<string, number>
const size = { topHalfM: topHalfM ?? assert.fail(), flangeM: flangeM ?? assert.fail(), depthM: depthM ?? assert.fail(), webHalfM: webHalfM ?? assert.fail() }
/** 画出来的点，逐个网格、逐个实例，换到世界坐标 */
function pointsOf(object: Object3D): Vector3[] {
  const mesh = object as Mesh<BufferGeometry>, at = mesh.geometry.getAttribute('position'), count = Number.isFinite(mesh.geometry.drawRange.count) ? mesh.geometry.drawRange.count / 6 * 4 : at.count, out: Vector3[] = [], matrix = new Matrix4()
  for (let n = 0; n < (object instanceof InstancedMesh ? object.count : 1); n++) {
    if (object instanceof InstancedMesh) object.getMatrixAt(n, matrix)
    for (let i = 0; i < count; i++) out.push(new Vector3().fromBufferAttribute(at, i).applyMatrix4(matrix))
  }
  return out
}
const inBeam = (x: number, y: number): boolean => (Math.abs(x) < size.topHalfM - 0.001 && y < -0.001 && y > -size.flangeM) || (Math.abs(x) < size.webHalfM && y < 0 && y > -size.depthM)

test('一节车连车头：没有一处伸进梁里，裙边包到翼缘以下；面都朝外；车头灯在车头面上', () => {
  const material = new MeshBasicMaterial(), kit = railKit(), lengthM = 24.3
  for (const cab of ['front', 'rear', null] as const) {
    const surface = createSurfaceMesh(1400, material), car = { kind: 'maglev', frontM: 0, rearM: lengthM, cab }, { mesh } = surface
    surface.refill({ x: 0, y: 0, z: 0 } as never, undefined as never, (pen) => { kit.drawCar(pen, car, shape); kit.drawDetails(pen, car, shape) }) // 只看形体，原点和包围球用不上
    const points = pointsOf(mesh), normal = mesh.geometry.getAttribute('normal')
    assert.deepEqual(points.filter(({ x, y }) => inBeam(x, y)).slice(0, 3), [], `${cab} 伸进梁里`)
    assert.ok(Math.min(...points.map(({ y }) => y)) < -size.flangeM, '裙边没有包住翼缘')
    assert.ok(points.every(({ x, y }) => Math.abs(x) <= shape.widthM / 2 + 0.05 && y <= shape.heightM + 0.01))
    points.forEach(({ x, y }, i) => { if (Math.abs(x) > 1.75 && y > 0.6 && y < 2.6) assert.ok(normal.getX(i) * x > -0.01 || Math.abs(normal.getX(i)) < 0.2, `${cab} 侧面朝里`) })
    if (cab) {
      const lamp = lampSpotOf(shape), endM = Math.max(...points.map(({ z }) => (cab === 'front' ? -z : z))) - lengthM / 2
      assert.ok(Math.abs(endM - lamp.outM) < 0.05, `车头伸出 ${endM}，灯在 ${lamp.outM}`)
      assert.ok(points.some(({ x, y, z }) => Math.abs(Math.abs(z) - lengthM / 2 - endM) < 0.03 && Math.abs(Math.abs(x) - lamp.lateralM) < 0.2 && Math.abs(y - lamp.heightM) < 0.1))
    }
  }
})

test('会车：对向的车抱着它自己那根梁，全长和资料一样；三趟也不超过两万个三角形', (t) => {
  const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() }), frontM = 12_000, there = opposite.lengthM - frontM
  const other = (by: number): OtherTrain => ({ fleet: 'maglev-5', shape, way: 'opposite', frontM: there + by, speedMs: 80, door: 0, doorSide: null, shown: 1 })
  exterior.update({ frontM, doorProgress: 0, origin: path.frame.at(frontM), grown: 1, lidM: 6.2, isAlone: true, others: [-300, 60, 420].map(other) })
  const mesh = exterior.group.getObjectByName('other-trains') as InstancedMesh
  const triangles = mesh.geometry.drawRange.count / 3 * mesh.count
  t.diagnostic(`${mesh.count} 节，${triangles} 个三角形`)
  assert.equal(mesh.count, 15)
  assert.ok(triangles <= 20_000, String(triangles))
  assert.ok(exterior.passing(), '正好有一趟在旁边')
  const byM = path.mate?.offsetAt(frontM) ?? assert.fail()
  assert.ok(Math.abs(byM) > 4.5, `两根梁离 ${byM}`)
  exterior.dispose()
})

test('手动、自动都有；车长加两头车头正好是公开的 128.8 m', () => {
  assert.equal(autoLevelOf('maglev'), 'GoA2')
  const [carM = 0] = Object.values(shape.carLengthM), noseM = lampSpotOf(shape).outM
  assert.ok(Math.abs(carM * 5 + 2 * noseM - shape.lengthM) < 0.1)
  assert.ok(noseM > 3 && noseM < 5)
})

test('搭城要用的沿途街景登记了，两站之间铺得出来', () => {
  assert.equal(createStreetScenes(open).between('maglev/longyang-road', 'maglev/pudong-airport-terminal-1-and-2').id, 'field')
})
