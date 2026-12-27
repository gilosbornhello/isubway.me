import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityUrl } from '../../tools/city-network.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 釜山。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('busan', { transfers: [8, 0], viewOnly: ['b4'], rows: [
  row('b1', "다대포해수욕장", "노포", 40, '81000 型', 80, [0, 40, 0], 2, 1.25, 1.0),
  row('b2', "장산", "양산", 43, '62000 型', 80, [0, 43, 0], 4, 1.25, 0.97),
  row('b3', "수영", "대저", 17, '43000 型', 80, [0, 17, 0], 2, 1.25, 0.97),
  row('b4', "미남", "안평", 14, '64000 型', 60, [0, 14, 0], 2, 1.25, 0.97),
  row('bgl', "사상", "가야대", 21, '21000 型', 70, [0, 21, 0], 2, 1.31, 1.0)
] })

test('4 号线是胶轮车，走行道中心距 1700 mm，无人驾驶；地图又把两个方向画成一条，先只能看', () => {
  const line = pack.lines['b4']
  assert.deepEqual([line?.gaugeMm.value, line?.automation.value, line?.viewReason?.kind, line?.drawnAsOne?.level], [1700, 4, 'vehicle', 'inferred'])
})

test('2 号线只到梁山：梁山中央站资料日还没开，站表和线网里都没有', () => {
  assert.equal(pack.lines['b2']?.stationOrder.value?.at(-1), '양산')
  assert.ok(!network.stations.some(({ name }) => name.local === '양산중앙'))
})

test('1 到 4 号线推的开门侧有两份来源；没有未知的站', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[]; source: string; also?: { source: string }[] }[]> } // cityProblems 已核对
  const own = ['b1', 'b2', 'b3', 'b4'].flatMap((line) => lines[line] ?? [])
  assert.deepEqual(own.filter(({ side }) => side === null).flatMap(({ stations }) => stations), [])
  assert.ok(own.filter(({ source }) => source === 'btc-arch').every(({ also }) => also?.some(({ source }) => source === 'stations')))
})

test('班次由逐趟时刻表数出来：每条线两个方向都有数，没有示意的', () => {
  const { lines } = JSON.parse(readFileSync(cityUrl('busan', 'metro-traffic.json'), 'utf8')) as { lines: Record<string, { level: string; zones: { am: unknown; flat: unknown; pm: unknown; other: unknown }[] }> } // cityProblems 已核对
  assert.deepEqual(Object.keys(lines).sort(), ['b1', 'b2', 'b3', 'b4', 'bgl'])
  assert.ok(Object.values(lines).every(({ level, zones }) => level === 'derived' && zones.every(({ am, flat, pm, other }) => [am, flat, pm, other].every((one) => one !== null))))
})
