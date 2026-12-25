import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ATC_START, codeAt, createBlocks, stepAtc, toDriveInput } from '../../src/core/atc.ts'
import { integrate, stepTrain } from '../../src/core/dynamics.ts'
import { createTrack } from '../../src/core/track.ts'
import type { AtcEvent, AtcState, Handle, Motion, TrainState } from '../../src/core/types.ts'
import { kmhToMs, msToKmh, STEP_S } from '../../src/core/units.ts'
import { createTrain } from '../../src/core/vehicle.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'

// 信号接上 T03 的真实动力学，用正式线路包和 AW2 列车

const readData = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const line = toLineData(await loadLine(readData('lines/cn-shanghai-1/line.json')))
const vehicle = toVehicleData(await loadVehicle(readData('vehicles/sh-01a06.json')))
const track = createTrack(line)
const blocks = createBlocks(line.blocks)
const DROP_M = 12800

interface Run { tick: number; train: TrainState; atc: AtcState; events: AtcEvent[] }
interface Controls { handle: Handle; releaseEmergency?: boolean; occupiedBlock?: number | null }

const start = (x: number, kmh: number): Run => ({ tick: 0, train: { x, v: kmhToMs(kmh), a: 0, forceKN: 0 }, atc: ATC_START, events: [] })

function advance(run: Run, { handle, releaseEmergency = false, occupiedBlock = null }: Controls, spec = vehicle): Run {
  const { x, v, a } = run.train
  const input = { tick: run.tick, x, v, a, handle, emergency: false, releaseEmergency, creepActive: false, occupiedBlock }
  const { state, events } = stepAtc(run.atc, input, blocks)
  const train = stepTrain(run.train, toDriveInput(state, handle, true), createTrain(spec, 'AW2'), track)
  return { tick: run.tick + 1, train, atc: state, events: [...run.events, ...events] }
}

/** 一直推进到条件成立；超过 10 分钟视为失败 */
function until(run: Run, controls: (run: Run) => Controls, done: (run: Run) => boolean, spec = vehicle): Run {
  for (let i = 0; i < 30_000; i++) {
    if (done(run)) return run
    run = advance(run, controls(run), spec)
  }
  return assert.fail('10 分钟内没有达到条件')
}
const levels = (run: Run) => run.events.map((e) => (e.type === 'intervention' ? e.level : e.type))

test('从 80 跨入 65 码区：立即全常用制动，到 65 解除，牵引须回零后才恢复', () => {
  const traction = () => ({ handle: 300 })
  const before = until(start(DROP_M - 5, 79), traction, (r) => r.train.x >= DROP_M)
  assert.deepEqual(before.events, []) // 分界之前不触发
  const entered = advance(before, traction())
  assert.deepEqual(levels(entered), ['overspeed', 'service'])

  const released = until(entered, traction, (r) => r.atc.intervention === 'none')
  assert.ok(released.train.x < line.curves[2]!.fromM, '在弯道 3 起点之前降到 65') // 线路包固定有三处弯
  assert.deepEqual(levels(released), ['overspeed', 'service']) // 全常用制动足够，没有升级
  assert.equal(released.atc.needHandleNeutral, true)

  let held = released
  for (let i = 0; i < 500; i++) {
    held = advance(held, traction())
    assert.ok(held.train.forceKN <= 0, '手柄未回零，不得出力')
  }
  const resumed = advance(advance(held, { handle: 0 }), traction())
  assert.ok(resumed.train.forceKN > 0)
  console.log(`  80→65：触发 ${msToKmh(before.train.v).toFixed(2)} km/h，用 ${released.tick - before.tick} 步、${(released.train.x - before.train.x).toFixed(1)} m`)
})

test('自动制动的结果与司机自己拉满常用制动逐步相同', () => {
  let auto = start(DROP_M, 80)
  let manual = start(DROP_M, 80)
  while (auto.train.v > kmhToMs(66)) {
    auto = advance(auto, { handle: 1000 })
    manual = advance(manual, { handle: -1000 })
    assert.deepEqual(auto.train, manual.train)
  }
})

