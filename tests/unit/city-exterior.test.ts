import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3, type Object3D } from 'three'
import { loadLine, loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createDrivePath, createExterior, createRoutePath, slotAlong, slotOf, type ExteriorPath } from '../../src/world/exterior.ts'
import { createTrackFrame } from '../../src/world/frame.ts'
import { createTrain, hallsOf } from '../../src/world/station.ts'
import { readRise } from '../../tools/city-rise.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
// 数据包已由 data:check 校验
const network = read('shanghai/network.json') as ShanghaiNetwork
const line = await loadLine(read('lines/cn-shanghai-1/line.json')), vehicle = toVehicleData(await loadVehicle(read('vehicles/sh-01a06.json')))
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), frame = createTrackFrame(line)
const drive = createDrivePath(line, network, routes)
/** 一条交路上，从哪里起连着 lengthM 都是这种结构 */
function stretch(kind: string, lengthM: number): { readonly path: ExteriorPath; readonly m: number } {
  for (const { id } of network.routes) {
    const span = routes.route(id).structures.find((s) => s.structure === kind && s.toM - s.fromM > lengthM)
    if (span) return { path: createRoutePath(routes.route(id), heights.along(id)), m: (span.fromM + span.toM) / 2 }
  }
  return assert.fail(`没有够长的 ${kind}`)
}
const exteriorOf = (path: ExteriorPath) => createExterior({ path, vehicle, uniforms: createCityUniforms() })
/** 地面附属物的全部顶点，相对路面的高度 */
function heightsOf(mesh: Mesh, path: ExteriorPath, originY: number): number[] {
  const at = mesh.geometry.getAttribute('position'), { count } = mesh.geometry.drawRange, index = mesh.geometry.index
  return Array.from({ length: count }, (_, i) => at.getY(index?.getX(i) ?? 0) + originY - path.groundY)
}

test('驾驶段的线形和驾驶室里完全相同；两头接上全网线形，间距和朝向都不跳', () => {
  for (let m = frame.fromM; m <= frame.toM; m += 97) {
    const a = drive.frame.at(m), b = frame.at(m)
    assert.deepEqual([a.x, a.y, a.z, a.heading, a.cant], [b.x, b.y, b.z, b.heading, b.cant])
  }
  for (const end of [frame.fromM, frame.toM]) for (let m = end - 400; m < end + 400; m += 10) {
    const a = drive.frame.at(m), b = drive.frame.at(m + 10)
    assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) - 10) < 1.2, `${m} 处 10 m 走了 ${Math.hypot(b.x - a.x, b.z - a.z)}`)
    assert.ok(Math.abs(b.heading - a.heading) < 0.08, `${m} 处突然转向`)
  }
})

test('八节车一节接一节，沿着轨道弯，车头正对里程', () => {
  const exterior = exteriorOf(drive), headM = 12_700, origin = drive.frame.at(12_600)
  exterior.update({ frontM: headM, doorProgress: 0, origin, grown: 1, lidM: 1 })
  const cars = exterior.cars()
  assert.equal(cars.length, 8)
  cars.forEach(({ matrix, lengthM }, i) => {
    const front = new Vector3(0, 0, -lengthM / 2).applyMatrix4(matrix), next = cars[i + 1]
    if (next) assert.ok(front.clone().set(0, 0, lengthM / 2).applyMatrix4(matrix).distanceTo(new Vector3(0, 0, -next.lengthM / 2).applyMatrix4(next.matrix)) < 0.02, `第 ${i + 1} 节和后一节脱开`)
    if (i > 0) return
    const at = drive.frame.at(headM - (vehicle.lengthM - 185.6) / 2)
    assert.ok(front.distanceTo(new Vector3(at.x - origin.x, at.y - origin.y, at.z - origin.z)) < 0.05)
  })
  const turned = new Vector3(0, 0, -1).transformDirection(cars[0]?.matrix ?? new Matrix4()).angleTo(new Vector3(0, 0, -1).transformDirection(cars[7]?.matrix ?? new Matrix4()))
  assert.ok(turned > 0.05, '弯道上整列车还是直的')
  exterior.dispose()
})

test('车外和站台边是同一列车：深灰车身、青绿细线、亮的前灯；车窗和车底更深，分得开', () => {
  const exterior = exteriorOf(drive), tones = new Set<number>(), exteriorHues = new Set<string>(), stationHues = new Set<string>()
  const collect = (object: Object3D, hues: Set<string>) => {
    if (!(object instanceof InstancedMesh)) return
    const colors = object.geometry.getAttribute('color')
    for (let i = 0; i < object.geometry.drawRange.count && i < colors.count; i++) {
      hues.add(new Color(colors.getX(i), colors.getY(i), colors.getZ(i)).getHexString())
      if (hues === exteriorHues) tones.add(Math.round((colors.getX(i) * 0.3 + colors.getY(i) * 0.6 + colors.getZ(i) * 0.1) ** (1 / 2.2) * 100))
    }
  }
  exterior.group.traverse((object) => collect(object, exteriorHues))
  const train = createTrain({ frame, vehicle, material: new MeshBasicMaterial() })
  for (const object of train.objects) collect(object, stationHues)
  // docs/01 第 8 节：中性的深灰配一条青绿色细线。站台边那列车有的颜色，车外一个不少、一个不改
  for (const hue of ['434b4f', '525b5f', '33393c', '2f9c8a']) assert.ok(stationHues.has(hue) && exteriorHues.has(hue), `缺 ${hue}`)
  for (const hue of stationHues) assert.ok(exteriorHues.has(hue), `车外把 ${hue} 换掉了`)
  for (const light of ['d0d4d1', 'b7bdbb', '8b9391']) assert.ok(!exteriorHues.has(light), `车身还是浅灰 ${light}`)
  train.dispose()
  assert.ok([...tones].some((t) => t > 78) && [...tones].some((t) => t < 15))
  exterior.dispose()
})

