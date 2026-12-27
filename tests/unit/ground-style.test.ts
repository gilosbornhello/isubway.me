import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { Texture, Vector4 } from 'three'
import type { GroundStyle } from '../../src/line/ground-style.ts'
import { groundProblems } from '../../src/line/ground-style-check.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { groundMaterial, parcelMaterial, pavingGeometry, plotMaterial } from '../../src/world/green-ground.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { laid, layGround } from '../../src/world/ground-style.ts'
import type { StreetKind } from '../../src/line/street-scenes.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { waysOfTiles } from '../../src/world/street-net.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { createRealMap, isFarmland } from '../../src/world/greenery.ts'
import { SAMPLE } from './street-net.shared.ts'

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
test('六座城都写了，画法读得进去', () => {
  for (const city of ['newyork', 'tokyo', 'moscow', 'beijing', 'guangzhou', 'shenzhen']) {
    const { ground } = JSON.parse(readFileSync(new URL(`../../data/${city}/street-style.json`, import.meta.url), 'utf8')) as StreetStyle // 格式由 street-style.test.ts 查
    assert.ok(ground?.edge && ground.shops && ground.works, city)
    layGround(ground)
    assert.ok(!/undefined|NaN/.test(shaders()), city)
  }
})
test('硬地只铺城里：每个点带着自己算不算城里', () => {
  const plan = pavingGeometry({ west: 0, north: 0, stepM: 60, many: 2, shares: [0, 1, 0.5, 0], grassy: [99, 99, 99, 99] }).getAttribute('plan')
  assert.deepEqual([0, 1, 2, 3].map((k) => plan.getY(k)), [0, 1, 0.5, 0])
  layGround(OWN)
  assert.match(plotMaterial(createCityUniforms()).fragmentShader, /hard = \(vPlan\.y - 0\.300\)/)
})
test('硬地跟着楼铺：楼稀的空当按楼有多密往下减，不会比城里那一份还多', () => {
  const plan = pavingGeometry({ west: 0, north: 0, stepM: 60, many: 2, shares: [1, 1, 0.5, 0], dense: [1, 0, 1, 1], grassy: [99, 99, 99, 99] }).getAttribute('plan')
  assert.deepEqual([0, 1, 2, 3].map((k) => plan.getY(k)), [1, 0, 0.5, 0])
})
test('两条对向的路当中是停车场：不垫高、不种草；别的路照旧', () => {
  dressCity(JSON.parse(readFileSync(new URL('../../data/newyork/street-style.json', import.meta.url), 'utf8')) as StreetStyle) // 只有上海以外的城这样画
  const kind = { id: 'avenue' } as StreetKind // 只借它的名字，宽窄照资料
  const lot = { id: 1, kind: 'parking' as const, ring: [{ x: 40, z: 578 }, { x: 600, z: 578 }, { x: 600, z: 590 }, { x: 40, z: 590 }] }, gaps = (areas: typeof SAMPLE.areas) => new Map(waysOfTiles([{ ...SAMPLE, areas }], () => kind).map(({ id, gapL }) => [id, gapL])), before = gaps([]), after = gaps([lot])
  for (const [id, gapL] of after) assert.equal(gapL, id === 15 || id === 16 ? 0 : before.get(id), String(id))
  assert.ok((before.get(15) ?? 0) > 0.3 && (before.get(16) ?? 0) > 0.3)
  dressCity(null)
})

test('有成片真农田的格子才画田：建成的比田多不算，一小块不算', () => {
  const square = (kind: string, m2: number) => { const m = Math.sqrt(m2); return { kind, ring: [{ x: 0, z: 0 }, { x: m, z: 0 }, { x: m, z: m }, { x: 0, z: m }] } }
  const tile = (areas: ReturnType<typeof square>[]) => ({ areas, buildings: [], box: [0, 0, 1000, 1000] }) as unknown as StreetTile // 只看这几样
  assert.ok(isFarmland(tile([square('farmland', 300_000), square('residential', 100_000)])))
  assert.ok(!isFarmland(tile([square('farmland', 200_000), square('residential', 300_000)])))
  assert.ok(!isFarmland(tile([square('farmland', 50_000)])))
  const { texture, farm } = createRealMap(), at = (i: number, j: number) => (texture.image.data as Uint8Array)[((j + 128) * 256 + i + 128) * 2 + 1]
  farm([tile([square('farmland', 300_000)]), { ...tile([]), box: [1000, 0, 2000, 1000] }])
  // 读过的照自己的，没资料的跟着挨着的走
  assert.deepEqual([at(0, 0), at(1, 0), at(-1, 0), at(3, 0)], [255, 0, 255, 0])
})

test('没有登记用地的空地不混斑块：底下一种草地，铺装只有整片的', () => {
  layGround(OWN)
  const uniforms = createCityUniforms(), base = groundMaterial(uniforms, new Texture(), new Vector4(0, 0, 1, 1)).fragmentShader
  assert.ok(!base.includes('field * 24.0'))
  assert.ok(!/noise\(at \/ (29|23)\.0/.test(plotMaterial(uniforms).fragmentShader))
})
