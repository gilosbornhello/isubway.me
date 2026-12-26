import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { Texture, Vector4 } from 'three'
import type { GroundStyle } from '../../src/line/ground-style.ts'
import { groundProblems } from '../../src/line/ground-style-check.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { groundMaterial, parcelMaterial, plotMaterial } from '../../src/world/green-ground.ts'
import { laid, layGround } from '../../src/world/ground-style.ts'

// 空地的铺法按城市给：写了的换，没写的一个字不变。

const OWN: GroundStyle = {
  works: { lay: 'tar', color: '#8c8d8c' }, homes: { lay: 'slab', color: '#b2b0a8', tileM: [1.52, 1.52] },
  plaza: { lay: 'paver', color: '#a9a59c', tileM: [0.6, 0.3], band: { color: '#77736c', everyM: 6 } }, edge: { lay: 'slab', color: '#b2b0a8', tileM: [1.52, 1.52] }, openPaved: 0.7,
}
const shaders = (): string => { const uniforms = createCityUniforms(); return [parcelMaterial(uniforms), plotMaterial(uniforms), groundMaterial(uniforms, new Texture(), new Vector4(0, 0, 1, 1))].map((own) => own.fragmentShader).join() }
afterEach(() => { layGround(null) })

test('没写的照旧，换了再换回来一个字不差', () => {
  const before = shaders()
  assert.ok(!/undefined|NaN/.test(before))
  layGround(OWN)
  const own = shaders()
  assert.notEqual(own, before)
  assert.ok(!/undefined|NaN/.test(own))
  assert.equal(laid('school', '旧的', 'p'), '旧的')
  layGround(null)
  assert.equal(shaders(), before)
})
test('颜色照资料：浇的和沥青的除掉自带的底色', () => {
  layGround(OWN)
  assert.equal(laid('homes', '', 'p'), '(slabs(p, 1.520, foot) * vec3(0.963,0.959,0.948))')
  assert.equal(laid('works', '', 'p'), '(tar(p, foot) * vec3(0.938,0.937,0.938))')
  assert.match(laid('plaza', '', 'p'), /^mix\(paver\(p, vec2\(0\.600, 0\.300\), vec3\(0\.663,0\.647,0\.612\), foot\)/)
})
test('写坏了查得出来', () => {
  const full = { ...OWN, level: 'inferred', source: 'own', note: '推定' }
  assert.deepEqual(groundProblems(full, { own: {} }), [])
  assert.equal(groundProblems(OWN, { own: {} }).length, 1)
  assert.equal(groundProblems({ ...full, openPaved: 2, homes: { lay: '石头', color: '#b2b0a8' }, 院子: 1 }, { own: {} }).length, 3)
})
