import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { stepTrain } from '../../src/core/dynamics.ts'
import { resistanceKN } from '../../src/core/resistance.ts'
import { createTrack, lineResistanceKN } from '../../src/core/track.ts'
import type { DriveInput, LoadCase, TrainState } from '../../src/core/types.ts'
import { STEP_S } from '../../src/core/units.ts'
import { createTrain } from '../../src/core/vehicle.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'

const readData = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const vehicle = toVehicleData(await loadVehicle(readData('vehicles/sh-01a06.json')))
const track = createTrack(toLineData(await loadLine(readData('lines/cn-shanghai-1/line.json'))))

const STEPS = 100_000
const SEED = 20261222
const START: TrainState = { x: 11051.21, v: 0, a: 0, forceKN: 0 }
/** 只容纳浮点舍入 */
const ROUNDING = 1e-9

/** mulberry32：固定种子，失败可重现 */
function createRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 每段输入保持 1 至 400 步，既有频繁乱动，也有跑到高速和停稳的时间 */
function createInputs(random: () => number): () => DriveInput {
  let remaining = 0
  let input: DriveInput = { handle: 0, emergency: false, serviceBrake: false, tractionAllowed: true }
  return () => {
    if (remaining === 0) {
      remaining = 1 + Math.floor(random() * 400)
      const kind = random()
      const handle = kind < 0.35 ? 1000 : kind < 0.45 ? -1000 : kind < 0.55 ? 0 : Math.floor(random() * 2001) - 1000
      input = { handle, emergency: random() < 0.04, serviceBrake: random() < 0.06, tractionAllowed: random() > 0.08 }
    }
    remaining--
    return input
  }
}

function drive(load: LoadCase, onStep: (before: TrainState, after: TrainState, input: DriveInput) => void): TrainState {
  const train = createTrain(vehicle, load)
  const nextInput = createInputs(createRandom(SEED))
  let state = START
  for (let i = 0; i < STEPS; i++) {
    const input = nextInput()
    const next = stepTrain(state, input, train, track)
    onStep(state, next, input)
    state = next.x > 13900 ? START : next // 跑出线路就从徐家汇重来，不比较这次跳变
  }
  return state
}

for (const load of ['AW0', 'AW2'] as const) {
  test(`随机输入 10 万步 ${load}：无 NaN，不倒退，冲击率不超限`, () => {
    const train = createTrain(vehicle, load)
    const { effectiveMassT } = train
    const opposing = (state: TrainState) => resistanceKN(train, state.v) + lineResistanceKN(track, train, state.x)
    const seen = { moving: 0, held: 0, started: 0, stopped: 0, emergency: 0, above70Kmh: 0 }
    let worstForceRate = 0
    let worstExcess = -Infinity
    let previousOpposing = 0

    drive(load, (before, after, input) => {
      for (const value of Object.values(after)) assert.ok(Number.isFinite(value), JSON.stringify({ before, after, input }))
      assert.ok(after.v >= 0 && after.x >= before.x, JSON.stringify({ before, after, input }))

      const held = before.v === 0 && after.v === 0
      seen.moving += after.v > 0 ? 1 : 0
      seen.held += held ? 1 : 0
      seen.started += before.v === 0 && after.v > 0 ? 1 : 0
      seen.stopped += before.v > 0 && after.v === 0 ? 1 : 0
      seen.emergency += input.emergency ? 1 : 0
      seen.above70Kmh += after.v > 70 / 3.6 ? 1 : 0

      const currentOpposing = opposing(before)
      if (!input.emergency) {
        // 轮周力的变化率没有任何余量
        const forceRate = Math.abs(after.forceKN - before.forceKN) / effectiveMassT / STEP_S
        worstForceRate = Math.max(worstForceRate, forceRate)
        assert.ok(forceRate <= vehicle.jerkMs3 + ROUNDING, `力的变化率 ${forceRate}`)
        // 加速度的余量只有两步之间阻力的实际变化。起动时另加：下坡松开保持制动，坡道净推力一步加上。
        // 停稳后的下一步加速度必然归零，那是停住，不是冲击率，所以只在它不适用时比较。
        const justStopped = held && before.a !== 0
        if (!justStopped) {
          const brakeRelease = before.v === 0 ? Math.max(0, -currentOpposing) : 0
          const change = Math.abs(currentOpposing - previousOpposing) + brakeRelease
          const allowed = vehicle.jerkMs3 + change / effectiveMassT / STEP_S
          const excess = Math.abs(after.a - before.a) / STEP_S - allowed
          worstExcess = Math.max(worstExcess, excess)
          assert.ok(excess <= ROUNDING / STEP_S, `加速度变化率超出 ${excess}：${JSON.stringify({ before, after, input })}`)
        }
      }
      previousOpposing = currentOpposing
    })

    console.log(`${load} 覆盖 ${JSON.stringify(seen)}，力变化率最大 ${worstForceRate.toFixed(6)} m/s³，加速度变化率最多超出允许值 ${worstExcess.toExponential(2)} m/s³`)
    // 样本要真的走到各种情形，否则上面的断言没有意义
    assert.ok(seen.moving > 50_000 && seen.held > 1000 && seen.started > 20 && seen.stopped > 20 && seen.emergency > 1000 && seen.above70Kmh > 1000, JSON.stringify(seen))
  })
}

test('同一输入跑两遍，结束状态逐位相同', () => {
  const ignore = () => {}
  assert.deepEqual(drive('AW2', ignore), drive('AW2', ignore))
})
