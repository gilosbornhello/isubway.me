// 两股轨道写反了方向：六样都核得上才互换，缺一样就报错。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, type CitySwap } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { swapTracks, type SwapWorld } from '../../tools/city-swaps.ts'

const M = 1 / 111_320 // 赤道上一米多少度
type Member = { type: string; ref: number; role: string }
/** 北边一股 y=4（从东往西走），南边一股 y=0（从西往东走），靠左行车时对向在右。西边一半对；东边一半两条关系互相拿错 */
const places: Record<number, [number, number]> = { 1: [0, 0], 2: [1000, 0], 3: [2000, 0], 4: [3000, 0], 11: [0, -4], 12: [1000, -4], 13: [2000, -4], 14: [3000, -4], 5: [1000, 0], 15: [1000, -4] }
const names: Record<number, string> = { 1: '甲', 3: '乙', 4: '丙', 11: '甲', 13: '乙', 14: '丙' }
interface Map0 { nodes: Record<number, number[]>; tags: Record<number, string | undefined>; a: number[]; b: number[]; stopsA: number[]; stopsB: number[] }
/** 渡线 31、32 把两股接起来，拿错的关系从这里过去 */
const base = (): Map0 => ({
  nodes: { 21: [1, 2], 22: [12, 11], 23: [2, 3, 4], 24: [14, 13, 2] },
  tags: { 23: 'forward', 24: 'forward' }, a: [21, 24], b: [23, 22], stopsA: [1, 13, 14], stopsB: [4, 3, 11],
})
const run = (change: (map: Map0) => void = () => {}, edit: Partial<CitySwap> = {}) => {
  const map = base(); map.nodes[22] = [2, 12, 11]; change(map)
  const world: SwapWorld = { nameOf: (id) => names[id], nodesOf: (id) => map.nodes[id] ?? [], placeOf: (id) => { const [x = 0, y = 0] = places[id] ?? []; return { lat: y * M, lon: x * M } }, tagsOf: (id) => ({ 'railway:preferred_direction': map.tags[id] }) }
  const relation = (stops: number[], ways: number[]): Member[] => [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))]
  const swap: CitySwap = { relations: [101, 102], ways: [[[24, 'forward']], [[23, 'forward']]], sources: ['osm-tags'], note: '推定', ...edit }
  const out = swapTracks(new Map([[101, relation(map.stopsA, map.a)], [102, relation(map.stopsB, map.b)]]), [swap], world)
  return [101, 102].map((id) => (out.get(id) ?? []).map(({ ref }) => ref))
}

test('两条关系的轨道和停靠点一起换过来，站名次序不变', () => {
  assert.deepEqual(run(), [[1, 3, 4, 21, 23], [14, 13, 11, 24, 22]])
})

test('缺一样就报错', () => {
  assert.throws(() => run((map) => { map.a = [21, 23]; map.b = [24, 22] }), /不全，或不连着。地图可能改好了，应删掉这条/)
  assert.throws(() => run((map) => { map.tags[24] = undefined }), /轨道 24 的行车方向标签现在是 没有写，登记时是 forward/)
  assert.throws(() => run((map) => { map.tags[23] = 'backward' }), /轨道 23 的行车方向标签现在是 backward/)
  assert.throws(() => run((map) => { map.tags[23] = 'backward' }, { ways: [[[24, 'forward']], [[23, 'backward']]] }), /不全是逆着轨道标的方向走/)
  assert.throws(() => run((map) => { map.nodes[24] = [14, 13, 15]; map.nodes[22] = [2, 12, 11] }), /换完轨道接不上/)
  assert.throws(() => run((map) => { map.stopsB = [4, 11] }), /找不到同名的停靠点/)
  assert.throws(() => run(() => {}, { relations: [101, 103] }), /没有关系 103/)
})

test('换完对向轨道要和前后在同一边：前一段本来就反着的，不许换', () => {
  assert.throws(() => run((map) => { map.nodes[21] = [11, 12, 2]; map.nodes[22] = [2, 1]; map.stopsA = [11, 13, 14]; map.stopsB = [4, 3, 1] }), /对向轨道和前后不在同一边/)
})

test('资料里没有写全就不合格', () => {
  const pack = JSON.parse(readFileSync(cityUrl('beijing', 'pack.json'), 'utf8')), [a, b] = pack.extract.relations, good = { relations: [a, b], ways: [[[1, 'forward']], [[2, 'backward']]], sources: ['wiki-1'], note: '推定' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, swaps: [{ ...good, ...own }] } }).filter((text) => text.startsWith('互换的轨道没有写全')).length
  assert.equal(wrong({}), 0)
  for (const own of [{ relations: [a, a] }, { relations: [a, 5] }, { ways: [[[1, 'forward']]] }, { ways: [[[1, 'both']], [[2, 'forward']]] }, { ways: [[], [[2, 'forward']]] }, { sources: [] }, { sources: ['design'] }, { note: '写反了' }]) assert.equal(wrong(own), 1, JSON.stringify(own))
})

test('登记过互换的城，docs/07 的表里数对得上，和另外四种加起来不超过 6 处', () => {
  const doc = readFileSync(new URL('../../docs/07-城市包格式.md', import.meta.url), 'utf8'), { extract, name } = JSON.parse(readFileSync(cityUrl('bangkok', 'pack.json'), 'utf8')), size = (list: unknown[] = []) => list.length
  const places = [extract.joins, extract.stops, extract.strays, extract.straights, extract.swaps].map(size)
  assert.ok(places.reduce((sum, own) => sum + own, 0) <= 6)
  assert.ok(doc.includes(`| ${name.zh} | ${places.join(' | ')} |`))
})
