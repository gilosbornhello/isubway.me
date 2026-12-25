import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCues, type Cue } from '../../src/audio/cues.ts'
import { SILENT_MOMENT, type SoundMoment } from '../../src/audio/params.ts'

// 一次性的声音：开关门提示、锁闭、放气。只看相邻两次状态，低帧率下不漏，同一件事不响两遍。

const still: SoundMoment = { ...SILENT_MOMENT, isOver: false }
/** 门从开着到关好、再打开，每步 20 毫秒 */
function doorTrip(): SoundMoment[] {
  const out: SoundMoment[] = []
  const add = (seconds: number, change: (t: number) => Partial<SoundMoment>) => { for (let i = 0; i < seconds * 50; i++) out.push({ ...still, timeS: out.length / 50, ...change(i / (seconds * 50)) }) }
  add(1, () => ({ door: 'open', doorProgress: 1 }))
  add(2, () => ({ door: 'closing', doorProgress: 1 }))
  add(2, (t) => ({ door: 'closing', doorProgress: 1 - t }))
  add(1, () => ({ door: 'closed', doorProgress: 0 }))
  add(2, (t) => ({ door: 'opening', doorProgress: t }))
  add(1, () => ({ door: 'open', doorProgress: 1 }))
  return out
}
const heard = (moments: readonly SoundMoment[], every = 1): Cue[] => { const cues = createCues(); return moments.filter((_, i) => i % every === 0).flatMap((moment) => [...cues.next(moment)]) }

test('关门提示、锁闭、开门提示、开到位各响一次，次序对；每秒 60 帧、4 帧都一样', () => {
  for (const every of [1, 3, 12]) assert.deepEqual(heard(doorTrip(), every), ['closeChime', 'lock', 'openChime', 'openStop'], `每 ${every} 步一帧`)
})

test('同一个状态送很多遍不会重复；一上来门就开着、关着都不响', () => {
  const [first] = doorTrip()
  assert.ok(first)
  assert.deepEqual(heard([first, first, first]), [])
  assert.deepEqual(heard([still, still]), [])
})

test('重开以后不把两趟的状态接在一起：从开着直接到锁好，不响锁闭', () => {
  const cues = createCues(), open: SoundMoment = { ...still, door: 'closing', doorProgress: 0.5 }
  cues.next(open)
  cues.reset()
  assert.deepEqual([...cues.next({ ...still, timeS: 0 })], [])
})

test('空气制动松开才放气，一次只放一声；抖一下、换挡时瞬间过零不算', () => {
  const press = (timeS: number, brakeRatio: number): SoundMoment => ({ ...still, timeS, brakeRatio })
  const cues = createCues(), list = (moment: SoundMoment) => [...cues.next(moment)]
  assert.deepEqual(list(press(0, 0)), [], '没压过就没有气可放')
  assert.deepEqual(list(press(1, 0.7)), [])
  assert.deepEqual([...list(press(1.02, 0)), ...list(press(1.06, 0.7))], [], '瞬间过零')
  assert.deepEqual([...list(press(2, 0)), ...list(press(2.1, 0)), ...list(press(2.3, 0)), ...list(press(2.5, 0)), ...list(press(9, 0))], ['release'])
  assert.deepEqual([...list({ ...press(10, 0.7), electricShare: 1 }), ...list(press(11, 0)), ...list(press(12, 0))], [], '全是电制动，没有气')
})

test('结束了就不再响', () => {
  const cues = createCues()
  cues.next({ ...still, door: 'opening', doorProgress: 0.9 })
  assert.deepEqual([...cues.next({ ...still, door: 'open', doorProgress: 1, isOver: true })], [])
})
