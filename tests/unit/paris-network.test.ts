import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partialNoteOf } from '../../src/line/city-pack.ts'
import { DRAWN_GUIDEWAYS } from '../../src/line/guideway.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 巴黎。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
/** 胶轮的线。画面画得出以后自动能开，这里不用改 */
const TYRED = ['l1', 'l4', 'l6', 'l11', 'l14']
/** 地图把两个方向画在同一条轨道上的线。地图补齐、或另有来源分得开两股道，才能放开 */
const ONE_TRACK = ['l3', 'l3bis', 'l4', 'l5', 'l7', 'l7bis', 'l8', 'l9', 'l10', 'l12', 'l13c']
const { files, network, pack } = testCityRows('paris', { transfers: [69, 18], viewOnly: DRAWN_GUIDEWAYS.includes('tyred-rail') ? ONE_TRACK : ['l1', 'l3', 'l3bis', 'l4', 'l5', 'l6', 'l7', 'l7bis', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13c', 'l14'], rows: [
  row('l1', "La Défense", "Château de Vincennes", 25, '6MP 05', 70, [0, 22, 3], 2, 1.3, 1.2),
  row('l2', "Porte Dauphine", "Nation", 25, '5MF 01', 70, [0, 24, 1], 2, 1.3, 1.0),
  row('l3', "Pont de Levallois - Bécon", "Gallieni", 25, '5MF 67', 70, [0, 22, 3], 2, 1.3, 1.0),
  row('l3bis', "Porte des Lilas", "Gambetta", 4, '3MF 67', 70, [0, 4, 0], 2, 1.3, 1.0),
  row('l4', "Porte de Clignancourt", "Bagneux - Lucie Aubrac", 29, '6MP 89', 70, [0, 27, 2], 2, 1.3, 1.2),
  row('l5', "Bobigny - Pablo Picasso", "Place d'Italie", 22, '5MF 01', 70, [0, 19, 3], 2, 1.3, 1.0),
  row('l6', "Charles de Gaulle - Étoile", "Nation", 28, '5MP 89', 70, [0, 27, 1], 2, 1.3, 1.2),
  row('l7', "La Courneuve - 8 Mai 1945", "Villejuif - Louis Aragon", 33, '5MF 77', 70, [0, 29, 4], 2, 1.3, 1.0),
  row('l7bis', "Louis Blanc", "Pré-Saint-Gervais", 6, '4MF 19', 70, [0, 5, 1], 2, 1.3, 1.0),
  row('l8', "Balard", "Pointe du Lac", 38, '5MF 77', 70, [0, 30, 8], 2, 1.3, 1.0),
  row('l9', "Pont de Sèvres", "Mairie de Montreuil", 37, '5MF 01', 70, [0, 33, 4], 2, 1.3, 1.0),
  row('l10', "Boulogne - Pont de Saint-Cloud", "Gare d'Austerlitz", 17, '5MF 67', 70, [0, 16, 1], 2, 1.3, 1.0),
  row('l11', "Châtelet", "Rosny-Bois-Perrier", 19, '5MP 14', 70, [0, 17, 2], 2, 1.3, 1.2),
  row('l12', "Mairie d'Aubervilliers", "Mairie d'Issy", 31, '5MF 67', 70, [0, 29, 2], 2, 1.3, 1.0),
  row('l13', "Saint-Denis - Université", "Châtillon - Montrouge", 26, '5MF 77', 70, [0, 22, 4], 2, 1.3, 1.0),
  row('l13c', "Les Courtilles", "Châtillon - Montrouge", 24, '5MF 77', 70, [0, 20, 4], 2, 1.3, 1.0),
  row('l14', "Saint-Denis Pleyel", "Aéroport d'Orly", 21, '8MP 14', 80, [0, 18, 3], 2, 1.3, 1.2)
] })
const said = (line: string) => { const own = pack.lines[line]; return own ? partialNoteOf(own) ?? '' : assert.fail(line) }

test('胶轮的线都标了走行道；画在一条轨道上的线都标着，开门侧不拿这条线量', () => {
  const { lines } = files.power as { lines: Record<string, { guideway?: object }> } // cityProblems 已核对
  assert.deepEqual(Object.keys(lines).filter((id) => lines[id]?.guideway).sort(), [...TYRED].sort())
  assert.deepEqual(Object.keys(pack.lines).filter((id) => pack.lines[id]?.drawnAsOne).sort(), [...ONE_TRACK].sort())
  const doors = files.doors as { lines: Record<string, { how?: string }[]> } // cityProblems 已核对
  for (const line of ONE_TRACK) assert.ok(doors.lines[line]?.every(({ how }) => how !== 'map'), line)
})

test('只在一个方向停的站、还没收的伊夫里支线，选线页都说得出少了哪几站', () => {
  for (const word of ['节日广场', '多瑙河']) assert.ok(said('l7bis').includes(word), word)
  for (const word of ['欧特伊教堂', '米开朗基罗-欧特伊', '欧特伊门', '米开朗基罗-莫利托', '沙尔东-拉加什', '米拉博']) assert.ok(said('l10').includes(word), word)
  for (const word of ['伊夫里市政厅', '意大利门', '这里还没收']) assert.ok(said('l7').includes(word), word)
  assert.equal(said('l2'), '')
})

test('略过的 7 个折点各写了错开几米，只有一处用到 6 米那条，那条线只能看', () => {
  const kinks = pack.extract.kinks ?? [], split = kinks.filter(({ splitM }) => splitM)
  assert.deepEqual([new Set(kinks.map(({ node }) => node)).size, new Set(split.map(({ node }) => node)).size], [7, 1])
  assert.ok(split.every(({ fixme }) => fixme === 'continue double tracks'))
  for (const { relation } of kinks) assert.ok(ONE_TRACK.includes(network.routes.find((route) => route.relation === relation)?.line ?? ''), String(relation))
})

test('几条线合写的车站条目，各线照自己那一段写：民族站 2、6 号线是岛式，开左门', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[] }[]> } // cityProblems 已核对
  const sideOf = (line: string, station: string) => [...new Set((lines[line] ?? []).filter(({ stations }) => stations.includes(`${line}/${station}`)).map(({ side }) => side))]
  assert.deepEqual([sideOf('l1', 'nation'), sideOf('l2', 'nation'), sideOf('l6', 'nation'), sideOf('l9', 'r-publique')], [['right'], ['left'], ['left'], [null]])
})
