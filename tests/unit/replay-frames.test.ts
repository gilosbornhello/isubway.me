import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createSim, type SimEvent } from '../../src/core/index.ts'
import { runReplay, type Replay } from '../../src/core/replay.ts'
import { line, vehicle } from '../helpers/autodriver.ts'
import { TRIP_NAMES, tripUrl } from '../reference/replays/trips.ts'
import { PACES, playInFrames } from './replay-frames.ts'

// 同一份记录按不同帧率切成批次来放，结果必须相同：docs/05 第 2.1 节最后一行。正式主循环由 T07 另测

const load = (name: (typeof TRIP_NAMES)[number]) => JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay // 格式由 replay-trips.test.ts 核对

/** 每种帧率应有的批次：最少和最多几步 */
const BATCHES = { fps30: [1, 2], fps60: [0, 1], fps120: [0, 1], stutter: [0, 13] } as const

for (const name of TRIP_NAMES) {
  test(`${name}：30、60、120 帧和随机卡顿下，指令、事件和最终哈希都与基线相同`, () => {
    const replay = load(name)
    const baseline: SimEvent[] = []
    assert.equal(runReplay(replay, createSim(line, vehicle, replay.options), (events) => { baseline.push(...events) }).isSame, true)
    for (const pace of PACES) {
      const played = playInFrames(replay, pace, line, vehicle)
      // 重新录下的记录整份相同：少一步、多一步、边沿早晚一步或重复，都会不同
      assert.deepEqual(played.recorded, replay, pace)
      assert.deepEqual(played.events, baseline, pace)
      assert.equal(played.batches.reduce((sum, steps) => sum + steps, 0), replay.finalTick)
      // 最后一帧可能不满，不参与批次大小的核对
      const full = played.batches.slice(0, -1)
      assert.deepEqual([Math.min(...full), Math.max(...full)], BATCHES[pace], pace)
      console.log(`  ${pace}：${played.batches.length} 帧，${replay.finalTick} 步，${played.recorded.finalHash}`)
    }
  })
}

test('随机卡顿用固定种子，两次切出的批次相同', () => {
  const replay = load('overrun')
  const batches = () => playInFrames(replay, 'stutter', line, vehicle).batches
  assert.deepEqual(batches(), batches())
})
