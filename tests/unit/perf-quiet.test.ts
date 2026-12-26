import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportOf, verdictOf, type Outcome, type Round } from '../perf/quiet-report.ts'

const spread = { mean: 6, p50: 5, p95: 10, p99: 15, max: 20 }
const round = (file: string, isCalm = true): Round => ({ file, isCalm, rows: [{ name: '全城', workMs: spread, gapMs: spread, draws: 16, triangles: 116888 }], operable: [{ line: '1', ms: 900 }], gpuBefore: 3, gpuAfter: 4 })
const good: Outcome = { isTrial: false, isQuiet: true, codes: [0, 0, 0], expectedRounds: 2, rounds: [round('a'), round('b')] }

test('帧时间只有全程安静、显卡空着、每项都过，才写通过', () => {
  assert.equal(verdictOf(good), 'M5 Pro 通过，M4 未测')
  assert.match(verdictOf({ ...good, codes: [0, 1, 0] }), /^没过/)
  assert.match(verdictOf({ ...good, codes: [] }), /^没过/)
  assert.match(verdictOf({ ...good, isQuiet: false }), /^作废/)
  assert.match(verdictOf({ ...good, rounds: [round('a'), round('b', false)] }), /^作废：b /)
  assert.match(verdictOf({ ...good, rounds: [round('a')] }), /^未完成/)
  assert.match(verdictOf({ ...good, isTrial: true }), /^试跑/)
})

test('汇总里每段每条线各一行，带着当时的显卡占用', () => {
  const text = reportOf(good)
  assert.equal(text.split('\n').filter((row) => row.includes('全城')).length, 2)
  assert.match(text, /\| a \| 1 \| 900 \| 3%→4% \|/)
})
