import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ATC_START, codeAt, createBlocks, nextCodeChange, readAtc, stepAtc, toDriveInput } from '../../src/core/atc.ts'
import type { AtcInput, AtcState } from '../../src/core/types.ts'
import { kmhToMs } from '../../src/core/units.ts'

// 逐行对应 docs/02 第 6.2 节。这里直接给出车速和加速度；与真实动力学的联动见 atc-drive.test.ts

const blocks = createBlocks([
  { fromM: 0, toM: 100, clearCodeKmh: 80 },
  { fromM: 100, toM: 200, clearCodeKmh: 80 },
  { fromM: 200, toM: 300, clearCodeKmh: 65 },
  { fromM: 300, toM: 400, clearCodeKmh: 45 },
])
const IN_80 = 50
const IN_65 = 250
const input = (kmh: number, more: Partial<AtcInput> = {}): AtcInput => ({
  tick: 0, x: IN_80, v: kmhToMs(kmh), a: 0, handle: 0,
  emergency: false, releaseEmergency: false, creepActive: false, occupiedBlock: null, ...more,
})
const step = (state: AtcState, kmh: number, more: Partial<AtcInput> = {}) => stepAtc(state, input(kmh, more), blocks)
const SERVICE = step(ATC_START, 81).state
const LOCKED = step(ATC_START, 50, { emergency: true }).state

test('分区边界取右侧：fromM ≤ x < toM；范围之外没有速度码，按 0', () => {
  const cases = [[-0.001, 0], [0, 80], [199.999, 80], [200, 65], [299.999, 65], [300, 45], [399.999, 45], [400, 0]] as const
  for (const [x, code] of cases) assert.equal(codeAt(blocks, x, null), code, `里程 ${x}`)
})

test('分区表为空或速度码不在档位表就报错', () => {
  assert.throws(() => createBlocks([]), RangeError)
  assert.throws(() => createBlocks([{ fromM: 0, toM: 1, clearCodeKmh: 70 }]), RangeError)
})

test('预告取前方第一处数值变化，跳过同码分界；没有变化时为 null', () => {
  assert.deepEqual(nextCodeChange(blocks, 0, null), { atM: 200, codeKmh: 65 })
  assert.deepEqual(nextCodeChange(blocks, 199.999, null), { atM: 200, codeKmh: 65 })
  assert.deepEqual(nextCodeChange(blocks, 200, null), { atM: 300, codeKmh: 45 })
  for (const x of [300, 400, -1]) assert.equal(nextCodeChange(blocks, x, null), null)
})

test('前车占用：空闲 0、1、2、3、≥4 个分区给 0、20、45、65、80，再与本区限速取小', () => {
  const same = (kmh: number) => createBlocks([0, 1, 2, 3, 4, 5, 6].map((i) => ({ fromM: i * 100, toM: i * 100 + 100, clearCodeKmh: kmh })))
  const codes = (kmh: number) => [0, 1, 2, 3, 4, 5, 6].map((i) => codeAt(same(kmh), i * 100, 5))
  assert.deepEqual(codes(80), [80, 65, 45, 20, 0, 0, 80]) // 第 5 区被占用；第 6 区已在它前方
  assert.deepEqual(codes(55), [55, 55, 45, 20, 0, 0, 55])
  assert.deepEqual(nextCodeChange(same(80), 0, 5), { atM: 100, codeKmh: 65 })
  assert.deepEqual(nextCodeChange(same(80), 300, 5), { atM: 400, codeKmh: 0 })
  assert.equal(nextCodeChange(same(80), 400, 5), null) // 不预告占用分区之后的码
})

test('恰好等于限速不触发，六档都是；高 0.01 km/h 立即触发', () => {
  for (const code of [20, 30, 45, 55, 65, 80]) {
    const one = createBlocks([{ fromM: 0, toM: 100, clearCodeKmh: code }])
    const equal = stepAtc(ATC_START, input(code), one)
    assert.deepEqual([equal.state, equal.events], [ATC_START, []], `${code} km/h`)
    const over = stepAtc(ATC_START, input(code + 0.01, { tick: 7 }), one)
    assert.equal(over.state.intervention, 'service')
    assert.deepEqual(over.events.map((e) => e.type), ['overspeed', 'intervention'])
  }
})

test('容差是 1e-9 km/h：之内不算超速，之外算', () => {
  // 直接给 m/s；80 附近双精度间隔约 1e-14，足以分辨
  assert.equal(step(ATC_START, 80 + 5e-10).state.intervention, 'none')
  assert.equal(step(ATC_START, 80 + 2e-9).state.intervention, 'service')
})

test('首次超过时发一次事件，持续超速不重复；再次超过重新发并重新计时', () => {
  const first = step(ATC_START, 81, { tick: 10 })
  assert.deepEqual(first.events, [
    { type: 'overspeed', tick: 10, x: IN_80, kmh: kmhToMs(81) * 3.6, codeKmh: 80 },
    { type: 'intervention', tick: 10, level: 'service', x: IN_80 },
  ])
  const still = step(first.state, 80.5, { tick: 11 })
  assert.deepEqual([still.state, still.events], [first.state, []])
  const released = step(still.state, 80, { tick: 12 }).state
  const again = step(released, 81, { tick: 300 })
  assert.equal(again.events.length, 2)
  assert.equal(step(again.state, 81, { tick: 499 }).state.intervention, 'service')
})

