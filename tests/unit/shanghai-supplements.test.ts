import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import type { ShanghaiCity } from '../../src/line/shanghai-schema.ts'
import { validateCity } from '../../src/line/shanghai-validate.ts'
import { buildCity } from '../../tools/shanghai-city.ts'
import { readCitySources, readHeights, readSupplements } from '../../tools/shanghai-packs.ts'
import { compactElement, decodeGeo, type SourceFile } from '../../tools/shanghai-source.ts'
import { applyHeights, applySupplements, type HeightFile, type SupplementFiles } from '../../tools/shanghai-supplements.ts'

// SH02 第零步：补查的地标、公园和高架。原始六份快照照旧，补录单独登记、单独套用。

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('shanghai/city.json')
const { origin } = read('lines/cn-shanghai-1/alignment.seed.json')
const HEAD = { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' }
const untouched = buildCity(readCitySources(), origin, HEAD)
/** 只套用 OpenStreetMap 的补查，还没有补录高度 */
const osmOnly = applySupplements(untouched, readSupplements())
const { toLocal } = createProjection(origin)
const file = (name: keyof SupplementFiles): SourceFile => read(`shanghai/source/supplements/${name}.json`)
const landmark = (pack: Pick<ShanghaiCity, 'landmarks'>, id: string) => pack.landmarks.find((l) => l.id === id) ?? assert.fail(id)

test('三份补查快照：原件哈希、查询、时间和署名都在，要素数与原件相同', () => {
  const expected = { landmarks: [12, '2026-12-23T14:00:18Z'], parks: [2, '2026-12-23T14:01:20Z'], elevated: [480, '2026-12-23T14:02:19Z'] } as const
  for (const name of ['landmarks', 'parks', 'elevated'] as const) {
    const { schema, attribution, license, snapshot, elements } = file(name)
    assert.deepEqual([schema, attribution, elements.length, snapshot.osmBase], ['itrain.shanghai-source/1', '© OpenStreetMap contributors', ...expected[name]])
    assert.match(license, /ODbL 1\.0/)
    assert.match(snapshot.sha256, /^[0-9a-f]{64}$/)
    assert.match(snapshot.query, /^\[out:json\]/)
    for (const { tags } of elements) for (const key of Object.keys(tags)) assert.doesNotMatch(key, /website|wiki|phone|addr|opening/)
  }
})

test('不套用补录时，缺口与原来一样；套用只增不改', () => {
  for (const id of ['oriental-pearl', 'xujiahui-cathedral']) assert.equal(landmark(untouched, id).at, null)
  assert.ok(untouched.parks.every((p) => !['世纪公园', '鲁迅公园'].includes(p.name ?? '')))
  assert.deepEqual([city.rivers, city.coast], [untouched.rivers, untouched.coast])
  assert.deepEqual(city.expressways.slice(0, untouched.expressways.length), untouched.expressways)
  assert.deepEqual(city.parks.slice(0, untouched.parks.length), untouched.parks)
  const added = new Set(['oriental-pearl', 'xujiahui-cathedral'])
  assert.deepEqual(city.landmarks.filter((l) => !added.has(l.id)), untouched.landmarks.filter((l) => !added.has(l.id)))
})

test('东方明珠和徐家汇教堂取建筑本体的中心，离同名公交站有距离', () => {
  const expected = { 'oriental-pearl': ['way/40778038', 31.2419382, 121.4951673], 'xujiahui-cathedral': ['relation/22308873', 31.19298, 121.4315002] } as const
  for (const [id, [osm, lat, lon]] of Object.entries(expected)) {
    const found = landmark(city, id), at = found.at ?? assert.fail(id), want = toLocal({ lat, lon })
    assert.deepEqual([found.osm, found.level], [osm, 'public'])
    assert.ok(Math.hypot(at[0] / 100 - want.x, at[1] / 100 - want.y) < 0.01, id)
    const { heightM } = landmark(osmOnly, id)
    assert.deepEqual([heightM.value, heightM.level], [null, 'unknown'], '快照没有高度标签，不能从快照里补一个')
    const stops = file('landmarks').elements.filter((e) => e.tags['bus'] ?? e.tags['public_transport'])
    for (const stop of stops) {
      const p = toLocal(decodeGeo(stop.at ?? assert.fail()))
      assert.ok(Math.hypot(at[0] / 100 - p.x, at[1] / 100 - p.y) > 50, '把公交站当成了建筑')
    }
  }
  assert.equal(landmark(city, 'xujiahui-cathedral').name.zh, '徐家汇圣依纳爵主教座堂')
  // 塔在陆家嘴，与上海中心相距约 1 km
  const [a, b] = ['oriental-pearl', 'shanghai-tower'].map((id) => landmark(city, id).at ?? assert.fail(id))
  assert.ok(a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) / 100 < 1200)
})

