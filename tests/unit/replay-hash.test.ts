import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSim, type SimState } from '../../src/core/index.ts'
import { fnv1a64, hashState } from '../../src/core/hash.ts'
import { createDriver, drive, line, options, vehicle } from '../helpers/autodriver.ts'

// 状态哈希：docs/02 第 9 节

const bytes = (text: string) => new TextEncoder().encode(text)
const clone = (state: SimState): SimState => JSON.parse(JSON.stringify(state))

function stateWhen(phase: string, station: number): SimState {
  const sim = createSim(line, vehicle, options)
  drive(sim, createDriver(), (now) => now.phase === phase && now.stop.stationIndex === station)
  return sim.save()
}
const START = createSim(line, vehicle, options).save()
const STOPPED = stateWhen('stopped', 1)

test('FNV-1a 64 位：公开的已知向量', () => {
  for (const [text, expected] of [
    ['', 'cbf29ce484222325'], ['a', 'af63dc4c8601ec8c'], ['foobar', '85944171f73967e8'],
  ] as const) assert.equal(fnv1a64(bytes(text)), expected)
})

test('FNV-1a 64 位：与大整数写法一致，覆盖全部字节值和进位', () => {
  const data = Uint8Array.from({ length: 4096 }, (_, i) => (i * 167 + (i >> 8)) & 255)
  for (const length of [1, 7, 8, 255, 256, 4096]) {
    let expected = 0xcbf29ce484222325n
    for (const byte of data.subarray(0, length)) expected = BigInt.asUintN(64, (expected ^ BigInt(byte)) * 0x100000001b3n)
    assert.equal(fnv1a64(data.subarray(0, length)), expected.toString(16).padStart(16, '0'))
  }
})

test('字段顺序和编码固定：移植到别的语言时照这张表写', () => {
  const start = [0, 0, 0, 11051.21, 0, 0, 0, 0, 0, -1, 0, 1, 0, -1, 0, 0, 0, -1, -1]
  assert.equal(hashState(START), fnv1a64(new Uint8Array(new Float64Array([...start, 0]).buffer)))
  const { train, doors, tick, departedTick, arrivedTick, departure } = STOPPED
  assert.ok(departure)
  const stopped = [tick, 3, 1, train.x, 0, train.a, train.forceKN, STOPPED.handle, 0, -1, 0, 0, doors.ticks, 8, 0, 0, 0, departedTick ?? NaN, arrivedTick ?? NaN]
  const before = departure
  const ready = [before.tick, 1, 0, before.train.x, 0, 0, before.train.forceKN, before.handle, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1, -1]
  assert.equal(hashState(STOPPED), fnv1a64(new Uint8Array(new Float64Array([...stopped, 1, ...ready]).buffer)))
})

test('状态里任何一个字段变了，哈希都变，发车存档里的也算', () => {
  const seen = new Set([hashState(STOPPED)])
  let fields = 0
  const changeEach = (node: Record<string, unknown>, root: SimState) => {
    for (const [key, value] of Object.entries(node)) {
      if (value !== null && typeof value === 'object') { changeEach(value as Record<string, unknown>, root); continue }
      const other = { phase: 'running', intervention: 'service', state: 'opening' }[key]
      node[key] = other ?? (typeof value === 'boolean' ? !value : value === null ? 0 : Number(value) + 1e-9)
      seen.add(hashState(root))
      node[key] = value
      fields++
    }
  }
  const state = clone(STOPPED)
  changeEach(state as unknown as Record<string, unknown>, state)
  assert.equal(fields, 38) // 本步和发车存档各 19 个
  assert.equal(seen.size, fields + 1)
  assert.notEqual(hashState({ ...STOPPED, departure: null }), hashState(STOPPED))
})

test('−0 与 0 相同；存成 JSON 再读回来哈希不变；不改动传入的状态', () => {
  const negative: SimState = { ...START, handle: -0, train: { ...START.train, v: -0, a: -0, forceKN: -0 } }
  assert.equal(hashState(negative), hashState(START))
  const text = JSON.stringify(STOPPED)
  assert.equal(hashState(clone(STOPPED)), hashState(STOPPED))
  assert.equal(JSON.stringify(STOPPED), text)
})

test('状态里有 NaN 或无穷大就报错，不给出看似正常的哈希', () => {
  for (const v of [NaN, Infinity]) assert.throws(() => hashState({ ...START, train: { ...START.train, v } }), RangeError)
})
