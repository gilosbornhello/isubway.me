import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SILENT_MOMENT, soundOf, STEEL_TRAIN, type SoundMoment, type TrainSound } from '../../src/audio/params.ts'

// 驾驶状态怎样变成声音参数，见 docs/02 第 12 节。全是算式，不需要浏览器。

const at = (kmh: number, changes: Partial<SoundMoment> = {}): SoundMoment => ({ ...SILENT_MOMENT, isOver: false, speedMs: kmh / 3.6, cover: 1, ...changes })
const TYRED: TrainSound = { ...STEEL_TRAIN, isTyred: true }
const rises = (values: readonly number[], what: string): void => values.slice(1).forEach((value, i) => assert.ok(value > (values[i] ?? NaN), `${what}：${values}`))

test('牵引、惰行、电制动一听就能分开：惰行只剩滚动，电制动更低沉，都随力变响', () => {
  const pull = soundOf(at(40, { tractionRatio: 1 })), coast = soundOf(at(40)), brake = soundOf(at(40, { brakeRatio: 1, electricShare: 1 }))
  assert.ok(pull.motorLevel > 0 && brake.motorLevel > 0)
  assert.deepEqual([coast.motorLevel, coast.inverterLevel, coast.frictionLevel], [0, 0, 0])
  assert.ok(coast.rollLevel > 0, '惰行要有轮轨声')
  assert.ok(brake.motorCutHz < pull.motorCutHz / 2 && brake.inverterHz < pull.inverterHz && brake.motorLevel < pull.motorLevel, '电制动更低沉')
  rises([0.1, 0.4, 0.7, 1].map((tractionRatio) => soundOf(at(40, { tractionRatio })).motorLevel), '牵引越大越响')
  rises([0.1, 0.4, 0.7, 1].map((brakeRatio) => soundOf(at(40, { brakeRatio, electricShare: 1 })).motorLevel), '电制动越大越响')
})

test('电机频率照传动比、极对数和轮径算；逆变器分三段：约 700 Hz、9 倍、3 倍', () => {
  const electricHz = (kmh: number): number => kmh / 3.6 / (Math.PI * 0.84) * 6.5 * 2
  for (const kmh of [10, 24, 26, 44, 46, 80]) {
    const { motorHz, inverterHz } = soundOf(at(kmh, { tractionRatio: 1 }))
    assert.ok(Math.abs(motorHz - electricHz(kmh)) < 1e-9)
    const wanted = kmh < 25 ? 700 : (kmh < 45 ? 9 : 3) * electricHz(kmh)
    assert.ok(Math.abs(inverterHz - wanted) < 40, `${kmh} km/h：${inverterHz}`)
  }
})

test('空气制动只在低速和紧急制动时响，停稳就没有摩擦声，但还压着，缓解时才放气', () => {
  assert.equal(soundOf(at(40, { brakeRatio: 0.7, electricShare: 1 })).frictionLevel, 0)
  const slow = soundOf(at(4, { brakeRatio: 0.7, electricShare: 0.2 })), urgent = soundOf(at(40, { brakeRatio: 1, electricShare: 0 })), still = soundOf(at(0, { brakeRatio: 0.7 }))
  assert.ok(slow.frictionLevel > 0 && urgent.frictionLevel > slow.frictionLevel)
  assert.deepEqual([still.frictionLevel, still.motorLevel, still.rollLevel], [0, 0, 0])
  assert.ok(still.airPressure > 0.5)
})

test('滚动越快越响、越亮、节拍越密；短车节拍不同、长车更厚；胶轮低而闷', () => {
  const speeds = [10, 30, 50, 80].map((kmh) => soundOf(at(kmh)))
  for (const key of ['rollLevel', 'rollHz', 'beatHz', 'airLevel'] as const) rises(speeds.map((sound) => sound[key]), key)
  const tyre = soundOf(at(50), TYRED), steel = soundOf(at(50))
  assert.ok(tyre.rollHz < steel.rollHz * 0.7 && tyre.rollLevel < steel.rollLevel)
  const short = soundOf(at(50), { ...STEEL_TRAIN, cars: 4, carLengthM: 19 })
  assert.ok(short.beatHz > steel.beatHz && short.rollLevel < steel.rollLevel)
})

