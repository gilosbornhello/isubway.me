import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { EMPTY_JOURNAL, litKey, networkSections, sectionKey, sectionsOf, sharedSections } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { addStamps, cityBooks, progressOf, stampNow } from '../../src/app/passport.ts'
import type { StorageLike } from '../../src/app/store.ts'
import { createStore } from '../../src/app/store.ts'
import { openCity, resetCity } from '../../src/line/city-facts.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const shanghai = read('shanghai/network.json') as MetroNetwork
function memory(): StorageLike & { readonly map: Map<string, string>; isFull: boolean } {
  const map = new Map<string, string>()
  return { map, isFull: false, get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, getItem: (key) => map.get(key) ?? null, removeItem: (key) => { map.delete(key) }, setItem(key, value) { if (this.isFull) throw new Error('满了'); map.set(key, value) } }
}
const lit = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, 1]))
const all = networkSections(shanghai.routes, shanghai.lines.map(({ id }) => id)), sectionsOn = (line: string) => all.get(line) ?? assert.fail(line)
/** 上海 1 号线有司机值守，浦江线车上没有人；都算自动驾驶的线 */
const at = (line: string, journal: Parameters<typeof progressOf>[0]) => progressOf(journal, shanghai).find((own) => own.line === line) ?? assert.fail(line)
afterEach(() => resetCity())

test('每一段都开过才盖章；差一段不盖；看着系统开的只在自动驾驶的线上算', () => {
  const keys = sectionsOn('1')
  assert.deepEqual([at('1', { lit: lit(keys.slice(1)), watched: {} }).left, at('1', { lit: lit(keys.slice(1)), watched: {} }).kind], [1, null])
  assert.equal(at('1', { lit: lit(keys), watched: {} }).kind, 'own')
  assert.equal(at('1', { lit: lit(keys.slice(1)), watched: lit(keys.slice(0, 1)) }).kind, 'watch')
  assert.equal(progressOf(EMPTY_JOURNAL, shanghai).length, shanghai.lines.length)
})

test('东京：司机自己开的线和等级没有查到的线，看过不算；只能看的线不进分母', () => {
  const pack = read('tokyo/metro-cabs.json') as { readonly lines: Readonly<Record<string, { readonly way: { readonly value: string; readonly level: string } }>> }, network = read('tokyo/network.json') as MetroNetwork
  openCity({ id: 'tokyo', files: { 'metro-cabs': pack }, viewOnly: { ginza: '试一试' } })
  const seen = progressOf({ lit: {}, watched: lit([...networkSections(network.routes, network.lines.map(({ id }) => id)).values()].flat()) }, network)
  assert.equal(seen.length, network.lines.length - 1)
  for (const { line, kind } of seen) { const way = pack.lines[line]?.way; assert.equal(kind, way?.level !== 'unknown' && way?.value !== 'GoA1' ? 'watch' : null, line) }
  assert.ok(seen.some(({ kind }) => kind === null) && seen.some(({ kind }) => kind === 'watch'))
})

test('章不收回：线路变长也留着，站数是盖章那天的；值守的章能换成亲手的，反过来不换', () => {
  const watched = { line: '1', sections: 3, left: 0, stations: 4, kind: 'watch' as const }, first = addStamps(null, [watched], shanghai.lines, '2026-12-25').stamps
  const longer = addStamps(first, [{ ...watched, sections: 5, left: 2, stations: 6, kind: null }], shanghai.lines, '2027-01-01')
  assert.deepEqual([longer.fresh, longer.stamps.lines['1']?.stations], [[], 4])
  const own = addStamps(first, [{ ...watched, kind: 'own' }], shanghai.lines, '2027-01-02')
  assert.deepEqual([own.fresh.length, own.stamps.lines['1']?.kind, own.stamps.lines['1']?.on], [1, 'own', '2027-01-02'])
  assert.equal(addStamps(own.stamps, [watched], shanghai.lines, '2027-01-03').fresh.length, 0)
})

