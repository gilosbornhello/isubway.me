import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3, type BufferGeometry } from 'three'
import { lineCabOf, shapeOfTrain, trainOf, trainsOf } from '../../src/line/metro-cabs.ts'
import { createOtherTrains } from '../../src/world/exterior-others.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExteriorTrain } from '../../src/world/exterior-train.ts'
import type { TrackFrame } from '../../src/world/frame.ts'
import { gateRows } from '../../src/world/station-gates.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { createTrain, doorOf, layoutTrain } from '../../src/world/station.ts'
import { IN, network, routes } from './metro-platforms.shared.ts'
import { matedPath } from './rail-mate.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'

// 上海能开的 19 条线：资料里每节每侧几个门，车上就画几个，站台门也一个对一个。浦江线走导向梁，画面里没有钢轨。

const drivable = network.routes.filter(({ line }) => line !== 'maglev'), RAIL_M = 0.7525

test('每条线每种编组：车门照资料的个数画，每一排站台门和一列车的门数相同、位置对得上', (t) => {
  const seen = new Set<string>()
  let rows = 0
  for (const { id, line } of drivable) {
    const path = styledPath(id), { stops } = routes.route(id).info
    for (const train of trainsOf(id)) {
      const { fleet } = train, vehicle = shapeOfTrain(train, line), { cars, doors } = layoutTrain(vehicle), material = new MeshBasicMaterial(), drawn = createTrain({ frame: path.frame, vehicle, material })
      seen.add(`${line} ${fleet.id}`)
      assert.equal(cars.length, fleet.cars, fleet.id)
      for (const { frontM, rearM } of cars) assert.equal(doors.filter((m) => m - doorOf(vehicle).widthM / 2 > frontM && m + doorOf(vehicle).widthM / 2 < rearM).length, fleet.doorsPerCar, `${fleet.id} 有一节的门数不对`)
      const leaves = drawn.objects.find((own): own is InstancedMesh => own instanceof InstancedMesh && own.name === 'doors')
      assert.equal(leaves?.count, fleet.cars * fleet.doorsPerCar * 2, `${fleet.id} 门扇`)
      drawn.dispose()
      stops.forEach(({ station, m }, index) => {
        // 长短车都停的站，站台门照其中最长的车；名单锁在 metro-short-trains.test.ts
        const { stand } = lineCabOf(line), due = stand?.stations.includes(station) ? layoutTrain(shapeOfTrain(trainOf(stand.route, null), line)).doors : doors
        for (const { isOwn, centresM } of gateRows(path, hallOf(path, index, m), doors)) {
          rows++
          assert.equal(centresM.length, due.length, `${id} ${station} ${fleet.id}`)
          if (isOwn) for (const at of centresM) assert.ok(due.some((own) => Math.abs(m - own - at) < 1e-6), `${id} ${station} 有一扇站台门对不上车门`)
          if (isOwn) for (const own of doors) assert.ok(centresM.some((at) => Math.abs(m - own - at) < 1e-6), `${id} ${station} ${fleet.id} 有一扇车门没有对着站台门`)
        }
      })
    }
  }
  t.diagnostic(`${new Set([...seen].map((own) => own.split(' ')[0])).size} 条线，${seen.size} 种编组，${rows} 排站台门`)
  assert.deepEqual([new Set([...seen].map((own) => own.split(' ')[0])).size, rows > 2000], [19, true])
})

test('浦江线：站里站外，自己和对向的轨道上都没有钢轨，只有走行带和导向梁；8 号线照样有钢轨', () => {
  /** 车头前后一段里，两股中线旁边的轨头和导向梁各有几个角。每个角都换到它自己那一处的断面上，弯道上也准 */
  const headsOf = (id: string, awayM: number) => {
    const path = matedPath(id), exterior = exteriorAt(path, id), atM = (path.stopsM[1] ?? 0) + awayM, origin = path.frame.at(atM)
    exterior.update({ frontM: atM, origin, doorProgress: 0, ...IN })
    const ways = exterior.group.children.filter((child): child is Mesh<BufferGeometry> => child instanceof Mesh && !(child instanceof InstancedMesh) && child.visible)
    const count = (frame: TrackFrame, startM: number) => {
      let rails = 0, beams = 0
      for (const { geometry } of ways) for (let i = 0, at = geometry.getAttribute('position'); i < geometry.drawRange.count / 6 * 4; i++) {
        let m = startM, own = frame.at(m), alongM = 0
        const x = at.getX(i) + origin.x, z = at.getZ(i) + origin.z
        for (let k = 0; k < 4; k++) { alongM = (x - own.x) * Math.sin(own.heading) - (z - own.z) * Math.cos(own.heading); m += alongM; own = frame.at(m) }
        if (Math.abs(m - startM) > 40 || Math.abs(alongM) > 0.05) continue
        const offM = Math.abs((x - own.x) * Math.cos(own.heading) + (z - own.z) * Math.sin(own.heading)), highM = at.getY(i) + origin.y - own.y
        if (Math.abs(highM) < 0.02 && Math.abs(offM - RAIL_M) < 0.045) rails++
        if (Math.abs(highM - 0.1) < 0.02 && Math.abs(offM - 0.14) < 0.02) beams++
      }
      return [rails > 0, beams > 0]
    }
    const { mate } = path, there = mate ? mate.frame : assert.fail(`${id} 没有对向`), out = { own: count(path.frame, atM), mate: count(there, atM) }
    exterior.dispose()
    return out
  }
  for (const { id } of drivable.filter(({ line }) => line === 'pujiang')) for (const awayM of [0, 200, 400]) assert.deepEqual(headsOf(id, awayM), { own: [false, true], mate: [false, true] }, `${id} ${awayM}`)
  const eight = drivable.find(({ line }) => line === '8')?.id ?? assert.fail()
  assert.deepEqual(headsOf(eight, 400), { own: [true, false], mate: [true, false] })
})

