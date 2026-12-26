import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, test } from 'node:test'
import { CITIES, cityIn } from '../../src/line/cities.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openedCity, openEntry, readPack, type CityEntry } from '../../src/line/city-entry.ts'
import { cityId, resetCity } from '../../src/line/city-facts.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { readCity } from '../../tools/city-packs.ts'

// 上海以外的城：资料读齐、和清单对得上才交出去；没开放的不认。
afterEach(() => resetCity())
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
const OUT = '6-science-museum-to-songgang'

test('深圳的入口：每份文件都在，读齐了查到的就是深圳', async () => {
  resetCity()
  await openEntry(SHENZHEN, read)
  assert.equal(cityId(), 'shenzhen')
  assert.equal(doorOf(OUT, '6/changzhen').side, 'right')
  const own = openedCity() ?? assert.fail()
  assert.equal(own.manifest.counts.lines, 17)
  assert.equal((await readPack(own, 'network', own.entry.network, read) as { schema: string }).schema, 'itrain.city-network/1')
  await read(SHENZHEN.streets ?? '')
})

test('少一份、改过一份、清单是别的城，都说清楚，也不会开出来', async () => {
  const bad = (edit: (url: string) => Promise<unknown>, entry: CityEntry = SHENZHEN) => { resetCity(); return openEntry(entry, edit) }
  await assert.rejects(bad((url) => (url.endsWith('metro-power.json') ? Promise.reject(new Error('HTTP 404')) : read(url))), /shenzhen 的 metro-power\.json 没有读到：HTTP 404/)
  await assert.rejects(bad(async (url) => (url.endsWith('metro-doors.json') ? { ...await read(url) as object, note: '改过' } : read(url))), /metro-doors\.json 与程序不是同一版本/)
  await assert.rejects(bad(read, { ...SHENZHEN, id: 'beijing' }), /beijing 的清单不对/)
  assert.equal(cityId(), 'shanghai')
})

test('网址里的城：没写、写错、写两次、没开放的都是上海', () => {
  for (const search of ['', '?city=', '?city=x', '?city=Shanghai', '?city=shanghai&city=shanghai', '?ride=3']) assert.equal(cityIn(search).id, 'shanghai', search)
  for (const { id, isOpen } of CITIES) assert.equal(cityIn(`?ride=3&city=${id}`).id, isOpen ? id : 'shanghai')
})

test('名单上开没开放，和各城资料包写的一样', () => {
  assert.deepEqual([CITIES[0].id, CITIES[0].isOpen], ['shanghai', true])
  for (const { id, name, isOpen } of CITIES.slice(1)) {
    const pack = readCity(id, 'pack') as { status: string; name: { zh: string } }
    assert.deepEqual([name, isOpen], [pack.name.zh, pack.status === 'open'], id)
  }
})
