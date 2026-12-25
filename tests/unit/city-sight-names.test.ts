import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSpots } from '../../src/world/city-spots.ts'

// 地标的名字：合适的距离才标，永远排在站名后面，关得掉。

const stations = [{ id: '1/a', line: '1', name: '甲', x: 1400, y: 0, z: 0 }, { id: '3/b', line: '3', name: '乙', x: 0, y: 11, z: 100 }]
const places = [{ id: 'tall', name: '高塔', x: 0, z: 0, topM: 300, isHeightKnown: true }, { id: 'low', name: '矮楼', x: 50, z: 0, topM: 30, isHeightKnown: false }]
const spots = createSpots({ stations, places }), view = { focus: { x: 0, z: 0 }, train: null, own: [], line: null }
const named = (more: Partial<Parameters<typeof spots.pick>[0]> & { readonly distanceM: number }) => spots.pick({ ...view, ...more }).filter(({ kind }) => kind === 'place').map(({ text }) => text)

test('近处全标，远了只标高的，再远都不标', () => {
  assert.deepEqual(named({ distanceM: 1500 }), ['高塔', '矮楼'])
  assert.deepEqual(named({ distanceM: 12_000 }), ['高塔'])
  assert.deepEqual(named({ distanceM: 50_000 }), [])
  assert.deepEqual(named({ distanceM: 60 }), [])
})

test('再近的地标也轻过最远的站，抢位置时站名先占', () => {
  const list = spots.pick({ ...view, distanceM: 1000 }), weights = (kind: string) => list.filter((s) => s.kind === kind).map(({ weight }) => weight)
  assert.ok(weights('place').length === 2 && weights('station').length === 2)
  assert.ok(Math.max(...weights('place')) < Math.min(...weights('station')))
})

test('关掉就一个不标；开一条线时也能标，站仍只标这条线的', () => {
  assert.deepEqual(named({ distanceM: 1500, places: false }), [])
  assert.deepEqual(named({ distanceM: 1500, line: '1' }), [])
  const riding = spots.pick({ ...view, distanceM: 1500, line: '1', places: true })
  assert.deepEqual(riding.filter(({ kind }) => kind === 'station').map(({ text }) => text), ['甲'])
  assert.equal(riding.filter(({ kind }) => kind === 'place').length, 2)
})

test('贴近高楼时名字标在楼身上，离远了标在楼顶', () => {
  const yAt = (distanceM: number) => spots.pick({ ...view, distanceM }).find(({ id }) => id === 'tall')?.y
  assert.deepEqual([yAt(800), yAt(3000)], [96, 300])
})

test('地标和站同名时只标站', () => {
  const same = createSpots({ stations: [{ id: '3/b', line: '3', name: '乙', x: 0, y: 11, z: 100 }], places: [{ id: 'b', name: '乙', x: 0, z: 0, topM: 60, isHeightKnown: true }] })
  assert.deepEqual(same.pick({ ...view, distanceM: 1500 }).map(({ kind }) => kind), ['station'])
  assert.deepEqual(same.pick({ ...view, distanceM: 1500, line: '1', places: true }).map(({ kind }) => kind), ['place'])
})
