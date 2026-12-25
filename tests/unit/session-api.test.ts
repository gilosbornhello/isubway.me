import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { hashState } from '../../src/core/hash.ts'
import * as core from '../../src/core/index.ts'
import type {
  Advice, AdviceCode, Command, Medal, PackageId, ReasonCode, Recorder, Replay, ReplayMismatch, ReplayResult, ReplaySource,
  Sample, ScoreCard, ScoreItem, ScoreReason, ScoreRoute, Sim, SimEvent, SimState,
} from '../../src/core/index.ts'
import { createDriver, drive, IDLE, line, options, vehicle } from '../helpers/autodriver.ts'
import { TRIP_NAMES, tripUrl } from '../reference/replays/trips.ts'

// 应用层只用内核统一入口就能求哈希、录制、回放和评分：docs/02 第 3、9 节

const start = (state?: SimState): Sim => core.createSim(line, vehicle, options, state)

/** 连求两次，既核对数值，也核对状态、快照没有变 */
function checkHash(sim: Sim): string {
  const state = JSON.stringify(sim.save()), snapshot = sim.snapshot()
  const hash = sim.hash()
  assert.equal(hash, hashState(sim.save()))
  assert.equal(sim.hash(), hash)
  assert.equal(JSON.stringify(sim.save()), state)
  assert.deepEqual(sim.snapshot(), snapshot)
  return hash
}

test('hash()：静止、运行、保存恢复和重开后，都等于直接对存档求哈希', () => {
  const sim = start()
  const still = checkHash(sim)
  assert.match(still, /^[0-9a-f]{16}$/)
  assert.equal(checkHash(start()), still)

  drive(sim, createDriver(), ({ train }) => train.v > 10)
  const running = checkHash(sim)
  assert.notEqual(running, still)

  const restored = start(JSON.parse(JSON.stringify(sim.save())))
  assert.equal(checkHash(restored), running)
  for (const each of [sim, restored]) each.step({ ...IDLE, handle: -500 })
  assert.equal(checkHash(restored), checkHash(sim))
  assert.notEqual(sim.hash(), running)

  const ready = core.restartFromDeparture(sim.save())
  assert.ok(ready)
  assert.equal(checkHash(start(ready)), hashState(ready))
})

for (const name of TRIP_NAMES) {
  test(`${name}：逐步求 hash() 与存档一致，且与从不求哈希的一趟完全相同`, () => {
    const replay = JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay // 抬头在下一行核对
    assert.deepEqual(core.replayMismatches(replay, { line, vehicle }), [])
    const sim = core.createSim(line, vehicle, replay.options), untouched = core.createSim(line, vehicle, replay.options)
    let steps = 0
    for (const command of core.commandsFrom(replay)) {
      assert.deepEqual(sim.step(command), untouched.step(command))
      const hash = sim.hash()
      const state = untouched.save()
      if (hash !== hashState(state) || JSON.stringify(sim.save()) !== JSON.stringify(state)) assert.fail(`第 ${steps} 步不同`)
      steps++
    }
    assert.deepEqual([steps, checkHash(sim)], [replay.finalTick, replay.finalHash])
    console.log(`  ${sim.hash()}，逐步核对 ${steps} 步`)
  })
}

test('只用统一入口：录制一趟、评分，再回放出同一哈希', () => {
  const lineId: PackageId = { id: line.id, hash: line.hash }
  const source: ReplaySource = { build: 'test', line: lineId, vehicle, options }
  const sim = start()
  const recorder: Recorder = core.createRecorder(source, sim)
  const events: SimEvent[] = []
  const driver: (now: ReturnType<Sim['snapshot']>) => Command = createDriver()
  for (let now = sim.snapshot(); now.phase !== 'finished'; now = sim.snapshot()) {
    assert.ok(now.phase !== 'failed' && now.tick < 45_000)
    events.push(...recorder.step(driver(now)))
  }
  const replay: Replay = recorder.finish()
  assert.equal(replay.finalHash, sim.hash())
  const mismatches: ReplayMismatch[] = core.replayMismatches(replay, source)
  assert.deepEqual(mismatches, [])
  const again = start()
  const result: ReplayResult = core.runReplay(replay, again)
  assert.deepEqual(result, { isSame: true, finalTick: replay.finalTick, finalHash: again.hash() })

  const samples: readonly Sample[] = recorder.samples
  const route: ScoreRoute = line
  const card: ScoreCard = core.score(events, samples, route)
  const items = Object.keys(core.MAX_POINTS) as ScoreItem[] // 键就是五项
  assert.equal(items.reduce((sum, item) => sum + card.items[item], 0), card.total)
  assert.ok(card.isFinished && items.every((item) => card.items[item] >= 0 && card.items[item] <= core.MAX_POINTS[item]))
  // 结算界面要用的类型也从入口取，由 npm run check 核对
  const medal: Medal | null = card.medal, advice: Advice | null = card.advice
  const adviceCode: AdviceCode | undefined = advice?.code
  const reasonCodes: ReasonCode[] = card.reasons.map((reason: ScoreReason) => reason.code)
  console.log(`  ${replay.finalTick} 步，${card.total} 分，奖章 ${medal ?? '无'}，建议 ${adviceCode ?? '无'}，原因 ${reasonCodes.join('、') || '无'}`)
})
