import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, type CityFiles } from '../../src/line/city-pack.ts'
import { doorProblems } from '../../src/line/metro-doors.ts'
import { readFiles } from '../../tools/city-packs.ts'

// 开门侧的第二来源，和几份资料打架时的写法。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const NAME = '5/baoan-center'

test('深圳背对着岛开门的，都另找过来源；宝安中心两种说法并列，按推定开右', () => {
  const rules = (readFiles('shenzhen').doors as Loose).lines['5'] as Loose[], own = rules.filter(({ stations }) => stations.includes(NAME))
  assert.deepEqual(own.map(({ level, side }) => [level, side]), [['inferred', 'right'], ['public', 'right']])
  assert.deepEqual(own[0]?.claims.map(({ side }: Loose) => side), ['right', 'left'])
})

test('第二来源和几种说法写坏了说得出来', () => {
  const spoil = (edit: (rules: Loose[]) => void): string => { const own = structuredClone(readFiles('shenzhen')) as unknown as Loose; edit(own.doors.lines['5'].filter(({ stations }: Loose) => stations.includes(NAME))); return doorProblems(own.doors, own.network).join('\n') }
  assert.equal(spoil(() => {}), '')
  assert.deepEqual(cityProblems(readFiles('shenzhen') as CityFiles), [])
  assert.match(spoil(([, rule]) => { if (rule) rule.also = [{ source: rule.source }] }), /另外的来源不对/)
  assert.match(spoil(([, rule]) => { if (rule) rule.also = [{ source: '没有' }] }), /另外的来源不对/)
  assert.match(spoil(([rule]) => { rule?.claims.pop() }), /几种说法没有写全/)
  assert.match(spoil(([rule]) => { if (rule) rule.side = 'both' }), /几种说法没有写全/)
  assert.match(spoil(([rule]) => { if (rule) Object.assign(rule, { level: 'public', hand: 'second' }) }), /几种说法没有写全/)
})
