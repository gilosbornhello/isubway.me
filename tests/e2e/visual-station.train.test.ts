import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { createTrain, DOOR, drawCar, layoutTrain } from '../../src/world/station.ts'
import { vehicle } from '../helpers/autodriver.ts'
import { plans, rulerOf } from './visual-station.shared.ts'
import { checkFacing, frame, line, near, plainMaterials, record } from './visual-tunnel.shared.ts'

// T10 第三步：靠站的列车。车体、车头基准和客门分三件事各自验算，不拿一个去顶另一个。

const layout = layoutTrain(vehicle)
const toleranceM = line.stopToleranceM.value
/** 02 第 7 节：冲过 1.5 m 以内可授权开门 */
const OVERRIDE_M = 1.5

test('编组照车辆包：8 节共 185.6 m，居中放在 188.42 m 里，前后各空 1.41 m', () => {
  assert.deepEqual(layout.cars.map(({ kind }) => kind), vehicle.formation)
  near(layout.bodyRearM - layout.bodyFrontM, 185.6, 1e-9)
  near(layout.bodyFrontM, (vehicle.lengthM - 185.6) / 2, 1e-9)
  near(vehicle.lengthM - layout.bodyRearM, layout.bodyFrontM, 1e-9, '前后一样多')
  layout.cars.slice(1).forEach((car, i) => near(car.frontM, layout.cars[i]?.rearM ?? NaN, 1e-9, '一节接一节'))
  // 换一份车辆数据，位置跟着变，没有写死
  const other = layoutTrain({ ...vehicle, lengthM: 100, formation: ['Tc', 'M', 'Tc'], carLengthM: { Tc: 25, M: 20 } })
  assert.deepEqual([other.bodyFrontM, other.bodyRearM, other.cars.length], [15, 85, 3])
  assert.throws(() => layoutTrain({ ...vehicle, formation: ['Tc', '没有的'] }), /没有的/)
})

test('车头基准：停准时比站台端多 1.21 m，这是线路包的约定；不当成车体出站台', () => {
  for (const { platform, stopM, name } of plans) near(stopM - platform.toM, 1.21, 1e-6, name.zh)
})

test('车体：正好停准时 8 节全在 186 m 站台内，两头各余 0.2 m；误差到 ±0.25 m 时最多探出 0.05 m', () => {
  for (const { platform, stopM, name } of plans) {
    const at = (errorM: number) => ({ front: platform.toM - (stopM + errorM - layout.bodyFrontM), rear: stopM + errorM - layout.bodyRearM - platform.fromM })
    for (const car of layout.cars) assert.ok(stopM - car.rearM > platform.fromM && stopM - car.frontM < platform.toM, `${name.zh} ${car.kind}`)
    near(at(0).front, 0.2, 1e-6)
    near(at(0).rear, 0.2, 1e-6)
    for (const errorM of [-toleranceM, toleranceM]) near(Math.min(at(errorM).front, at(errorM).rear), -0.05, 1e-6, `${name.zh} ${errorM}`)
  }
})

test('客门：左侧 40 个门洞，停准误差内和授权开门时整个都对着站台', () => {
  assert.equal(layout.doors.length, 40)
  for (const { platform, stopM, name } of plans) for (const errorM of [-toleranceM, 0, toleranceM, OVERRIDE_M]) for (const doorM of layout.doors) {
    const middleM = stopM + errorM - doorM
    assert.ok(middleM - DOOR.widthM / 2 > platform.fromM && middleM + DOOR.widthM / 2 < platform.toM, `${name.zh} 误差 ${errorM}：门在 ${middleM}`)
  }
  for (const [i, doorM] of layout.doors.entries()) {
    const car = layout.cars[Math.floor(i / 5)] ?? assert.fail()
    assert.ok(doorM - DOOR.widthM / 2 > car.frontM + 0.5 && doorM + DOOR.widthM / 2 < car.rearM - 0.5, `第 ${i + 1} 个门跨了车`)
  }
})

test('车身：正面朝外，宽高照车辆包，深灰底上一条青绿细线', () => {
  for (const car of layout.cars) {
    const quads = record((pen) => drawCar(pen, car, vehicle)), spots = quads.flatMap(({ corners }) => corners.map(({ at }) => at))
    checkFacing(quads, car.kind)
    near(Math.min(...spots.map(([x]) => x)), -vehicle.widthM / 2, 1e-6, '左侧面')
    near(Math.max(...spots.map(([, y]) => y)), vehicle.heightM, 1e-6, '车顶')
    near(Math.max(...spots.map(([, , z]) => Math.abs(z))), (car.rearM - car.frontM) / 2, 1e-6, '车长')
    const teal = quads.filter(({ finish }) => finish.color.g > 1.5 * finish.color.r && finish.color.g > 0.1)
    assert.ok(teal.length > 0 && teal.every(({ corners }) => Math.max(...corners.map(({ at }) => at[1])) - Math.min(...corners.map(({ at }) => at[1])) < 0.1), '只有一条细线')
  }
})