test('两处地标的高度另由官方页面补录：只改高度，来源写清，层数仍未知', () => {
  const expected = { 'oriental-pearl': [468, 'english.shanghai.gov.cn'], 'xujiahui-cathedral': [57, 'www.xuhui.gov.cn'] } as const
  for (const [id, [heightM, host]] of Object.entries(expected)) {
    const before = landmark(osmOnly, id), after = landmark(city, id), { source } = after.heightM
    assert.deepEqual([after.heightM.value, after.heightM.level], [heightM, 'public'])
    assert.equal(new URL(city.sources[source]?.url ?? '').hostname, host)
    assert.match(city.sources[source]?.caveat ?? '', /监督者核实.*不属于 OpenStreetMap/)
    assert.match(after.heightM.note ?? '', /外形仍为示意/)
    assert.deepEqual({ ...after, heightM: null }, { ...before, heightM: null }, '只该改高度')
    assert.equal(after.levels.value, null)
  }
  const others = (pack: Pick<ShanghaiCity, 'landmarks'>) => pack.landmarks.filter((l) => !(l.id in expected))
  assert.deepEqual(others(city), others(osmOnly))
  assert.ok(!city.coverage.some((c) => /东方明珠/.test(c.what) && /没有高度/.test(c.note)), '缺口说明没有更新')
})

test('高度补录拦下：地标不存在、快照已有高度、来源没登记、数值不合理', () => {
  const damaged = (change: (file: HeightFile) => void) => { const heights = structuredClone(readHeights()); change(heights); return () => applyHeights(osmOnly, heights) }
  const first = (file: HeightFile) => file.records[0] ?? assert.fail()
  assert.throws(damaged((f) => { first(f).id = 'nowhere' }), /没有这处地标/)
  assert.throws(damaged((f) => { first(f).id = 'shanghai-tower' }), /已有高度/)
  assert.throws(damaged((f) => { first(f).source = 'x' }), /来源/)
  assert.throws(damaged((f) => { first(f).heightM = -1 }), /不合理/)
})

test('两座公园：外环闭合；鲁迅公园的两条内环线首尾相接，合成一个内环', () => {
  const inner = file('parks').elements.flatMap((e) => e.rings ?? []).filter((r) => r.role === 'inner').map((r) => unpackLine(r.line))
  assert.deepEqual([inner.length, inner[0]?.at(-1), inner[1]?.at(-1)], [2, inner[1]?.[0], inner[0]?.[0]])
  const area = (points: readonly number[]) => Math.abs(pathPoints(points).reduce((sum, p, i, all) => { const q = all[(i + 1) % all.length] ?? p; return sum + p.x * q.z - q.x * p.z }, 0) / 2)
  const [century, luxun] = ['世纪公园', '鲁迅公园'].map((name) => city.parks.find((p) => p.name === name) ?? assert.fail(name))
  assert.ok(century && luxun)
  assert.deepEqual([century.relation, luxun.relation], [1919664, 6262915])
  assert.deepEqual([century.holes?.length ?? 0, luxun.holes?.length], [0, 1])
  for (const ring of [century.points, luxun.points, ...(luxun.holes ?? [])]) {
    const line = unpackLine(ring)
    assert.deepEqual(line[0], line.at(-1))
  }
  assert.ok(area(century.points) > 1.0e6 && area(century.points) < 1.8e6, `${area(century.points)}`)
  assert.ok(area(luxun.points) > 1.5e5 && area(luxun.points) < 3.5e5, `${area(luxun.points)}`)
  for (const hole of luxun.holes ?? []) assert.ok(area(hole) < area(luxun.points) / 2)
})

