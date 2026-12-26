import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editsOf } from '../../tools/city-edits.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 华盛顿。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('washington', { transfers: [58, 5], viewOnly: [], rows: [
  row('red', "Shady Grove", "Glenmont", 27, '67000-series', 120, [0, 27, 0], 2, 1.4, 1.25),
  row('blue', "Franconia–Springfield", "Downtown Largo", 28, '67000-series', 120, [0, 28, 0], 2, 1.4, 1.25),
  row('orange', "Vienna", "New Carrollton", 26, '67000-series', 120, [0, 26, 0], 2, 1.4, 1.25),
  row('silver', "Ashburn", "Downtown Largo", 34, '67000-series', 120, [0, 34, 0], 2, 1.4, 1.25),
  row('silvernc', "Ashburn", "New Carrollton", 34, '67000-series', 120, [0, 34, 0], 2, 1.4, 1.25),
  row('yellow', "Huntington", "Greenbelt", 22, '67000-series', 120, [0, 22, 0], 4, 1.4, 1.25),
  row('green', "Branch Avenue", "Greenbelt", 21, '67000-series', 120, [0, 20, 1], 2, 1.4, 1.25)
] })

test('橙线漏列的 9 站补齐，和列全的对向正好倒序，才算一处', () => {
  const lists = (pack.extract.stops ?? []).filter(({ kind }) => kind === 'list'), [down, up] = [400284, 7919600].map((relation) => network.routes.find((route) => route.relation === relation)?.stops.map(({ station }) => station) ?? [])
  assert.deepEqual([lists.length, down?.length], [9, 26])
  assert.deepEqual(down, [...up ?? []].reverse())
  assert.deepEqual(editsOf(pack, network).map(({ kind, place, lines }) => [kind, place, lines]), [['stops', 'list 400284', ['orange']]])
})

test('银线两个方向在体育场-军械库分开，之前的站一样', () => {
  const [largo, carrollton] = ['silver', 'silvernc'].map((line) => pack.lines[line]?.stationOrder.value ?? []), at = largo?.indexOf('Stadium–Armory') ?? -1
  assert.ok(at > 0)
  assert.deepEqual(largo?.slice(0, at + 1), carrollton?.slice(0, at + 1))
  assert.notEqual(largo?.[at + 1], carrollton?.[at + 1])
})

test('全是 1429 mm 轨距；阿纳科斯蒂亚条目和地图对不上，开门侧写未知', () => {
  assert.ok(Object.values(pack.lines).every(({ gaugeMm }) => gaugeMm.value === 1429))
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[]; why?: string }[]> } // cityProblems 已核对
  assert.deepEqual(Object.values(lines).flat().filter(({ side }) => side === null).map(({ why, stations }) => [why, stations]), [['conflict', ['green/anacostia']]])
})