test('制动力不足时第 200 步升级为紧急，停稳并缓解后才能再开', () => {
  const weak = { ...vehicle, fullServiceMs2: 0.4 }
  const brake = () => ({ handle: -1000, releaseEmergency: true })
  const stopped = until(start(DROP_M, 80), brake, (r) => r.train.v === 0, weak)
  assert.deepEqual(levels(stopped), ['overspeed', 'service', 'emergency'])
  assert.equal(stopped.events[2]?.tick, 200)
  assert.equal(stopped.atc.intervention, 'emergency') // 行驶中一直给缓解指令也无效
  const freed = advance(stopped, brake(), weak)
  assert.equal(freed.atc.intervention, 'none')
  assert.ok(until(freed, () => ({ handle: 1000 }), (r) => r.train.v > 0, weak).train.v > 0)
})

test('中途保存再恢复，后续与未中断时相同', () => {
  const pushy = (r: Run) => ({ handle: r.tick % 400 < 350 ? 1000 : 0 })
  let whole = start(DROP_M - 200, 78)
  let restored = whole
  for (let i = 0; i < 2000; i++) {
    whole = advance(whole, pushy(whole))
    restored = advance(JSON.parse(JSON.stringify(restored)), pushy(restored))
    assert.deepEqual(restored, whole)
  }
  assert.ok(whole.events.length > 2)
})

// 前车占住第 j 区时，后面依次降到 65、45、20、0。司机能牵引就牵引到底，每次都要停在占用分区之前
test('四级降码：真实动力学下全部停在占用分区之前，不升级为紧急', () => {
  for (let j = 5; j < blocks.length; j++) {
    const occupied = blocks[j]!, first = blocks[j - 4]! // j 从 5 起且小于长度，都在范围内
    const code = (r: Run) => codeAt(blocks, r.train.x, j)
    const seen = new Set<number>()
    const greedy = (r: Run) => {
      seen.add(code(r))
      return { handle: r.atc.needHandleNeutral ? 0 : 1000, occupiedBlock: j }
    }
    const stop = until(start(first.fromM - 1, codeAt(blocks, first.fromM - 1, j)), greedy, (r) => r.train.v === 0)
    assert.ok(stop.train.x < occupied.fromM, `前车在第 ${j} 区`)
    assert.ok(!levels(stop).includes('emergency'))
    assert.deepEqual([...seen], [80, 65, 45, 20, 0])
    console.log(`  前车在 ${occupied.fromM}：停在 ${stop.train.x.toFixed(1)}，余 ${(occupied.fromM - stop.train.x).toFixed(1)} m`)
  }
})

test('四级降码：每次超速都先耽搁 4 秒、再只有 0.715 m/s²，也停得下', () => {
  for (let j = 5; j < blocks.length; j++) {
    const occupied = blocks[j]!, first = blocks[j - 4]! // 同上
    let motion: Motion = { x: first.fromM, v: kmhToMs(codeAt(blocks, first.fromM - 1, j)) }
    let overTicks = 0
    // 20 km/h 惰行不减速，必定会走到 0 码区
    for (let i = 0; i < 30_000 && motion.v > 0; i++) {
      const isOver = msToKmh(motion.v) > codeAt(blocks, motion.x, j) + 1e-9
      overTicks = isOver ? overTicks + 1 : 0
      motion = integrate(motion, overTicks * STEP_S > 4 ? -0.715 : 0)
    }
    assert.equal(motion.v, 0)
    assert.ok(motion.x < occupied.fromM, `前车在第 ${j} 区，停在 ${motion.x}`)
    console.log(`  前车在 ${occupied.fromM}：最不利停在 ${motion.x.toFixed(1)}，余 ${(occupied.fromM - motion.x).toFixed(1)} m`)
  }
})
