import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BufferGeometry, InstancedBufferGeometry, MeshBasicMaterial, Vector3 } from 'three'
import { boxGeometry, facingBoxGeometry, hullGeometry } from '../../src/world/city-geometry.ts'
import { createHerd, TINY, type Herd } from '../../src/world/city-sight.ts'

const material = new MeshBasicMaterial(), SUN = { x: -0.5, y: 0.7, z: 0.4 }
const triangles = (geometry: BufferGeometry): number => (geometry.index?.count ?? 0) / 3
/** 一排楼，隔 1 公里一座，都 100 米宽 */
function rowOf(count: number): { at: Float32Array; size: Float32Array } {
  const at = new Float32Array(count * 4), size = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) { at.set([i * 1000, 0, 0, 0], i * 4); size.set([100, 30, 60, 6], i * 4) }
  return { at, size }
}
const countsOf = (herd: Herd): number[] => herd.meshes.map((mesh) => (mesh.visible && mesh.geometry instanceof InstancedBufferGeometry ? mesh.geometry.instanceCount : 0))
/** 那几份缓冲里的楼各在哪里 */
const xsOf = (herd: Herd, layer: number): number[] => {
  const mesh = herd.meshes[layer], at = mesh?.geometry.getAttribute('at')
  return at ? Array.from({ length: countsOf(herd)[layer] ?? 0 }, (_, i) => at.getX(i)) : []
}

test('小得只剩一种颜色的楼换成轮廓，清楚的一座不少，来回拉也一样', () => {
  const herd = createHerd([{ base: facingBoxGeometry(), material, order: 0 }], SUN, [{ base: hullGeometry(), material, order: 0 }]), { at, size } = rowOf(60)
  herd.add(at, size)
  // 从 x = 0 往外拉，再拉回来
  for (const highM of [100, 5000, 20_000, 30_000, 45_000, 90_000, 45_000, 30_000, 20_000, 5000, 100]) {
    const pxPerRad = 1000, eye = { x: 0, y: highM, z: 0 }
    herd.crop(null, null, { eye, pxPerRad })
    const clear = new Set(xsOf(herd, 0)), tiny = new Set(xsOf(herd, 1))
    for (let i = 0; i < 60; i++) {
      const x = i * 1000, px = pxPerRad * 100 / Math.hypot(x, highM - 30)
      if (px > TINY.mostPx) assert.ok(clear.has(x) && !tiny.has(x), `${highM} 米高，${x} 处有 ${px} 像素，该画清楚的`)
      else assert.ok(clear.has(x) || tiny.has(x), `${highM} 米高，${x} 处不见了`)
    }
  }
})

test('换成轮廓那一刻，影子和细处还没显出半级颜色', () => {
  const t = (TINY.mostPx - TINY.fadePx) / (30 - TINY.fadePx), seen = t * t * (3 - 2 * t)
  assert.ok(seen * 0.38 < 0.5 / 255, `影子已经有 ${seen * 0.38}`)
})

test('不给轮廓那一层时，每层都画全部', () => {
  const herd = createHerd([{ base: boxGeometry(), material, order: 0 }], SUN), { at, size } = rowOf(10)
  const lot = herd.add(at, size)
  herd.crop(null)
  assert.deepEqual(countsOf(herd), [10])
  lot.isShown = false
  herd.crop(null)
  assert.deepEqual(countsOf(herd), [0])
  lot.isShown = true
  herd.crop(null)
  herd.drop(lot)
  herd.crop(null)
  assert.deepEqual(countsOf(herd), [0])
})

test('只画看得见的面：原来 14 个三角形，现在 9 个；轮廓 4 个，都朝着镜头', () => {
  assert.deepEqual([triangles(boxGeometry()), triangles(facingBoxGeometry()), triangles(hullGeometry())], [14, 9, 4])
  const hull = hullGeometry(), at = hull.getAttribute('position'), index = hull.index, point = (i: number) => new Vector3().fromBufferAttribute(at, index?.getX(i) ?? 0)
  for (let t = 0; t < 4; t++) {
    const a = point(t * 3), out = point(t * 3 + 1).sub(a).cross(point(t * 3 + 2).sub(a))
    assert.ok(out.dot(new Vector3(0.6, 1, 0.5)) > 0, `第 ${t} 个三角形背着镜头`)
  }
})
