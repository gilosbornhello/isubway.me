import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { CityTrees } from '../../src/line/city-trees.ts'
import { treeProblems } from '../../src/line/city-trees-check.ts'
import { sourceGaps } from '../../src/line/city-pack.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { parcelMaterial } from '../../src/world/green-ground.ts'
import { impostorPixels, SHEET } from '../../src/world/green-impostor.ts'
import { leafPixels } from '../../src/world/green-leaves.ts'
import { BARK, buildPieces, PIECE_QUADS, treeQuads, type Quad } from '../../src/world/green-shapes.ts'
import { drawn, FORMS, formOf, HERE, kindOf, plantCity, SHANGHAI, SHAPES, speciesAt, tintsOf } from '../../src/world/green-species.ts'

// 每座城自己的树：资料齐不齐，画出来的每一种着不着地、越不越界，配比照不照资料。

const READY = ['shenzhen', 'guangzhou', 'beijing'] as const, LATER = ['tokyo', 'newyork', 'moscow'] as const
const read = (city: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${city}/city-trees.json`, import.meta.url), 'utf8'))
const treesOf = (city: string): CityTrees => read(city) as CityTrees // 格式由下面第一条用例查
const finish = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const CITIES: readonly (readonly [string, CityTrees | null])[] = [['shanghai', null], ...READY.map((city) => [city, treesOf(city)] as const)]
afterEach(() => { plantCity(null) })

test('三座城的树种资料齐全，来源写全；没查过的城只留位置', () => {
  for (const city of [...READY, ...LATER]) { assert.deepEqual(treeProblems(read(city), city), []); assert.deepEqual(sourceGaps(`${city}/city-trees.json`, read(city)), []) }
  assert.ok(!existsSync(new URL('../../data/shanghai/city-trees.json', import.meta.url)), '上海的树写在 green-species.ts')
  const bad = structuredClone(treesOf('beijing')) as unknown as { kinds: { crown: string }[]; mixes: { street: { shares: [string, number][] } } }
  if (bad.kinds[0]) bad.kinds[0].crown = '方的'
  bad.mixes.street.shares = [['没有的树', 1]]
  assert.equal(treeProblems(bad, 'beijing').length, 2)
})

const heights = (quads: readonly Quad[]): number[] => quads.flatMap(({ at }) => at.map(([, y]) => y))
for (const [city, trees] of CITIES) test(`${city}：每一种树的树干着地，树高和冠幅不越界，片数不超`, () => {
  plantCity(trees)
  assert.equal(HERE.kinds.length * SHAPES, FORMS)
  for (const { id, heightM, crownM } of HERE.kinds) for (let shape = 0; shape < SHAPES; shape++) for (const isNear of [true, false]) {
    const quads = treeQuads(id, shape, isNear), ys = heights(quads), name = `${id} ${shape} ${isNear ? '近' : '中'}`, trunk = heights(quads.filter(({ mat }) => mat === BARK))
    assert.equal(quads.length, PIECE_QUADS * (isNear ? 10 : 2), name)
    assert.ok(Math.min(...trunk) <= 0 && Math.min(...trunk) > -0.3, `${name} 的树干底在 ${Math.min(...trunk)}`)
    assert.ok(Math.min(...ys) > -0.3, `${name} 有东西低到 ${Math.min(...ys)}`)
    assert.ok(Math.max(...ys) > heightM * 0.8 && Math.max(...ys) < heightM * 1.2, `${name} 高 ${Math.max(...ys)}，应当是 ${heightM}`)
    const wide = Math.max(...quads.flatMap(({ at }) => at.map(([x, , z]) => Math.hypot(x, z))))
    // 叶簇本身有大小，会伸出冠外一点
    assert.ok(wide < crownM * 0.6 + 2.4, `${name} 的冠伸到 ${wide}，冠幅是 ${crownM}`)
  }
})

for (const [city, trees] of CITIES) test(`${city}：表和小图照八种的大小，颜色是自己的，抽到的比例照资料`, () => {
  plantCity(trees)
  const made = finish(buildPieces()), sheet = finish(impostorPixels(made.trees, finish(leafPixels()), 0.8))
  assert.equal(made.trees.length, FORMS)
  assert.equal(sheet.length, SHEET.width * SHEET.height * 4)
  assert.equal(HERE === SHANGHAI, trees === null)
  if (trees) assert.notDeepEqual(tintsOf('summer').slice(0, 64), (plantCity(null), tintsOf('summer').slice(0, 64)))
  plantCity(trees)
  for (const shares of Object.values(HERE.mixes)) {
    const seen = new Map<string, number>()
    for (let i = 0; i < 1000; i++) { const id = drawn(shares, (i + 0.5) / 1000); seen.set(id, (seen.get(id) ?? 0) + 1) }
    for (const [id, share] of shares) { assert.ok(Math.abs((seen.get(id) ?? 0) / 1000 - share) < 0.002, id); assert.equal(kindOf(formOf(id, 0.5)).id, id) }
  }
  for (let i = 0; i < 50; i++) assert.ok(HERE.mixes.village.some(([id]) => id === speciesAt(i * 211, i * -97)))
})

test('田里的作物和草色照各城的资料，上海的不变', () => {
  const soilOf = (): string => parcelMaterial(createCityUniforms()).fragmentShader
  const shanghai = soilOf()
  assert.ok(shanghai.includes('mix(vec3(0.3650, 0.4250, 0.2700), vec3(0.5900, 0.6350, 0.4250)'))
  assert.ok(shanghai.includes('pick < 0.2200 ? vec3(0.4200, 0.5600, 0.2700) : pick < 0.4200 ? vec3(0.5600, 0.6600, 0.3600) : pick < 0.6000 ? vec3(0.3600, 0.5000, 0.3100) : pick < 0.7600 ? vec3(0.5800, 0.6300, 0.3800) : pick < 0.8800 ? vec3(0.7200, 0.6750, 0.4200) : vec3(0.6000, 0.5300, 0.4000)'))
  for (const city of READY) { plantCity(treesOf(city)); assert.notEqual(soilOf(), shanghai) }
})
