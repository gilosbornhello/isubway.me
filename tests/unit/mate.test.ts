import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gapsOf, isBetter, mateKeyOf, mateScore, pointsOf, widestOf, type Mate } from '../../src/app/mate.ts'
import { addTrip, EMPTY_JOURNAL, type CurvePoint, type StopRecord, type TripRecord, type TripSetup } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { createStore, type StorageLike } from '../../src/app/store.ts'

const SETUP: TripSetup = { route: 'r', service: null, from: '1/a', to: '1/c', train: 'x', mode: 'limits', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } }
const mate = (more: Partial<Mate> = {}): Mate => ({ trip: 'r|a', hash: 'h', at: '2026-12-25T01:00Z', from: '甲', to: '丙', score: 80, stops: [{ station: '1/a', atS: 0, errorM: null }, { station: '1/b', atS: 100, errorM: 0.1 }, { station: '1/c', atS: 250, errorM: -0.2 }], points: [[0, 0, 0], [1000, 30.5, 100]], ...more })
/** 只装得下 room 个字 */
function memory(room = Infinity): StorageLike & { readonly map: Map<string, string>; size(): number } {
  const map = new Map<string, string>(), size = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0)
  return { map, size, get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, getItem: (key) => map.get(key) ?? null, removeItem: (key) => { map.delete(key) }, setItem(key, value) { if (size() - (map.get(key)?.length ?? -key.length) + value.length > room) throw new Error('满了'); map.set(key, value) } }
}

test('有一样不同就不是同一趟；种子、几点钟和开门侧不算', () => {
  const key = mateKeyOf(SETUP, false), others = [{ route: 'q' }, { service: 'express' as const }, { from: '1/b' }, { to: '1/b' }, { train: 'y' }, { mode: 'easy' as const }, { sky: { weather: 'rain' as const, hour: 'day' as const } }]
  assert.equal(new Set([key, mateKeyOf(SETUP, true), ...others.map((own) => mateKeyOf({ ...SETUP, ...own }, false))]).size, others.length + 2)
  assert.equal(mateKeyOf({ ...SETUP, seed: 9, choosesSide: true, sky: { weather: 'clear', hour: 'night' } } as TripSetup, false), key)
})

test('分高的留下；同分看停准，再一样留先开的；没有分的总换成新的', () => {
  const worse = mate({ stops: mate().stops.map((stop) => ({ ...stop, errorM: 0.25 })) })
  assert.deepEqual([isBetter(mate({ score: 81 }), mate()), isBetter(mate({ score: 79 }), mate()), isBetter(mate(), worse), isBetter(worse, mate()), isBetter(mate(), mate())], [true, false, true, false, false])
  assert.equal(isBetter(mate({ score: null }), mate({ score: null })), true)
  const stop = (planS: number | null, arriveS: number): StopRecord => ({ station: 's', m: 0, errorM: 0, plan: planS === null ? null : { arriveS: planS, departS: null }, fact: { arriveS, departS: null } }), stops = [stop(null, 0), stop(100, 101), stop(200, 300)]
  assert.deepEqual([mateScore({ isTimed: true, stops }, 77), mateScore({ isTimed: true, stops }, null), mateScore({ isTimed: false, stops }, null)], [77, 50, null])
})

test('到站差几秒、差得最多的是哪一段；有一遍没开门的站空着', () => {
  const now = mate({ stops: [{ station: '1/a', atS: 0, errorM: null }, { station: '1/b', atS: 103, errorM: 0 }, { station: '1/c', atS: 246, errorM: 0 }] })
  assert.deepEqual([gapsOf(now, mate()), widestOf(gapsOf(now, mate()))], [[0, 3, -4], { index: 2, gapS: -7 }])
  assert.deepEqual(gapsOf(now, mate({ stops: mate().stops.map((stop, i) => (i === 1 ? { ...stop, atS: null } : stop)) })), [0, null, -4])
})

