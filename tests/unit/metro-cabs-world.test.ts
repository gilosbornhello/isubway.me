import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Box3, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3, type BufferGeometry, type Object3D } from 'three'
import { loadLine } from '../../src/line/load.ts'
import { shapeOfTrain, lineCabOf, trainsOf } from '../../src/line/metro-cabs.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { cabLabels, createConsole, IDLE_READING, type CabReading, type CabWords, type ConsoleMaterials } from '../../src/world/cab.ts'
import { createLid } from '../../src/world/cab-cover.ts'
import { cabStyleOf } from '../../src/world/cab-styles.ts'
import { createScreenGauge } from '../../src/world/cab-screen.ts'
import { drawFront, type FrontKind, type FrontLook } from '../../src/world/exterior-fronts.ts'
import { createLampHalos } from '../../src/world/exterior-halos.ts'
import { createExteriorTrain } from '../../src/world/exterior-train.ts'
import type { CityUniforms } from '../../src/world/city-material.ts'
import { createTrackFrame } from '../../src/world/frame.ts'
import { needleAngle } from '../../src/world/gauges.ts'
import { finish, layoutLabels } from '../../src/world/materials.ts'
import { layoutTrain } from '../../src/world/station.ts'

// 各线不同的驾驶室、速度表和车头：大小对、放得下、不多画。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const frame = createTrackFrame(await loadLine(JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/line.json', import.meta.url), 'utf8'))))
const words: CabWords = {
  keys: { traction: '牵引 W', neutral: '惰行 X', brake: '制动 S', openLeft: '开门 Q', close: '关门 R', openRight: '开门 E', requestOverride: '辅助进站 G', creep: '慢速对位 F', releaseEmergency: '暂停 P', emergency: '紧急制动 空格' },
  sideKeys: { openLeft: '左门 Q', openRight: '右门 E' }, lamps: { overspeed: '该刹车', aligned: '停准', locked: '门关好', braking: '制动' }, detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
  unit: 'km/h', limit: '上限', ahead: '离站', aheadLimit: '最快', plate: '示意驾驶台', virtualPlate: '虚拟台 手动体验', screen: { targetSpeed: '目标速度', targetDistance: '目标距离', auto: '自动运行' },
}
const glyphs = layoutLabels(cabLabels(words)), plain = new MeshBasicMaterial()
const materials: ConsoleMaterials = { plastic: plain, metal: plain, rubber: plain, dark: plain, text: plain, lens: plain, key: () => ({ material: plain, setGlow: () => undefined, dispose: () => undefined }) }
const find = (root: Object3D, name: string): Object3D => root.getObjectByName(name) ?? assert.fail(name)
const meshes = (root: Object3D): Mesh<BufferGeometry>[] => { const all: Mesh<BufferGeometry>[] = []; root.traverse((item) => { if (item instanceof Mesh) all.push(item as Mesh<BufferGeometry>) }); return all }
const digits = (root: Object3D, from: number, count: number): string => {
  const { uv } = (find(root, 'readout') as Mesh<BufferGeometry>).geometry.attributes
  return Array.from({ length: count }, (_, i) => [...glyphs.cells].find(([, { u0, v0 }]) => Math.abs(u0 - (uv?.getX((from + i) * 4) ?? NaN)) < 1e-6 && Math.abs(v0 - (uv?.getY((from + i) * 4) ?? NaN)) < 1e-6)?.[0] ?? '').map((id) => (id.startsWith('digit-') ? id.slice(6) : '')).join('')
}

