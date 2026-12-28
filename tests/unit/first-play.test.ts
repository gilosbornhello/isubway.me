import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMetroSim } from '../../src/core/metro.ts'
import { rulesOf, fleetOf } from '../../src/line/metro-fleet.ts'
import { guideOf } from '../../src/ui/metro-guide.ts'
import { keyWords } from '../../src/ui/key-words.ts'
import { practiceText } from '../../src/ui/text.practice.zh.ts'
import type { MetroSnapshot } from '../../src/core/metro.ts'

// 第一次来的人照字做：路上的话要跟着变，不能说反。

const rules = rulesOf(fleetOf('1-fujin-road-to-xinzhuang')), start = createMetroSim([0, 4000], rules).snapshot()
const at = (own: Partial<MetroSnapshot>, distanceM: number, alignment: MetroSnapshot['stop']['alignment'] = 'away'): MetroSnapshot => ({ ...start, v: 20, needNeutral: false, door: { ...start.door, state: 'closed', locked: true }, ...own, stop: { ...start.stop, index: 1, distanceM, alignment } })
const say = (now: MetroSnapshot, handle = 0): string => guideOf(now, handle, '下一站', null, rules)[1]

test('推着的时候只说正在加速，不报一个马上就变的刹车地点；松了手才说，还说再走多远', () => {
  assert.match(say(at({ v: 6 }, 3800), 1000), /^正在加速/)
  assert.doesNotMatch(say(at({ v: 6 }, 3800), 1000), /刹车/)
  const words = [3800, 3000, 1200, 500, 330].map((m) => say(at({}, m)))
  assert.equal(new Set(words).size, words.length, words.join('\n'))
  for (const line of words) assert.match(line, /离站约 \d+ m 开始刹车/)
  assert.match(words[0] ?? '', /再走 3\.0 km。$/)
  assert.match(words[3] ?? '', /再走 100 m。$/)
  assert.match(words[4] ?? '', /开始刹车。$/)
})

test('就要停准时不闪「该刹车了」「过了停车点」；真冲过去照说', () => {
  const near = { v: 0.4, shouldBrake: true, needMs2: 3 }
  for (const m of [0.05, -0.05]) assert.equal(say(at(near, m, 'ok'), -300), '刹得正好，稳住。')
  assert.match(say(at(near, -3, 'over'), -300), /过了停车点/)
  assert.match(say(at({ ...near, v: 8 }, -0.05, 'ok'), -300), /过了停车点/)
  assert.match(say(at(near, 0.05, 'ok')), /该刹车了/)
})

test('值守时说清楚按哪个键，触屏上写按钮的名字；按时练习说照这样开早还是晚', () => {
  const { clear } = practiceText.watch.platform, { ahead } = practiceText.card
  assert.equal(clear, '没有人赶车了，可以关门。按 R。')
  assert.equal(keyWords('touch', { close: ['KeyR'] } as never).say(clear), '没有人赶车了，可以关门。点「关门」。') // 触屏不看键位
  assert.deepEqual([12, -7, 1].map(ahead), ['，照这样开约早 12 秒', '，照这样开约晚 7 秒', '，照这样开正好'])
})
