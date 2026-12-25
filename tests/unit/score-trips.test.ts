import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createSim, type SimEvent } from '../../src/core/index.ts'
import { commandsFrom, createRecorder, type Replay } from '../../src/core/replay.ts'
import { MAX_POINTS, score, type ScoreItem } from '../../src/core/score.ts'
import { line, vehicle } from '../helpers/autodriver.ts'
import { TRIP_NAMES, tripUrl, type TripName } from '../reference/replays/trips.ts'

// 按文件里的指令重放六份标准行程，再评分

const ITEMS = Object.keys(MAX_POINTS) as ScoreItem[] // 键就是五项

function scoreTrip(name: TripName) {
  const replay = JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay // 格式由 replay-trips.test.ts 核对
  const recorder = createRecorder({ build: replay.build, line, vehicle, options: replay.options }, createSim(line, vehicle, replay.options))
  const events: SimEvent[] = []
  for (const command of commandsFrom(replay)) events.push(...recorder.step(command))
  assert.equal(recorder.finish().finalHash, replay.finalHash)
  return score(events, recorder.samples, line)
}

for (const name of TRIP_NAMES) {
  test(`${name}：五项都在范围内，相加等于总分，重复评分结果相同`, () => {
    const card = scoreTrip(name)
    for (const item of ITEMS) assert.ok(card.items[item] >= 0 && card.items[item] <= MAX_POINTS[item])
    assert.equal(ITEMS.reduce((sum, item) => sum + card.items[item], 0), card.total)
    assert.deepEqual(scoreTrip(name), card)
    assert.deepEqual(JSON.parse(JSON.stringify(card)), card)
    console.log(`  ${name}：${card.total} 分 ${card.medal ?? '无'}，${ITEMS.map((item) => `${item} ${card.items[item]}`).join('，')}，建议 ${card.advice?.code ?? '无'}`)
    for (const { item, station, code, points, values } of card.reasons) console.log(`    ${item} ${station ?? '-'} ${code} −${points.toFixed(2)} ${JSON.stringify(values)}`)
  })
}

test('理想行程 100 分，一个失分原因也没有', () => {
  const card = scoreTrip('ideal')
  assert.deepEqual([card.total, card.reasons, card.advice, card.medal], [100, [], null, 'gold'])
})

test('其余行程的失分出在它们各自的问题上', () => {
  const speeding = scoreTrip('speeding'), overrun = scoreTrip('overrun'), emergency = scoreTrip('emergency')
  const realign = scoreTrip('short-realign'), restless = scoreTrip('restless')
  assert.deepEqual([speeding.items.speed, speeding.advice?.code], [0, 'overspeed'])
  assert.deepEqual([overrun.isFinished, overrun.items.stop, overrun.items.schedule, overrun.advice?.code], [false, 0, 0, 'over'])
  assert.deepEqual([emergency.items.speed, emergency.items.stop], [0, 30])
  assert.ok(emergency.reasons.some(({ code }) => code === 'manualEmergency'))
  assert.deepEqual([realign.items.stop, realign.advice?.code], [21, 'short']) // 两站各 15 × 0.7
  assert.equal(restless.items.doors, 0)
  assert.ok(restless.reasons.some(({ code }) => code === 'noCoast'))
})
