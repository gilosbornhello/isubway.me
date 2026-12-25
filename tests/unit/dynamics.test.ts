import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { electricBrakeShare, integrate, stepTrain, targetForceKN } from '../../src/core/dynamics.ts'
import { resistanceKN } from '../../src/core/resistance.ts'
import { createTrack, curveForceKN, elevationAt, gradeForceKN, lineResistanceKN } from '../../src/core/track.ts'
import type { DriveInput, TrainState } from '../../src/core/types.ts'
import { GRAVITY_MS2, kmhToMs, msToKmh, STEP_S } from '../../src/core/units.ts'
import { createTrain, maxTractionKN } from '../../src/core/vehicle.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'

const readData = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const vehicle = toVehicleData(await loadVehicle(readData('vehicles/sh-01a06.json')))
const train = createTrain(vehicle, 'AW2')
const { effectiveMassT, lengthM } = train
const flat = createTrack({ profile: [[0, 0], [1, 0]], curves: [] })
const slope = (perMille: number) => createTrack({ profile: [[-10_000, -10 * perMille], [10_000, 10 * perMille]], curves: [] })

const COAST: DriveInput = { handle: 0, emergency: false, serviceBrake: false, tractionAllowed: true }
const at = (v: number, forceKN = 0): TrainState => ({ x: 0, v, a: 0, forceKN })
const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} 应为 ${expected} ±${tolerance}`)
const forceStepKN = effectiveMassT * vehicle.jerkMs3 * STEP_S

function run(state: TrainState, input: DriveInput, ticks: number, track = flat): TrainState {
  for (let i = 0; i < ticks; i++) state = stepTrain(state, input, train, track)
  return state
}

test('速度换算往返', () => {
  near(kmhToMs(80), 22.2222222222, 1e-9)
  near(msToKmh(kmhToMs(65)), 65)
})

test('质量和牵引上限来自车辆包，换一辆车结果随之改变', () => {
  near(train.massT, 290 + 2480 * 0.06)
  near(createTrain(vehicle, 'AW0').massT, 290)
  near(createTrain({ ...vehicle, massAw0T: 300, rotaryFactor: 0.1 }, 'AW0').effectiveMassT, 330)
  near(maxTractionKN(train, 0), effectiveMassT * 0.92)
  near(maxTractionKN(train, 20), 4560 * 0.95 / 20)
  const cornerMs = 4560 * 0.95 / (effectiveMassT * 0.92)
  near(maxTractionKN(train, cornerMs), effectiveMassT * 0.92)
  assert.ok(maxTractionKN(train, cornerMs + 0.01) < effectiveMassT * 0.92)
})

test('目标力：手柄比例、紧急优先、自动制动、牵引禁止只挡牵引', () => {
  const target = (input: Partial<DriveInput>, v = 5) => targetForceKN({ ...COAST, ...input }, train, v)
  assert.equal(target({}), 0)
  near(target({ handle: 500 }), maxTractionKN(train, 5) / 2)
  near(target({ handle: 1000 }, 20), maxTractionKN(train, 20))
  near(target({ handle: -680 }), -0.68 * effectiveMassT)
  near(target({ handle: 1000, serviceBrake: true }), -effectiveMassT)
  assert.equal(target({ handle: 1000, tractionAllowed: false }), 0)
  near(target({ handle: -400, tractionAllowed: false }), -0.4 * effectiveMassT)
  near(target({ handle: 1000, serviceBrake: true, emergency: true, tractionAllowed: false }), -1.3 * effectiveMassT)
})

test('手柄不是 -1000 至 1000 的整数就报错，不悄悄修正', () => {
  for (const handle of [NaN, 0.5, 1001, -1001, Infinity]) {
    assert.throws(() => stepTrain(at(10), { ...COAST, handle }, train, flat), RangeError)
  }
})

test('施力每步不超过冲击率上限，紧急立即到位，解除后逐步恢复', () => {
  near(stepTrain(at(10), { ...COAST, handle: 1000 }, train, flat).forceKN, forceStepKN)
  near(stepTrain(at(10), { ...COAST, handle: -1000 }, train, flat).forceKN, -forceStepKN)
  const small = { ...COAST, handle: -1 }
  near(stepTrain(at(10), small, train, flat).forceKN, targetForceKN(small, train, 10))
  const emergency = stepTrain(at(10, 200), { ...COAST, emergency: true }, train, flat)
  near(emergency.forceKN, -1.3 * effectiveMassT)
  near(stepTrain(emergency, COAST, train, flat).forceKN, -1.3 * effectiveMassT + forceStepKN)
})

test('牵引力不超过当前车速的功率上限，即使冲击率还没让它降下来', () => {
  const next = stepTrain(at(20, 400), { ...COAST, handle: 1000 }, train, flat)
  near(next.forceKN, maxTractionKN(train, 20))
})

test('积分用梯形；步内停车按匀减速求位置，与步长无关', () => {
  assert.deepEqual(integrate({ x: 100, v: 10 }, 0), { x: 100 + 10 * STEP_S, v: 10 })
  const next = integrate({ x: 0, v: 10 }, 1)
  near(next.v, 10 + STEP_S)
  near(next.x, 10 * STEP_S + STEP_S * STEP_S / 2)
  assert.deepEqual(integrate({ x: 5, v: 0.01 }, -1), { x: 5 + 0.0001 / 2, v: 0 })
  assert.equal(integrate({ x: 5, v: STEP_S }, -1).v, 0) // 恰好在步末停下
  assert.deepEqual(integrate({ x: 5, v: 0 }, 0), { x: 5, v: 0 })
})

test('停稳那一步保留减速度供评分，下一步归零并保持不动', () => {
  const stopping = stepTrain(at(0.01, -effectiveMassT), { ...COAST, handle: -1000 }, train, flat)
  assert.equal(stopping.v, 0)
  near(stopping.a, -1 - resistanceKN(train, 0.01) / effectiveMassT)
  const held = run(stopping, { ...COAST, handle: -1000 }, 500)
  assert.deepEqual([held.x, held.v, held.a], [stopping.x, 0, 0])
})

test('静止时推力要大于阻力才动；阻力不把车往后推', () => {
  const r0 = resistanceKN(train, 0)
  const handleFor = (kN: number) => Math.floor(kN / maxTractionKN(train, 0) * 1000)
  assert.equal(run(at(0), { ...COAST, handle: handleFor(r0) }, 500).x, 0)
  assert.ok(run(at(0), { ...COAST, handle: handleFor(r0) + 1 }, 500).v > 0)
  for (const perMille of [-30, -3, 0, 3, 30]) {
    for (const handle of [0, -500, -1000]) {
      const state = run(at(0), { ...COAST, handle }, 200, slope(perMille))
      assert.deepEqual([state.x, state.v, state.a], [0, 0, 0], `${perMille}‰ 手柄 ${handle}`)
    }
  }
})

test('上坡惰行会停下但不倒退；下坡惰行会加速', () => {
  const up = run(at(1), COAST, 5000, slope(30))
  assert.ok(up.x > 0)
  assert.deepEqual([up.v, up.a], [0, 0])
  assert.ok(run(at(5), COAST, 500, slope(-30)).v > 5)
})

test('高程按里程线性插值，折线之外按端点取平', () => {
  const track = createTrack({ profile: [[100, 0], [200, 3], [400, 3]], curves: [] })
  assert.deepEqual([0, 100, 150, 200, 300, 400, 999].map((m) => elevationAt(track, m)), [0, 0, 1.5, 3, 3, 3, 3])
})

test('坡道力按整列车首尾高差平均，全在坡上时等于 M·g·坡度', () => {
  const track = createTrack({ profile: [[0, 0], [1000, 0], [2000, 10]], curves: [] })
  assert.equal(gradeForceKN(track, train, 1000), 0)
  near(gradeForceKN(track, train, 1000 + lengthM / 2), train.massT * GRAVITY_MS2 * 0.01 / 2)
  near(gradeForceKN(track, train, 1500), train.massT * GRAVITY_MS2 * 0.01)
})

test('曲线力按压在弯内的长度计算，可同时跨两个弯', () => {
  const track = createTrack({ profile: [[0, 0], [1, 0]], curves: [{ fromM: 1000, toM: 1050, radiusM: 300 }, { fromM: 1100, toM: 2000, radiusM: 600 }] })
  const full = (radiusM: number) => train.massT * GRAVITY_MS2 * 0.6 / radiusM
  assert.equal(curveForceKN(track, train, 1000), 0)
  near(curveForceKN(track, train, 1020), full(300) * 20 / lengthM)
  near(curveForceKN(track, train, 1110), full(300) * 50 / lengthM + full(600) * 10 / lengthM)
  near(curveForceKN(track, train, 1500), full(600))
  assert.equal(curveForceKN(track, train, 2000 + lengthM), 0)
  near(lineResistanceKN(track, train, 1110), curveForceKN(track, train, 1110))
})

test('电制动占比：8 km/h 起为 1，3 km/h 及以下为 0，中间线性；紧急制动为 0', () => {
  const share = (kmh: number, emergency = false) => electricBrakeShare(kmhToMs(kmh), emergency, train)
  assert.deepEqual([0, 2.99, 8.01, 80].map((kmh) => share(kmh)), [0, 0, 1, 1])
  near(share(3), 0)
  near(share(5.5), 0.5)
  near(share(8), 1)
  assert.equal(share(80, true), 0)
})

// 每个系数单独加 1，阻力应正好多出公式里对应的那一项，单位 N；V = 50 km/h
const resistanceTerms = [
  ['resistanceMassNPerT', 438.8],
  ['resistanceAxleNPerAxle', 32],
  ['resistanceSpeedNPerTKmh', 438.8 * 50],
  ['dragFirstCarNPerM2Kmh2', 2 * 11.4 * 50 * 50],
  ['dragPerExtraCarNPerM2Kmh2', 2 * 7 * 11.4 * 50 * 50],
] as const
for (const [key, addedN] of resistanceTerms) {
  test(`基本阻力随车辆包的 ${key} 变化`, () => {
    const changed = createTrain({ ...vehicle, [key]: vehicle[key] + 1 }, 'AW2')
    near(resistanceKN(changed, kmhToMs(50)) - resistanceKN(train, kmhToMs(50)), addedN / 1000, 1e-6)
  })
}

test('曲线力随车辆包的 curveResistanceFactorM 变化', () => {
  const track = createTrack({ profile: [[0, 0], [1, 0]], curves: [{ fromM: 0, toM: 2000, radiusM: 300 }] })
  const changed = createTrain({ ...vehicle, curveResistanceFactorM: 0.9 }, 'AW2')
  near(curveForceKN(track, changed, 1000), 438.8 * GRAVITY_MS2 * 0.9 / 300)
})

test('电制动占比随车辆包的 electricBrakeZeroKmh 变化', () => {
  const changed = createTrain({ ...vehicle, electricBrakeZeroKmh: 4 }, 'AW2')
  near(electricBrakeShare(kmhToMs(4), false, changed), 0)
  near(electricBrakeShare(kmhToMs(6), false, changed), 0.5)
})

test('电制动占比随车辆包的 electricBrakeFullKmh 变化', () => {
  const changed = createTrain({ ...vehicle, electricBrakeFullKmh: 13 }, 'AW2')
  near(electricBrakeShare(kmhToMs(8), false, changed), 0.5)
  near(electricBrakeShare(kmhToMs(13), false, changed), 1)
})

test('电空转换不影响总制动力', () => {
  for (const kmh of [2, 3, 5.5, 8, 60]) {
    near(targetForceKN({ ...COAST, handle: -1000 }, train, kmhToMs(kmh)), -effectiveMassT)
  }
})

test('直接接受 T02 的线路纯数据，状态可 JSON 往返且输入不被改动', async () => {
  const track = createTrack(toLineData(await loadLine(readData('lines/cn-shanghai-1/line.json'))))
  near(gradeForceKN(track, train, 11400), -12.914, 0.02)
  assert.ok(curveForceKN(track, train, 13300) > 0)
  const start: TrainState = Object.freeze({ x: 11051.21, v: 0, a: 0, forceKN: 0 })
  const state = run(start, { ...COAST, handle: 1000 }, 500, track)
  assert.ok(state.x > start.x)
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
})
