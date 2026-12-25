import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { integrate, stepTrain, targetForceKN } from '../../src/core/dynamics.ts'
import { resistanceKN } from '../../src/core/resistance.ts'
import { createTrack, curveForceKN, gradeForceKN } from '../../src/core/track.ts'
import type { DriveInput, LoadCase, TrainState } from '../../src/core/types.ts'
import { kmhToMs, STEP_S } from '../../src/core/units.ts'
import { createTrain } from '../../src/core/vehicle.ts'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'

// 对 reference/expected.json 的比对，误差见 docs/05 第 2.1 节。超差时查实现，不改误差。

interface StopCase { fromKmh: number; load: LoadCase; distanceM: number; timeS: number }
interface Expected {
  params: Record<string, number>
  massT: Record<LoadCase, number>
  dtS: number
  analyticStop: { fromKmh: number; decel: number; distanceM: number; timeS: number }[]
  stopNoResistanceNoJerk: { fromKmh: number; distanceM: number }[]
  fullServiceStop: StopCase[]
  emergencyStop: StopCase[]
  accelerate: { toKmh: number; load: LoadCase; timeS: number; distanceM: number }[]
  resistanceKN: { kmh: number; load: LoadCase; kN: number }[]
  lineForcesKN: { frontM: number; load: LoadCase; gradeKN: number; curveKN: number }[]
}

const readJson = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))
const expected: Expected = readJson('reference/expected.json')
const seed = readJson('data/lines/cn-shanghai-1/line.seed.json')
const vehicle = toVehicleData(await loadVehicle(readJson('data/vehicles/sh-01a06.json')))
const trains = { AW0: createTrain(vehicle, 'AW0'), AW2: createTrain(vehicle, 'AW2') }
const seedTrack = createTrack({ profile: seed.profile.value, curves: seed.curves })
const flatTrack = createTrack({ profile: [[0, 0], [1, 0]], curves: [] })

const COAST: DriveInput = { handle: 0, emergency: false, serviceBrake: false, tractionAllowed: true }
const FULL_BRAKE = { ...COAST, handle: -1000 }
const FULL_POWER = { ...COAST, handle: 1000 }
const EMERGENCY = { ...COAST, emergency: true }

/** 相对误差以百分数打印，原始日志里能直接看到余量 */
function within(label: string, actual: number, target: number, percent: number, absolute = 0): void {
  const error = Math.abs(actual - target)
  const errorPercent = target === 0 ? 0 : (error / Math.abs(target)) * 100
  console.log(`${label}：实测 ${actual.toFixed(3)}，参考 ${target}，偏差 ${errorPercent.toFixed(3)}%`)
  assert.ok(error <= Math.max(Math.abs(target) * percent / 100, absolute), `${label}：${actual} 与 ${target} 相差超过 ${percent}%`)
}

/** 平直道上从给定速度制动到停稳。时间扣掉最后一步里停稳后的部分 */
function stopFrom(fromKmh: number, load: LoadCase, input: DriveInput): { distanceM: number; timeS: number } {
  let state: TrainState = { x: 0, v: kmhToMs(fromKmh), a: 0, forceKN: 0 }
  for (let tick = 0; tick < 5000; tick++) {
    const next = stepTrain(state, input, trains[load], flatTrack)
    if (next.v === 0) return { distanceM: next.x, timeS: tick * STEP_S + state.v / -next.a }
    state = next
  }
  throw new Error('100 秒内没有停下')
}

function accelerateTo(toKmh: number, load: LoadCase): { distanceM: number; timeS: number } {
  let state: TrainState = { x: 0, v: 0, a: 0, forceKN: 0 }
  for (let tick = 1; tick < 5000; tick++) {
    state = stepTrain(state, FULL_POWER, trains[load], flatTrack)
    if (state.v >= kmhToMs(toKmh)) return { distanceM: state.x, timeS: tick * STEP_S }
  }
  throw new Error('100 秒内没有达到目标速度')
}