test('高架：480 段全部收进来，桥、隧道和地面照标签分开', () => {
  const raw = file('elevated').elements, added = city.expressways.filter((r) => r.source === 'osm-elevated')
  assert.deepEqual([...new Set(added.map((r) => r.name))].sort(), [...new Set(raw.map((e) => e.tags['name'] ?? ''))].sort())
  const old = new Set(readCitySources().arteries.elements.map((e) => e.id))
  assert.ok(raw.every((e) => !old.has(e.id)), '与原有快速路重复')
  const length = (points: { x: number; y: number }[]) => points.reduce((sum, p, i) => { const q = points[i - 1]; return q ? sum + Math.hypot(p.x - q.x, p.y - q.y) : 0 }, 0)
  const kinds = { elevated: (t: Record<string, string>) => Boolean(t['bridge']), underground: (t: Record<string, string>) => t['tunnel'] === 'yes' } as const
  for (const [structure, matches] of Object.entries(kinds)) {
    const wantM = raw.filter((e) => matches(e.tags)).reduce((sum, e) => sum + length(unpackLine(e.line ?? []).map((p) => toLocal(decodeGeo(p)))), 0)
    const gotM = added.filter((r) => r.structure === structure).reduce((sum, r) => sum + length(pathPoints(r.points).map(({ x, z }) => ({ x, y: z }))), 0)
    assert.ok(wantM > 500 && Math.abs(gotM - wantM) / wantM < 0.01, `${structure} ${gotM} ${wantM}`)
  }
  assert.ok(added.some((r) => r.name === '南浦大桥' && r.structure === 'elevated'))
})

test('覆盖说明和来源跟着更新，校验通过', () => {
  assert.deepEqual(validateCity(city), [])
  for (const key of ['osm-landmarks', 'osm-parks', 'osm-elevated']) assert.match(city.sources[key]?.caveat ?? '', /2026-12-23T14:0.*查询：/s)
  assert.ok(!city.coverage.some((c) => c.status === 'missing' && /世纪公园|东方明珠/.test(c.what)))
  assert.deepEqual(city.supplements?.map((s) => s.id), ['landmarks', 'parks', 'elevated', 'heights'])
  assert.ok(city.supplements?.every((s) => s.before && s.after))
})

const bad: [name: string, message: RegExp, damage: (files: SupplementFiles) => void][] = [
  ['地标换成公交站', /车站/, (f) => { const e = f.landmarks.elements.find((x) => x.id === 40778038); if (e) e.tags = { name: '东方明珠电视塔', public_transport: 'stop_position' } }],
  ['地标名称对不上', /名称/, (f) => { const e = f.landmarks.elements.find((x) => x.id === 22308873); if (e) e.tags['name'] = '别的教堂' }],
  ['地标不见了', /没有/, (f) => { f.landmarks.elements = f.landmarks.elements.filter((x) => x.id !== 40778038) }],
  ['公园外环没有闭合', /闭合/, (f) => { f.parks.elements[0]?.rings?.[0]?.line.splice(-2) }],
  ['公园没有外环', /外环/, (f) => { const e = f.parks.elements[0]; if (e) e.rings = [] }],
]
for (const [name, message, damage] of bad) {
  test(`补录拦下：${name}`, () => {
    const files = structuredClone(readSupplements())
    damage(files)
    assert.throws(() => applySupplements(untouched, files), message)
  })
}

test('多边形关系压缩后保留每个环的角色和坐标', () => {
  const ring = [{ lat: 31.1, lon: 121.1 }, { lat: 31.2, lon: 121.2 }, { lat: 31.1, lon: 121.1 }]
  const compact = compactElement({ type: 'relation', id: 5, tags: { type: 'multipolygon' }, members: [{ type: 'way', ref: 9, role: 'outer', geometry: ring }] }, new Set())
  assert.deepEqual(compact.rings, [{ way: 9, role: 'outer', line: [311000000, 1211000000, 1000000, 1000000, -1000000, -1000000] }])
})
