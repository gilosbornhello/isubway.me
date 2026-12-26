import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OsmPack, OsmWay } from '../../tools/street-pbf.ts'
import { lineRunsOf, runsOf, supplementOf } from '../../tools/street-supplement.ts'

const at = (n: number) => ({ lat: 22.5, lon: 114 + n / 1000 }), line = [0, 1, 2, 3, 4].map(at)
const way = (id: number, refs: number[], tags: Record<string, string>): OsmWay => ({ id, refs, tags: { highway: 'primary', ...tags } })
const pack = (...ways: OsmWay[]): OsmPack => ({ ways, relations: [], nodes: [{ id: 9, ...at(9), tags: { railway: 'subway_entrance', ref: 'A' } }], at: (id) => (id < 5 ? at(id) : null) })

test('补车道数：点对点认同一段路，车道数变的地方断开，没写的留空', () => {
  const own = supplementOf([pack(way(1, [0, 1, 2], { lanes: '3' }), way(2, [3, 2], { lanes: '4' }))])
  assert.deepEqual(runsOf(line, 0, 4, 'primary', own), [{ from: 0, to: 2, tags: { lanes: '3' } }, { from: 2, to: 3, tags: { lanes: '4' } }, { from: 3, to: 4, tags: {} }])
  assert.deepEqual(runsOf(line, 0, 4, 'primary', null), [{ from: 0, to: 4, tags: {} }])
})

test('补车道数：等级不同、只有一头重合的不认；匝道的写法不同要认得', () => {
  const own = supplementOf([pack(way(1, [0, 1], { lanes: '3', highway: 'primary_link' }), way(2, [1, 3], { lanes: '2' }))])
  assert.deepEqual(own.tagsOf(at(1), at(0), 'primary'), { lanes: '3' })
  assert.equal(own.tagsOf(at(0), at(1), 'service'), null)
  assert.equal(own.tagsOf(at(1), at(2), 'primary'), null)
})

test('补环岛和出入口；两个包重复的只留一份', () => {
  const one = pack(way(1, [0, 1], { junction: 'roundabout' })), own = supplementOf([one, one])
  assert.deepEqual(own.tagsOf(at(0), at(1), 'primary'), { junction: 'roundabout' })
  assert.deepEqual(own.entrances.map(({ tags }) => tags['ref']), ['A'])
})

test('认正线：只认本城线路关系里的轨道，车场线、站台和别的城市的线不算', () => {
  const rail = (id: number, refs: number[]): OsmWay => ({ id, refs, tags: { railway: 'subway' } }), route = (id: number, network: string, ref: string, ways: number[], role = '') => ({ id, tags: { type: 'route', route: 'subway', network, ref }, members: ways.map((own) => ({ type: 'way' as const, ref: own, role })) })
  const own = supplementOf([{ ...pack(rail(1, [0, 1]), rail(2, [1, 2]), rail(3, [2, 3]), rail(4, [3, 4])), relations: [route(1, '甲地铁', '4', [1]), route(2, '甲地铁', 'GF', [2]), route(3, '乙地铁', '2', [3]), route(4, '甲地铁', '4', [4], 'platform')] }], { network: '甲地铁', names: { GF: '广佛线' } })
  assert.deepEqual(lineRunsOf(line, 0, 4, own), [{ from: 0, to: 1, line: '4 号线' }, { from: 1, to: 2, line: '广佛线' }, { from: 2, to: 4, line: null }])
})
