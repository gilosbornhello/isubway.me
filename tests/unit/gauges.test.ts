import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Mesh, MeshBasicMaterial, Vector3, type BufferGeometry, type Object3D } from 'three'
import { CODES_KMH, createSpeedGauge, GAUGE, needleAngle, SCALE_KMH, type GaugeMaterials } from '../../src/world/gauges.ts'
import { ATLAS_PX, DIGIT_LABELS, layoutLabels, type Glyph } from '../../src/world/materials.ts'

// T11 双针表：几何在 Node 里直接量，不需要画布。角度从真实顶点量，不复算公式。

const plain = new MeshBasicMaterial()
const materials: GaugeMaterials = { metal: plain, dark: plain, text: plain, lens: plain }
const glyphs = layoutLabels([...DIGIT_LABELS, { id: 'unit', text: 'km/h', widthM: 0.03, heightM: 0.01 }, { id: 'limit', text: '限速', widthM: 0.03, heightM: 0.014 }])
const open = () => createSpeedGauge(materials, glyphs)
const DEG = 180 / Math.PI

const meshOf = (root: Object3D, name: string): Mesh<BufferGeometry> => {
  const found = root.getObjectByName(name)
  assert.ok(found instanceof Mesh, `没有 ${name}`)
  return found as Mesh<BufferGeometry>
}
/** 一个网格的全部顶点，换到表盘坐标 */
function pointsOf(root: Object3D, name: string): Vector3[] {
  const mesh = meshOf(root, name), { position } = mesh.geometry.attributes
  assert.ok(position)
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert().multiply(mesh.matrixWorld)
  return Array.from({ length: position.count }, (_, i) => new Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(toRoot))
}
const radius = ({ x, y }: Vector3) => Math.hypot(x, y)
/** 从正上方起顺时针，度 */
const angle = ({ x, y }: Vector3) => Math.atan2(x, y) * DEG
/** 离表心最远的一圈顶点的中点就是针尖。同一个角在几个三角形里各有一份，先去重，否则会偏向一边 */
function tipOf(root: Object3D, name: string): Vector3 {
  const points = pointsOf(root, name), far = Math.max(...points.map(radius))
  const tip = [...new Map(points.filter((point) => radius(point) > far - 1e-4).map((point) => [point.toArray().map((x) => x.toFixed(6)).join(), point])).values()]
  return tip.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(tip.length)
}
/** 刻度是印刷层最前面的几个色块，每块四个顶点 */
function tickAngles(root: Object3D): number[] {
  const points = pointsOf(root, 'print')
  return SCALE_KMH.map((_, i) => angle(points.slice(i * 4, i * 4 + 4).reduce((sum, point) => sum.add(point), new Vector3())))
}
const off = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180)

test('两针都指在对应刻度上：0、45、65、80 和每一档速度码，误差不超过 0.5°', () => {
  const { object, update } = open(), ticks = tickAngles(object), at = (kmh: number) => ticks[SCALE_KMH.indexOf(kmh)] ?? NaN
  assert.deepEqual(CODES_KMH, [0, 20, 30, 45, 55, 65, 80])
  for (const kmh of [0, 45, 65, 80, 90]) {
    update({ speedKmh: kmh, limitKmh: 0 })
    assert.ok(off(angle(tipOf(object, 'needle-speed')), at(kmh)) <= 0.5, `黄针 ${kmh}`)
  }
  for (const code of CODES_KMH) {
    update({ speedKmh: 0, limitKmh: code })
    assert.ok(off(angle(tipOf(object, 'needle-limit')), at(code)) <= 0.5, `红针 ${code}`)
  }
})

test('刻度 0 至 90 每 5 一格，均匀，0 在左下、90 在右下', () => {
  const ticks = tickAngles(open().object)
  assert.equal(ticks.length, 19)
  ticks.slice(1).forEach((next, i) => assert.ok(Math.abs(next - (ticks[i] ?? NaN) - 240 / 18) < 0.01, `第 ${i} 格`))
  assert.ok(off(ticks[0] ?? NaN, -120) < 0.01 && off(ticks[18] ?? NaN, 120) < 0.01)
})

test('指针直接到位，不缓动；没有速度码时红针回 0；超出刻度停在尽头；不是数就报错', () => {
  const { object, update } = open()
  update({ speedKmh: 0, limitKmh: 80 })
  update({ speedKmh: 80, limitKmh: 0 })
  assert.ok(off(angle(tipOf(object, 'needle-speed')), needleAngle(80) * DEG) < 0.01, '一次就到')
  assert.ok(off(angle(tipOf(object, 'needle-limit')), -120) < 0.01)
  update({ speedKmh: 200, limitKmh: 80 })
  assert.ok(off(angle(tipOf(object, 'needle-speed')), 120) < 0.01)
  assert.throws(() => update({ speedKmh: NaN, limitKmh: 80 }), RangeError)
})