/** 一条直轨道，量出来的差只来自车本身 */
const STRAIGHT: TrackFrame = {
  fromM: -1000, toM: 1000,
  at(m) {
    const place = (lateral: number, height: number): [number, number, number] => [lateral, height, -m]
    return { x: 0, y: 0, z: -m, heading: 0, cant: 0, slope: 0, place, placeOnTrack: place }
  },
}
/** 画出来的每块四边形：横向、高低、前后各从哪里到哪里 */
function boxesOf(geometry: BufferGeometry): readonly { readonly min: Vector3; readonly max: Vector3 }[] {
  const at = geometry.getAttribute('position'), { index, drawRange } = geometry, count = Math.min(drawRange.count, index?.count ?? 0)
  return Array.from({ length: Math.floor(count / 6) }, (_, i) => {
    const own = Array.from({ length: 6 }, (_, j) => new Vector3().fromBufferAttribute(at, index?.getX(i * 6 + j) ?? 0))
    return { min: own.reduce((a, b) => a.clone().min(b)), max: own.reduce((a, b) => a.clone().max(b)) }
  })
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3
const HOLE_OFF_M = 0.01

test('每条线每种车每节车：车身上画的门洞和门扇对得上，差在 1 厘米以内，两侧都量', (t) => {
  const seen = new Set<string>(), lines = new Set<string>()
  let holes = 0, worstM = 0
  for (const { id, line } of drivable) for (const train of trainsOf(id)) {
    const { fleet } = train
    if (seen.has(fleet.id)) continue
    seen.add(fleet.id)
    lines.add(line)
    const vehicle = shapeOfTrain(train, line), door = doorOf(vehicle), halfM = vehicle.widthM / 2, drawn = createExteriorTrain(STRAIGHT, vehicle, new MeshBasicMaterial(), true), meshes = drawn.objects.filter((own): own is InstancedMesh => own instanceof InstancedMesh)
    drawn.place(0, 0, STRAIGHT.at(0), 0)
    // 车长的零头不同就会多出一份形体、多一次绘制：头、中、尾各一份
    assert.equal(meshes.filter(({ name }) => name.startsWith('car-')).length, 3, `${fleet.id} 的车身 ${meshes.map(({ name }) => name).join(' ')}`)
    const matrix = new Matrix4(), found = { left: [] as number[], right: [] as number[] }, leaves = { left: [] as number[], right: [] as number[] }
    for (const mesh of meshes) {
      const here = boxesOf(mesh.geometry), own = { left: [] as number[], right: [] as number[] }
      // 左侧是真的洞：门槛到腰线这一圈外皮断开的地方。右侧是贴上去的一块，看它门槛那一条
      if (mesh.name.startsWith('car-')) {
        const walls = here.filter(({ min, max }) => near(min.x, -halfM) && near(max.x, -halfM) && near(min.y, door.bottomM) && max.y < 2).sort((a, b) => a.min.z - b.min.z)
        walls.slice(1).forEach(({ min }, i) => { const from = walls[i]?.max.z ?? NaN; if (min.z - from > 0.1) { assert.ok(near(min.z - from, door.widthM), `${fleet.id} 门洞宽 ${min.z - from}`); own.left.push((from + min.z) / 2) } })
        assert.equal(own.left.length, fleet.doorsPerCar, `${fleet.id} ${mesh.name} 左侧的门洞`)
      }
      if (!mesh.name) for (const { min, max } of here) if (near(min.x, halfM + 0.02) && near(max.x, halfM + 0.02) && near(min.y, door.bottomM) && near(max.z - min.z, door.widthM)) own.right.push((min.z + max.z) / 2)
      for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, matrix)
        for (const side of ['left', 'right'] as const) for (const z of own[side]) found[side].push(new Vector3(0, 0, z).applyMatrix4(matrix).z)
        if (mesh.name === 'doors') leaves.left.push(new Vector3().applyMatrix4(matrix).z)
        if (mesh.name === 'doors-right') leaves.right.push(new Vector3().applyMatrix4(matrix).z)
      }
    }
    for (const side of ['left', 'right'] as const) {
      const at = found[side].sort((a, b) => a - b), shut = leaves[side].sort((a, b) => a - b)
      assert.equal(at.length, fleet.cars * fleet.doorsPerCar, `${fleet.id} ${side} 门洞个数`)
      assert.equal(shut.length, at.length * 2, `${fleet.id} ${side} 门扇个数`)
      at.forEach((z, i) => {
        const awayM = Math.abs(((shut[i * 2] ?? NaN) + (shut[i * 2 + 1] ?? NaN)) / 2 - z)
        holes++
        worstM = Math.max(worstM, awayM)
        assert.ok(awayM < HOLE_OFF_M, `${fleet.id} ${side} 第 ${Math.floor(i / fleet.doorsPerCar) + 1} 节的门洞和门扇差 ${awayM.toFixed(2)} m`)
      })
    }
    drawn.dispose()
  }
  assert.equal(lines.size, 19)
  t.diagnostic(`${seen.size} 种车，${holes} 个门洞，最多差 ${(worstM * 1000).toFixed(2)} 毫米`)
})

