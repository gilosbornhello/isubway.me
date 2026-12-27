import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { doubtOf, powerDoubt, powerOf, type PowerFact } from '../../src/line/metro-power.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { powerNote } from '../../src/ui/power-note.ts'
import { supplyOf } from '../../src/world/power-supply.ts'

// 供电方式没有定论的线，画面照并列的第一种画，界面就得说清楚这是示意。

const { lines } = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork

test('等级是未知的线都有说明，别的线都没有；说的和画的是同一种', () => {
  const doubted = lines.filter(({ id }) => powerOf(id)?.level === 'unknown')
  // 18 号线是最后一条未定的，有了二期建成后的报道就定了
  assert.equal(doubted.length, 0)
  for (const { id } of lines) {
    const doubt = powerDoubt(id)
    assert.equal(doubt !== null, doubted.some((line) => line.id === id), id)
    assert.equal(powerNote(id) !== null, doubt !== null, id)
    if (doubt) assert.equal(doubt.drawn, supplyOf(id), id)
  }
  assert.equal(powerNote('18'), null)
})

test('话由并列的说法拼出来：换了次序、份数或来源，字跟着变', () => {
  const titles: Readonly<Record<string, { readonly title: string; readonly publisher: string }>> = {
    a: { title: '甲工程环境影响报告书', publisher: '公示' }, b: { title: '乙工程环境影响报告书', publisher: '公示' }, c: { title: '年报', publisher: '某公司' }, w: { title: '条目', publisher: '中文维基百科编者' },
  }
  const said = (...claims: NonNullable<PowerFact['claims']>) => powerNote(doubtOf({ value: null, level: 'unknown', source: 'a', claims }, (id) => titles[id] ?? assert.fail(id)))
  assert.equal(said({ value: 'third-rail', source: 'a' }, { value: 'catenary', source: 'b' }), '供电方式未知：两份环评说法不一，画面按接触轨示意')
  assert.equal(said({ value: 'catenary', source: 'a' }, { value: 'third-rail', source: 'b' }, { value: 'third-rail', source: 'c' }), '供电方式未知：三份资料说法不一，画面按架空接触网示意')
  // 只有二手的和它不一样时，二手的也得算进来，不然“说法不一”就没有着落
  assert.equal(said({ value: 'catenary', source: 'a' }, { value: 'third-rail', source: 'w' }), '供电方式未知：两份资料说法不一，画面按架空接触网示意')
  assert.equal(powerNote(doubtOf({ value: 'catenary', level: 'public', source: 'a' }, () => assert.fail())), null)
})
