// 地图线形太粗、折角超过 60 度：只有两个方向画成一条、只能看的线，登记过才放行，最多 65 度。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, viewReasonsOf, type CityCorner, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { cornerNotes } from '../../tools/city-corners.ts'
import { editCounts, editsOf } from '../../tools/city-edits.ts'
import { cityUrl } from '../../tools/city-network.ts'

const own: CityCorner = { relation: 101, node: 5, turnDeg: 61.2, source: 'osm-metro', note: '地图线形很粗，弯道不是真实样子' }
const run = (deg = 61.23, change: Partial<CityCorner> | null = {}, one = true, extra: [number, number][] = []) => () => cornerNotes(101, '甲→乙', Math.max(deg, ...extra.map(([, own]) => own)), new Map([[4, 20], [5, deg], ...extra]), change ? [{ ...own, ...change }] : [], one)

test('登记过、画成一条、不超过 65 度的放行，写进说明', () => {
  assert.deepEqual(run()(), ['折点 5 折 61.2°，照地图原样画。地图线形很粗，弯道不是真实样子'])
  assert.deepEqual(run(60, null)(), [], '不超过 60 度的不用登记')
})

test('没登记、两股分开画、超过 65 度、度数不对、地图改好了，都报错', () => {
  assert.throws(run(61.23, null), /折角 61°，疑似画错/)
  assert.throws(run(61.23, { relation: 102 }), /疑似画错/)
  assert.throws(run(61.23, { node: 4 }), /疑似画错/)
  assert.throws(run(61.23, {}, true, [[6, 60.5]]), /疑似画错/)
  assert.throws(run(61.23, {}, false), /只许用在两个方向画成一条、只能看的线上/)
  assert.throws(run(65.1, { turnDeg: 65.1 }), /超过 65°，登记了也不行/)
  assert.throws(run(73, { turnDeg: 73 }), /登记了也不行/)
  assert.throws(run(61.23, { turnDeg: 62 }), /登记 62°，算出来 61\.2°/)
  assert.throws(run(59), /只折 59\.0°，地图改好了，应删掉这条/)
  assert.throws(run(20, { node: 9 }), /轨道上没有这个点，应删掉这条/)
  assert.throws(() => cornerNotes(101, '甲→乙', 62, new Map([[5, 61.2]]), [own], true), /折角 62°，疑似画错/, '最急的那处没有编号')
})

test('登记缺关系、点、度数、来源，或说明没写线形很粗的，不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), source = Object.keys(pack.sources).find((id) => id.startsWith('osm')) ?? assert.fail(), good = { ...own, relation: pack.extract.relations[0], source }
  const wrong = (change: object) => packProblems({ ...pack, extract: { ...pack.extract, corners: [{ ...good, ...change }] } }).filter((text) => text.startsWith('折角太急的点')).length
  assert.equal(wrong({}), 0)
  for (const change of [{ relation: 1 }, { node: 0 }, { turnDeg: 60 }, { turnDeg: 66 }, { source: '没有这份' }, { note: '弯道' }]) assert.equal(wrong(change), 1, JSON.stringify(change))
})

test('有这种登记的线只能看，两个方向算一处，算进只能看的线那一头，给玩家看的话写明不是真实样子', () => {
  const read = <T>(file: string) => JSON.parse(readFileSync(cityUrl('tehran', file), 'utf8')) as T // 格式由 data:check 核对
  const pack = read<CityPack>('pack.json'), network = read<CityNetwork>('network.json'), said = viewReasonsOf(pack, network, 'l3')
  assert.deepEqual(said.filter(({ kind }) => kind === 'one-track' || kind === 'shape').map(({ note }) => note), ['地图把两个方向画在同一条轨道上，两股道分不开', '地图线形很粗，弯道不是真实样子'])
  assert.equal(viewReasonsOf(pack, network, 'l2').filter(({ kind }) => kind === 'shape').length, 0)
  assert.deepEqual([pack.extract.corners?.length, editsOf(pack, network).filter(({ kind }) => kind === 'kinks').length, editCounts(pack, network).open], [2, 1, 0])
})
