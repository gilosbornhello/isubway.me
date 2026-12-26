// 地图画断了一个方向，照对向反着走；关系列错了站名点，换成轨道上的停靠点。核不上、地图改好了，都报错。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packProblems, viewReasonsOf, type CityMirror, type CityNetwork, type CityPack, type CityStopList } from '../../src/line/city-pack.ts'
import { mirrorTracks } from '../../tools/city-mirrors.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { listStops } from '../../tools/city-stops.ts'

type Member = { type: string; ref: number; role: string }
const relation = (stops: number[], ways: number[]): Member[] => [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))]
const names: Record<number, string> = { 1: '甲', 2: '乙', 3: '丙', 13: '丙' }
const mirror: CityMirror = { relation: 102, of: 101, source: 'osm-metro', note: '推定。断在乙和丙之间 5 m' }

/** 去程 1→2→3 完整；回程的 22 和 21 之间断着 */
function run(change: (map: { nodes: Record<number, number[]>; there: number[]; back: number[]; stops: number[] }) => void = () => {}, mirrors: CityMirror[] = [mirror]) {
  const map = { nodes: { 21: [1, 2], 22: [2, 3], 31: [13, 5], 32: [6, 1] } as Record<number, number[]>, there: [21, 22], back: [31, 32], stops: [13, 2, 1] }
  change(map)
  const places: Record<number, number> = { 1: 0, 2: 1000, 3: 2000, 13: 2108 }, placeOf = (id: number) => ({ lat: 0, lon: (places[id] ?? 0) / 111_320 })
  const out = mirrorTracks(new Map([[101, relation([1, 2, 3], map.there)], [102, relation(map.stops, map.back)]]), mirrors, { nameOf: (id) => names[id], nodesOf: (id) => map.nodes[id] ?? [], placeOf })
  return [101, 102].map((id) => (out.get(id) ?? []).map(({ ref }) => ref))
}

test('断了的方向照对向反着走，停靠点还用自己的', () => {
  assert.deepEqual(run(), [[1, 2, 3, 21, 22], [13, 2, 1, 22, 21]])
})

test('停靠点离照走的轨道太远的，登记过才用对向那一站的；离得近的不许换', () => {
  assert.deepEqual(run(() => {}, [{ ...mirror, stopsFrom: ['丙'] }])[1], [3, 2, 1, 22, 21])
  assert.throws(() => run(() => {}, [{ ...mirror, stopsFrom: ['乙'] }]), /乙 自己的停靠点离轨道只有 0 m，不用对向的/)
  assert.throws(() => run(() => {}, [{ ...mirror, stopsFrom: ['丁'] }]), /没有 丁 这一站/)
})

test('地图改好了、只是次序错、对向也断、站名对不上，都不许照着走', () => {
  assert.throws(() => run((map) => { map.nodes[32] = [5, 1] }), /已经接得上，应删掉这条/)
  assert.throws(() => run((map) => { map.nodes[32] = [5, 6]; map.nodes[33] = [6, 1]; map.back = [31, 33, 32] }), /只是次序列错，应改写 ways:order/)
  assert.throws(() => run((map) => { map.nodes[22] = [9, 3] }), /对向那条也接不起来/)
  assert.throws(() => run((map) => { map.stops = [13, 1] }), /站名不是正好倒序/)
  assert.throws(() => run(() => {}, [mirror, { ...mirror, relation: 101, of: 102 }]), /自己也是照别的走的/)
  assert.throws(() => run(() => {}, [{ ...mirror, relation: 103 }]), /没有关系 103/)
})

const M = 1 / 111_320 // 赤道上一米多少度
const list: CityStopList = { kind: 'list', relation: 101, node: 4, name: '丁', at: 'last', instead: 9, sources: ['osm-metro'], note: '推定' }
/** 轨道 y=0，点 9 是离轨道 awayM 的站名点，点 4 在轨道上 */
function swapStop(edit: Partial<CityStopList> = {}, awayM = 23, stops = [1, 9], ways = [21]) {
  const places: Record<number, [number, number]> = { 1: [0, 0], 4: [900, 0], 5: [1000, 0], 9: [900, awayM] }, tags: Record<number, string> = { 1: '甲', 4: '丁', 9: '丁', 5: '戊' }
  return listStops(new Map([[101, relation(stops, ways)]]), [{ ...list, ...edit }], (id) => tags[id], () => [1, 4, 5], (id) => { const [x, y] = places[id] ?? [0, 0]; return { lat: y * M, lon: x * M } }).get(101)?.map(({ ref }) => ref)
}

test('同名的站名点离轨道超过 20 米，才换成轨道上的停靠点，次序不变', () => {
  assert.deepEqual(swapStop(), [1, 4, 21])
  assert.throws(() => swapStop({}, 20), /离轨道只有 20 m，用得上，应删掉这条/)
  assert.throws(() => swapStop({ node: 5, name: '戊' }), /不同名/)
  assert.throws(() => swapStop({ instead: 8 }), /关系里已经没有 8，应删掉这条/)
  assert.throws(() => swapStop({}, 23, [1, 9, 4]), /关系里已经有了，应删掉这条/)
  assert.throws(() => swapStop({ at: 'first' }), /不在写的位置上/)
  assert.throws(() => swapStop({}, 23, [1, 9], []), /不在这条关系的轨道上/)
})

const read = <T>(city: string, file: string) => JSON.parse(readFileSync(cityUrl(city, file), 'utf8')) as T // 格式由 data:check 核对
test('两个方向画在同一条轨道上的线只能看，画面会画胶轮了也不放开', () => {
  const pack = read<CityPack>('mexicocity', 'pack.json'), network = read<CityNetwork>('mexicocity', 'network.json')
  const flagged = Object.keys(pack.lines).filter((line) => pack.lines[line]?.drawnAsOne)
  assert.ok(flagged.length >= 4)
  for (const line of flagged) {
    const facts = pack.lines[line] ?? assert.fail(), { guideway: _guideway, viewOnly: _viewOnly, viewReason: _viewReason, ...rest } = facts
    assert.deepEqual(viewReasonsOf({ ...pack, lines: { ...pack.lines, [line]: rest } }, network, line).map(({ kind }) => kind), ['one-track'], line)
    assert.ok(network.routes.some((route) => route.line === line && (route.drawnAsOne?.length ?? 0) > 0), line)
  }
  for (const { relation: own } of pack.extract.mirrors ?? []) assert.ok(flagged.includes(network.routes.find((route) => route.relation === own)?.line ?? ''))
})

test('登记写不全就报错', () => {
  const pack = read<CityPack>('mexicocity', 'pack.json'), [first] = pack.extract.mirrors ?? []
  if (!first) assert.fail()
  const problems = (change: Partial<CityMirror>) => packProblems({ ...pack, extract: { ...pack.extract, mirrors: [{ ...first, ...change }] } }).filter((text) => text.includes('照对向反着走'))
  assert.equal(problems({}).length, 0)
  for (const change of [{ of: first.relation }, { of: 1 }, { source: 'nowhere' }, { note: '推定' }]) assert.equal(problems(change).length, 1)
})
