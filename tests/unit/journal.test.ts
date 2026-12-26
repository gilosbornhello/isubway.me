import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { addArrival, addTrip, EMPTY_JOURNAL, networkSections, sectionsBetween, sectionsOf, type Arrival, type DutySave, type TripRecord } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { createStore, type StorageLike } from '../../src/app/store.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const network = JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork
const routeOf = (id: string) => network.routes.find((route) => route.id === id) ?? assert.fail(id)
const ARRIVAL: Arrival = { line: '1', fleet: 'x', station: '1/b', sections: ['1/a~1/b'], manualM: 900, autoM: 0, errorM: -0.2, isOwnStop: true, gapS: null }
const trip = (id: string, more: Partial<TripRecord> = {}): TripRecord => ({
  id, at: '2026-12-25T01:00Z', line: '1', setup: { route: 'r', service: null, from: '1/a', to: '1/b', train: 'x', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } }, km: 1, seconds: 100, autoS: 0, isTimed: true,
  stops: [{ station: '1/a', m: 0, errorM: null, plan: { arriveS: null, departS: 30 }, fact: { arriveS: null, departS: 31 } }, { station: '1/b', m: 1000, errorM: 0.1, plan: { arriveS: 130, departS: null }, fact: { arriveS: 133, departS: null } }],
  points: [[0, 0, null, 0, 0], [1000, 30.5, 60, -200, 100]], ...more,
})
/** 只装得下 room 个字 */
function memory(room = Infinity): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>(), size = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0)
  return { map, get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, getItem: (key) => map.get(key) ?? null, removeItem: (key) => { map.delete(key) }, setItem(key, value) { if (size() - (map.get(key)?.length ?? 0) + value.length > room) throw Object.assign(new Error('满'), { name: 'QuotaExceededError' }); map.set(key, value) } }
}

test('总段数从线网算：两个方向不重复，支线合并，环线首尾相接', () => {
  const lines = network.lines.map(({ id }) => id), sections = networkSections(network.routes, lines), of = (line: string) => sections.get(line)?.length
  assert.deepEqual([of('1'), of('4'), of('10'), of('11'), of('pujiang')], [27, 26, 36, 39, 5])
  // 没有分叉的线是站数减一，环线等于站数
  for (const { id, stations } of network.lines) assert.equal(of(id), id === '4' ? stations.length : stations.length - 1, id)
  assert.equal(sectionsOf(routeOf('4-inner')).length, 26)
})

test('从哪开到哪经过几段：大站车跳过的站也算，环线能跨过接头，绕一圈是全部，方向反了没有', () => {
  const line16 = routeOf('16-longyang-road-to-dishui-lake'), stops = line16.stops.map(({ station }) => station), loop = routeOf('4-inner'), ring = loop.stops.map(({ station }) => station)
  assert.equal(sectionsBetween(line16, stops[0] ?? '', stops[3] ?? '').length, 3)
  assert.deepEqual(sectionsBetween(line16, stops[3] ?? '', stops[0] ?? ''), [])
  assert.equal(sectionsBetween(loop, ring[24] ?? '', ring[1] ?? '').length, 3)
  assert.equal(sectionsBetween(loop, ring[5] ?? '', ring[5] ?? '').length, 26)
})

test('自己开过半才点亮；系统开的只算看过，不进最好成绩，也不收车型', () => {
  const own = addArrival(EMPTY_JOURNAL, ARRIVAL), seen = addArrival(own, { ...ARRIVAL, sections: ['1/b~1/c'], manualM: 100, autoM: 900, errorM: 0, station: '1/c' })
  assert.deepEqual([own.lit, own.lines['1']?.stop], [{ '1/a~1/b': 1 }, { errorM: -0.2, station: '1/b' }])
  assert.deepEqual([seen.lit, seen.watched, seen.fleets, seen.lines['1']?.stop?.errorM], [{ '1/a~1/b': 1 }, { '1/b~1/c': 1 }, { x: 1 }, -0.2])
  assert.deepEqual([seen.km, seen.autoKm], [1, 0.9])
  // 快到站才交给系统：路是自己开的，停准不是
  const handed = addArrival(own, { ...ARRIVAL, errorM: 0.01, isOwnStop: false, gapS: 0 })
  assert.deepEqual([handed.lit['1/a~1/b'], handed.lines['1']?.stop?.errorM, handed.lines['1']?.gap], [2, -0.2, null])
})

test('最近十趟，旧的让位；最好一趟先比准点份额，系统开过的不算', () => {
  let journal = EMPTY_JOURNAL
  for (let i = 0; i < 12; i++) journal = addTrip(journal, trip(`t${i}`))
  assert.deepEqual([journal.trips, journal.recent.length, journal.recent[0]?.id], [12, 10, 't2'])
  assert.deepEqual(journal.lines['1']?.trip, { from: '1/a', to: '1/b', called: 1, onTime: 1, meanS: 3 })
  assert.equal(addTrip(EMPTY_JOURNAL, trip('auto', { autoS: 5 })).lines['1'], undefined)
  assert.equal(addTrip(EMPTY_JOURNAL, trip('free', { isTimed: false })).lines['1'], undefined)
})