test('以前开过的补盖；没存下时手册不丢，下次再补；各城分开存，删手册一起删，清除本机数据也清', () => {
  const storage = memory(), store = createJournalStore(() => storage)
  store.update((journal) => ({ ...journal, lit: lit(sectionsOn('pujiang')) }))
  storage.isFull = true
  assert.equal(stampNow(store, shanghai).length, 1)
  assert.deepEqual([store.loadStamps('shanghai'), Object.keys(store.load().lit).length], [null, sectionsOn('pujiang').length])
  storage.isFull = false
  assert.deepEqual([stampNow(store, shanghai).length, stampNow(store, shanghai).length], [1, 0])
  storage.map.set('itrain:v1:tokyo:stamps', JSON.stringify({ of: 14, lines: {} }))
  storage.map.set('itrain:v1:shenzhen:stamps', '{"of":"坏的"}')
  const books = cityBooks(store)
  assert.deepEqual(['shanghai', 'tokyo', 'shenzhen'].map((id) => { const own = books.find((book) => book.id === id)?.stamps; return own ? [Object.keys(own.lines).length, own.of] : null }), [[1, 19], [0, 14], null])
  store.clear()
  assert.deepEqual([store.loadStamps('shanghai'), store.loadStamps('tokyo')?.of], [null, 14])
  createStore(() => storage).clear()
  assert.equal(storage.map.size, 0)
})

/** 照资料开一座城，逐段开过这条线 */
function cityWith(id: string) {
  const network = read(`${id}/network.json`) as MetroNetwork
  openCity({ id, files: { 'metro-cabs': read(`${id}/metro-cabs.json`) as { readonly lines: Readonly<Record<string, unknown>> } }, viewOnly: {} })
  const { routes } = roamingOf(network), shared = sharedSections(routes), keysOf = (line: string) => [...new Set(routes.filter((route) => route.line === line).flatMap((route) => sectionsOf(route).map(([a, b]) => litKey(shared, line, sectionKey(a, b)))))]
  return { network, shared, keysOf, stamped: (journal: Parameters<typeof progressOf>[0]) => progressOf(journal, network).flatMap(({ line, kind }) => (kind === null ? [] : [line])) }
}
const BEST = { stop: null, gap: null, trip: null }

test('纽约 4、5 号线同一股轨道：开完 4 号线只盖 4 号线的章，5 号线一段也不少差', () => {
  const { network, keysOf, stamped } = cityWith('newyork'), journal = { lit: lit(keysOf('4')), watched: {} }
  assert.deepEqual(stamped(journal), ['4'])
  const five = progressOf(journal, network).find(({ line }) => line === '5')
  assert.deepEqual([five?.left, five?.sections], [keysOf('5').length, keysOf('5').length])
  assert.deepEqual(stamped({ lit: lit([...keysOf('4'), ...keysOf('5')]), watched: {} }).sort(), ['4', '5'])
})

test('深圳 2、8 号线共用几段：各线各算；旧记录认不出线的只给开过的线算，不多盖也不漏盖', () => {
  const { keysOf, stamped, shared } = cityWith('shenzhen'), bare = [...shared.keys()]
  assert.equal(keysOf('8').length, bare.length, '8 号线整条都和 2 号线共用')
  assert.deepEqual(stamped({ lit: lit(keysOf('8')), watched: {} }), ['8'])
  assert.deepEqual(stamped({ lit: lit(keysOf('2')), watched: {} }), ['2'])
  // 旧记录的键没有线号
  const old = lit([...bare, ...keysOf('2').filter((key) => !key.includes(':'))])
  assert.deepEqual(stamped({ lit: old, watched: {}, lines: { 2: BEST } }), ['2'], '只开过 2 号线')
  assert.deepEqual(stamped({ lit: old, watched: {}, lines: { 2: BEST, 8: BEST } }).sort(), ['2', '8'], '两条都开过')
  assert.deepEqual(stamped({ lit: old, watched: {} }), [], '认不出就先不盖')
})
