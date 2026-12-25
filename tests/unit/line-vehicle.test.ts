// 车辆包里由文档补充的常量：阻力系数和电制动淡出车速。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { validateVehicle } from '../../src/line/validate.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const readVehicle = () => read('vehicles/sh-01a06.json')
const vehicle = await loadVehicle(readVehicle())
const train = toVehicleData(vehicle)
const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} 应为 ${expected}`)

const EXPECTED = [
  ['resistanceMassNPerT', 6.4, 'public', 'resistance-r1'],
  ['resistanceAxleNPerAxle', 130, 'public', 'resistance-r1'],
  ['resistanceSpeedNPerTKmh', 0.14, 'public', 'resistance-r1'],
  ['dragFirstCarNPerM2Kmh2', 0.046, 'public', 'resistance-r1'],
  ['dragPerExtraCarNPerM2Kmh2', 0.0065, 'public', 'resistance-r1'],
  ['curveResistanceFactorM', 0.6, 'inferred', 'design'],
  ['electricBrakeZeroKmh', 3, 'inferred', 'tech-design'],
  ['electricBrakeFullKmh', 8, 'inferred', 'tech-design'],
] as const

test('补充常量的数值、等级、来源与文档一致，每项写明依据', () => {
  const seed = read('vehicles/sh-01a06.seed.json')
  for (const [key, value, level, source] of EXPECTED) {
    assert.ok(!(key in seed), `${key} 已在种子里，不该再派生`)
    const { note, ...item } = vehicle[key]
    assert.deepEqual(item, { value, level, source }, key)
    assert.ok(note, `${key} 没写依据`)
    assert.equal(train[key], value)
  }
})

test('来源表展开全部引用的来源，并注明待核和非实测', () => {
  const cited = Object.values(readVehicle()).flatMap((item) => (item as { source?: string } | null)?.source ?? [])
  assert.deepEqual(Object.keys(vehicle.sources).sort(), [...new Set(cited)].sort())
  assert.match(vehicle.sources['resistance-r1']?.url ?? '', /chinametro\.net/)
  assert.match(vehicle.sources['resistance-r1']?.caveat ?? '', /搜索摘要.*待核/)
  assert.match(vehicle.sources['tech-design']?.url ?? '', /docs\/02/)
  assert.match(vehicle.sources['tech-design']?.caveat ?? '', /非实测/)
})

test('曲线阻力换算：0.6 m ÷ 半径，等于每千牛 600/R 牛', () => {
  for (const radiusM of [300, 355, 515]) near(train.curveResistanceFactorM / radiusM * 1000, 600 / radiusM)
})

test('纯数据可直接代入基本阻力公式，单位对得上', () => {
  const speedKmh = 80
  const drag = train.dragFirstCarNPerM2Kmh2 + train.dragPerExtraCarNPerM2Kmh2 * (train.formation.length - 1)
  const forceN = train.resistanceMassNPerT * train.massAw0T + train.resistanceAxleNPerAxle * train.axles
    + train.resistanceSpeedNPerTKmh * train.massAw0T * speedKmh
    + train.tunnelDragFactor * drag * train.frontAreaM2 * speedKmh * speedKmh
  // 手算：1856 + 4160 + 3248 + 2×6675.84
  near(forceN, 22615.68, 1e-6)
})

for (const [key] of EXPECTED) {
  test(`拒绝缺失或不为正的 ${key}`, () => {
    const missing = readVehicle()
    delete missing[key]
    assert.deepEqual(validateVehicle(missing).map(({ rule, path }) => [rule, path]), [['shape', key]])
    for (const value of [0, -1, NaN, '3']) {
      const bad = readVehicle()
      bad[key].value = value
      assert.ok(validateVehicle(bad).some((problem) => problem.rule === 'shape' && problem.path === key), `${String(value)} 没被拒绝`)
    }
  })
}

test('拒绝不合理的电制动阈值：为零的车速须低于为满的车速，且都低于最高运营速度', () => {
  for (const [zeroKmh, fullKmh, isOk] of [[3, 8, true], [8, 8, false], [9, 8, false], [3, 79, true], [3, 80, false], [3, 200, false]] as const) {
    const data = readVehicle()
    data.electricBrakeZeroKmh.value = zeroKmh
    data.electricBrakeFullKmh.value = fullKmh
    const found = validateVehicle(data).map(({ rule, path }) => [rule, path])
    assert.deepEqual(found, isOk ? [] : [['shape', 'electricBrakeFullKmh']], `${zeroKmh} / ${fullKmh}`)
  }
})
