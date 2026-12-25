import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contentHash } from '../../src/line/hash.ts'
import { buildingAt, buildingCount, pathPoints } from '../../src/line/shanghai-city.ts'
import { createProjection, unpackLine, type Local } from '../../src/line/shanghai-geo.ts'
import type { ShanghaiCity, ShanghaiCorridor } from '../../src/line/shanghai-schema.ts'
import { buildCity } from '../../tools/shanghai-city.ts'
import { readCitySources } from '../../tools/shanghai-packs.ts'
import { simplify } from '../../tools/shanghai-shape.ts'
import { decodeGeo, type SourceElement, type SourceFile } from '../../tools/shanghai-source.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('shanghai/city.json')
const corridor: ShanghaiCorridor = read('shanghai/corridor.json')
/** 不套用 SH02 补录时的样子，只由最初六份快照得来。补录后的结果在 shanghai-supplements.test.ts 里查 */
const original = buildCity(readCitySources(), city.origin, { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' })
const source = (name: string): SourceFile =>read(`shanghai/source/${name}.json`)
const { toLocal } = createProjection(city.origin)
const rawPoints = (e: SourceElement) => unpackLine(e.line ?? []).map((p) => toLocal(decodeGeo(p)))
const near = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

function distanceTo(p: Local, line: readonly { x: number; z: number }[]): number {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] ?? assert.fail(), b = line[i] ?? assert.fail(), dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz
    const t = square > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (-p.y - a.z) * dz) / square)) : 0
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, -p.y - a.z - t * dz))
  }
  return best
}
/** 每个原始点到抽稀结果的最大距离。先按外框粗筛，不影响结果 */
function worstError(raw: readonly SourceElement[], packed: readonly number[][], limitM: number): number {
  const lines = packed.map(pathPoints).map((line) => {
    const xs = line.map((p) => p.x), zs = line.map((p) => p.z)
    return { line, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const }
  })
  let worst = 0
  for (const p of raw.flatMap(rawPoints)) {
    const around = lines.filter(({ box: [w, e, n, s] }) => p.x > w - limitM * 2 && p.x < e + limitM * 2 && -p.y > n - limitM * 2 && -p.y < s + limitM * 2)
    worst = Math.max(worst, Math.min(...around.map(({ line }) => distanceTo(p, line))))
  }
  return worst
}

test('抽稀：误差不超过给定值，端点不动，回头路不会被抹掉', () => {
  assert.deepEqual(simplify([[0, 0], [500, 40], [1000, 0]], 50), [[0, 0], [1000, 0]])
  assert.deepEqual(simplify([[0, 0], [500, 60], [1000, 0]], 50), [[0, 0], [500, 60], [1000, 0]])
  assert.deepEqual(simplify([[0, 0], [3000, 0], [1000, 0]], 50), [[0, 0], [3000, 0], [1000, 0]])
  const ring: [number, number][] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]]
  assert.deepEqual(simplify(ring, 50), ring)
})

test('水系只收黄浦江和苏州河（吴淞江），各自连成一条，不混塘河、绿带河', () => {
  assert.deepEqual(city.rivers.map((r) => r.id), ['huangpu', 'suzhou-creek'])
  const water = source('water').elements.filter((e) => e.tags['waterway'])
  const used = city.rivers.flatMap((r) => r.ways)
  const skipped = water.filter((e) => !used.includes(e.id)).map((e) => e.tags['name']).sort()
  assert.deepEqual(skipped, ['黄浦江塘河', '黄浦江塘河', '黄浦江塘河', '黄浦江绿带河'])
  for (const river of city.rivers) {
    assert.ok(worstError(water.filter((e) => river.ways.includes(e.id)), [river.points], 5) <= 5.02, river.id)
    assert.deepEqual([river.widthM.level, river.widthM.value === null], ['inferred', false], '河宽没有资料，只能是推定')
  }
  const lengthKm = (points: number[]) => pathPoints(points).reduce((sum, p, i, all) => sum + (i ? Math.hypot(p.x - (all[i - 1]?.x ?? 0), p.z - (all[i - 1]?.z ?? 0)) : 0), 0) / 1000
  near(lengthKm(city.rivers[0]?.points ?? []), 84.8, 1)
  near(lengthKm(city.rivers[1]?.points ?? []), 55.8, 1)
})

test('海岸线完整保留，误差不超过 20 m，闭合岛屿仍闭合', () => {
  const coast = source('water').elements.filter((e) => e.tags['natural'] === 'coastline')
  assert.deepEqual(city.coast.flatMap((c) => c.ways).sort(), coast.map((e) => e.id).sort())
  assert.ok(worstError(coast, city.coast.map((c) => c.points), 20) <= 20.02)
  for (const { closed, points } of city.coast) {
    const line = unpackLine(points)
    assert.equal(closed, line.length > 3 && String(line[0]) === String(line.at(-1)))
  }
  assert.ok(city.coast.filter((c) => c.closed).length >= 5)
})