// 站台门照自己开的这种车排，对面的门和它同一套位置，所以路上别的车每扇门在位，就和那边的站台门对齐
test('路上别的车：每节车的门洞和门扇都在自己开的那种车同样的位置，头尾两节也一样；车端不伸出去', (t) => {
  const seen = new Set<string>()
  let checked = 0
  for (const { id, line } of drivable) for (const train of trainsOf(id)) {
    const { fleet } = train
    if (seen.has(fleet.id)) continue
    seen.add(fleet.id)
    const shape = shapeOfTrain(train, line), { leafM, widthM } = doorOf(shape), { cars, doors } = layoutTrain(shape), path = { ...styledPath(id), frame: STRAIGHT, groundY: 0 }, others = createOtherTrains(path, new MeshBasicMaterial(), createCityUniforms())
    others.update({ trains: [{ fleet: fleet.id, shape, way: 'ahead', frontM: 0, speedMs: 0, door: 0, doorSide: null, shown: 1 }], frontM: 0, origin: STRAIGHT.at(0), toM: 500, glare: 0, isDark: false })
    const mesh = others.group.children.find((own): own is InstancedMesh => own instanceof InstancedMesh && own.name === 'other-trains')
    assert.ok(mesh && mesh.count === cars.length, fleet.id)
    const at = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv'), rear = mesh.geometry.getAttribute('chainM'), role = mesh.geometry.getAttribute('car'), { index, drawRange } = mesh.geometry, matrix = new Matrix4()
    const used = [...new Set(Array.from({ length: Math.min(drawRange.count, index?.count ?? 0) }, (_, i) => index?.getX(i) ?? 0))]
    cars.forEach(({ frontM, rearM }, k) => {
      mesh.getMatrixAt(k, matrix)
      const cab = role.getX(k), leaves: number[] = [], body: number[] = [], holes: number[] = []
      for (const i of used) {
        const part = uv.getX(i), p = new Vector3().fromBufferAttribute(at, i)
        // 和着色器里那一步一样：别的那头的前脸收起来，头尾两节的门各自挪到位、车端往里收
        if (part > 0.5 && part < 2.5 && part !== cab) continue
        const wide = Math.abs(p.x) - shape.widthM / 2
        p.z += cab > 1.5 ? rear.getX(i) : cab > 0.5 ? uv.getY(i) : 0
        const { z } = p.applyMatrix4(matrix)
        if (part > 2.5) leaves.push(z)
        else if (part < 0.5) { body.push(z); if (near(wide, 0.014)) holes.push(z) }
      }
      for (const m of doors.filter((own) => own > frontM && own < rearM)) for (const side of [-1, 1]) {
        const awayM = Math.max(Math.min(...leaves.map((z) => Math.abs(z - (m + side * (leafM - 0.012))))), Math.min(...holes.map((z) => Math.abs(z - (m + side * widthM / 2)))))
        checked++
        assert.ok(awayM < HOLE_OFF_M, `${fleet.id} 第 ${k + 1} 节有一扇门差 ${awayM.toFixed(2)} m`)
      }
      // 风挡往前伸 13 厘米，车身两头各缩 12 厘米
      const low = Math.min(...body), high = Math.max(...body)
      assert.ok(low > frontM - 0.14 && low < frontM + 0.13 && high < rearM + 0.01 && high > rearM - 0.23, `${fleet.id} 第 ${k + 1} 节画在 ${low.toFixed(2)}～${high.toFixed(2)}，应在 ${frontM.toFixed(2)}～${rearM.toFixed(2)}`)
    })
    others.dispose()
  }
  assert.ok(checked > 0)
  t.diagnostic(`${seen.size} 种车，${checked} 扇门`)
})