test('一条不超过十 KB，头尾两点都在', () => {
  const points = Array.from({ length: 5000 }, (_, i): CurvePoint => [i * 11.3, 79.9, 80, -100, i * 0.7]), own = pointsOf(points)
  assert.deepEqual([own[0]?.[0], own.at(-1)?.[0]], [0, Math.round(4999 * 11.3)])
  assert.ok(JSON.stringify(mate({ points: own })).length < 10_000)
})

test('一座城二十条，各城合计三十万字；到了就不收，旧的一条不少，玩家同意才换', () => {
  const storage = memory(), store = createJournalStore(() => storage)
  for (let i = 0; i < 20; i++) assert.ok(store.saveMate(mate({ trip: `t${i}`, at: `2026-12-${String(25 - i).padStart(2, '0')}` })))
  assert.deepEqual([store.saveMate(mate({ trip: 'new' })), store.saveMate(mate({ trip: 't3', score: 90 })), store.loadMate('t3')?.score, store.oldestMate('new')?.trip], [false, true, 90, 't19'])
  store.dropMate(store.oldestMate('new') ?? assert.fail())
  assert.deepEqual([store.saveMate(mate({ trip: 'new' })), store.loadMate('t19'), store.loadMate('new')], [true, null, mate({ trip: 'new' })])
  // 别的城占满了合计的份，也不收，先问各城里最旧的
  storage.map.clear()
  storage.map.set('itrain:v1:tokyo:mate:old', JSON.stringify(mate({ trip: 'old', at: '2025-01-01', points: Array.from({ length: 30_000 }, () => [1000, 30.5, 100] as const) })))
  assert.deepEqual([store.saveMate(mate()), store.oldestMate('r|a')?.trip], [false, 'old'])
})

test('浏览器存满了：成绩、存档、章和录带一样不少，只丢上次的虚线', () => {
  const storage = memory(60_000), store = createJournalStore(() => storage)
  const trip: TripRecord = { id: 'a', at: '2026-12-25T01:00Z', line: '1', setup: SETUP, km: 1, seconds: 100, autoS: 0, isTimed: false, stops: [], points: [] }
  assert.ok(store.update((journal) => addTrip({ ...journal, lit: { '1/a~1/b': 3 } }, trip)))
  store.saveTape('a', { key: 'k', text: 'f'.repeat(1000), hash: 'h' })
  store.saveStamps({ of: 19, lines: { 1: { kind: 'own', name: '1 号线', colour: '#f00', stations: 28, on: '2026-12-25' } } })
  storage.setItem('itrain:v1:curves', 'x'.repeat(20_000))
  storage.setItem('itrain:v1:best:1:0-2', 'y'.repeat(60_000 - storage.size() - 'itrain:v1:best:1:0-2'.length))
  const names = (): string[] => [...storage.map.keys()].filter((key) => !key.endsWith('curves')).sort(), before = names(), kept = before.map((key) => storage.map.get(key))
  // 第一条挤掉虚线放得下，后来的放不下
  const big = { points: Array.from({ length: 900 }, () => [1000, 30.5, 100] as const) }
  assert.deepEqual([store.saveMate(mate({ trip: 'one', ...big })), store.saveMate(mate({ trip: 'two', ...big }))], [true, false])
  assert.deepEqual(before.map((key) => storage.map.get(key)), kept)
  assert.deepEqual([store.load().trips, store.load().lit['1/a~1/b'], store.loadTape('a')?.text.length, store.loadStamps('shanghai')?.of], [1, 3, 1000, 19])
  assert.notEqual(store.load(), EMPTY_JOURNAL)
  createStore(() => storage).clear()
  assert.equal(storage.map.size, 0)
})

test('本站合计到三百八十万字，录带和比较用的都不再收，手册照存', () => {
  const storage = memory(5_000_000), store = createJournalStore(() => storage)
  storage.setItem('itrain:v1:reports', 'r'.repeat(3_799_000))
  assert.deepEqual([store.saveTape('a', { key: 'k', text: 'f'.repeat(2000), hash: 'h' }), store.saveMate(mate({ points: Array.from({ length: 300 }, () => [1000, 30.5, 100] as const) })), store.update((journal) => ({ ...journal, trips: 5 }))], [false, false, true])
})
