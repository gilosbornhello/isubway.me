import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, type CityFiles } from '../../src/line/city-pack.ts'
import { isCitedAt, type LimitRow } from '../../src/line/metro-limits.ts'
import { capRows, sharpestBends } from '../../tools/city-caps.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf } from '../helpers/city.ts'

// 公开写明的限速：和弯道推定取低的那个，分得清哪段是公开、哪段是推定。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (cap: Loose) => void): string => { const own = structuredClone(readFiles('tokyo')) as unknown as Loose; edit(own.pack.lines.tozai.caps[0]); return cityProblems(own as unknown as CityFiles).join('\n') }

test('公开限速比弯道推定低才盖，一样低也算公开；高的不动', () => {
  const rows: LimitRow[] = [[500, 100, null], [900, 60, 300], [2000, 100, null]]
  const span = (fromM: number, toM: number, kmh: number, source = 'a') => ({ fromM, toM, kmh, source })
  assert.deepEqual(capRows(rows, []), rows)
  assert.deepEqual(capRows(rows, [span(0, 1200, 80)]), [[500, 80, null, 'a'], [900, 60, 300], [1200, 80, null, 'a'], [2000, 100, null]])
  assert.deepEqual(capRows(rows, [span(0, 2000, 100)]), [[500, 100, null, 'a'], [900, 60, 300], [2000, 100, null, 'a']])
  assert.deepEqual(capRows(rows, [span(0, 2000, 80), span(600, 700, 40, 'b')]), [[500, 80, null, 'a'], [600, 60, 300], [700, 40, null, 'b'], [900, 60, 300], [2000, 80, null, 'a']])
  const limits = { topKmh: 100, lengthM: 2000, rows: [[1000, 80, null, 'a'], [1500, 95, null, 'inferred-cap'], [2000, 100, null]] as LimitRow[] }
  assert.deepEqual([500, 1200, 1800].map((m) => isCitedAt(limits, m)), [true, false, false])
})

test('弯道限速只套在两站间最急的弯上；分不清是哪个的都套', () => {
  const radii = [900, 900, 220, 210, 230, 900, 400, 900, 240, 900, 100]
  assert.deepEqual(sharpestBends(radii, { fromM: 0, toM: 100 }, 10), [{ fromM: 20, toM: 50 }, { fromM: 80, toM: 90 }])
  assert.deepEqual(sharpestBends(radii.map((m, i) => (i === 8 ? 260 : m)), { fromM: 0, toM: 100 }, 10), [{ fromM: 20, toM: 50 }])
})

test('写坏的公开限速说得出错在哪里', () => {
  const cases: readonly [string, RegExp, (cap: Loose) => void][] = [
    ['两头不在站表上', /两头不在站表上/, (cap) => { cap.between = ['中野', '没有这站'] }],
    ['两头一样', /两头不在站表上/, (cap) => { cap.between = ['中野', '中野'] }],
    ['没有来源', /没有来源/, (cap) => { cap.source = 'nobody' }],
    ['不是 5 的倍数', /值不对/, (cap) => { cap.value = 82 }],
    ['高过全线最高速度', /值不对/, (cap) => { cap.value = 105 }],
    ['没有数', /要有数/, (cap) => { Object.assign(cap, { value: null, level: 'unknown' }) }],
    ['没写位置怎么定的', /要有数，还要写明/, (cap) => { delete cap.note }],
    ['没写是哪一种', /没写是区段/, (cap) => { cap.kind = 'somewhere' }],
    ['只管一个方向，却不是两头里的一个', /toward 不是两头里的一个/, (cap) => { cap.toward = '大手町' }],
    ['弯道不分地上地下', /只能给区段写/, (cap) => { Object.assign(cap, { kind: 'curve', only: 'underground' }) }],
  ]
  assert.equal(spoil(() => {}), '')
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})

