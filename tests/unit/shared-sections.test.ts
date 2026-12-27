import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sectionsIn, wayThrough } from '../../src/app/handbook-sections.ts'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { addArrival, EMPTY_JOURNAL, litKey, sectionsBetween, settleShared, sharedSections, type Arrival, type Journal, type LineBest } from '../../src/app/journal.ts'
import { linesFor } from '../../src/line/joined-lines.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'

// 两条线共用的区间两条线都有，开哪条线就记哪条线。四座城每条线都要能点满。

const CITIES = ['shanghai', 'shenzhen', 'guangzhou', 'beijing'] as const
function cityOf(id: string) {
  const network = JSON.parse(readFileSync(`data/${id}/network.json`, 'utf8')) as MetroNetwork, { routes } = roamingOf(network)
  return { network, routes, shared: sharedSections(routes), sections: sectionsIn(routes, createShanghaiRoutes(network)) }
}
const shenzhen = cityOf('shenzhen'), KEY = [...shenzhen.shared.keys()][0] ?? assert.fail('深圳 2、8 号线共用几段')
const best: LineBest = { stop: { errorM: 0.1, station: 'x' }, gap: null, trip: null }
const old = (lines: readonly string[]): Journal => ({ ...EMPTY_JOURNAL, lit: { [KEY]: 3, '2/a~2/b': 1 }, watched: { [KEY]: 1 }, lines: Object.fromEntries(lines.map((line) => [line, best])) })
const ARRIVAL: Arrival = { line: '8', fleet: 'x', station: 'x', sections: [], manualM: 900, autoM: 0, errorM: 0, isOwnStop: true, gapS: null }

for (const city of CITIES) test(`${city}：每条线都有区间，照手册逐段开过去，每条线都点得满`, () => {
  const { network, routes, shared, sections } = cityOf(city)
  let journal = EMPTY_JOURNAL
  for (const { id, line, a, b } of sections) for (const [from, to] of [[a, b], [b, a]] as const) {
    const way = wayThrough(routes, from, to, line), route = routes.find((own) => own.id === way?.route) ?? assert.fail(`${line} ${from} → ${to} 没有交路`)
    assert.ok(linesFor(network, route).includes(line), `${line} 号线的 ${id} 开的是 ${route.id}`)
    journal = addArrival(journal, { ...ARRIVAL, line: route.line, sections: sectionsBetween(route, from, to).map((key) => litKey(shared, route.line, key)) })
  }
  for (const { id } of network.lines) {
    const own = sections.filter(({ line }) => line === id)
    // 只能看的线没有交路
    if (own.length === 0) assert.ok(!routes.some((route) => linesFor(network, route).includes(id)), `${id} 号线永远是 0/0`)
    assert.deepEqual(own.filter((section) => journal.lit[section.id] !== 2).map((section) => section.id), [], id)
  }
  assert.equal(new Set(sections.map(({ id }) => id)).size, sections.length)
  console.log(`${city} 共用 ${shared.size} 段`)
})

test('深圳 8 号线自己有区间；开 8 号线只亮 8 号线，开 2 号线只亮 2 号线', () => {
  const { sections, shared } = shenzhen, of = (line: string) => sections.filter((own) => own.line === line)
  assert.deepEqual([of('2').length, of('8').length, shared.size], [42, 6, 6])
  const { lit } = addArrival(EMPTY_JOURNAL, { ...ARRIVAL, sections: [litKey(shared, '8', KEY)] })
  assert.deepEqual([of('2'), of('8')].map((own) => own.filter(({ id }) => lit[id]).length), [0, 1])
})

test('旧记录没写线路：只开过其中一条线就归它，两条都开过就单放着，不替玩家认', () => {
  const { shared } = shenzhen
  assert.deepEqual(settleShared(old(['8']), shared).lit, { '2/a~2/b': 1, [`8:${KEY}`]: 3 })
  assert.deepEqual(settleShared(old(['8']), shared).watched, { [`8:${KEY}`]: 1 })
  assert.deepEqual(settleShared(old(['2', '8']), shared).lit, { '2/a~2/b': 1, [`?:${KEY}`]: 3 })
  assert.deepEqual(settleShared(old([]), shared).lit, { '2/a~2/b': 1, [`?:${KEY}`]: 3 })
  const settled = settleShared(old(['2', '8']), shared)
  assert.equal(settleShared(settled, shared), settled, '收过一次就不再动')
  // 归好以后再开，次数接着加
  const more = addArrival(settleShared(old(['8']), shared), { ...ARRIVAL, sections: [litKey(shared, '8', KEY)] })
  assert.equal(more.lit[`8:${KEY}`], 4)
})

test('纽约 4、5 号线同一股轨道：开 4 号线只亮 4 号线的段，5 号线照旧是暗的', () => {
  const { routes, shared, sections } = cityOf('newyork'), route = routes.find(({ line }) => line === '4') ?? assert.fail('4 号线')
  const from = route.stops[0]?.station ?? '', to = route.stops.at(-1)?.station ?? '', { lit } = addArrival(EMPTY_JOURNAL, { ...ARRIVAL, line: '4', sections: sectionsBetween(route, from, to).map((key) => litKey(shared, '4', key)) })
  const linesLit = new Set(sections.filter(({ id }) => lit[id]).map(({ line }) => line))
  assert.deepEqual([[...linesLit], Object.keys(lit).length], [['4'], route.stops.length - 1])
})
