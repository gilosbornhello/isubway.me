// 两个线路关系接成一条直通的走法：接得上才接，接不上报错，不自动补线；没写 joins 的城市产物一个字节都不变。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, topProblems, type CityJoin, type CityPack } from '../../src/line/city-pack.ts'
import { joinRelations, type JoinRelation, type JoinWorld } from '../../tools/city-joins.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { buildCity } from '../../tools/city-packs.ts'

const M = 1 / 111_320 // 赤道上一米多少度
/** 沿赤道一字排开：点号 → 东向、北向多少米 */
const PLACES: Readonly<Record<number, readonly [number, number]>> = { 1: [0, 0], 2: [100, 0], 3: [200, 0], 4: [300, 0], 5: [400, 0], 13: [200.5, 0], 23: [203, 0], 34: [300, 10] }
const NAMES: Readonly<Record<number, string>> = { 1: '甲', 2: '乙', 3: '丙', 4: '丁', 5: '戊', 13: '丙', 23: '丙' }
const worldOf = (ways: Readonly<Record<number, readonly number[]>>): JoinWorld => ({ nameOf: (node) => NAMES[node], nodesOf: (way) => ways[way] ?? [], placeOf: (node) => { const [x, y] = PLACES[node] ?? [0, 0]; return { lon: x * M, lat: y * M } } })
const relation = (id: number, stops: readonly number[], ways: readonly number[], tags = {}): JoinRelation => ({ id, tags, members: [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))] })
const join: CityJoin = { first: 101, then: 102, at: '丙', source: 'wiki', since: '2024-06-29', note: '一车到底' }
const refs = ({ members }: JoinRelation, type: string) => members.filter((own) => own.type === type).map(({ ref }) => ref)

test('共用一条轨道的直接接，重复的轨道只留一次，前后多出来的都不要', () => {
  const world = worldOf({ 11: [1, 2], 12: [2, 3, 4], 13: [4, 5] }), own = joinRelations(relation(101, [1, 2, 3, 4], [11, 12], { ref: '3', colour: '#f00' }), relation(102, [2, 3, 5], [12, 13], { ref: '11', colour: '#0f0' }), join, 101, world)
  assert.deepEqual([own.id, refs(own, 'node'), refs(own, 'way')], [101, [1, 2, 3, 5], [11, 12, 13]])
  assert.deepEqual(own.tags, { ref: '3', colour: '#f00', 'colour:11': '#0f0' }, '另一条线的颜色要留着')
})

test('留下哪个编号就用哪个的标签，轨道画反了也接得上', () => {
  const world = worldOf({ 11: [3, 2, 1], 13: [5, 4, 13] }), own = joinRelations(relation(101, [1, 2, 3], [11], { ref: '4' }), relation(102, [13, 4, 5], [13], { ref: '7' }), join, 102, world)
  assert.deepEqual([own.id, own.tags, refs(own, 'node'), refs(own, 'way')], [102, { ref: '7' }, [1, 2, 3, 4, 5], [11, 13]])
})

test('头尾差 3 m、朝向差得多、不停那一站、停了两次，都报错', () => {
  const head = relation(101, [1, 2, 3], [11])
  assert.throws(() => joinRelations(head, relation(102, [23, 4, 5], [13]), join, 101, worldOf({ 11: [1, 2, 3], 13: [23, 4, 5] })), /接不上：头尾相距 3\.0 m/)
  assert.throws(() => joinRelations(head, relation(102, [3, 4, 5], [13]), join, 101, worldOf({ 11: [1, 2, 3], 13: [3, 34, 4, 5] })), /接不上：朝向差 5\.7°/)
  assert.throws(() => joinRelations(head, relation(102, [4, 5], [13]), join, 101, worldOf({ 11: [1, 2, 3], 13: [4, 5] })), /关系 102 不停这一站/)
  assert.throws(() => joinRelations(head, relation(102, [3, 4, 1], [13]), join, 101, worldOf({ 11: [1, 2, 3], 13: [3, 4, 1] })), /甲 停了两次/)
})

test('joins 没有公开来源、没有写哪天起直通，或者两个编号都登记了，都不收', () => {
  const pack = JSON.parse(readFileSync(cityUrl('guangzhou', 'pack.json'), 'utf8')), [kept = 0] = pack.extract.relations as number[], good = { first: kept, then: 1, at: '丙', source: 'wiki-4', since: '2024-06-29', note: '一车到底' }
  const wrong = (own: object) => packProblems({ ...pack, extract: { ...pack.extract, joins: [{ ...good, ...own }] } }).filter((text) => text.startsWith('接起来的关系'))
  assert.deepEqual(wrong({}), [])
  for (const own of [{ source: '没有这份' }, { source: 'design' }, { since: '' }, { note: '' }, { at: '' }, { first: 2 }, { then: pack.extract.relations[1] }]) assert.equal(wrong(own).length, 1, JSON.stringify(own))
})

test('直通两条最高速度不同的线：车按高的配，低的那条区间里每段都要压住', () => {
  const lines = { a: { maxSpeedKmh: { value: 80 } }, b: { maxSpeedKmh: { value: 100 } } } as unknown as CityPack['lines'], stops = [{ station: 'a/1', m: 0 }, { station: 'a/2', m: 1000 }, { station: 'b/1', m: 2000 }, { station: 'b/2', m: 3000 }] // 只用到最高速度这一项
  assert.deepEqual(topProblems('r', stops, 100, { lines }, [[1000, 80, null, 'wiki'], [3000, 100, null]]), [])
  assert.deepEqual(topProblems('r', stops, 100, { lines }, [[900, 80, null, 'wiki'], [3000, 100, null]]), ['r 到 a/2 这一段限速高过这条线的最高速度 80'])
  assert.deepEqual(topProblems('r', stops, 120, { lines }, []), ['r 的车速上限高过全线最高速度 100'])
})

/** 加 joins 以前的地图事实。没有写 joins 的城市，这几份和由它重建的线网都不许变 */
const BEFORE: Readonly<Record<string, string>> = {
  shenzhen: '34bfe2c64d5d7dbc03d5aa0fb9e299a840e95cd81b4ddcf079988c7fc7621399',
  guangzhou: 'dcc8ef220b3a670426ecb0a390028868d3fd07e48a42352bd5b794d47f682fe3',
  beijing: '6dfbf69490ecb3f93696e8bcbd1b3933f570fd2af0feec6631b75c47fde6610e',
  tokyo: 'de985edbf566e06c1481777780444e7891697f3d884f3cf7a3e86f547519f243',
  moscow: '8ccbdbe35550feeec976f57caa25b93d96055d9b30f35546c5575c7c41cd6824',
}
test('没有写 joins 的五座城，地图事实和重建的线网一个字节都不变', async () => {
  for (const [city, hash] of Object.entries(BEFORE)) {
    assert.equal(createHash('sha256').update(readFileSync(cityUrl(city, 'source/metro.json'))).digest('hex'), hash, city)
    assert.equal((await buildCity(city)).network, readFileSync(cityUrl(city, 'network.json'), 'utf8'), city)
  }
})