test('屏幕表：车速、目标速度、目标距离都写出来，距离条越近越短，没有目标时收起', () => {
  const gauge = createScreenGauge(materials, glyphs), set = (reading: Partial<CabReading> & { readonly topKmh?: number }) => gauge.update({ speedKmh: 62.4, limitKmh: 80, ...reading } as CabReading)
  const barAt = (aheadM: number): number => { set({ aim: { kmh: 60, target: { kmh: 0, aheadM } } }); return find(gauge.object, 'target-bar').scale.y }
  const heights = [900, 500, 200, 50, 5].map(barAt)
  assert.ok(heights.every((height, i) => i === 0 || height < (heights[i - 1] ?? 0)), heights.join())
  set({ aim: { kmh: 55, target: { kmh: 0, aheadM: 318.4 } } })
  assert.deepEqual([digits(gauge.object, 0, 3), digits(gauge.object, 3, 3), digits(gauge.object, 6, 4)], ['62', '0', '318'])
  assert.ok(Math.abs(find(gauge.object, 'needle-speed').rotation.z + needleAngle(62.4)) < 1e-9 && Math.abs(find(gauge.object, 'needle-target').rotation.z + needleAngle(55)) < 1e-9)
  set({ aim: { kmh: 77, target: null } })
  assert.deepEqual([find(gauge.object, 'target-bar').visible, digits(gauge.object, 3, 7)], [false, ''])
  set({ limitKmh: 40, topKmh: 120 })
  assert.ok(Math.abs(find(gauge.object, 'needle-limit').rotation.z + needleAngle(40, 140)) < 1e-9, '量程跟着车，不跟着限速')
})

test('屏幕装得进原来放表的地方，网格数不比双针表多', () => {
  const dial = createConsole(materials, glyphs), screen = createConsole(materials, glyphs, createScreenGauge), box = new Box3()
  for (const name of ['bezel', 'face']) box.union(new Box3().setFromObject(find(screen.object, name), true))
  assert.ok(box.min.x > -0.184 && box.max.x < 0.165 && box.min.y > -0.15 && box.max.y < 0.146, JSON.stringify(box))
  assert.ok(meshes(screen.object).length <= meshes(dial.object).length, `${meshes(screen.object).length} > ${meshes(dial.object).length}`)
})

test('盖板盖得住整张台面和手柄；接手后收开，暂停时停在半路，重开当场到位', () => {
  const console = createConsole(materials, glyphs), panel = new Group()
  for (const handle of [-1000, 0, 1000]) {
    console.update({ ...IDLE_READING, handle })
    console.object.updateMatrixWorld(true)
    const grip = new Box3().setFromObject(find(console.object, 'grip'), true), lid = createLid(panel, materials, glyphs), own = new Box3().setFromObject(find(panel, 'lid'), true)
    assert.ok(own.max.z > grip.max.z && own.min.x < -0.64 && own.max.x > 0.64 && own.max.y > 0.12 && own.min.y < -0.145, `${handle} ${own.max.z} ${grip.max.z}`)
    lid.dispose()
    panel.clear()
  }
  const lid = createLid(panel, materials, glyphs), at = (isAuto: boolean, timeS: number) => lid.update({ isAuto, timeS, speedKmh: 0 })
  assert.deepEqual([at(true, 10), at(true, 11), at(false, 11.35) > 0.4, at(false, 11.35) < 0.6, at(false, 11.8)], [0, 0, true, true, 1])
  assert.equal(find(panel, 'lid').visible, false)
  assert.equal(at(true, 2), 0, '时刻倒回去')
})

test('五种驾驶室：窄车的墙更近，观景车头的窗最低，双针宽车就是原来那一间', () => {
  assert.equal(cabStyleOf('dial', false), undefined)
  const wide = cabStyleOf('lid', false), narrow = cabStyleOf('screen', true)?.room, open = cabStyleOf('open', false)?.room, view = cabStyleOf('view', false)?.room
  assert.ok(wide && !wide.room && narrow && open && view)
  assert.ok(Math.abs((narrow.rightM - narrow.leftM) - (open.rightM - open.leftM) + 0.4) < 1e-9)
  assert.ok(view.windshield.bottom < -0.9 && view.windshield.bottom < open.windshield.bottom && open.backM > 5)
})

test('六种车头：都不超出让给前脸的地方，块数不多，伸出的长短分得开', () => {
  const plainFace = finish(0, 1), look = Object.fromEntries(['body', 'teal', 'under', 'roof', 'screen', 'mask', 'lamp'].map((key) => [key, plainFace])) as unknown as FrontLook
  const outOf = (kind: FrontKind): number => {
    let count = 0, most = 0
    drawFront((corners) => {
      count++
      for (const [x, y, z] of corners) { assert.ok(Number.isFinite(x + y + z) && Math.abs(x) <= 1.51 && y >= 0.4 && y <= 3.81 && z <= 1e-9, `${kind} ${x} ${y} ${z}`); most = Math.max(most, -z) }
    }, kind, { halfM: 1.5, topM: 3.8, mark: '18' }, look)
    assert.ok(count < 60, `${kind} ${count}`)
    return most
  }
  const outs = (['view', 'blunt', 'upright', 'glass', 'slant', 'fast'] as const).map(outOf)
  assert.ok(outs.every((out, i) => out < 1.38 && (i === 0 || out > (outs[i - 1] ?? 0))), outs.join())
})