const place = (frontM: number, progress: number) => {
  const train = createTrain({ frame, vehicle, material: plainMaterials.parts }), origin = frame.at(frontM)
  train.place(frontM, progress, origin)
  const leaves = train.objects.find((object) => object.name === 'doors')
  assert.ok(leaves instanceof InstancedMesh)
  const matrix = new Matrix4(), measure = rulerOf(plans.find(({ fromM, toM }) => frontM > fromM && frontM < toM + 1) ?? assert.fail())
  const exact: Matrix4[] = []
  train.eachLeaf(frontM, progress, origin, (i, leaf) => { exact[i] = leaf.clone() })
  assert.equal(exact.length, leaves.count)
  const middles = exact.map((leaf, i) => {
    // 显卡收到的就是这个矩阵：每个数正好是它的单精度，不多不少
    leaves.getMatrixAt(i, matrix)
    assert.deepEqual(matrix.elements, leaf.elements.map(Math.fround), `第 ${i} 扇`)
    const { x, y, z } = new Vector3(0, 0, 0).applyMatrix4(leaf)
    return measure([x + origin.x, y + origin.y, z + origin.z])
  })
  train.dispose()
  return { middles }
}

test('车门：两扇从中间往两边开，全开时让出整个门洞，关上时合拢；位置随车头里程', () => {
  for (const { stopM } of plans) for (const errorM of [-toleranceM, 0, toleranceM]) {
    const frontM = stopM + errorM
    const shut = place(frontM, 0).middles, half = place(frontM, 0.5).middles, open = place(frontM, 1).middles
    assert.equal(shut.length, 80)
    for (const [i, doorM] of layout.doors.entries()) {
      const pair = (list: typeof shut) => [list[2 * i]?.m ?? NaN, list[2 * i + 1]?.m ?? NaN].map((m) => m - (frontM - doorM))
      const [ahead = NaN, behind = NaN] = pair(shut)
      near(ahead - behind, DOOR.widthM / 2, 0.01, '合拢')
      near(ahead + behind, 0, 0.01, '对着门洞正中')
      const [openAhead = NaN, openBehind = NaN] = pair(open)
      assert.ok(openAhead - DOOR.leafM / 2 > DOOR.widthM / 2 - 0.05 && openBehind + DOOR.leafM / 2 < -DOOR.widthM / 2 + 0.05, `没有让开：${openAhead} ${openBehind}`)
      const [halfAhead = NaN] = pair(half)
      near(halfAhead, (ahead + openAhead) / 2, 1e-6, '跟着开度走')
    }
    for (const { lateral } of open) assert.ok(lateral > -1.6 && lateral < -1.4, `门扇碰站台边 ${lateral}`)
  }
})

test('车门开度：全程线性，每扇走 0.7 m，两扇对称，量到 1e-6 m', () => {
  for (const { stopM } of plans) {
    const at = (progress: number) => place(stopM, progress).middles, shut = at(0)
    const gap = (list: typeof shut, i: number) => {
      const a = list[2 * i] ?? assert.fail(), b = list[2 * i + 1] ?? assert.fail()
      return { apartM: Math.hypot(a.m - b.m, a.lateral - b.lateral, a.height - b.height), middleM: (a.m + b.m) / 2 }
    }
    for (const progress of [0, 0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1]) {
      const now = at(progress)
      for (const i of layout.doors.keys()) {
        near(gap(now, i).apartM, DOOR.widthM / 2 + 2 * DOOR.slideM * progress, 1e-6, `开度 ${progress} 第 ${i + 1} 个门`)
        near(gap(now, i).middleM, gap(shut, i).middleM, 1e-6, '两扇不对称')
      }
    }
  }
})

test('全线行驶：每节车都落在钢轨上，相邻两节接得住，换原点不跳', () => {
  const train = createTrain({ frame, vehicle, material: plainMaterials.parts })
  const bodies = train.objects.filter((object): object is InstancedMesh => object instanceof InstancedMesh && object.name.startsWith('car'))
  const matrix = new Matrix4()
  for (let frontM = 10900; frontM < frame.toM; frontM += 37) {
    const origin = frame.at(frontM)
    train.place(frontM, 0, origin)
    const ends = bodies.flatMap((mesh) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix)
      near(matrix.determinant(), 1, 1e-3, '不能拉伸或翻面')
      const lengthM = (mesh.userData as { lengthM: number }).lengthM
      return [-lengthM / 2, lengthM / 2].map((z) => new Vector3(0, 0, z).applyMatrix4(matrix).add(new Vector3(origin.x, origin.y, origin.z)))
    }))
    assert.equal(ends.length, 8)
    for (const car of layout.cars) {
      if (frontM - car.rearM < frame.fromM) continue
      for (const m of [car.frontM, car.rearM]) {
        const [x, y, z] = frame.at(frontM - m).placeOnTrack(0, 0), at = new Vector3(x, y, z)
        // 弯道上弦比弧短一点
        assert.ok(Math.min(...ends.flat().map((end) => end.distanceTo(at))) < 0.03, `${frontM} 处车端离了轨道`)
      }
    }
  }
  train.dispose()
})
