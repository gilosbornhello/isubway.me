import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { rides } from '../../src/line/metro-rides.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { streetProblems } from '../../src/line/street-scenes-check.ts'
import { createStreetScenes, STREETS_CONFIG } from '../../src/line/street-scenes.ts'

const RIDES = rides()

// 沿途街景的登记表：每条线的每个区间恰好一种，说到的事实能从资料核对，写错了会报出是哪一段。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), city = read<ShanghaiCity>('city'), routes = createShanghaiRoutes(network), scenes = createStreetScenes(network)
/** 磁浮单列，不登记 */
const mapped = network.routes.filter((route) => network.lines.some(({ id }) => id === route.line))
const check = (data: unknown) => streetProblems(data, { network, city, routes })
interface Row { from: string; to: string; kind: string; facts: string[]; source: string; basis: string }
interface Raw { schema: string; street: Record<string, unknown>; kinds: Record<string, Record<string, unknown> & { front: Record<string, number> }>; lines: Record<string, Row[]> }
/** 只改副本，原文件不动 */
const spoilt = (change: (raw: Raw) => void): string => {
  const raw = structuredClone(STREETS_CONFIG) as Raw
  change(raw)
  return check(raw).join('\n')
}
const rowOf = (raw: Raw, line: string, index = 0): Row => raw.lines[line]?.[index] ?? assert.fail(`${line} ${index}`)

test('19 条线、44 条交路的每个区间都登记了，写到的事实都和资料对得上', () => {
  assert.deepEqual(check(STREETS_CONFIG), [])
  assert.equal(mapped.length, 44)
})

test('上下行同一区间是同一种街景；沿途会变，不是一条线一种', () => {
  for (const { id, opposite, stops, loop, line } of mapped) {
    const pairs = stops.map(({ station }, i) => [station, (stops[i + 1] ?? (loop ? stops[0] : undefined))?.station] as const), kinds = new Set<string>()
    for (const [a, b] of pairs) {
      if (b === undefined) continue
      const kind = scenes.between(a, b)
      assert.equal(kind, scenes.between(b, a), `${id} ${a}`)
      kinds.add(kind.id)
    }
    assert.ok(kinds.size >= (line === 'pujiang' ? 4 : 5), `${id} 只有 ${[...kinds].join()}`)
    assert.ok(network.routes.some((route) => route.id === opposite))
  }
})

test('19 趟首页短程各有登记，重点几段是该有的样子', () => {
  const kindsOf = (id: string) => {
    const { route, from, to } = RIDES.find((ride) => ride.id === id) ?? assert.fail(id), stations = routes.route(route).info.stops.map(({ station }) => station), i = stations.indexOf(from), j = stations.indexOf(to)
    return stations.slice(i, j).map((station, k) => scenes.between(station, stations[i + k + 1] ?? '').id)
  }
  for (const { id } of RIDES) assert.ok(kindsOf(id).length > 0, id)
  for (const [id, kind] of [['3', 'avenue'], ['4', 'centre'], ['5', 'field'], ['6', 'avenue'], ['10', 'port'], ['16', 'field'], ['17', 'field'], ['pujiang', 'field'], ['2', 'river'], ['14', 'river']] as const) assert.ok(kindsOf(id).includes(kind), `${id}：${kindsOf(id).join()}`)
  assert.equal(scenes.between('5/jiangchuan-road', '5/xidu').id, 'river', '5 号线过江段')
})

test('改坏的副本会报出是哪一段、错在哪里', () => {
  assert.match(spoilt((raw) => { raw.schema = 'x' }), /格式不对/)
  assert.match(spoilt((raw) => { raw.lines['3']?.splice(4, 1) }), /3：dabaishu 至 chifeng-road 没有登记/)
  assert.match(spoilt((raw) => { rowOf(raw, '3', 4).from = 'south-changjiang-road' }), /3：.*登记了不止一次/)
  assert.match(spoilt((raw) => { rowOf(raw, '17').to = 'nowhere' }), /17：没有一条交路同时经过/)
  assert.match(spoilt((raw) => { rowOf(raw, '16').kind = 'desert' }), /16：没有 desert/)
  assert.match(spoilt((raw) => { rowOf(raw, '1').facts = ['overRiver'] }), /1：fujin-road.*不符合 overRiver/)
  assert.match(spoilt((raw) => { rowOf(raw, '1').facts = ['magic'] }), /不认得 magic/)
  assert.match(spoilt((raw) => { rowOf(raw, '5').basis = '' }), /5：.*依据/)
  assert.match(spoilt((raw) => { rowOf(raw, '5').source = 'hearsay' }), /5：.*来源/)
  assert.match(spoilt((raw) => { delete raw.lines['18'] }), /18：没有登记/)
  assert.match(spoilt((raw) => { const { field } = raw.kinds; if (field) field.front = { crop: 0.4 } }), /field：.*之和/)
  assert.match(spoilt((raw) => { const { field } = raw.kinds; if (field) field.carsPerKm = -3 }), /field：.*carsPerKm/)
  assert.match(spoilt((raw) => { const { field } = raw.kinds; if (field) field.front = { castle: 1 } }), /field：.*castle/)
  assert.match(spoilt((raw) => { raw.street.halfM = 'wide' }), /street：halfM/)
  assert.match(spoilt((raw) => { raw.street.level = 'public' }), /street：.*推定/)
  assert.throws(() => scenes.between('3/dabaishu', '5/xidu'), /没有登记/)
})
