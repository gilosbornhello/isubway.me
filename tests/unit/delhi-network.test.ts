import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sideCounts, viewReasonsOf } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 德里。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('delhi', { transfers: [29, 0], viewOnly: [], rows: [
  row('l1', "Rithala", "Shaheed Sthal (New Bus Adda)", 29, '8三菱—现代罗特姆宽轨车', 80, [25, 4, 0], 4, 1.3, 1.0),
  row('l2', "Samaypur Badli", "Millennium City Centre Gurugram", 37, '8庞巴迪 MOVIA 宽轨车', 80, [27, 10, 0], 4, 1.3, 1.0),
  row('l3', "Noida Electronic City", "Dwarka Sector 21", 50, '8三菱—罗特姆—BEML 宽轨车', 80, [44, 6, 0], 4, 1.3, 1.0),
  row('l3b', "Yamuna Bank", "Vaishali", 8, '8三菱—罗特姆—BEML 宽轨车', 80, [6, 2, 0], 2, 1.3, 1.0),
  row('l5', "Inderlok", "Brigadier Hoshiyar Singh (Bahadurgarh City Park)", 22, '4三菱—罗特姆—BEML 标准轨车', 80, [18, 4, 0], 4, 1.3, 1.0),
  row('l5b', "Kirti Nagar", "Ashok Park Main", 3, '4三菱—罗特姆—BEML 标准轨车', 80, [0, 3, 0], 2, 1.3, 1.0),
  row('l6', "Kashmere Gate", "Raja Nahar Singh", 34, '6三菱—罗特姆—BEML 标准轨车', 80, [27, 7, 0], 4, 1.3, 1.0),
  row('l7', "Maujpur - Babarpur", "Yamuna Vihar", 42, '6现代罗特姆宽体标准轨车', 80, [34, 8, 0], 2, 1.3, 1.0),
  row('l8', "Botanical Garden", "Krishna Park Extension", 26, '6现代罗特姆宽体标准轨车', 80, [21, 5, 0], 4, 1.3, 1.0),
  row('l8n', "Majlis Park", "Deepali Chowk", 7, '6阿尔斯通 Metropolis', 80, [1, 6, 0], 2, 1.3, 1.0),
  row('l9', "Dwarka-Kakrola", "Dhansa Bus Stand", 4, '6现代罗特姆宽体标准轨车', 80, [0, 4, 0], 2, 1.3, 1.0),
  row('lax', "Yashobhoomi Dwarka Sector - 25", "New Delhi", 7, '6CAF 机场快线车', 120, [2, 4, 1], 2, 1.3, 1.0),
  row('l7b', "Shiv Vihar", "Maujpur - Babarpur", 4, '6现代罗特姆宽体标准轨车', 80, [1, 3, 0], 2, 1.3, 1.0)
] })

test('每条线都能开；开门侧没有定论的只在一条线上', () => {
  for (const line of Object.keys(pack.lines)) assert.deepEqual(viewReasonsOf(pack, network, line), [], line)
  const unknown = Object.keys(pack.lines).filter((line) => sideCounts(files.doors, network, line).unknown > 0)
  assert.deepEqual(unknown, ['lax'])
})

test('全网靠左行车；1 到 4 号线是宽轨，别的是标准轨', () => {
  assert.ok(Object.values(pack.lines).every(({ runningSide }) => runningSide.value === 'left'))
  const broad = Object.entries(pack.lines).filter(([, { gaugeMm }]) => gaugeMm.value === 1676).map(([line]) => line)
  assert.deepEqual(broad.sort(), ['l1', 'l2', 'l3', 'l3b'])
  assert.ok(Object.values(pack.lines).every(({ gaugeMm }) => gaugeMm.value === 1676 || gaugeMm.value === 1435))
})

test('亚穆纳河岸站主线和支线的门照各自的站台写', () => {
  const { lines } = files.doors as { lines: Record<string, { routes: string[]; stations: string[]; side: string | null }[]> } // cityProblems 已核对
  const sideOf = (route: string) => Object.values(lines).flat().find(({ routes, stations }) => routes.includes(route) && stations.some((id) => id.endsWith('/yamuna-bank')))?.side
  assert.deepEqual(['l3-noida-electronic-city-to-dwarka-sector-21', 'l3-dwarka-sector-21-to-noida-electronic-city', 'l3b-yamuna-bank-to-vaishali', 'l3b-vaishali-to-yamuna-bank'].map(sideOf), ['left', 'right', 'left', 'right'])
})

test('8 号线南北两段没有连上，分成两条，没有共用的站', () => {
  const [south, north] = ['l8', 'l8n'].map((line) => pack.lines[line]?.stationOrder.value ?? assert.fail(line))
  assert.deepEqual(south?.filter((name) => north?.includes(name)), [])
})

test('7 号线：环线两个方向各绕一圈，首末停同一个站台；支线单独一条，只在茂杰普尔—巴巴尔普尔相接', () => {
  const routes = network.routes.filter(({ line }) => line === 'l7'), stopsOf = (id: string) => network.routes.find((own) => own.id === id)?.stops ?? assert.fail(id)
  assert.deepEqual(routes.map(({ id, loop }) => [id, loop]), [['l7-outer', 'outer'], ['l7-inner', 'inner']])
  // 车站条目：1 号站台顺时针，2 号逆时针，3 号去支线，4 号支线终到。地图上四个停靠点由西到东是 2、1、3、4
  const nodeOf = (relation: number) => pack.extract.trims?.flatMap((own) => ('change' in own && own.relation === relation ? [own.ring?.stop, own.at] : []))
  assert.deepEqual([nodeOf(8241298), nodeOf(8242437)], [[13628489705, 2833971918], [13628489704, 5777630574]])
  const own = new Set(pack.lines['l7']?.stationOrder.value), shared = pack.lines['l7b']?.stationOrder.value?.filter((name) => own.has(name))
  assert.deepEqual([own.size, shared], [42, ['Maujpur - Babarpur']])
  assert.equal(stopsOf('l7b-shiv-vihar-to-maujpur-babarpur').length, 4)
  assert.ok(!own.has('Soorghat'))
})

test('7 号线跑完一圈以后怎么走没有查到，写未知，不写接着绕', () => {
  const note = pack.lines['l7']?.stationOrder.note ?? ''
  assert.ok(note.includes('没有查到，未知'))
})