test('车辆包推导出的参数与参考所用的一致', () => {
  const { params } = expected
  const mine = [
    vehicle.massAw0T, vehicle.passengersAw2, vehicle.passengerKg, vehicle.rotaryFactor, vehicle.lengthM, vehicle.axles, vehicle.formation.length,
    vehicle.frontAreaM2, vehicle.startAccelMs2, vehicle.powerKW, vehicle.tractionEfficiency, vehicle.fullServiceMs2, vehicle.emergencyMs2,
    vehicle.jerkMs3, vehicle.tunnelDragFactor,
  ]
  assert.deepEqual(mine, [
    params.massAw0T, params.passengerAw2, params.passengerKg, params.rotary, params.lengthM, params.axles, params.cars,
    params.frontAreaM2, params.startAccelMs2, params.powerKW, params.efficiency, params.fullServiceMs2, params.emergencyMs2,
    params.jerkMs3, params.tunnelDragFactor,
  ])
  assert.equal(STEP_S, expected.dtS)
  within('AW0 质量', trains.AW0.massT, expected.massT.AW0, 1e-9)
  within('AW2 质量', trains.AW2.massT, expected.massT.AW2, 1e-9)
})

test('基本阻力 ≤0.5% 或 ≤0.02 kN', () => {
  for (const { kmh, load, kN } of expected.resistanceKN) {
    within(`阻力 ${kmh} km/h ${load}`, resistanceKN(trains[load], kmhToMs(kmh)), kN, 0.5, 0.02)
  }
})

test('坡道力和曲线力 ≤0.5% 或 ≤0.02 kN', () => {
  for (const { frontM, load, gradeKN, curveKN } of expected.lineForcesKN) {
    within(`坡道力 ${frontM} ${load}`, gradeForceKN(seedTrack, trains[load], frontM), gradeKN, 0.5, 0.02)
    within(`曲线力 ${frontM} ${load}`, curveForceKN(seedTrack, trains[load], frontM), curveKN, 0.5, 0.02)
  }
})

test('无阻力、无冲击率限制的停车距离对手算 v²/2a ≤0.1%', () => {
  const stop = (fromKmh: number, decelMs2: number) => {
    let motion = { x: 0, v: kmhToMs(fromKmh) }
    while (motion.v > 0) motion = integrate(motion, -decelMs2)
    return motion.x
  }
  for (const { fromKmh, decel, distanceM } of expected.analyticStop) {
    within(`手算停车 ${fromKmh} km/h ${decel} m/s²`, stop(fromKmh, decel), distanceM, 0.1)
  }
  // 减速度由全常用制动目标力得出，等于去掉阻力和冲击率限制
  const { AW2 } = trains
  const decel = -targetForceKN(FULL_BRAKE, AW2, 0) / AW2.effectiveMassT
  for (const { fromKmh, distanceM } of expected.stopNoResistanceNoJerk) {
    within(`无阻力停车 ${fromKmh} km/h`, stop(fromKmh, decel), distanceM, 0.1)
  }
})

test('全常用制动停车 ≤1%', () => {
  for (const { fromKmh, load, distanceM, timeS } of expected.fullServiceStop) {
    const actual = stopFrom(fromKmh, load, FULL_BRAKE)
    within(`全常用 ${fromKmh} km/h ${load} 距离`, actual.distanceM, distanceM, 1)
    within(`全常用 ${fromKmh} km/h ${load} 时间`, actual.timeS, timeS, 1)
  }
})

test('紧急制动停车 ≤1%', () => {
  for (const { fromKmh, load, distanceM, timeS } of expected.emergencyStop) {
    const actual = stopFrom(fromKmh, load, EMERGENCY)
    within(`紧急 ${fromKmh} km/h ${load} 距离`, actual.distanceM, distanceM, 1)
    within(`紧急 ${fromKmh} km/h ${load} 时间`, actual.timeS, timeS, 1)
  }
})

test('加速到 40、60、80 km/h 的时间和距离 ≤1%', () => {
  for (const { toKmh, load, timeS, distanceM } of expected.accelerate) {
    const actual = accelerateTo(toKmh, load)
    within(`加速到 ${toKmh} km/h ${load} 时间`, actual.timeS, timeS, 1)
    within(`加速到 ${toKmh} km/h ${load} 距离`, actual.distanceM, distanceM, 1)
  }
})

test('任务书单列的三个 AW2 数字 ≤1%', () => {
  within('80 km/h 全常用', stopFrom(80, 'AW2', FULL_BRAKE).distanceM, 252.20, 1)
  within('80 km/h 紧急', stopFrom(80, 'AW2', EMERGENCY).distanceM, 184.86, 1)
  within('0 → 80 km/h', accelerateTo(80, 'AW2').timeS, 35.06, 1)
})