test('弯道尖啸：半径小于 450 m 且快于 8 m/s 才有，越急越响；胶轮没有', () => {
  const squeal = (radiusM: number, kmh: number, train = STEEL_TRAIN) => soundOf(at(kmh, { curvature: 1 / radiusM }), train).squealLevel
  assert.deepEqual([squeal(500, 60), squeal(451, 60), squeal(300, 28), squeal(300, 60, TYRED)], [0, 0, 0, 0])
  rises([squeal(440, 60), squeal(350, 60), squeal(250, 60)], '越急越响')
  assert.equal(squeal(-300, 60), squeal(300, 60), '左右弯一样')
  const { squealHz } = soundOf(at(60, { curvature: 1 / 300 }))
  assert.ok(squealHz >= 2200 && squealHz <= 3000)
})

test('空间：隧道、站内、露天各不相同，出洞口时连续变化；高架比地面多一层低沉的桥声', () => {
  const tunnel = soundOf(at(60)), station = soundOf(at(60, { room: 1 })), open = soundOf(at(60, { cover: 0 }))
  assert.ok(tunnel.tunnelWet > 0.2 && tunnel.stationWet === 0 && station.stationWet > 0.2 && station.tunnelWet === 0)
  assert.deepEqual([open.tunnelWet, open.stationWet], [0, 0])
  assert.ok(open.airLevel < tunnel.airLevel && station.airLevel < tunnel.airLevel, '出洞、进站都变得开阔')
  const wets = Array.from({ length: 101 }, (_, i) => soundOf(at(60, { cover: i / 100 })).tunnelWet)
  wets.slice(1).forEach((wet, i) => assert.ok(Math.abs(wet - (wets[i] ?? NaN)) < 0.02))
  assert.ok(soundOf(at(60, { cover: 0, viaduct: 1 })).bridgeLevel > 0)
  assert.equal(open.bridgeLevel, 0)
})

test('镜头拉远：声音平滑变小，混响先没有；到全城只剩一点点', () => {
  const far = Array.from({ length: 101 }, (_, i) => soundOf(at(60, { away: i / 100, tractionRatio: 1 })))
  far.slice(1).forEach((sound, i) => {
    const before = far[i] ?? assert.fail()
    assert.ok(sound.trainLevel <= before.trainLevel && before.trainLevel - sound.trainLevel < 0.05, '不能一下子没了')
  })
  assert.ok((far[100]?.trainLevel ?? 1) < 0.06)
  assert.deepEqual([far[50]?.tunnelWet, far[100]?.stationWet], [0, 0])
  assert.ok((far[10]?.cabinHz ?? 0) > (far[0]?.cabinHz ?? 0), '车外比隔着驾驶室亮')
})

test('告警：超速 880 Hz 断续，紧急制动 620 Hz 连续，同时只响紧急；结束后全部归零', () => {
  const on = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((timeS) => soundOf(at(60, { alarm: 'overspeed', timeS })))
  assert.ok(on.some(({ alarmLevel }) => alarmLevel > 0) && on.some(({ alarmLevel }) => alarmLevel === 0) && on.every(({ alarmHz }) => alarmHz === 880))
  for (const timeS of [0, 0.3, 0.55]) { const { alarmHz, alarmLevel } = soundOf(at(60, { alarm: 'emergency', timeS })); assert.ok(alarmHz === 620 && alarmLevel > 0) }
  // 最后一级压限会抬高不到 2 dB
  for (const alarm of ['overspeed', 'emergency'] as const) assert.ok(20 * Math.log10(soundOf(at(60, { alarm })).alarmLevel) < -14)
  const over = soundOf({ ...at(60, { alarm: 'emergency', tractionRatio: 1, curvature: 0.01 }), isOver: true })
  for (const [name, value] of Object.entries(over)) if (name.endsWith('Level')) assert.equal(value, name === 'trainLevel' ? 1 : 0, name)
})