test('44 条交路的每种车都排得开：全长不变，两列连着开时中间多两个车头、门不落在车钩上', () => {
  for (const route of network.routes.filter(({ id }) => { try { return trainsOf(id).length > 0 } catch { return false } })) for (const train of trainsOf(route.id)) {
    const shape = shapeOfTrain(train, route.line), { cars, doors, bodyFrontM, bodyRearM } = layoutTrain(shape), { fleet, units } = train
    assert.equal(shape.front, lineCabOf(route.line).front.value)
    assert.deepEqual([cars.filter(({ cab }) => cab === 'front').length, cars.filter(({ cab }) => cab === 'rear').length, doors.length], [units, units, fleet.cars * fleet.doorsPerCar], fleet.id)
    assert.ok(Math.abs(bodyRearM + bodyFrontM - fleet.lengthM) < 1e-6 && Math.abs((cars.at(-1)?.rearM ?? 0) - bodyRearM) < 1e-6, fleet.id)
    assert.ok(doors.every((m) => cars.some(({ frontM, rearM }) => m - 0.7 > frontM && m + 0.7 < rearM)), fleet.id)
  }
  const pair = trainsOf('16-longyang-road-to-dishui-lake')[1] ?? assert.fail(), { cars } = layoutTrain(shapeOfTrain(pair, '16'))
  assert.ok(Math.abs((cars[3]?.frontM ?? 0) - (cars[2]?.rearM ?? 0) - 2.82) < 1e-6)
})

test('车灯光斑：六类车头和三站那种，宽车、窄车、重联，头灯和尾灯的光斑中心都落在画出来的灯上', () => {
  const material = new MeshBasicMaterial(), uniforms = {} as CityUniforms, origin = frame.at(12_600)
  const pair = shapeOfTrain(trainsOf('16-longyang-road-to-dishui-lake')[1] ?? assert.fail(), '16'), narrow = shapeOfTrain(trainsOf('6-gangcheng-road-to-oriental-sports-center')[0] ?? assert.fail(), '6')
  assert.ok(pair.units === 2 && narrow.widthM < 3)
  for (const base of [pair, narrow]) for (const front of ['upright', 'slant', 'blunt', 'glass', 'fast', 'view', undefined] as const) {
    const { front: _, ...plainShape } = base, shape = front ? { ...plainShape, front } : plainShape
    const train = createExteriorTrain(frame, shape, material), halos = createLampHalos(uniforms, shape)
    train.place(12_700, 0, origin)
    halos.place(train.cars())
    // 画出来的每一块四边形的中心，放到世界里
    const middles = train.objects.flatMap((object) => {
      if (!(object instanceof InstancedMesh)) return []
      const { position } = (object as InstancedMesh<BufferGeometry>).geometry.attributes, matrix = new Matrix4(), quads: Vector3[] = []
      for (let i = 0; i + 3 < (position?.count ?? 0); i += 4) quads.push([0, 1, 2, 3].reduce((sum, k) => sum.add(new Vector3(position?.getX(i + k), position?.getY(i + k), position?.getZ(i + k))), new Vector3()).divideScalar(4))
      return Array.from({ length: object.count }, (_, index) => { object.getMatrixAt(index, matrix); return quads.map((quad) => quad.clone().applyMatrix4(matrix)) }).flat()
    })
    const at = (halos.mesh.geometry as BufferGeometry).attributes.position
    for (let i = 0; i < 4; i++) {
      const spot = new Vector3(at?.getX(i * 4), at?.getY(i * 4), at?.getZ(i * 4)), nearest = Math.min(...middles.map((middle) => middle.distanceTo(spot)))
      assert.ok(nearest < 0.002, `${front ?? '三站'} 宽 ${shape.widthM} 第 ${i} 盏差 ${nearest}`)
    }
    train.dispose()
    halos.dispose()
  }
})
