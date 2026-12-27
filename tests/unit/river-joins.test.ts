import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { Texture, Vector4 } from 'three'
import { resetCity } from '../../src/line/city-facts.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { ShanghaiCity } from '../../src/line/shanghai-schema.ts'
import { SIGHT_DATA, riverShores } from '../../src/world/city-sights-data.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { edgeMaterial, groundMaterial, plotMaterial, SHORE_LINE, shoreMaterial, WATER } from '../../src/world/green-ground.ts'

// 看全城时，一座城的主河从头到尾连成一条：资料里一片接一片，画的时候再细也有一个多像素宽。

after(() => { resetCity(null) })

/** 看全城时一个像素在地上差不多这么大，缺口比它小就看不出来 */
const PIXEL_M = 100
const json = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8')) as T
/** 岸线上每隔一段取一点 */
const dense = (ring: readonly Flat[]): Flat[] => ring.flatMap((a, i) => {
  const b = ring[(i + 1) % ring.length] ?? a, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 25))
  return Array.from({ length: n }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }))
})
/** 挨着的归成一组，每组是哪几片 */
function joined(rings: readonly (readonly Flat[])[], reachM: number): number[][] {
  const cells = new Map<string, { readonly own: number; readonly p: Flat }[]>(), group = rings.map((_, i) => i)
  const root = (i: number): number => { const up = group[i] ?? i; return up === i ? i : root(up) }
  rings.forEach((ring, own) => {
    for (const p of dense(ring)) {
      const [cx, cz] = [Math.floor(p.x / reachM), Math.floor(p.z / reachM)]
      for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) for (const other of cells.get(`${cx + dx},${cz + dz}`) ?? []) if (root(other.own) !== root(own) && Math.hypot(other.p.x - p.x, other.p.z - p.z) < reachM) group[root(own)] = root(other.own)
      const key = `${cx},${cz}`, list = cells.get(key) ?? []
      list.push({ own, p }); cells.set(key, list)
    }
  })
  const sets = new Map<number, number[]>()
  rings.forEach((_, i) => { const own = sets.get(root(i)) ?? []; own.push(i); sets.set(root(i), own) })
  return [...sets.values()]
}

/** 每一行是连在一起的一条水，via 是接在中间的海湾和别的水道 */
const RIVERS: readonly { readonly city: string; readonly river: string; readonly own: RegExp; readonly via?: RegExp; readonly least: number }[] = [
  { city: 'moscow', river: '莫斯科河，连着亚乌扎河、运河和希姆基水库', own: /^(莫斯科河|亚乌扎河|莫斯科运河|希姆基水库|排水运河)/, via: /湾|直河道/, least: 28 },
  { city: 'shenzhen', river: '深圳河、茅洲河', own: /^(深圳河|茅洲河)/, via: /珠江口/, least: 2 },
  { city: 'guangzhou', river: '珠江、东江、流溪河和南面的水道', own: /珠江|狮子洋|东江|流溪河|水道|石榴岗河/, least: 28 },
  { city: 'beijing', river: '温榆河和北运河', own: /温榆河|北运河|五河交汇/, least: 5 },
  { city: 'beijing', river: '永定河（麻峪到首钢）', own: /永定河（麻峪|永定河（首钢/, least: 3 },
  { city: 'beijing', river: '永定河（大宁水库往南）', own: /大宁水库|滞洪水库|永定河（(稻田|长阳|窦店|琉璃河|大兴)/, least: 9 },
  { city: 'tokyo', river: '荒川、隅田川、中川、江户川、多摩川', own: /荒川|隅田川|中川|江户川|多摩川|绫濑川/, via: /东京湾/, least: 60 },
  { city: 'newyork', river: '东河、哈德逊河、哈莱姆河、哈肯萨克河', own: /东河|哈德逊河|哈莱姆河|哈肯萨克河|新镇溪|黄油牛奶水道/, via: /纽约港/, least: 12 },
]
for (const { city, river, own, via, least } of RIVERS) test(`${city}：${river}连成一条`, () => {
  resetCity({ id: city, files: { 'city-sights': json(`${city}/city-sights.json`), 'sight-shapes': json(`${city}/sight-shapes.json`) } })
  const pieces = SIGHT_DATA.lakes.filter(({ name }) => own.test(name) || via?.test(name)), rings = pieces.map(({ outline, holes }) => [outline, ...holes].flatMap((line) => pathPoints([...line])))
  assert.ok(pieces.filter(({ name }) => own.test(name)).length >= least, `只找到 ${pieces.length} 片`)
  const groups = joined(rings, PIXEL_M).map((group) => group.map((i) => pieces[i]?.name))
  assert.equal(groups.length, 1, `断成 ${groups.length} 截：${groups.map((names) => names.slice(0, 3).join('、')).join('｜')}`)
})

