import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createPace } from '../../src/world/pace.ts'

// 分步备料每幅给多少：好机器上每幅只做一点，慢机器跟着多给，拖久了越给越多，到期一次做完。

let nowMs = 0
const real = performance.now
beforeEach(() => { nowMs = 1000; performance.now = () => nowMs })
afterEach(() => { performance.now = real })
/** 照 frameMs 一幅走几幅，每幅自己用掉 ownMs */
function paced(frameMs: number, ownMs = 0) {
  const pace = createPace()
  for (let i = 0; i < 5; i++) { pace.begin(); const fromMs = nowMs; nowMs += ownMs; pace.took(fromMs); nowMs += frameMs }
  pace.begin()
  return pace
}

test('一秒 60 幅时就是定好的份量，更快的屏幕也不少给', () => {
  for (const frameMs of [16.6, 8.3]) assert.ok(Math.abs(paced(frameMs).give(2.5, 1000, nowMs) - 2.5) < 0.01)
})
test('一幅画得久就按比例多给，备料自己占的不算，不会越做越多', () => {
  const plain = paced(50).give(2.5, 1000, nowMs)
  assert.ok(Math.abs(plain - 7.5) < 0.01, String(plain))
  assert.ok(Math.abs(paced(50, 30).give(2.5, 1000, nowMs) - plain) < 0.01)
  assert.ok(paced(60_000).give(2.5, 1000, nowMs) <= 12.01, '切到后台回来的那一幅不算数')
})
test('过了期限越给越多，到两倍一次做完', () => {
  const pace = paced(50), at = (ageMs: number) => pace.give(1.5, 1000, nowMs - ageMs)
  assert.equal(at(900), at(0))
  assert.ok(at(1300) > at(1000) && at(1700) > at(1300))
  assert.equal(at(2000), Infinity)
})
test('跳过来还没补齐时给得多，但一幅不超过 40 毫秒', () => {
  assert.equal(paced(16.6).give(2.5, 1000, nowMs, true), 1000 / 60)
  assert.equal(paced(70).give(2.5, 1000, nowMs, true), 40)
})
test('一幅里当场做过一大件，别的留到下一幅', () => {
  const pace = paced(16.6), fromMs = nowMs
  assert.ok(!pace.isFull)
  nowMs += 30
  pace.took(fromMs)
  assert.ok(pace.isFull)
  pace.begin()
  assert.ok(!pace.isFull)
})
