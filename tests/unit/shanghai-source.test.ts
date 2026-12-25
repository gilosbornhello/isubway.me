import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createProjection, packLine, unpackLine } from '../../src/line/shanghai-geo.ts'
import { compactElement, decodeGeo, type RawElement, type SourceFile } from '../../tools/shanghai-source.ts'

const root = new URL('../../data/', import.meta.url)
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const NAMES = ['metro', 'water', 'arteries', 'corridor', 'blocks', 'anchors'] as const
const sources = Object.fromEntries(NAMES.map((name) => [name, read(`shanghai/source/${name}.json`) as SourceFile]))
const source = (name: (typeof NAMES)[number]) => sources[name] ?? assert.fail(name)

test('折线压缩可逐点还原，奇数个数和小数会被拒绝', () => {
  const points: [number, number][] = [[312064370, 1214419630], [312064371, 1214419620], [312000000, 1214500000]]
  assert.deepEqual(packLine(points), [312064370, 1214419630, 1, -10, -64371, 80380])
  assert.deepEqual(unpackLine(packLine(points)), points)
  assert.deepEqual(unpackLine([]), [])
  assert.throws(() => unpackLine([1, 2, 3]), /成对/)
  assert.throws(() => packLine([[0.5, 1]]), /整数/)
})

test('投影与 alignment.seed.json 的原点和坐标一致，往返不漂移', () => {
  const seed = read('lines/cn-shanghai-1/alignment.seed.json')
  const raw = read('sources/osm-line1-northbound.json').elements.find((e: RawElement) => e.type === 'way')
  const projection = createProjection(seed.origin)
  assert.deepEqual(projection.toLocal(seed.origin), { x: 0, y: 0 })
  const local: { x: number; y: number }[] = raw.geometry.map(projection.toLocal)
  for (const { x, y } of seed.polyline) {
    const near = Math.min(...local.map((p) => Math.hypot(p.x - x, p.y - y)))
    assert.ok(near <= 0.0075, `种子点 ${x},${y} 差 ${near} m（种子保留两位小数）`)
  }
  const far = { lat: 30.8715, lon: 121.9254 }
  const back = projection.toGeo(projection.toLocal(far))
  assert.ok(Math.abs(back.lat - far.lat) < 1e-12 && Math.abs(back.lon - far.lon) < 1e-12)
})

test('每个事实子集都写明来源、许可、查询、取得时间和原件哈希', () => {
  for (const name of NAMES) {
    const { schema, snapshot, attribution, license } = source(name)
    assert.equal(schema, 'itrain.shanghai-source/1')
    assert.equal(attribution, '© OpenStreetMap contributors')
    assert.match(license, /ODbL 1\.0/)
    assert.match(snapshot.sha256, /^[0-9a-f]{64}$/)
    assert.match(snapshot.osmBase, /^2026-12-23T11:2\dZ?/)
    assert.match(snapshot.query, /^\[out:json\]/)
    assert.ok(snapshot.bytes > 0)
  }
})

test('要素数与原件清点一致：52 条关系、478+4+13 段轨道、93 段水系等', () => {
  const count = (name: (typeof NAMES)[number], type: string) => source(name).elements.filter((e) => e.type === type).length
  assert.equal(count('metro', 'relation'), 52)
  assert.equal(count('metro', 'way'), 478 + 4 + 13)
  assert.equal(count('water', 'way'), 93)
  assert.equal(count('arteries', 'way'), 1376)
  assert.equal(count('corridor', 'way'), 381)
  assert.equal(count('blocks', 'way'), 3745)
  assert.equal(source('anchors').elements.length, 92 + 28 + 25)
})

test('关系引用的站点和轨道都在子集里，站点就是轨道上的节点', () => {
  const byId = new Map(source('metro').elements.map((e) => [`${e.type}/${e.id}`, e]))
  for (const relation of source('metro').elements.filter((e) => e.type === 'relation')) {
    const marks = new Set<number>()
    for (const id of relation.ways ?? []) {
      const way = byId.get(`way/${id}`)
      assert.ok(way?.line && way.marks, `缺轨道 ${id}`)
      for (const [, node] of way.marks) marks.add(node)
    }
    assert.ok((relation.stops ?? []).length >= 2)
    for (const [id] of relation.stops ?? []) {
      assert.ok(byId.get(`node/${id}`)?.at, `缺站点 ${id}`)
      assert.ok(marks.has(id), `站点 ${id} 不在 ${relation.id} 的轨道上`)
    }
  }
})

test('标记的下标指向原节点，坐标与站点一致；与仓库原有 1 号线快照逐点相同', () => {
  const { elements } = source('metro')
  const nodes = new Map(elements.filter((e) => e.type === 'node').map((e) => [e.id, e.at]))
  let checked = 0
  for (const way of elements.filter((e) => e.type === 'way')) {
    const points = unpackLine(way.line ?? [])
    for (const [index, node] of way.marks ?? []) {
      assert.ok(points[index], `${way.id} 第 ${index} 点`)
      const at = nodes.get(node)
      if (at) { assert.deepEqual(points[index], at); checked++ }
    }
  }
  assert.ok(checked > 900, `只核对了 ${checked} 个站点`)
  const old = read('sources/osm-line1-northbound.json').elements.find((e: RawElement) => e.type === 'way')
  const now = elements.find((e) => e.id === 376634452)
  assert.deepEqual(unpackLine(now?.line ?? []).map(decodeGeo), old.geometry)
})

test('压缩只留用得到的标签，不带支付、网址等无关内容', () => {
  const raw: RawElement = {
    type: 'way', id: 7, nodes: [11, 12, 13], geometry: [{ lat: 31.1, lon: 121.1 }, { lat: 31.2, lon: 121.2 }, { lat: 31.3, lon: 121.3 }],
    tags: { tunnel: 'yes', layer: '-2', 'payment:cash': 'yes', website: 'https://example.com' },
  }
  assert.deepEqual(compactElement(raw, new Set([12])), {
    type: 'way', id: 7, tags: { tunnel: 'yes', layer: '-2' }, marks: [[0, 11], [1, 12], [2, 13]],
    line: [311000000, 1211000000, 1000000, 1000000, 1000000, 1000000],
  })
  assert.throws(() => compactElement({ ...raw, nodes: [11] }, new Set()), /节点数/)
  for (const { id, tags } of NAMES.flatMap((name) => source(name).elements)) {
    for (const [key, value] of Object.entries(tags)) {
      assert.doesNotMatch(key, /payment|website|wiki|phone|addr|operator/, `${id} 的标签 ${key}`)
      assert.doesNotMatch(value, /https?:/, `${id} 的标签 ${key}`)
    }
  }
})