test('上海：黄浦江和苏州河各是一整条，中间没有跳过去的一大段', () => {
  const { rivers } = json<ShanghaiCity>('shanghai/city.json')
  for (const id of ['huangpu', 'suzhou-creek']) {
    // 黄浦江最后一步出了江口，伸进长江里，画的时候裁掉
    const points = pathPoints(rivers.find((one) => one.id === id)?.points ?? assert.fail(id)).slice(0, id === 'huangpu' ? -1 : undefined), steps = points.slice(1).map((p, i) => { const a = points[i] ?? p; return Math.hypot(p.x - a.x, p.z - a.z) })
    assert.ok(points.length > 100 && Math.max(...steps) < 3000, `${id} 最长一步 ${Math.max(...steps).toFixed(0)} m`)
  }
})

test('拿掉中间一片就查得出断了', () => {
  resetCity({ id: 'moscow', files: { 'city-sights': json('moscow/city-sights.json'), 'sight-shapes': json('moscow/sight-shapes.json') } })
  const rings = SIGHT_DATA.lakes.filter(({ name }) => /^莫斯科河/.test(name) && !name.includes('达尼洛夫')).map(({ outline }) => pathPoints([...outline]))
  assert.ok(joined(rings, PIXEL_M).length > 1)
})

test('每一片河面都描了岸线，头尾接上，不窄于一个像素', () => {
  assert.ok(SHORE_LINE.px >= 1 && SHORE_LINE.fullM < PIXEL_M / 2, '看全城时要已经是全宽')
  for (const city of ['moscow', 'shenzhen', 'guangzhou', 'beijing', 'tokyo', 'newyork']) {
    resetCity({ id: city, files: { 'city-sights': json(`${city}/city-sights.json`), 'sight-shapes': json(`${city}/sight-shapes.json`) } })
    const shores = riverShores(), rivers = SIGHT_DATA.lakes.filter(({ kind }) => kind === 'river')
    assert.equal(shores.length, rivers.length, city)
    for (const line of shores) assert.deepEqual(line.at(-1), line[0])
  }
})

test('海、江、河、湖是同一种水色，远近都走同一套水面', () => {
  const uniforms = createCityUniforms(), own = { 海: groundMaterial(uniforms, new Texture(), new Vector4(0, 0, 1, 1)), 河湖: plotMaterial(uniforms), 岸线: shoreMaterial(uniforms), 江: edgeMaterial(uniforms) }
  for (const [name, { fragmentShader }] of Object.entries(own)) {
    const calls = fragmentShader.split('waterAt(').slice(1).filter((rest) => !rest.startsWith('vec2 at')), same = calls.filter((rest) => rest.slice(0, 60).includes(WATER))
    assert.ok(calls.length > 0 && same.length === calls.length, `${name}：${calls.length} 处水面，${same.length} 处用同一个颜色`)
  }
  assert.match(own.海.fragmentShader, /wetness > 0\.0 \? waterAt/, '海拉远了也不换别的颜色')
})