test('快速路按名称和高低分段，误差不超过 5 m；高架桥算高架', () => {
  const city = original
  const roads = source('arteries').elements.filter((e) => e.tags['highway'])
  assert.ok(worstError(roads, city.expressways.map((r) => r.points), 5) <= 5.02)
  assert.deepEqual([...new Set(city.expressways.map((r) => r.name))].sort(), [...new Set(roads.map((e) => e.tags['name'] ?? ''))].sort())
  assert.ok(city.expressways.some((r) => r.structure === 'elevated') && city.expressways.some((r) => r.structure === 'surface' && r.level === 'inferred'))
})

test('地标：真正的建筑或场所，不拿公交站、地铁站顶替', () => {
  const city = original
  const at = (id: string) => city.landmarks.find((l) => l.id === id) ?? assert.fail(id)
  assert.deepEqual([at('shanghai-tower').heightM.value, at('swfc').heightM.value, at('jin-mao').heightM.value], [632, 492, 420.5])
  assert.deepEqual([at('shanghai-tower').heightM.level, at('metro-city').heightM.value, at('metro-city').heightM.level], ['public', null, 'unknown'])
  const raw = new Map([...source('anchors').elements, ...source('blocks').elements].map((e) => [`${e.type}/${e.id}`, e]))
  for (const landmark of city.landmarks.filter((l) => l.at)) {
    const { tags } = raw.get(landmark.osm ?? '') ?? assert.fail(landmark.id)
    assert.ok(!tags['public_transport'] && !tags['railway'] && !tags['highway'] && !tags['bus'], landmark.id)
  }
  // 陆家嘴三座塔互相挨着
  const [a, b, c] = ['shanghai-tower', 'swfc', 'jin-mao'].map((id) => at(id).at ?? assert.fail(id))
  assert.ok(a && b && c && Math.hypot(a[0] - b[0], a[1] - b[1]) / 100 < 250 && Math.hypot(a[0] - c[0], a[1] - c[1]) / 100 < 250)
})

test('缺位置的地标写未知，不用附近公交站代替', () => {
  const city = original
  for (const id of ['oriental-pearl', 'xujiahui-cathedral']) {
    const landmark = city.landmarks.find((l) => l.id === id) ?? assert.fail(id)
    assert.deepEqual([landmark.at, landmark.osm, landmark.level], [null, null, 'unknown'])
    assert.ok(landmark.note)
  }
  assert.ok(city.coverage.some((c) => c.status === 'missing' && c.what.includes('世纪公园')))
})

test('沿线道路、公园和水面：误差不超过 0.5 m，数量不丢', () => {
  const { elements } = source('corridor')
  const pick = (test: (e: SourceElement) => boolean) => elements.filter(test)
  assert.ok(worstError(pick((e) => !!e.tags['highway']), corridor.roads.map((r) => r.points), 0.5) <= 0.52)
  assert.ok(worstError(pick((e) => !e.tags['highway']), [...corridor.parks, ...corridor.water].map((r) => r.points), 0.5) <= 0.52)
  assert.equal(corridor.parks.length, pick((e) => e.tags['leisure'] === 'park').length)
  assert.equal(corridor.water.length, pick((e) => e.tags['natural'] === 'water').length)
  assert.ok(corridor.roads.some((r) => r.name === '衡山路' && r.lanes !== null))
})

test('沿线建筑：外框与原数据一致，拆除的不收，坏的层数当未知', () => {
  const raw = source('blocks').elements
  assert.equal(buildingCount(corridor), raw.length - 1)
  const byWay = new Map(raw.map((e) => [e.id, e]))
  let known = 0
  for (let i = 0; i < buildingCount(corridor); i++) {
    const b = buildingAt(corridor, i), e = byWay.get(b.way) ?? assert.fail(), [south, west, north, east] = e.box ?? assert.fail()
    const sw = toLocal(decodeGeo([south, west])), ne = toLocal(decodeGeo([north, east]))
    near(b.x, (sw.x + ne.x) / 2, 0.02); near(-b.z, (sw.y + ne.y) / 2, 0.02)
    near(b.eastWestM, ne.x - sw.x, 0.02); near(b.northSouthM, ne.y - sw.y, 0.02)
    assert.ok(b.height.value > 0)
    if (b.height.level === 'public') { known++; near(b.height.value, parseFloat(e.tags['height'] ?? ''), 1e-9) }
  }
  assert.equal(known, 25)
  const find = (way: number) => Array.from({ length: buildingCount(corridor) }, (_, i) => buildingAt(corridor, i)).find((b) => b.way === way)
  assert.equal(find(995755385), undefined, '注明已经拆除')
  assert.equal(find(298734775)?.levels, null, '层数写着测试数据')
  assert.deepEqual([find(1309284220)?.height.value, find(1309284220)?.height.level], [30, 'public'])
  assert.match(corridor.buildings.note, /外框.*推定/)
})

test('城市和沿线包也带署名、来源、原点和哈希', async () => {
  for (const pack of [city, corridor]) {
    assert.equal(pack.attribution, '© OpenStreetMap contributors')
    assert.deepEqual(pack.origin, { lat: 31.206437, lon: 121.441963 })
    assert.equal(pack.hash, await contentHash(pack))
    assert.ok(Object.values(pack.sources).some((s) => s.caveat.includes('查询：')))
  }
})
