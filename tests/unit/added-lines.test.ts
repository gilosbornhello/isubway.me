import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { closeLines, openLine, withAdded, type AddedLine } from '../../src/line/added-lines.ts'
import { cityLines, joinFacts, resetCity } from '../../src/line/city-facts.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as MetroNetwork
const ROUTE = 'maglev-longyang-road-to-pudong-airport-terminal-1-and-2'
const fact = (value: unknown) => ({ value, level: 'inferred', source: 'design' })
/** 编的数，只看并得对不对，不是磁浮的资料 */
const FAKE: AddedLine = {
  schema: 'itrain.shanghai-maglev/1', line: 'maglev',
  files: { 'metro-fleets': {
    classes: { maglev: Object.fromEntries(['widthM', 'heightM', 'doorsPerCar', 'topKmh', 'startAccelMs2', 'fullForceToKmh', 'serviceBrakeMs2', 'emergencyBrakeMs2'].map((key, i) => [key, fact(i + 1)])) },
    fleets: { 'maglev-x': { line: 'maglev', type: fact('maglev'), cars: fact(2), lengthM: fact(40) } }, routes: { [ROUTE]: 'maglev-x' },
  } },
}
afterEach(() => { resetCity(); closeLines() })

test('加开磁浮：能开的多一条，排在最后，线网包和“19 条”都不变', () => {
  const before = JSON.stringify(network), open = openLine(network, FAKE)
  assert.deepEqual(open.lines.map(({ id }) => id), [...network.lines.map(({ id }) => id), 'maglev'])
  assert.deepEqual(open.separateLines, [])
  assert.equal(open.hash, network.hash)
  assert.equal(JSON.stringify(network), before)
  assert.equal(cityLines(), 19)
  assert.equal(roamingOf(open).routes.filter(({ line }) => line === 'maglev').length, 2)
})

test('加开的线查得到自己的车，原来的线照旧；没加开时查不到', () => {
  const old = fleetOf('1-xinzhuang-to-fujin-road')
  assert.throws(() => fleetOf(ROUTE), /没有配车/)
  openLine(network, FAKE)
  assert.equal(fleetOf(ROUTE).name, '2 节磁浮车')
  assert.deepEqual(fleetOf('1-xinzhuang-to-fujin-road'), old)
})

test('写重了、并不进去的当场报错，不悄悄盖掉原来的', () => {
  assert.deepEqual(joinFacts({ a: { x: 1 }, b: [1], note: '原来的' }, { a: { y: 2 }, b: [2] }), { a: { x: 1, y: 2 }, b: [1, 2], note: '原来的' })
  assert.throws(() => joinFacts({ a: { x: 1 } }, { a: { x: 2 } }), /写重/)
  assert.throws(() => joinFacts({ a: 1 }, { a: 2 }), /并不进去/)
  assert.throws(() => openLine(network, { ...FAKE, line: '没有这条' }), /没有单列/)
})

test('自己带轨道的线并进来：画多高的资料里凡是照轨道下标记的，每一样都往后挪；原来的不动', () => {
  const own = { lines: [], stations: [], routes: [], tracks: [], nameGroups: [], sources: {} }, at = network.tracks.length, plain: TrackRise = { schema: 'itrain.city-track-rise/1', network: '', platforms: {}, roads: [[1, 5, 'car']], waters: [] }
  const rise = { roads: [[0, 9, 'walk']], waters: [[1, 2, 3]], cuts: [[2, 4]], topped: [[3, 4]], lids: [[4, 5, 6]], gates: [[5, 1, 2, 3, 0]], spans: [[6, [[0, 9]]]], levels: [[7, [[0, 8]]]], held: [[8, 1.5]] } as const
  openLine(network, { ...FAKE, line: '假的', files: {}, own, rise })
  const now = withAdded(plain)
  assert.deepEqual(now.roads, [[1, 5, 'car'], [at, 9, 'walk']])
  for (const key of ['waters', 'cuts', 'topped', 'lids', 'gates', 'spans', 'levels', 'held'] as const) assert.deepEqual(now[key], rise[key].map(([track, ...rest]) => [track + at, ...rest]), key)
  // 上海现有的资料里没有别的照下标记、又没列进来的
  const known = ['schema', 'version', 'note', 'sources', 'network', 'platforms', 'grades', 'overs', 'yards', ...Object.keys(rise)], real = JSON.parse(readFileSync(new URL('../../data/shanghai/track-rise.json', import.meta.url), 'utf8')) as object
  assert.deepEqual(Object.keys(real).filter((key) => !known.includes(key)), [])
})
