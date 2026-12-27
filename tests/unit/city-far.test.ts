import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { CityData } from '../../src/line/city-facts.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { answerFar, besideOf, blocksOf, farRows, MOST_FAR_MS, startFarBake, type FarAnswer, type FarCity, type FarOrder } from '../../src/world/city-far.ts'
import { createStreetPlan, type Street } from '../../src/world/city-street-plan.ts'

// 后台算全城的街道和远处的楼：要和当场算的一个数不差；出错、不回话、中途换城都不能卡住，也不能拿到别的城市的。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), city = read<ShanghaiCity>('city'), corridor = read<ShanghaiCorridor>('corridor')
const routes = createShanghaiRoutes(network), first = network.routes[0]
assert.ok(first)
const stops = first.stops.map(({ m }) => { const { x, z } = routes.route(first.id).poseAt(m); return { x, z } })
const order: FarOrder = { network, city, corridor, facts: null, stops, quarters: [{ use: 'highrise', radiusM: 900, x: 0, z: 0 }], guides: [], cores: [{ x: 2500, z: -2900 }] }

class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((event: { data: FarAnswer }) => void) | null = null
  onerror: ((event: { preventDefault(): void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  orders: FarOrder[] = []
  isStopped = false
  constructor() { FakeWorker.all.push(this) }
  postMessage(own: FarOrder): void { this.orders.push(own) }
  terminate(): void { this.isStopped = true }
  /** 传来传去都要复制一份，和真的后台线程一样 */
  say(data: FarAnswer): void { this.onmessage?.({ data: structuredClone(data) }) }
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
function drain<T>(work: Generator<unknown, T>, mostSteps = 1e6): T {
  for (let i = 0; i < mostSteps; i++) {
    const step = work.next()
    if (step.done) return step.value
  }
  throw new Error('没有停下来')
}
const only = (at = 0): FakeWorker => {
  const worker = FakeWorker.all[at]
  assert.ok(worker)
  return worker
}
const plan = drain(createStreetPlan(order)), blocks = blocksOf(order, besideOf(createCityMask(city, corridor, network), plan)), local = drain(farRows(blocks))
/** 只有街道和少数几栋的假答案，认得出是谁的 */
const mark = (count: number): FarCity => ({ far: local.far.slice(0, count), parcels: [] })

test('后台算的街道、粗楼、地块和当场算的一个数不差，拿现成的街道也排出同样的街区', () => {
  const answers: FarAnswer[] = []
  answerFar(structuredClone(order), (answer) => answers.push(structuredClone(answer)))
  assert.deepEqual(answers, [{ streets: plan.streets }, local])
  assert.ok(local.far.length > 1000 && local.parcels.length > 1000)
  const [head] = answers, known = head && 'streets' in head ? head.streets : null, again = drain(createStreetPlan(order, known))
  assert.deepEqual(again.streets, plan.streets)
  for (let x = -6000; x < 9000; x += 130) for (let z = -9000; z < 3000; z += 170) assert.equal(again.reserves(x, z, 5), plan.reserves(x, z, 5))
})

test('街道先到先用，楼到了线程就关掉', () => {
  useWorker(FakeWorker)
  const oven = startFarBake(order), streets = oven.streets()
  assert.deepEqual(streets.next(), { done: false, value: 'wait' }, '要说明是在等，搭城市的才会让出主线程')
  only().say({ streets: plan.streets })
  assert.deepEqual(drain<readonly Street[] | null>(streets), plan.streets)
  const rows = oven.rows(blocks)
  assert.deepEqual(rows.next(), { done: false, value: 'wait' })
  only().say(local)
  assert.deepEqual(drain(rows), local)
  assert.equal(only().isStopped, true)
})

test('没有后台线程、起不来、街道交了以后出错，都当场算出同样的楼', () => {
  useWorker(undefined)
  const none = startFarBake(order)
  assert.equal(drain(none.streets()), null)
  assert.deepEqual(drain(none.rows(blocks)), local)
  useWorker(class { constructor() { throw new Error('不许开') } })
  assert.equal(drain(startFarBake(order).streets()), null)
  useWorker(FakeWorker)
  const broken = startFarBake(order)
  only().say({ streets: plan.streets })
  assert.equal(drain(broken.streets())?.length, plan.streets.length)
  only().onerror?.({ preventDefault: () => undefined })
  assert.deepEqual(drain(broken.rows(blocks)), local)
})

test('线程不回话，等到时限就当场算，晚到的不收', () => {
  useWorker(FakeWorker)
  let nowMs = 0
  performance.now = () => nowMs
  const oven = startFarBake(order), streets = oven.streets()
  for (let i = 0; i < 50; i++) assert.equal(streets.next().done, false)
  nowMs = MOST_FAR_MS
  assert.equal(drain(streets), null)
  assert.equal(only().isStopped, true)
  only().say(mark(3))
  assert.deepEqual(drain(oven.rows(blocks)), local)
})

test('换城时没算完：旧线程停掉，新城只拿自己的，单子带着本城的资料', () => {
  useWorker(FakeWorker)
  const facts: CityData = { id: 'tokyo', files: {} }, old = startFarBake(order), next = startFarBake({ ...order, facts })
  old.dispose()
  assert.equal(only(0).isStopped, true)
  assert.equal(only(1).orders[0]?.facts, facts)
  const rows = next.rows(blocks)
  only(0).say(mark(1))
  assert.equal(rows.next().done, false)
  only(1).say(mark(2))
  assert.equal(drain(rows).far.length, 2)
  assert.equal(only(0).orders[0]?.facts, null)
})
