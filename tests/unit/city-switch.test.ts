import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, test } from 'node:test'
import { createDrillStore } from '../../src/app/drill-store.ts'
import { addArrival, EMPTY_JOURNAL, type DutySave } from '../../src/app/journal.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { atlasPart } from '../../src/app/parts.ts'
import { createStore, type ReportRecord, type StorageLike } from '../../src/app/store.ts'
import { CITIES, cityHref, isMissingCity, openCities, withoutCity } from '../../src/line/cities.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openCity, resetCity } from '../../src/line/city-facts.ts'
import type { SourceList } from '../../src/ui/source-list.ts'
import { limitText } from '../../src/ui/text.metro-limits.zh.ts'
import { weatherText } from '../../src/ui/text.metro-weather.zh.ts'
import { text } from '../../src/ui/text.zh.ts'
import { formatSources, readCityPacks, sourceListOf } from '../../tools/station-sources.ts'

// 换城：文字跟着城市走，上海的一个字不变；存档各城一份，旧存档照常能读。
afterEach(() => resetCity())
const go = (id: string): void => { resetCity(id === 'shanghai' ? null : { id, name: '深圳', lines: 17, files: {} }) }
function memory(room = Infinity): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>(), size = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0)
  return { map, get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, getItem: (key) => map.get(key) ?? null, removeItem: (key) => { map.delete(key) }, setItem(key, value) { if (size() - (map.get(key)?.length ?? 0) + value.length > room) throw Object.assign(new Error('满'), { name: 'QuotaExceededError' }); map.set(key, value) } }
}

test('写到城市和条数的文字：上海和从前一字不差，深圳是深圳的', () => {
  const words = () => [text.home.title, text.home.lead, text.zoom.place(1), text.atlas.title, text.atlas.entry, atlasPart.name, text.atlas.entryNote, text.atlas.legend, text.atlas.loading(0.5), text.metro.loading(0.5), limitText.source, weatherText.basis]
  assert.deepEqual(words(), [
    '上海轨道交通', '19 条地铁和轻轨，另有磁浮，坐进驾驶室自己开。', '全上海', '上海全网', '上海全网', '上海全网', '19 条地铁和轻轨，另有磁浮，坐车看', '19 条地铁和轻轨，另有磁浮，都能漫游。带黄点的有一段能自己开。', '正在搭上海 50%', '正在搭上海 50%',
    '限速按弯道推定，不是各线真实限速。超速防护 19 条线用同一套游戏规则，不代表各线真实的信号制式。', '雨天露天段变滑。黏着系数 0.09、防滑装置留住九成都是推定，按公开资料折算，不是上海地铁的实测。洞里不受影响。',
  ])
  go('shenzhen')
  assert.deepEqual(words(), [
    '深圳轨道交通', '17 条地铁，坐进驾驶室自己开。', '全深圳', '深圳全网', '深圳全网', '深圳全网', '17 条地铁，坐车看', '17 条线都能漫游。', '正在搭深圳 50%', '正在搭深圳 50%',
    '限速按弯道推定，不是各线真实限速。超速防护 17 条线用同一套游戏规则，不代表各线真实的信号制式。', '雨天露天段变滑。黏着系数 0.09、防滑装置留住九成都是推定，按公开资料折算，不是深圳地铁的实测。洞里不受影响。',
  ])
})

test('同名的站在两座城各记各的：手册、没开完的交路、录像、曲线、练习', () => {
  const storage = memory(), station = '2/century-avenue'
  const arrive = (manualM: number) => createJournalStore(() => storage).update((own) => addArrival(own, { line: '2', fleet: 'x', station, sections: ['2/a~2/b'], manualM, autoM: 0, errorM: 0.1, isOwnStop: true, gapS: null }))
  const duty: DutySave = {
    setup: { route: 'r', service: null, from: '1/a', to: '1/b', train: 'x', mode: 'easy', isUsual: false, choosesSide: false, busy: 'calm', seed: 7, sky: { weather: 'clear', hour: 'day' } },
    startS: 0, departS: 0, legs: [], tape: { key: 'k', text: '', hash: 'h' }, pilot: null, where: { line: '2', from: '甲', to: '乙', station: '世纪大道', isAt: true, lateS: 0 },
  }
  const curve = (hash: string) => ({ trip: '2:all:2/a>2/b', hash, points: [] })
  arrive(900)
  createJournalStore(() => storage).saveDuty(duty)
  createJournalStore(() => storage).saveTape('a', { key: 'k', text: 'ff', hash: 'h' })
  createStore(() => storage).saveCurve(curve('上海'))
  createDrillStore(storage).offer('eco:2', 5)
  const before = [...storage.map]
  assert.deepEqual([...storage.map.keys()].sort(), ['itrain:v1:curves', 'itrain:v1:drills', 'itrain:v1:duty', 'itrain:v1:journal', 'itrain:v1:tape:a'], '上海的键不变，旧存档照常能读')

  go('shenzhen')
  const own = createJournalStore(() => storage)
  assert.deepEqual([own.load(), own.loadDuty(), own.loadTape('a'), createStore(() => storage).loadCurve(curve('').trip), createDrillStore(storage).best('eco:2')], [EMPTY_JOURNAL, null, null, null, null])
  arrive(100)
  own.saveTape('b', { key: 'k', text: 'ee', hash: 'h' })
  createStore(() => storage).saveCurve(curve('深圳'))
  createDrillStore(storage).offer('eco:2', 9)
  assert.equal(createJournalStore(() => storage).load().km, 0.1)
  assert.ok(own.clear())
  assert.deepEqual([...storage.map].filter(([key]) => !key.includes(':shenzhen:')), before, '深圳怎么开、怎么清手册，上海的都没有动')

  go('shanghai')
  assert.equal(createJournalStore(() => storage).load().km, 0.9)
  assert.ok(createStore(() => storage).clear())
  assert.equal(storage.map.size, 0, '清除本机数据：各城的都删掉')
})