test('东西线：只有浦安到妙典能到 100，地下段最高 80', () => {
  const city = cityOf(readFiles('tokyo')), localOf = new Map(city.network.stations.map(({ id, name }) => [id, name.local]))
  for (const { id, stops } of city.network.routes.filter(({ line }) => line === 'tozai')) {
    const rows = city.limits.routes[id]?.rows ?? [], at = (name: string): number => stops.find(({ station }) => localOf.get(station) === name)?.m ?? NaN
    const [from, to] = [at('浦安'), at('妙典')].sort((a, b) => a - b), kmhAt = (m: number) => rows.find(([toM]) => m < toM)?.[1] ?? NaN
    rows.forEach(([toM, kmh, , source], i) => { if (kmh === 100) { assert.equal(source, 'ja-tozai'); assert.ok((rows[i - 1]?.[0] ?? 0) >= (from ?? NaN) - 0.01 && toM <= (to ?? NaN) + 0.01, `${id} 到 ${toM}`) } })
    assert.ok(rows.some(([, kmh]) => kmh === 100), id)
    for (const name of ['高田馬場', '大手町', '茅場町', '東陽町']) assert.ok(kmhAt(at(name)) <= 80, `${id} ${name}`)
  }
})

test('千代田线北绫濑一段 60；新宿线每站进站 55；三田线三个弯各在自己那段里', () => {
  const city = cityOf(readFiles('tokyo')), localOf = new Map(city.network.stations.map(({ id, name }) => [id, name.local]))
  const mAt = (id: string, name: string): number => city.network.routes.find((route) => route.id === id)?.stops.find(({ station }) => localOf.get(station) === name)?.m ?? assert.fail(name)
  const kmhAt = (id: string, m: number): number => city.limits.routes[id]?.rows.find(([toM]) => m < toM)?.[1] ?? assert.fail(`${id} ${m}`)
  for (const { id, stops } of city.network.routes.filter(({ line }) => line === 'chiyoda')) {
    const [a, b] = [mAt(id, '綾瀬'), mAt(id, '北綾瀬')].sort((x, y) => x - y)
    for (let m = (a ?? 0) + 1; m < (b ?? 0); m += 50) assert.ok(kmhAt(id, m) <= 60, `${id} ${m}`)
    assert.equal(Math.max(...(city.limits.routes[id]?.rows ?? []).map(([, kmh]) => kmh)), 80)
    assert.equal(stops.length, 20)
  }
  for (const { id, stops } of city.network.routes.filter(({ line }) => line === 'shinjuku')) for (const { m } of stops.slice(1)) for (const back of [1, 100, 190]) assert.ok(kmhAt(id, m - back) <= 55, `${id} ${m}`)
  for (const { id } of city.network.routes.filter(({ line }) => line === 'mita')) for (const [from, to, kmh] of [['志村坂上', '志村三丁目', 60], ['志村三丁目', '蓮根', 50], ['蓮根', '西台', 40]] as const) {
    const [a = 0, b = 0] = [mAt(id, from), mAt(id, to)].sort((x, y) => x - y), rows = city.limits.routes[id]?.rows ?? []
    const own = rows.flatMap(([toM, limit, , source], i) => (source === 'ja-mita' && toM > a && toM <= b ? [{ limit, lengthM: toM - (rows[i - 1]?.[0] ?? 0) }] : []))
    assert.deepEqual(own.map(({ limit }) => limit), [kmh], `${id} ${from}`)
    assert.ok((own[0]?.lengthM ?? Infinity) < 400, '只套在弯上，不套整段')
  }
})

test('广州 3、14、21 号线按实际运营的 115 和 110，西郊线按 45', () => {
  const guangzhou = cityOf(readFiles('guangzhou')), beijing = cityOf(readFiles('beijing')), most = (city: typeof beijing, line: string): number[] => city.network.routes.filter((route) => route.line === line).map(({ id }) => Math.max(...(city.limits.routes[id]?.rows ?? []).map(([, kmh]) => kmh)))
  for (const line of ['3b', '14', '14b', '21']) for (const kmh of most(guangzhou, line)) assert.equal(kmh, 115, line)
  const rows = guangzhou.limits.routes['3-haibang-to-airport-north']?.rows ?? [], at = guangzhou.network.routes.find(({ id }) => id === '3-haibang-to-airport-north')?.stops.find(({ station }) => station === '3/tiyu-xilu')?.m ?? NaN
  for (const [toM, kmh] of rows) assert.ok(kmh <= (toM > at + 0.01 ? 110 : 115), String(toM))
  for (const kmh of most(beijing, 'xijiao')) assert.equal(kmh, 45)
})
