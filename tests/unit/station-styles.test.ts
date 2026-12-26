import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { rides } from '../../src/line/metro-rides.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { styleProblems } from '../../src/line/station-styles-check.ts'
import { createStationStyles, loadStationStyles, type StationStyle } from '../../src/line/station-styles.ts'

const RIDES = rides()

// 车站造型的登记：19 条线首页短程各有认得出的站，出处和限制写清楚；别的站按站名推定，来回都一样。

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const network = read('network') as ShanghaiNetwork, raw = read('metro-stations'), styles = createStationStyles(raw)
const problemsOf = (data: unknown) => styleProblems(data, network, RIDES)
/** 改坏一份副本 */
type Loose = Record<string, any> // 只在这里随意改 JSON
const spoiled = (change: (copy: Loose) => void): string[] => { const copy = structuredClone(raw) as Loose; change(copy); return problemsOf(copy) }
/** 不算颜色的造型 */
const shapeOf = ({ roof, wall, post, sights }: StationStyle) => [roof, wall, post, ...sights].join()

test('登记没有问题；改坏的副本都查得出来', () => {
  assert.deepEqual(problemsOf(raw), [])
  const cases: readonly [string, (copy: Loose) => void, RegExp][] = [
    ['不认得的顶', (c) => { c.stations[0].roof = 'castle' }, /roof/],
    ['没有这座站', (c) => { c.stations[0].at = ['1/nowhere'] }, /没有车站/],
    ['一座站写两次', (c) => { c.stations.push(structuredClone(c.stations[0])) }, /不止一次/],
    ['来源不存在', (c) => { c.stations[0].source = 'x' }, /来源/],
    ['造型写成公开', (c) => { c.stations[0].level = 'public' }, /推定/],
    ['没写限制', (c) => { c.stations[0].limit = '' }, /限制/],
    ['来源没有日期', (c) => { delete Object.values<Loose>(c.sources)[0]?.date }, /来源/],
    ['颜色不对', (c) => { c.stations[0].ink = ['#12'] }, /颜色/],
    ['少了一条线', (c) => { c.stations = c.stations.filter((s: Loose) => !s.at.some((id: string) => id.startsWith('13/'))) }, /13 .*短程/],
    ['只换颜色', (c) => { const own = c.stations.find((s: Loose) => s.at.includes('13/shanghai-natural-history-museum')); own.wall = 'panel'; own.roof = 'coffer'; own.post = 'square'; own.sights = [] }, /认不出/],
  ]
  for (const [name, change, expected] of cases) assert.match(spoiled(change).join('\n'), expected, name)
  assert.deepEqual(problemsOf({ schema: 'x' }), ['格式不对'])
})

test('19 条线的短程各有一座以上认得出的站，造型互不相同', () => {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), shapes = new Map<string, string>()
  for (const ride of RIDES) {
    const own = network.stations.filter(({ id, line }) => line === ride.line && ride.stations.includes(names.get(id) ?? '')).map(({ id }) => styles.styleOf(id)).filter(({ isKnown }) => isKnown)
    assert.ok(own.length > 0, `${ride.name}没有`)
    const fresh = own.find((style) => !shapes.has(shapeOf(style)))
    assert.ok(fresh, `${ride.name}和别的线一样`)
    shapes.set(shapeOf(fresh), ride.id)
  }
  assert.equal(shapes.size, 19)
})

test('没有登记的站：地下、高架各有几种样子，同名同样，每次都一样，相邻的站大多不同', () => {
  const ids = network.stations.map(({ id }) => id), plain = ids.filter((id) => !styles.styleOf(id).isKnown), again = createStationStyles(structuredClone(raw))
  assert.ok(plain.length > 400)
  assert.ok(new Set(plain.map((id) => shapeOf(styles.styleOf(id, 'under')))).size >= 12)
  assert.ok(new Set(plain.map((id) => shapeOf(styles.styleOf(id, 'open')))).size >= 8)
  for (const id of plain) assert.deepEqual(styles.styleOf(id, 'under'), again.styleOf(id, 'under'))
  assert.deepEqual(styles.styleOf('1/xujiahui', 'under'), styles.styleOf('9/xujiahui', 'under'))
  let same = 0, pairs = 0
  for (const { line, stops } of network.routes) if (network.lines.some(({ id }) => id === line)) stops.forEach(({ station }, i) => { const next = stops[i + 1]; if (next) { pairs++; if (shapeOf(styles.styleOf(station, 'under')) === shapeOf(styles.styleOf(next.station, 'under'))) same++ } })
  assert.ok(same / pairs < 0.12, `${same} / ${pairs}`)
})

test('读不到、格式不对都说清是哪一份', async () => {
  await assert.rejects(loadStationStyles(() => Promise.reject(new Error('HTTP 404'))), /车站造型没有读到（metro-stations\.json）：HTTP 404/)
  await assert.rejects(loadStationStyles(() => Promise.resolve({ schema: 'x' })), /车站造型.*格式不对/)
  assert.equal((await loadStationStyles(() => Promise.resolve(raw))).styleOf('17/xicen').isKnown, true)
})