test('录像：别的城录满了，这座城还能录；各城加起来有上限', () => {
  const storage = memory(), tape = (letters: number) => ({ key: 'k', text: 'f'.repeat(letters), hash: 'h' })
  assert.equal(createJournalStore(() => storage).saveTape('a', tape(1_200_000)), true)
  go('shenzhen')
  assert.equal(createJournalStore(() => storage).saveTape('a', tape(500_000)), true)
  assert.equal(createJournalStore(() => storage).saveTape('a', tape(700_000)), false)
  go('shanghai')
  assert.equal(createJournalStore(() => storage).loadTape('a')?.text.length, 1_200_000)
})

test('存满时先丢曲线，别的城的也算；成绩不动', () => {
  const storage = memory(), curve = { trip: 't', hash: 'h', points: Array.from({ length: 200 }, (_, i) => [i, 30, null, 0, i] as const) }
  createStore(() => storage).saveCurve(curve)
  const room = [...storage.map].reduce((sum, [key, value]) => sum + key.length + value.length, 0) + 100, tight = memory(room)
  for (const [key, value] of storage.map) tight.map.set(key, value)
  go('shenzhen')
  assert.ok(createStore(() => tight).saveReports([{ ...REPORT, note: '字'.repeat(400) }], { keepsOld: true }))
  assert.deepEqual([...tight.map.keys()], ['itrain:v1:reports'])
})

const REPORT: ReportRecord = { lineId: 'shanghai-2', lineHash: 'a'.repeat(64), category: 'grade', note: '', clockS: 1, x: 2, speedMs: 3, evidence: [], screenshot: null }
test('挑错放在一处，写明城市；旧记录没有写，也不去改它', () => {
  const storage = memory()
  createStore(() => storage).saveReports([REPORT])
  const old = storage.map.get('itrain:v1:reports') ?? assert.fail()
  go('shenzhen')
  const store = createStore(() => storage), added = { ...REPORT, city: 'shenzhen', lineId: 'shenzhen-2' }
  assert.deepEqual(store.loadReports(), [REPORT])
  store.saveReports([...store.loadReports(), added])
  assert.deepEqual(store.loadReports(), [REPORT, added])
  assert.ok(storage.map.get('itrain:v1:reports')?.startsWith(old.slice(0, -1)), '旧的一条原样')
})

test('地址：换到深圳、回上海、写错城市', () => {
  assert.deepEqual([cityHref('shanghai', '/x/'), cityHref('shenzhen', '/x/')], ['/x/', '/x/?city=shenzhen'])
  assert.deepEqual(['', '?ride=3', '?city=shanghai', '?city=nowhere', '?city=nowhere&ride=3'].map(isMissingCity), [false, false, false, true, true])
  for (const { id } of openCities()) assert.equal(isMissingCity(`?city=${id}`), false)
  assert.equal(withoutCity('https://a.test/x/?city=nowhere&ride=3'), 'https://a.test/x/?ride=3')
  assert.equal(CITIES[0].id, 'shanghai')
})

test('深圳的来源总表：入口指着它，和资料里登记的一致，地图和街道的署名都在', async () => {
  const saved = await readFile(new URL(SHENZHEN.sources), 'utf8'), list = JSON.parse(saved) as SourceList
  assert.equal(saved, formatSources(sourceListOf(readCityPacks('shenzhen'), 'shenzhen')))
  assert.match(list.attribution, /OpenStreetMap/)
  const index = JSON.parse(await readFile(new URL('../../data/shenzhen/streets/index.json', import.meta.url), 'utf8')) as { credits: { url: string }[] }
  assert.deepEqual(list.credits.map(({ url }) => url), index.credits.map(({ url }) => url))
  const pack = JSON.parse(await readFile(new URL('../../data/shenzhen/pack.json', import.meta.url), 'utf8')) as { sources: Record<string, { title: string; url: string }> }
  for (const { title, url } of Object.values(pack.sources)) assert.ok(list.sources.some((own) => own.title === title && own.url === url), title)
  assert.ok(list.sources.every(({ used }) => used.every((name) => /[一-龥]/.test(name))), '用在哪里都写中文名')
})

test('openCity 只给编号时，名字和条数也不出错', () => {
  resetCity()
  openCity({ id: 'x', files: {} })
  assert.equal(text.home.title, 'x轨道交通')
})