test('剖口盖住整个站厅，区间收窄；高架上不挖', () => {
  for (const { stopM } of hallsOf(line)) {
    const spot = slotAlong(drive, stopM - 60, stopM - 60)[0] ?? assert.fail(), { x, z, heading } = drive.frame.at(stopM - 60)
    const shift = (spot.x - x) * Math.cos(heading) + (spot.z - z) * Math.sin(heading)
    assert.ok(shift - spot.halfM < -15.7 && shift + spot.halfM > 2.9, `站厅露不全：${shift} ± ${spot.halfM}`)
  }
  // 区间上宽下窄：坡脚贴着隧道，从路面沿 45° 看得到轨面，但仍比站厅的口子窄
  const tunnel = slotOf(drive, 12_000), depthM = drive.groundY - drive.frame.at(12_000).y
  assert.ok(tunnel.footRightM > 3.1 && tunnel.footRightM < 6 && tunnel.footLeftM === -tunnel.footRightM, `坡脚 ${tunnel.footRightM}`)
  assert.ok(tunnel.rightM >= depthM - 1 && tunnel.rightM - tunnel.leftM < 28, `开口 ${tunnel.leftM} 至 ${tunnel.rightM}，深 ${depthM}`)
  const { path, m } = stretch('elevated', 1500)
  assert.ok(slotAlong(path, m - 100, m + 100).every(({ halfM }) => halfM === 0))
})

test('地面切口始终在土壁上沿以内，站厅两头变窄的地方也不露底', () => {
  type P = readonly [number, number]
  const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  /** 土壁上沿和 exterior-way.ts 一样每 6 m 一个点、连成折线 */
  const rim = (m: number, side: 1 | -1, inM: number): P => {
    const at = (tick: number): P => { const { leftM, rightM } = slotOf(drive, tick), [x, , z] = drive.frame.at(tick).place(side < 0 ? leftM - 0.6 + inM : rightM + 0.6 - inM, 0); return [x, z] }
    const from = Math.floor(m / 6) * 6
    return lerp(at(from), at(from + 6), (m - from) / 6)
  }
  for (const { fromM, toM } of drive.halls) for (const shiftM of [0, 7, 19]) {
    const range = { fromM: fromM - 120 + shiftM, toM: toM + 80 + shiftM }, edges = slotAlong(drive, range.fromM, range.toM).map(({ x, z, halfM, heading }) => [-1, 1].map((k): P => [x + k * halfM * Math.cos(heading), z + k * halfM * Math.sin(heading)]))
    const isCut = ([x, z]: P): boolean => edges.some(([b0, b1], i) => {
      const [a0, a1] = edges[i - 1] ?? []
      if (!a0 || !a1 || !b0 || !b1) return false
      // 与 city-material.ts 的 slotGap 相同：两块的接缝（第二、四条边）搭 2 cm
      return [[a0, b0], [b0, b1], [b1, a1], [a1, a0]].every(([p = a0, q = a0], k) => ((x - p[0]) * (q[1] - p[1]) - (z - p[1]) * (q[0] - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]) < (k % 2) * 0.02)
    })
    for (let m = range.fromM + 7; m < range.toM - 7; m += 1) for (const side of [-1, 1] as const) {
      assert.ok(!isCut(rim(m, side, 0)), `${m.toFixed(0)} 处切口比土壁宽，露出底下`)
      assert.ok(isCut(rim(m, side, 1.6)), `${m.toFixed(0)} 处切口太窄，盖住了剖面`)
    }
  }
})

test('地下段：列车和隧道都在路面以下；高架段：桥在路面以上，桥墩落地', () => {
  for (const kind of ['underground', 'elevated'] as const) {
    const { path, m } = stretch(kind, 1500), exterior = exteriorOf(path), origin = path.frame.at(m)
    exterior.update({ frontM: m + 90, doorProgress: 0, origin, grown: 1, lidM: 1 })
    const all = heightsOf(exterior.way, path, origin.y), highest = Math.max(...all), lowest = Math.min(...all), railM = origin.y - path.groundY
    if (kind === 'underground') assert.ok(railM + vehicle.heightM < -5 && highest < 0.05, `轨面 ${railM}，最高 ${highest}`)
    else assert.ok(railM > 8 && highest > railM && Math.abs(lowest) < 0.6, `轨面 ${railM}，最低 ${lowest}`)
    exterior.dispose()
  }
})

test('拆下时几何和材质都释放；走动时不新建几何', () => {
  const exterior = exteriorOf(drive), items = new Set<unknown>()
  const collect = () => { const found: Mesh[] = []; exterior.group.traverse((o) => { if (o instanceof Mesh || o instanceof InstancedMesh) found.push(o as Mesh) }); return found }
  exterior.update({ frontM: 11_500, doorProgress: 0, origin: drive.frame.at(11_500), grown: 1, lidM: 1 })
  for (const { geometry } of collect()) { items.add(geometry); geometry.addEventListener('dispose', () => items.delete(geometry)) }
  exterior.update({ frontM: 12_900, doorProgress: 1, origin: drive.frame.at(12_900), grown: 0.5, lidM: 2 })
  assert.ok(collect().every(({ geometry }) => items.has(geometry)))
  exterior.dispose()
  assert.equal(items.size, 0)
})
