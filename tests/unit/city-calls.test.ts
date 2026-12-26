import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, readSides, type CityFiles } from '../../src/line/city-pack.ts'
import { callsOf, doorOf } from '../../src/line/metro-doors.ts'
import { doorLine } from '../../src/ui/metro-doors.ts'
import { readFiles } from '../../tools/city-packs.ts'

// 一趟车在同一座站停两次，开门侧按第几次停取。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
// 曼谷蓝线的塔帕停两次。大江户线的都厅前两座站台各有编号，不走这条路，见 city-tokyo-open.test.ts
const IN = 'blue-lak-song-to-tha-phra', STATION = 'blue/tha-phra'
const spoil = (edit: (rules: Loose[]) => void, city = 'bangkok', line = 'blue'): string => { const own = structuredClone(readFiles(city)) as unknown as Loose; edit(own.doors.lines[line]); return cityProblems(own as unknown as CityFiles).join('\n') }

test('数第几次停；半路上车的把前面停过的也算进去', () => {
  assert.deepEqual(callsOf(['a', 'b', 'a']), [1, 1, 2])
  assert.deepEqual(callsOf(['b', 'a'], ['a']), [1, 2])
})

test('写了 call 的按第几次取，没写的每次一样', () => {
  const rule = { level: 'public', source: 's', routes: ['r'] }
  const sideOf = readSides({ lines: { x: [{ ...rule, side: 'left', stations: ['a'], call: 1 }, { ...rule, side: 'right', stations: ['a'], call: 2 }, { ...rule, side: 'both', stations: ['b'] }] } })
  assert.deepEqual([sideOf('r', 'a'), sideOf('r', 'a', 2), sideOf('r', 'b'), sideOf('r', 'b', 2), sideOf('r', 'c')], ['left', 'right', 'both', 'both', null])
})

test('call 写漏、写重、写在只停一次的站上都报错', () => {
  const calls = (rules: Loose[]) => rules.filter(({ stations }) => stations.includes(STATION))
  assert.equal(spoil(() => {}), '')
  assert.match(spoil((rules) => { const rule = rules.find(({ call, routes }) => call === 2 && routes.includes(IN)); rules.splice(rules.indexOf(rule as Loose), 1) }), /tha-phra（all）第 2 次停没有写/)
  assert.match(spoil((rules) => { for (const rule of calls(rules)) rule.call = 1 }), /写了两次/)
  assert.match(spoil((rules) => { for (const rule of calls(rules)) rule.call += 2 }), /停 2 次，没有第 3 次/)
  assert.match(spoil((rules) => { const rule = rules.find(({ stations }) => stations.includes('blue/sukhumvit')); Object.assign(rule as Loose, { call: 1 }) }), /停 1 次，没有第 1 次/)
  assert.match(spoil((rules) => { for (const rule of rules) if (rule.side === null) rule.single = true }, 'tokyo', 'oedo'), /二手的公开资料才能写 single/)
})

test('只有一个来源的开门侧，界面上写得出来；有佐证的不写', () => {
  const fact = doorOf('1-xinzhuang-to-fujin-road', '1/xujiahui')
  assert.ok(fact.source)
  assert.match(doorLine({ ...fact, single: true }, true), /只有这一个来源/)
  assert.doesNotMatch(doorLine(fact, true), /只有这一个来源/)
  const rules = Object.values((readFiles('tokyo').doors as { lines: Record<string, { single?: true; note?: string; level: string; routes: string[]; stations: string[] }[]> }).lines).flat().filter(({ level }) => level === 'public'), spots = (own: typeof rules) => own.reduce((sum, { routes, stations }) => sum + routes.length * stations.length, 0)
  assert.deepEqual([spots(rules), spots(rules.filter(({ single }) => single))], [533, 30])
  for (const { single, note } of rules) assert.ok(single || note) // 不是单一来源的，写明佐证是什么
})