test('存了再读一样；坏的当没有，坏一趟只丢那一趟；和设置同一个前缀，一起清掉', () => {
  const storage = memory(), store = createJournalStore(() => storage)
  assert.ok(store.update((journal) => addTrip(addArrival(journal, ARRIVAL), trip('a'))))
  assert.deepEqual(createJournalStore(() => storage).load(), store.load())
  const raw = JSON.parse(storage.map.get('itrain:v1:journal') ?? '') as { recent: unknown[] }
  storage.map.set('itrain:v1:journal', JSON.stringify({ ...raw, recent: [...raw.recent, { id: 3 }], extra: '多出来的' }))
  const again = createJournalStore(() => storage).load()
  assert.deepEqual([again.recent.length, 'extra' in again], [1, false])
  storage.map.set('itrain:v1:journal', '{')
  assert.deepEqual(createJournalStore(() => storage).load(), EMPTY_JOURNAL)
  store.saveTape('a', { key: 'k', text: 'ff', hash: 'h' })
  createStore(() => storage).clear()
  assert.equal(storage.map.size, 0)
})

test('没开完的交路存了能读回来，存储用不了时不出错', () => {
  const duty: DutySave = {
    setup: trip('a').setup, startS: 28800, departS: 28830, legs: [{ route: 'r', stops: trip('a').stops }], tape: { key: 'k', text: '(5,0,0)', hash: 'h' },
    pilot: { state: { isOn: true, handle: 3, isBraking: false, isConfirmed: false, isGoing: true, isHeld: false, isChecked: false, waitTicks: 0 }, turns: [{ tick: 0, isOn: true }] },
    where: { line: '1', from: '1/a', to: '1/b', station: '1/b', isAt: false, lateS: 14 },
  }
  const store = createJournalStore(() => memory()), storage = memory(), real = createJournalStore(() => storage)
  assert.equal(store.loadDuty(), null)
  assert.ok(real.saveDuty(duty))
  assert.deepEqual(real.loadDuty(), duty)
  real.dropDuty()
  assert.equal(real.loadDuty(), null)
  const broken = createJournalStore(() => { throw new Error('禁用') })
  assert.deepEqual([broken.load(), broken.saveDuty(duty), broken.loadDuty(), broken.update((own) => own)], [EMPTY_JOURNAL, false, null, false])
})

test('存满时旧录带一条不删，玩家同意才丢最旧的；退出最近十趟的录带跟着走', () => {
  const storage = memory(9000), store = createJournalStore(() => storage), tape = { key: 'k', text: 'f'.repeat(2500), hash: 'h' }
  for (const id of ['a', 'b', 'c']) store.update((journal) => addTrip(journal, trip(id, { points: [] })))
  assert.deepEqual(['a', 'b', 'c'].map((id) => store.saveTape(id, tape)), [true, true, false])
  assert.deepEqual(['a', 'b', 'c'].map((id) => store.loadTape(id) !== null), [true, true, false], '没有问过就删了')
  assert.equal(store.oldestTape('c')?.id, 'a')
  store.dropTape('a')
  assert.ok(store.saveTape('c', tape))
  store.update((journal) => ({ ...journal, recent: journal.recent.filter(({ id }) => id !== 'b') }))
  store.saveTape('c', { ...tape, text: 'f' })
  assert.deepEqual([store.loadTape('b'), store.oldestTape('c')], [null, null])
})

test('录带合计有上限，到了就不再收', () => {
  const storage = memory(9_000_000), store = createJournalStore(() => storage), tape = { key: 'k', text: 'f'.repeat(700_000), hash: 'h' }
  for (const id of ['a', 'b']) store.update((journal) => addTrip(journal, trip(id, { points: [] })))
  assert.deepEqual([store.saveTape('a', tape), store.saveTape('b', tape), store.loadTape('a')?.text.length], [true, false, 700_000])
})

test('手册和录带里只有线路、时间、操作和成绩', () => {
  const storage = memory(), store = createJournalStore(() => storage)
  store.update((journal) => addTrip(addArrival(journal, ARRIVAL), trip('a')))
  store.saveTape('a', { key: 'k', text: 'ff', hash: 'h' })
  const fields = (key: string): string[] => Object.keys(JSON.parse(storage.map.get(key) ?? '') as object).sort(), [own] = store.load().recent
  assert.deepEqual(fields('itrain:v1:journal'), ['autoKm', 'fleets', 'km', 'lines', 'lit', 'recent', 'stations', 'trips', 'watched'])
  assert.deepEqual(fields('itrain:v1:tape:a'), ['hash', 'key', 'text'])
  assert.deepEqual(Object.keys(own ?? {}).sort(), ['at', 'autoS', 'id', 'isTimed', 'km', 'line', 'points', 'seconds', 'setup', 'stops'])
  assert.deepEqual(Object.keys(own?.setup ?? {}).sort(), ['busy', 'choosesSide', 'from', 'isUsual', 'mode', 'route', 'seed', 'service', 'sky', 'to', 'train'])
})
