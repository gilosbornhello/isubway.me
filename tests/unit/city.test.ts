import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Mesh, type BufferGeometry, type InstancedBufferGeometry, type Material } from 'three'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createCity, type City } from '../../src/world/city.ts'

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const data = { network: read<ShanghaiNetwork>('network'), city: read<ShanghaiCity>('city'), corridor: read<ShanghaiCorridor>('corridor') }

const HOME = { x: 0, z: 0 }
const near = { focus: { ...HOME, y: 0 }, eye: { x: -200, y: 260, z: 200 }, distanceM: 400, pxPerRad: 1200 }
const meshesOf = (city: City): Mesh[] => { const out: Mesh[] = []; city.group.traverse((o) => { if (o instanceof Mesh) out.push(o as Mesh) }); return out }
const countOf = (mesh: Mesh) => (mesh.geometry as InstancedBufferGeometry).instanceCount
function finish(city: City): number { let steps = 0; while (!city.build(0)) steps++; return steps }
const built = (() => { const city = createCity(data), steps = finish(city); city.update(near); return { city, steps } })()

test('城市分很多小步搭好，没搭完时不显示，不会一口气占住主线程', () => {
  const city = createCity(data)
  assert.equal(city.build(0), false)
  assert.equal(city.group.visible, false)
  assert.ok(built.steps > 40, `只分了 ${built.steps} 步`)
  assert.equal(built.city.group.visible, true)
  city.dispose() // 搭到一半也能拆
})

test('近看用细楼，走远了才换一批，小范围移动不重排', () => {
  const { city } = built, detail = () => city.detailAt()
  city.update(near)
  const first = detail()
  city.update({ ...near, focus: { x: 120, y: 0, z: 40 } })
  assert.deepEqual(detail(), first)
  city.update({ ...near, focus: { x: 900, y: 0, z: 0 } })
  assert.notDeepEqual(detail(), first)
  city.update(near)
  assert.deepEqual(detail(), first)
})

test('用量：近看和全景都不超过一帧的上限', () => {
  const { city } = built
  for (const view of [near, { focus: { x: 1500, y: 0, z: -1500 }, eye: { x: 0, y: 80_000, z: 45_000 }, distanceM: 92_000, pxPerRad: 1200 }]) {
    city.update(view)
    const shown = meshesOf(city).filter((m) => m.visible)
    const triangles = shown.reduce((sum, m) => sum + (m.geometry.index?.count ?? 0) / 3 * (Number.isFinite(countOf(m)) ? countOf(m) || 1 : 1), 0)
    assert.ok(shown.length < 90, `${shown.length} 次绘制`)
    assert.ok(triangles < 1_300_000, `${Math.round(triangles)} 个三角形`) // 还没算视野外剔除
  }
})

test('剖口最多 32 点，照给的宽度打开；宽度为 0 的地方不挖，合上后全为 0', () => {
  const { city } = built
  city.setSlot(Array.from({ length: 90 }, (_, i) => ({ x: i * 10, z: 0, halfM: i < 45 ? 7 : 0, heading: Math.PI / 2 })), 1)
  const slot = city.slot()
  assert.equal(slot.length, 32)
  assert.ok((slot[0]?.halfM ?? 0) > 5)
  assert.equal(slot.at(-1)?.halfM, 0)
  city.setSlot([], 0)
  assert.ok(city.slot().every(({ halfM }) => halfM === 0))
})

test('拆下时，建过的几何、材质和贴图每样都释放', () => {
  const city = createCity(data)
  finish(city)
  city.update(near)
  const alive = new Set<BufferGeometry | Material>()
  for (const mesh of meshesOf(city)) for (const item of [mesh.geometry, mesh.material as Material]) {
    alive.add(item)
    ;(item as Material).addEventListener('dispose', () => alive.delete(item))
  }
  assert.ok(alive.size > 10)
  city.dispose()
  assert.equal(alive.size, 0)
  city.dispose()
})
