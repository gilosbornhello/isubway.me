import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { CityTrees } from '../../src/line/city-trees.ts'
import { treeProblems } from '../../src/line/city-trees-check.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { boxMaterial } from '../../src/world/city-building.ts'
import { yardMaterial } from '../../src/world/city-street-material.ts'
import { roofMaterial, type BuildingUniforms } from '../../src/world/building-material.ts'
import { farPaint, roadPaint } from '../../src/world/street-paint.ts'
import { groundMaterial, parcelMaterial, pavingGeometry, plotMaterial } from '../../src/world/green-ground.ts'
import { BARK, treeQuads } from '../../src/world/green-shapes.ts'
import { drawn, HERE, isBare, plantCity, SEASON, SHAPES, tintsOf } from '../../src/world/green-species.ts'
import { Texture, Vector4 } from 'three'

// 东京、纽约、莫斯科的树，和冬天的样子。

const CITIES = ['tokyo', 'newyork', 'moscow'] as const
const treesOf = (city: string): CityTrees => JSON.parse(readFileSync(new URL(`../../data/${city}/city-trees.json`, import.meta.url), 'utf8')) as CityTrees // 格式由 city-trees.test.ts 查
afterEach(() => { plantCity(null) })

for (const city of CITIES) test(`${city}：查过了，八种树着地、不越界，抽到的比例照资料`, () => {
  const trees = treesOf(city)
  assert.equal(trees.status, 'ready')
  assert.deepEqual(treeProblems(trees, city), [])
  plantCity(trees)
  for (const { id, heightM, crownM } of HERE.kinds) for (let shape = 0; shape < SHAPES; shape++) for (const isNear of [true, false]) {
    const quads = treeQuads(id, shape, isNear), points = quads.flatMap(({ at }) => at), name = `${id} ${shape}`
    const low = Math.min(...quads.filter(({ mat }) => mat === BARK).flatMap(({ at }) => at.map(([, y]) => y))), top = Math.max(...points.map(([, y]) => y))
    assert.ok(low <= 0 && low > -0.3 && Math.min(...points.map(([, y]) => y)) > -0.3, `${name} 的底在 ${low}`)
    assert.ok(top > heightM * 0.8 && top < heightM * 1.2, `${name} 高 ${top}，应当是 ${heightM}`)
    assert.ok(Math.max(...points.map(([x, , z]) => Math.hypot(x, z))) < crownM * 0.6 + 2.4, `${name} 的冠太宽`)
  }
  for (const shares of Object.values(HERE.mixes)) for (const [id, share] of shares) {
    let seen = 0
    for (let i = 0; i < 1000; i++) if (drawn(shares, (i + 0.5) / 1000) === id) seen++
    assert.ok(Math.abs(seen / 1000 - share) < 0.002, id)
  }
})

const greenOf = ([r = 0, g = 0, b = 0]: readonly number[]): number => g - Math.max(r, b)
const shaders = (): string => { const uniforms = createCityUniforms(); return parcelMaterial(uniforms).fragmentShader + groundMaterial(uniforms, new Texture(), new Vector4(0, 0, 1, 1)).fragmentShader }

test('莫斯科的冬天：阔叶树落叶，针叶树不落，地上是白的', () => {
  const trees = treesOf('moscow')
  plantCity(trees)
  assert.equal(SEASON, 'summer')
  const summer = shaders()
  assert.ok(!summer.includes('chilled'))
  plantCity(trees, 'winter')
  assert.equal(SEASON, 'winter')
  const tints = tintsOf(SEASON), fullOf = (id: string): number => tints[HERE.kinds.findIndex((kind) => kind.id === id) * 8 + 3] ?? NaN
  for (const id of ['linden', 'ash', 'boxelder', 'poplar', 'maple', 'birch']) assert.ok(fullOf(id) < 0.2, id)
  for (const id of ['spruce', 'pine']) assert.ok(fullOf(id) > 0.9, id)
  for (const color of HERE.ground.turf) assert.ok(Math.min(...color) > 0.7 && greenOf(color) < 0.02)
  assert.equal(HERE.ground.wetShare, 0)
  assert.ok(shaders().includes('chilled(mix(dark'))
})

