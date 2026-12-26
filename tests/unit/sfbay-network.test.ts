import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partialNoteOf } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 旧金山湾区。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('sfbay', { transfers: [35, 1], viewOnly: [], rows: [
  row('orange', "Richmond", "Berryessa/North San José", 21, '10D/E', 125, [0, 20, 1], 2, 1.4, 1.34),
  row('yellow', "Pittsburg/Bay Point", "San Francisco International Airport", 25, '10D/E', 125, [0, 23, 2], 2, 1.4, 1.34),
  row('green', "Berryessa/North San José", "Daly City", 22, '10D/E', 125, [0, 20, 2], 2, 1.4, 1.34),
  row('red', "Richmond", "San Francisco International Airport", 23, '10D/E', 125, [0, 21, 2], 2, 1.4, 1.34),
  row('blue', "Dublin/Pleasanton", "Daly City", 18, '10D/E', 125, [0, 17, 1], 2, 1.4, 1.34)
] })

test('红线只到机场，写明实际还换头去米尔布雷、哪天的时刻表、哪些时段', () => {
  const said = pack.lines.red ? partialNoteOf(pack.lines.red) ?? '' : ''
  for (const word of ['换头', '米尔布雷', '2027-01-11', '06:02 到 20:42', '未知', '先开到旧金山国际机场']) assert.ok(said.includes(word), word)
  assert.ok(network.routes.every(({ stops }) => stops.every(({ station }) => !station.includes('millbrae'))))
  assert.equal(pack.lines.red?.lengthKm.value, null)
})

test('地图和条目对不上的站，开门侧写未知，两种说法都留着', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[]; why?: string; note: string }[]> } // cityProblems 已核对
  const split = Object.values(lines).flat().filter(({ why }) => why === 'conflict')
  assert.ok(split.length > 0 && split.every(({ side, note }) => side === null && note.includes('右') && note.includes('左')))
  assert.deepEqual([...new Set(split.flatMap(({ stations }) => stations.map((id) => id.split('/')[1])))].sort(), ['daly-city', 'fremont'])
})

test('全是 1676 mm 宽轨；伯克利山隧道没有折点的一段半径写未知', () => {
  assert.ok(Object.values(pack.lines).every(({ gaugeMm }) => gaugeMm.value === 1676))
  assert.deepEqual(network.routes.filter(({ unshaped }) => unshaped).map(({ line }) => line), ['yellow', 'yellow'])
})