test('降到限速即解除；手柄仍在牵引则须先回零，回到 0 或制动位才恢复', () => {
  const released = step(SERVICE, 80, { handle: 600 })
  assert.deepEqual(released.state, { intervention: 'none', overspeedTick: null, needHandleNeutral: true })
  assert.deepEqual(toDriveInput(released.state, 600, true), { handle: 600, emergency: false, serviceBrake: false, tractionAllowed: false })
  assert.equal(step(released.state, 70, { handle: 1 }).state.needHandleNeutral, true)
  for (const handle of [0, -1, -1000]) {
    const neutral: AtcState = step(released.state, 70, { handle }).state
    assert.equal(neutral.needHandleNeutral, false)
    assert.equal(toDriveInput(neutral, 600, true).tractionAllowed, true)
    assert.equal(step(SERVICE, 80, { handle }).state.needHandleNeutral, false, '解除时手柄已在零位或制动位')
  }
})

test('门未锁闭时不许牵引', () => {
  assert.equal(toDriveInput(ATC_START, 600, false).tractionAllowed, false)
  assert.equal(toDriveInput(ATC_START, 600, true).tractionAllowed, true)
})

test('制动保证：199 步不查，200 步起查；只升级一次', () => {
  assert.equal(step(SERVICE, 81, { tick: 199 }).state.intervention, 'service')
  const locked = step(SERVICE, 81, { tick: 200 })
  assert.equal(locked.state.intervention, 'emergency')
  assert.deepEqual(locked.events, [{ type: 'intervention', tick: 200, level: 'emergency', x: IN_80 }])
  assert.deepEqual(step(locked.state, 81, { tick: 201 }).events, [])
})

test('制动保证：减速度 0.714 升级，0.715 与 0.716 不升级；200 步以后仍持续检查', () => {
  const after = (a: number, tick = 200) => step(SERVICE, 81, { tick, a }).state.intervention
  assert.deepEqual([-0.714, -0.715, -0.716].map((a) => after(a)), ['emergency', 'service', 'service'])
  assert.equal(after(-0.714, 260), 'emergency')
})

test('制动保证只在超速期间检查：第 200 步恰好降到限速则解除', () => {
  assert.equal(step(SERVICE, 80, { tick: 200, a: 0 }).state.intervention, 'none')
})

test('紧急制动停稳前不可缓解；停稳后须手柄在 −1000 且收到缓解指令', () => {
  const release = { handle: -1000, releaseEmergency: true }
  const stays = (kmh: number, more: Partial<AtcInput>) => assert.equal(step(LOCKED, kmh, more).state.intervention, 'emergency')
  stays(0.001, release)
  stays(0, { ...release, handle: -999 })
  stays(0, { ...release, releaseEmergency: false })
  stays(0, { ...release, emergency: true })
  const freed = step(LOCKED, 0, release)
  assert.deepEqual([freed.state, freed.events], [ATC_START, []])
  assert.equal(toDriveInput(LOCKED, 1000, true).emergency, true)
})

test('司机按紧急制动：松手后仍锁定，按住不重复发事件', () => {
  const pressed = step(ATC_START, 50, { emergency: true, tick: 3 })
  assert.deepEqual(pressed.events, [{ type: 'intervention', tick: 3, level: 'emergency', x: IN_80 }])
  assert.deepEqual(step(pressed.state, 49, { emergency: true, tick: 4 }).events, [])
  assert.equal(step(pressed.state, 49).state.intervention, 'emergency')
})

test('紧急锁定期间降到限速以下不解除，也不再发超速事件', () => {
  assert.equal(step(LOCKED, 40, { handle: -1000 }).state.intervention, 'emergency')
  assert.deepEqual(step(LOCKED, 70, { x: IN_65 }).events, [])
})

test('没有速度码时停着不触发，一动就制动；慢速前行时允许 20', () => {
  const outside = { x: 400 }
  assert.equal(step(ATC_START, 0, outside).state.intervention, 'none')
  assert.equal(step(ATC_START, 0.01, outside).state.intervention, 'service')
  const creeping = { ...outside, creepActive: true }
  assert.equal(step(ATC_START, 20, creeping).state.intervention, 'none')
  assert.equal(step(ATC_START, 20.01, creeping).state.intervention, 'service')
})

test('快照字段：当前码、预告、超速灯和干预状态', () => {
  assert.deepEqual(readAtc(SERVICE, input(81), blocks), {
    codeKmh: 80, next: { atM: 200, codeKmh: 65 }, overspeed: true, intervention: 'service', needHandleNeutral: false,
  })
  const creeping = readAtc(ATC_START, input(10, { creepActive: true }), blocks)
  assert.deepEqual([creeping.codeKmh, creeping.overspeed], [20, false])
})

test('状态可 JSON 往返，推进时不改动传入的状态', () => {
  for (const state of [ATC_START, SERVICE, LOCKED]) {
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
    step(Object.freeze({ ...state }), 81, { tick: 200, emergency: true })
  }
})