test('冬天是一整套：屋顶、路边、街边的地和示意街区都有雪，夏天一处也没有', () => {
  const uniforms = createCityUniforms(), hole = { value: new Vector4() }, own: BuildingUniforms = { forms: { value: null as never }, signs: { value: null }, partScale: { value: 1 }, realM: { value: 0 } } // 只看着色器的字
  const all = (): string[] => [roofMaterial(uniforms, own), roadPaint(uniforms, hole), farPaint(uniforms, 3.5, 2, 9, hole), yardMaterial(uniforms, hole), boxMaterial(uniforms, 'far'), plotMaterial(uniforms), parcelMaterial(uniforms)].map(({ fragmentShader }) => fragmentShader), SNOW = 'vec3(0.86, 0.885, 0.915)'
  const shanghai = all()
  assert.ok(shanghai.every((text) => !text.includes(SNOW) && !text.includes('snowShare')))
  plantCity(treesOf('moscow'), 'winter')
  assert.ok(all().every((text) => text.includes(SNOW) && !/undefined|NaN/.test(text)))
  plantCity(null)
  assert.deepEqual(all(), shanghai)
})

test('没写冬天的城，要冬天也照夏天画；上海不变', () => {
  for (const city of ['tokyo', 'newyork', 'beijing']) {
    plantCity(treesOf(city)); const summer = [tintsOf(SEASON), shaders()]
    plantCity(treesOf(city), 'winter')
    assert.equal(SEASON, 'summer')
    assert.deepEqual([tintsOf(SEASON), shaders()], summer)
  }
  plantCity(null, 'winter')
  assert.equal(SEASON, 'summer')
})

test('冬天写了一半的资料查得出来', () => {
  const bad = structuredClone(treesOf('moscow')) as unknown as { kinds: { winter?: unknown }[]; winter: { bare: number } }
  if (bad.kinds[0]) delete bad.kinds[0].winter
  bad.winter.bare = 2
  assert.equal(treeProblems(bad, 'moscow').length, 2)
})

test('落了叶的树：每丛细枝都从树枝上长出去，不飘在空中', () => {
  plantCity(treesOf('moscow'), 'winter')
  const bare = HERE.kinds.filter(isBare)
  assert.ok(bare.length >= 5)
  for (const { id } of bare) for (let shape = 0; shape < SHAPES; shape++) for (const isNear of [true, false]) {
    const quads = treeQuads(id, shape, isNear), wood = quads.filter(({ mat }) => mat === BARK), twigs = quads.filter(({ mat }) => mat !== BARK)
    assert.ok(twigs.length > 10, id)
    for (const { at: [a, b] } of twigs) {
      const root = a.map((v, k) => (v + (b[k] ?? 0)) / 2)
      // 树枝的每一面都是从粗头到细头的长条，量细枝的根离它的中线多远
      const away = Math.min(...wood.map(({ at: [p, q, r, s] }) => {
        const from = p.map((v, k) => (v + (q[k] ?? 0)) / 2), to = s.map((v, k) => (v + (r[k] ?? 0)) / 2), along = to.map((v, k) => v - (from[k] ?? 0)), rel = root.map((v, k) => v - (from[k] ?? 0))
        const t = Math.max(0, Math.min(1, along.reduce((sum, v, k) => sum + v * (rel[k] ?? 0), 0) / along.reduce((sum, v) => sum + v * v, 1e-9)))
        return Math.hypot(...rel.map((v, k) => v - (along[k] ?? 0) * t))
      }))
      assert.ok(away < 0.3, `${id} ${shape} 有一丛离树枝 ${away.toFixed(2)} 米`)
    }
  }
})

test('街道数据画全的地方，没写是什么的地铺草，不补水田；上海照旧', () => {
  const paving = { west: 0, north: 0, stepM: 60, many: 3, shares: Array<number>(9).fill(0), grassy: Array<number>(9).fill(100) }, isWest = (x: number) => x < 100
  const drawnOf = () => pavingGeometry(paving, isWest).index?.count
  assert.equal(drawnOf(), 0)
  plantCity(treesOf('newyork'))
  assert.equal(drawnOf(), 24) // 四格都碰得到西边两列
  assert.equal(pavingGeometry(paving).index?.count, 0)
  assert.equal(pavingGeometry(paving, isWest).getAttribute('mark').getY(2), -1) // 没有数据的一头淡出去
})