test('红针在外、黄针在内，是两个网格；同一速度时谁也不挡谁', () => {
  const { object, update } = open()
  for (const kmh of [0, 45, 65, 80]) {
    update({ speedKmh: kmh, limitKmh: kmh })
    const limit = pointsOf(object, 'needle-limit').map(radius), speed = pointsOf(object, 'needle-speed').map(radius)
    assert.ok(Math.min(...limit) > Math.max(...speed) + 0.001, `${kmh}：红 ${Math.min(...limit)}，黄 ${Math.max(...speed)}`)
  }
  assert.notEqual(meshOf(object, 'needle-limit').geometry, meshOf(object, 'needle-speed').geometry)
})

test('表圈有厚度和倒角，指针有厚度，镜片盖在针上、不高过表圈', () => {
  const { object } = open(), box = (name: string) => new Box3().setFromPoints(pointsOf(object, name))
  const bezel = box('bezel'), lens = box('lens'), needles = [box('needle-limit'), box('needle-speed')]
  assert.ok(bezel.max.z - bezel.min.z > 0.015, '表圈是平的')
  // 倒角：从外沿到内沿至少经过五种高度
  const levels = new Set(pointsOf(object, 'bezel').map(({ z }) => z.toFixed(4)))
  assert.ok(levels.size >= 5, [...levels].join())
  for (const { min, max } of needles) assert.ok(max.z - min.z >= 0.0008 && min.z > 0 && max.z < lens.min.z)
  assert.ok(lens.max.z < bezel.max.z)
  // 针离盘面越远，斜着看偏得越多
  assert.ok(Math.max(...needles.map(({ max }) => max.z)) < 0.004)
  assert.ok(bezel.max.x <= GAUGE.outerM + 1e-6 && lens.max.x > GAUGE.faceM * 0.9)
})

test('表圈、轴帽、指针和盘面都朝着司机，不会只看到背面', () => {
  const { object } = open()
  for (const name of ['bezel', 'hub', 'face', 'lens', 'print', 'needle-limit', 'needle-speed']) {
    const points = pointsOf(object, name), { index } = meshOf(object, name).geometry
    const corners = index ? Array.from(index.array) : points.map((_, i) => i), top = Math.max(...points.map(({ z }) => z))
    let towards = 0
    for (let i = 0; i < corners.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => points[corners[i + k] ?? -1])
      assert.ok(a && b && c)
      // 只看最高的一圈：那里一定对着司机
      if (Math.max(a.z, b.z, c.z) > top - 1e-6) towards += b.clone().sub(a).cross(c.clone().sub(a)).z
    }
    assert.ok(towards > 0, `${name} 面朝里`)
  }
})

/** 读数层的字从贴图坐标认回来 */
function readout(root: Object3D): string {
  const { uv } = meshOf(root, 'readout').geometry.attributes
  assert.ok(uv)
  const cells: [string, Glyph][] = [...glyphs.cells].filter(([id]) => id.startsWith('digit-'))
  return Array.from({ length: uv.count / 4 }, (_, i) => {
    const hit = cells.find(([, { u0, v0 }]) => Math.abs(u0 - uv.getX(i * 4)) < 1e-6 && Math.abs(v0 - uv.getY(i * 4)) < 1e-6)
    return hit?.[0].slice(6) ?? ' '
  }).join('')
}

test('盘面下方的数字：左两位是车速，右两位是限速，与指针同一次更新', () => {
  const { object, update } = open()
  for (const [speedKmh, limitKmh, words] of [[0, 0, ' 0 0'], [44.6, 65, '4565'], [80, 80, '8080'], [7.2, 20, ' 720']] as const) {
    update({ speedKmh, limitKmh })
    assert.equal(readout(object), words)
  }
})

test('文字图集：不超过 1024，格子不相叠、不出边，字多了报错而不是盖住', () => {
  assert.ok(ATLAS_PX <= 1024)
  const cells = [...glyphs.cells.values()]
  for (const { u0, u1, v0, v1 } of cells) assert.ok(u0 >= 0 && v0 >= 0 && u1 <= 1 && v1 <= 1 && u1 > u0 && v1 > v0)
  cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => assert.ok(a.u1 <= b.u0 || b.u1 <= a.u0 || a.v1 <= b.v0 || b.v1 <= a.v0)))
  assert.throws(() => layoutLabels(Array.from({ length: 200 }, (_, i) => ({ id: `${i}`, text: '字', widthM: 0.1, heightM: 0.05 }))), RangeError)
  assert.throws(() => glyphs.of('没有这个'), /没有这个/)
})

test('释放时把自己的几何体都放掉', () => {
  const gauge = open(), freed = new Set<BufferGeometry>(), all = new Set<BufferGeometry>()
  gauge.object.traverse((item) => {
    if (!(item instanceof Mesh)) return
    const { geometry } = item as Mesh<BufferGeometry>
    all.add(geometry)
    geometry.addEventListener('dispose', () => freed.add(geometry))
  })
  gauge.dispose()
  assert.ok(all.size >= 7)
  assert.equal(freed.size, all.size)
})
