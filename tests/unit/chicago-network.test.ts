import assert from 'node:assert/strict'
import { test } from 'node:test'
import { viewReasonsOf } from '../../src/line/city-pack.ts'
import { calledOrders } from '../../src/line/loop-end.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 芝加哥。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
/** 到市中心绕高架环一圈再开回来的线。程序接好以前只能看 */
const LOOPED = ['brown', 'orange', 'pink']
const { files, pack, network } = testCityRows('chicago', { transfers: [33, 2], viewOnly: LOOPED, rows: [
  row('red', "Howard", "95th/Dan Ryan", 33, '85000-series', 85, [0, 32, 1], 2, 1.3, 1.0),
  row('blue', "O'Hare", "Forest Park", 33, '82600-series', 85, [0, 33, 0], 2, 1.3, 1.0),
  row('brown', "Kimball", "Washington/Wells", 26, '83200-series', 85, [0, 25, 1], 2, 1.3, 1.0),
  row('green', "Harlem/Lake", "Ashland/63rd", 28, '65000-series', 85, [0, 28, 0], 2, 1.3, 1.0),
  row('greenc', "Harlem/Lake", "Cottage Grove", 28, '65000-series', 85, [0, 28, 0], 2, 1.3, 1.0),
  row('orange', "Midway", "Harold Washington Library", 15, '82600-series', 85, [0, 14, 1], 2, 1.3, 1.0),
  row('pink', "54th/Cermak", "Clark/Lake", 21, '45000-series', 85, [0, 20, 1], 2, 1.3, 1.0),
  row('purple', "Linden", "Howard", 9, '65000-series', 85, [0, 8, 1], 2, 1.3, 1.0),
  row('yellow', "Dempster–Skokie", "Howard", 3, '25000-series', 85, [0, 2, 1], 2, 1.3, 1.0)
] })
const routesOf = (line: string) => network.routes.filter((route) => route.line === line)

test('绕环的三条线：朝哪边绕、环上的站、头一站和出环的角，照条目手抄的一样', () => {
  const ends = LOOPED.map((line) => { const end = pack.lines[line]?.loopEnd ?? assert.fail(line); return [end.turn, end.arrive, end.depart, end.rejoin.corner, end.rejoin.station, end.stations.slice(1), end.endLevel] })
  assert.deepEqual(ends, [
    ['anticlockwise', 'Washington/Wells', 'Washington/Wells', 'northwest', 'Merchandise Mart', ['Quincy', 'LaSalle/Van Buren', 'Harold Washington Library', 'Adams/Wabash', 'Washington/Wabash', 'Clark/Lake'], 'inferred'],
    ['clockwise', 'Harold Washington Library', 'Harold Washington Library', 'southeast', 'Roosevelt', ['LaSalle/Van Buren', 'Quincy', 'Washington/Wells', 'Clark/Lake', 'Washington/Wabash', 'Adams/Wabash'], 'inferred'],
    ['clockwise', 'Clark/Lake', 'Clark/Lake', 'northwest', 'Clinton', ['Washington/Wabash', 'Adams/Wabash', 'Harold Washington Library', 'LaSalle/Van Buren', 'Quincy', 'Washington/Wells'], 'inferred'],
  ])
})

test('绕环的线两程首尾停在同一个点，环上的站只有出城的车停；工具自己判只能看', () => {
  for (const line of LOOPED) {
    const facts = pack.lines[line] ?? assert.fail(line), own = routesOf(line), inbound = own.find(({ skips }) => skips) ?? assert.fail(line), outbound = own.find(({ id }) => id === inbound.opposite) ?? assert.fail(line), { down, up } = calledOrders(facts)
    assert.deepEqual([inbound.stops.length, outbound.stops.length, inbound.skips?.length, outbound.skips], [down.length, up.length, 6, undefined], line)
    assert.equal(inbound.stops.at(-1)?.node, outbound.stops[0]?.node, line)
    assert.deepEqual([inbound.stops.at(-1)?.m, outbound.stops[0]?.m], [inbound.lengthM, 0], line)
    assert.equal(facts.viewOnly, undefined, line)
    assert.deepEqual(viewReasonsOf(pack, network, line).map(({ kind }) => kind), ['one-way'], line)
  }
})

test('没有登记绕环的线，两个方向的站序照旧要正好相反', () => {
  for (const line of Object.keys(pack.lines).filter((id) => !LOOPED.includes(id))) {
    const [a, b] = routesOf(line).map(({ stops }) => stops.map(({ station }) => station))
    assert.deepEqual(a, [...b ?? []].reverse(), line)
  }
})

test('拆除重建的州街-湖街站不在里面；北边四股道的站，红线开右门、棕线开左门', () => {
  assert.ok(network.stations.every(({ name }) => name.local !== 'State/Lake'))
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[] }[]> } // cityProblems 已核对
  for (const [line, side] of [['red', 'right'], ['brown', 'left']] as const) assert.deepEqual([...new Set((lines[line] ?? []).filter(({ stations }) => stations.some((id) => id.includes('/fullerton') || id.includes('/belmont'))).map((own) => own.side))], [side], line)
})
