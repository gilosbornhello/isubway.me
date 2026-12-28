import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3, type BufferGeometry, type Object3D } from 'three'
import { fleetOf, shapeOf, type TrainShape } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createConsole, cabLabels, IDLE_READING, type CabReading, type CabWords, type ConsoleMaterials } from '../../src/world/cab.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createOutdoors, zoomSceneOf } from '../../src/world/city-view.ts'
import { berthOf, createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { createSpeedGauge, dialMaxKmh, needleAngle, scaleOf } from '../../src/world/gauges.ts'
import { layoutLabels } from '../../src/world/materials.ts'
import { createExteriorTrain } from '../../src/world/exterior-train.ts'
import { doorOf, layoutTrain } from '../../src/world/station.ts'

// 各线的车在三维画面里：几节、多长多宽、几扇门、站台对不对得上；浦江线走导向梁；速度表够得着 120。
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${path}`, import.meta.url), 'utf8')) as T
const data = { network: read<ShanghaiNetwork>('network.json'), city: read<ShanghaiCity>('city.json'), corridor: read<ShanghaiCorridor>('corridor.json') }
const NORTH = '1-xinzhuang-to-fujin-road', FENGXIAN = '5-xinzhuang-to-fengxian-xincheng', MINHANG = '5-xinzhuang-to-minhang-development-zone', PUJIANG = 'pujiang-shendu-highway-to-huizhen-road'
const outdoors = createOutdoors({ data, vehicle: shapeOf(fleetOf(NORTH)) }), { routes } = outdoors
const pathOf = (id: string): ExteriorPath => createRoutePath(routes.route(id), outdoors.heights.along(id), berthOf(shapeOf(fleetOf(id))))

interface Point { readonly aheadM: number; readonly lateral: number; readonly height: number }
const at = new Vector3(), matrix = new Matrix4()
/** 停在这一站，画出来的点都换到「往前、往右、离轨面」 */
function parked(id: string, station: string): { readonly shape: TrainShape; readonly cars: number; readonly leaves: number; readonly train: Point[]; readonly way: Point[] } {
  const path = pathOf(id), shape = shapeOf(fleetOf(id)), { m } = routes.route(id).stop(station), origin = path.frame.at(m), sin = Math.sin(origin.heading), cos = Math.cos(origin.heading)
  const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true })
  const toPoint = ({ x, y, z }: Vector3): Point => ({ aheadM: x * sin - z * cos, lateral: x * cos + z * sin, height: y }), train: Point[] = [], way: Point[] = []
  let leaves = 0
  for (const mesh of exterior.group.children) {
    if (!(mesh instanceof Mesh)) continue
    const { geometry } = mesh as Mesh<BufferGeometry>, position = geometry.getAttribute('position'), count = geometry.drawRange.count / 6 * 4, isTrain = mesh instanceof InstancedMesh
    if (mesh.name === 'doors' && isTrain) leaves = mesh.count
    for (let k = 0; k < (isTrain ? mesh.count : 1); k++) {
      if (isTrain) mesh.getMatrixAt(k, matrix)
      for (let i = 0; i < count; i++) (isTrain ? train : way).push(toPoint(isTrain ? at.fromBufferAttribute(position, i).applyMatrix4(matrix) : at.fromBufferAttribute(position, i)))
    }
  }
  const cars = exterior.cars().length
  exterior.dispose()
  return { shape, cars, leaves, train, way }
}
const span = (values: readonly number[]): readonly [number, number] => values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)] as const, [Infinity, -Infinity] as const)

test('5 号线两支、8 号线、1 号线、浦江线：画出来的节数、长宽、车门就是配的那列车', () => {
  for (const [id, station, cars, lengthM, widthM, doors] of [[FENGXIAN, '5/chunshen-road', 6, 116.74, 2.6, 4], [MINHANG, '5/chunshen-road', 4, 77.86, 2.6, 4], [NORTH, '1/tonghe-xincun', 8, 186.48, 3, 5], [PUJIANG, 'pujiang/puhang-road', 4, 51, 2.85, 2]] as const) {
    const seen = parked(id, station), [rear, front] = span(seen.train.map(({ aheadM }) => aheadM)), [left, right] = span(seen.train.filter(({ aheadM }) => aheadM > -8).map(({ lateral }) => lateral)) // 只量车头，后面几节会随弯道偏开
    assert.deepEqual([seen.cars, seen.leaves], [cars, cars * doors * 2], id)
    // 线路有弯，尾巴会短一点；车头就在停车点
    assert.ok(front <= 0.1 && front > -0.3 && -rear <= lengthM + 0.1 && -rear > lengthM - 3, `${id} 从 ${rear} 到 ${front}`)
    assert.ok(right >= widthM / 2 && right < widthM / 2 + 0.2 && left <= -widthM / 2, `${id} 宽 ${left}..${right}`)
  }
})

test('站台跟着车长走：每扇门都对着站台，站台边离车身一样近，短车不停在长站台上', () => {
  for (const id of [FENGXIAN, MINHANG, NORTH, PUJIANG, '8-shiguang-road-to-shendu-highway', '16-longyang-road-to-dishui-lake']) {
    const shape = shapeOf(fleetOf(id)), { behindM, aheadM, nearM } = berthOf(shape), { doors, bodyRearM } = layoutTrain(shape)
    assert.ok(doors.every((m) => m > 0.7 && m < behindM - 0.7) && bodyRearM < behindM && behindM < shape.lengthM + 8 && aheadM <= 18, id)
    assert.ok(Math.abs(nearM - shape.widthM / 2 - 0.15) < 1e-9)
  }
  const { way, shape } = parked(PUJIANG, 'pujiang/puhang-road'), { behindM, aheadM, nearM } = berthOf(shape), top = way.filter(({ height, lateral }) => Math.abs(height - 1.05) < 0.004 && Math.abs(lateral) > 1.3 && Math.abs(lateral) < 6)
  const [from, to] = span(top.map(({ aheadM: m }) => m)), near = Math.min(...top.map(({ lateral }) => Math.abs(lateral)))
  assert.ok(Math.abs(from + behindM) < 1 && Math.abs(to - aheadM) < 1, `${from}..${to}`)
  assert.ok(Math.abs(near - nearM) < 0.1, `站台边在 ${near}`)
})

test('浦江线走两条混凝土带和中间的导向梁，没有钢轨；钢轮线照旧是两根轨', () => {
  const railsOf = (way: readonly Point[]) => way.filter(({ height, lateral, aheadM }) => Math.abs(height) < 0.002 && Math.abs(Math.abs(lateral) - 0.7525) < 0.04 && Math.abs(aheadM) < 15).length // 再远会随弯道偏开
  const apm = parked(PUJIANG, 'pujiang/puhang-road').way, metro = parked(MINHANG, '5/chunshen-road').way
  assert.equal(railsOf(apm), 0)
  assert.ok(railsOf(metro) >= 8)
  assert.ok(apm.filter(({ height, lateral }) => Math.abs(height) < 0.002 && Math.abs(lateral) > 0.8 && Math.abs(lateral) < 1.45).length > 20, '没有走行面')
  assert.ok(apm.some(({ height, lateral, aheadM }) => height > 0.05 && height < 0.2 && Math.abs(lateral) < 0.2 && aheadM > 5), '没有导向梁')
  for (const id of [PUJIANG, 'pujiang-huizhen-road-to-shendu-highway']) assert.deepEqual([...new Set(routes.route(id).structures.map(({ structure }) => structure))], ['elevated'])
})

test('换线、换方向、换车时旧的近景全部释放，场景里不越堆越多', () => {
  const alive = new Set<object>(), watch = (root: Object3D): void => root.traverse((item) => {
    if (!(item instanceof Mesh)) return
    const { geometry, material } = item as Mesh<BufferGeometry, MeshBasicMaterial>
    for (const thing of [geometry, material]) if (!alive.has(thing)) { alive.add(thing); thing.addEventListener('dispose', () => { alive.delete(thing) }) }
  })
  const near = () => outdoors.scene.children.at(-1) ?? assert.fail(), counts: number[] = [], children: number[] = []
  for (let round = 0; round < 3; round++) for (const id of [FENGXIAN, MINHANG, PUJIANG, NORTH]) {
    outdoors.setPath(pathOf(id), undefined, shapeOf(fleetOf(id)))
    watch(near())
    counts.push(alive.size)
    children.push(outdoors.scene.children.length)
  }
  assert.equal(new Set(children).size, 1)
  assert.deepEqual(counts.slice(8), counts.slice(4, 8))
  assert.deepEqual(counts.slice(4, 8), counts.slice(0, 4))
})

test('跟车镜头对着这列车的中部，短车不会对到车尾后面', () => {
  const eye = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fovDeg: 58 }
  for (const id of [MINHANG, PUJIANG]) {
    const path = pathOf(id), { train, middle } = zoomSceneOf(path, 3000, eye), awayM = Math.hypot(train.x - middle.x, train.z - middle.z)
    assert.ok(Math.abs(awayM - fleetOf(id).lengthM / 2) < 1, `${id} ${awayM}`)
  }
})

// ---- 速度表和台面 ----

const words: CabWords = {
  keys: { traction: '牵引', neutral: '回零', brake: '制动', openLeft: '左门', close: '关门', openRight: '右门', requestOverride: '辅助', creep: '对位', releaseEmergency: '暂停', emergency: '紧急制动' },
  lamps: { overspeed: '该刹车', aligned: '停准', locked: '门关好', braking: '制动' }, detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
  unit: 'km/h', limit: '上限', ahead: '离站', aheadLimit: '最快', plate: '示意驾驶台', virtualPlate: '虚拟台 手动体验',
}
const glyphs = layoutLabels(cabLabels(words)), plain = new MeshBasicMaterial()
const meshOf = (root: Object3D, name: string): Mesh<BufferGeometry> => { const found = root.getObjectByName(name); assert.ok(found instanceof Mesh, name); return found as Mesh<BufferGeometry> }
/** 一组字格现在是哪些字 */
function idsOf(root: Object3D, name: string): string[] {
  const { uv } = meshOf(root, name).geometry.attributes
  assert.ok(uv)
  return Array.from({ length: uv.count / 4 }, (_, i) => [...glyphs.cells].find(([, { u0, v0 }]) => Math.abs(u0 - uv.getX(i * 4)) < 1e-6 && Math.abs(v0 - uv.getY(i * 4)) < 1e-6)?.[0] ?? '')
}
const digits = (ids: readonly string[]) => ids.filter((id) => id.startsWith('digit-')).map((id) => id.slice(6)).join('')

test('速度表按车换刻度：80 的车到 90，100 的到 120，120 的到 140；指针、三位读数都对，换回来不留东西', () => {
  assert.deepEqual([60, 80, 100, 120].map(dialMaxKmh), [90, 90, 120, 140])
  const gauge = createSpeedGauge({ metal: plain, dark: plain, text: plain, lens: plain }, glyphs)
  const disposed = new Set<string>(), print = () => meshOf(gauge.object, 'print').geometry
  gauge.update({ speedKmh: 0, limitKmh: 80 })
  print().addEventListener('dispose', () => disposed.add('旧刻度'))
  for (const [limitKmh, speedKmh] of [[100, 97], [120, 118], [80, 63]] as const) {
    gauge.update({ speedKmh, limitKmh })
    const most = dialMaxKmh(limitKmh), position = print().getAttribute('position'), scale = scaleOf(most), i = scale.indexOf(limitKmh)
    const centre = [0, 1, 2, 3].reduce((sum, k) => sum.add(new Vector3(position.getX(i * 4 + k), position.getY(i * 4 + k), 0)), new Vector3())
    assert.ok(Math.abs(Math.atan2(centre.x, centre.y) + meshOf(gauge.object, 'needle-limit').rotation.z) < 0.01, `红针没有对着 ${limitKmh}`)
    assert.ok(Math.abs(meshOf(gauge.object, 'needle-speed').rotation.z + needleAngle(speedKmh, most)) < 1e-9)
    assert.equal(digits(idsOf(gauge.object, 'readout')), `${speedKmh}${limitKmh}`)
  }
  assert.ok(disposed.has('旧刻度'))
  assert.equal(needleAngle(90), needleAngle(140, 140), '原来的表不变')
})

test('台面小窗能写三位数的「最快」；无人驾驶线的铭牌换成虚拟台', () => {
  const materials: ConsoleMaterials = { plastic: plain, metal: plain, rubber: plain, dark: plain, text: plain, lens: plain, key: () => ({ material: plain, setGlow: () => undefined, dispose: () => undefined }) }
  const console = createConsole(materials, glyphs), set = (changes: Partial<CabReading>) => console.update({ ...IDLE_READING, ...changes })
  set({ limitKmh: 120, next: { aheadM: 960, codeKmh: 120 } })
  assert.equal([...digits(idsOf(console.object, 'next-readout'))].sort().join(''), '001269')
  assert.ok(idsOf(console.object, 'labels').includes('plate') && !idsOf(console.object, 'labels').includes('plate-virtual'))
  set({ limitKmh: 60, next: { aheadM: 188, codeKmh: 55 }, isVirtual: true })
  assert.equal(digits(idsOf(console.object, 'next-readout')), '18855')
  assert.ok(idsOf(console.object, 'labels').includes('plate-virtual'))
})

test('浦江线车门照资料：净宽 1.98 米，同一节两扇相距 4.572 米，对着车体正中；别的车照旧', () => {
  const shape = shapeOf(fleetOf(PUJIANG)), { cars, doors } = layoutTrain(shape), door = doorOf(shape)
  assert.equal(door.widthM, 1.98)
  assert.ok(Math.abs(door.slideM * 2 - door.widthM) < 1e-9 && door.leafM * 2 > door.widthM, '全开让不出整个门洞，或关着有缝')
  cars.forEach(({ frontM, rearM }, i) => {
    const [a = 0, b = 0] = doors.slice(i * 2, i * 2 + 2)
    assert.ok(Math.abs(b - a - 4.572) < 1e-9 && Math.abs(a + b - frontM - rearM) < 1e-9)
    assert.ok(a - door.widthM > frontM && b + door.widthM < rearM, '全开的门扇伸出了车体')
  })
  const seen = parked(PUJIANG, 'pujiang/puhang-road')
  assert.equal(seen.leaves, 16)
  for (const id of [FENGXIAN, MINHANG, NORTH]) assert.equal(doorOf(shapeOf(fleetOf(id))).widthM, 1.4)
})

test('5 号线 4 节的车，车厢之间没有风挡，只剩车钩；6 节的照旧有', () => {
  /** 两节之间那条缝正中，画了几个点 */
  const between = (id: string): number => {
    const shape = shapeOf(fleetOf(id)), path = pathOf(id), train = createExteriorTrain(path.frame, shape, new MeshBasicMaterial(), true, path), middle = train.cars()[1], end = (middle?.lengthM ?? NaN) / 2
    const count = train.objects.filter((item): item is InstancedMesh => item instanceof InstancedMesh && !item.name.startsWith('doors') && item.name !== 'pantographs').reduce((sum, { geometry }) => {
      const position = geometry.getAttribute('position'), used = geometry.drawRange.count / 6 * 4
      for (let i = 0; i < used; i++) if (end - Math.abs(position.getZ(i)) < 0.01 && position.getY(i) > 1.2) sum++
      return sum
    }, 0)
    train.dispose()
    return count
  }
  assert.equal(shapeOf(fleetOf(MINHANG)).isSplit, true)
  assert.equal(shapeOf(fleetOf(FENGXIAN)).isSplit, undefined)
  const split = between(MINHANG), joined = between(FENGXIAN)
  assert.ok(split < joined, `${split} 和 ${joined}`)
})
