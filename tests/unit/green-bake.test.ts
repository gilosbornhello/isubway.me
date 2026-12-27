import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { CityTrees } from '../../src/line/city-trees.ts'
import { SEASON } from '../../src/world/green-species.ts'
import { bakeGreen, MOST_WAIT_MS, startGreenBake, type GreenBaked, type GreenOrder, type Pause } from '../../src/world/green-bake.ts'

// 后台算树贴图：出错、不回话、中途停掉都不能卡住，也不能拿到别的城市的图。

class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((event: { data: GreenBaked }) => void) | null = null
  onerror: ((event: { preventDefault(): void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  orders: GreenOrder[] = []
  isStopped = false
  constructor() { FakeWorker.all.push(this) }
  postMessage(order: GreenOrder): void { this.orders.push(order) }
  terminate(): void { this.isStopped = true }
}
const real = { Worker: Object.getOwnPropertyDescriptor(globalThis, 'Worker'), now: performance.now }
function useWorker(value: unknown): void {
  FakeWorker.all = []
  Object.defineProperty(globalThis, 'Worker', { value, configurable: true })
}
afterEach(() => {
  performance.now = real.now
  if (real.Worker) Object.defineProperty(globalThis, 'Worker', real.Worker)
  else Reflect.deleteProperty(globalThis, 'Worker')
})
function drain<T>(work: Generator<Pause | void, T>, mostSteps = 1e6): T {
  for (let i = 0; i < mostSteps; i++) {
    const step = work.next()
    if (step.done) return step.value
  }
  throw new Error('没有停下来')
}
const order: GreenOrder = { sunRad: 0.7, trees: null, season: 'summer' }
const expected = drain(bakeGreen(order))
const shenzhen = JSON.parse(readFileSync(new URL('../../data/shenzhen/city-trees.json', import.meta.url), 'utf8')) as CityTrees
const fake = (tag: number): GreenBaked => ({ ...expected, leaves: new Uint8Array([tag]) })
const only = (at = 0): FakeWorker => {
  const worker = FakeWorker.all[at]
  assert.ok(worker)
  return worker
}

test('后台算好了就取现成的，线程随手关掉', () => {
  useWorker(FakeWorker)
  const oven = startGreenBake(order), work = oven.take(), baked = fake(7)
  assert.deepEqual(work.next(), { done: false, value: 'wait' }, '要说明是在等，搭城市的才会让出主线程')
  only().onmessage?.({ data: baked })
  assert.equal(drain(work), baked)
  assert.equal(only().isStopped, true)
})

test('没有后台线程、起不来、中途出错，都当场算出同样的图', () => {
  useWorker(undefined)
  assert.deepEqual(drain(startGreenBake(order).take()), expected)
  useWorker(class { constructor() { throw new Error('不许开') } })
  assert.deepEqual(drain(startGreenBake(order).take()), expected)
  useWorker(FakeWorker)
  const work = startGreenBake(order).take()
  work.next()
  only().onerror?.({ preventDefault: () => undefined })
  assert.deepEqual(drain(work), expected)
})

test('线程被关掉不回话，等到时限就当场算，晚到的不收', () => {
  useWorker(FakeWorker)
  let nowMs = 0
  performance.now = () => nowMs
  const work = startGreenBake(order).take()
  for (let i = 0; i < 50; i++) assert.equal(work.next().done, false)
  assert.equal(only().isStopped, false)
  nowMs = MOST_WAIT_MS
  work.next()
  assert.equal(only().isStopped, true)
  only().onmessage?.({ data: fake(9) })
  assert.deepEqual(drain(work), expected)
})

test('换城时没算完：旧线程停掉，新城只拿自己的，单子带着本城的树种', () => {
  useWorker(FakeWorker)
  const old = startGreenBake(order), next = startGreenBake({ sunRad: 0.7, trees: shenzhen, season: 'summer' })
  old.stop()
  assert.equal(only(0).isStopped, true)
  assert.equal(only(1).orders[0]?.trees, shenzhen)
  const work = next.take()
  only(0).onmessage?.({ data: fake(1) })
  assert.equal(work.next().done, false)
  const mine = fake(2)
  only(1).onmessage?.({ data: mine })
  assert.equal(drain(work), mine)
})

test('别的城的树种照单子算，算完再算上海的还是原样', () => {
  const own = drain(bakeGreen({ sunRad: 0.7, trees: shenzhen, season: 'summer' }))
  assert.notDeepEqual(own.sheet, expected.sheet)
  assert.deepEqual(drain(bakeGreen(order)), expected)
})

test('冬天的单子当场补算，不会把季节改回夏天', () => {
  const moscow = JSON.parse(readFileSync(new URL('../../data/moscow/city-trees.json', import.meta.url), 'utf8')) as CityTrees
  drain(bakeGreen({ sunRad: 0.7, trees: moscow, season: 'winter' }))
  assert.equal(SEASON, 'winter')
  assert.deepEqual(drain(bakeGreen(order)), expected)
  assert.equal(SEASON, 'summer')
})
