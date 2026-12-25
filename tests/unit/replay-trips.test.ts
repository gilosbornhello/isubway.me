import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createSim, type SimEvent, type Snapshot } from '../../src/core/index.ts'
import { hashState } from '../../src/core/hash.ts'
import { replayMismatches, runReplay, type Replay } from '../../src/core/replay.ts'
import { line, vehicle } from '../helpers/autodriver.ts'
import { driveTrip, toText, TRIP_NAMES, tripUrl, type TripName } from '../reference/replays/trips.ts'

// 六份标准行程。它们也是以后移植内核时的对照

function play(name: TripName) {
  const replay = JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay // 由 trips.ts 生成，下面核对抬头
  assert.deepEqual(replayMismatches(replay, { line, vehicle }), [], '数据已更新，见 tests/reference/replays/README.md')
  const sim = createSim(line, vehicle, replay.options)
  const events: SimEvent[] = [], hashes: string[] = [], snapshots: Snapshot[] = []
  const result = runReplay(replay, sim, (list) => {
    events.push(...list)
    hashes.push(hashState(sim.save()))
    snapshots.push(sim.snapshot())
  })
  const count = (type: SimEvent['type']) => events.filter((event) => event.type === type).length
  return { replay, result, events, hashes, snapshots, count, last: events.at(-1) }
}

test('目录里正好是六份行程', () => {
  const files = readdirSync(new URL('../reference/replays/', import.meta.url)).filter((name) => name.endsWith('.json'))
  assert.deepEqual(files.sort(), TRIP_NAMES.map((name) => `${name}.json`).sort())
  assert.equal(files.length, 6)
})

for (const name of TRIP_NAMES) {
  test(`${name}：跑两遍逐步相同，最终哈希与文件一致`, () => {
    const first = play(name)
    assert.equal(first.result.isSame, true)
    assert.deepEqual(play(name).hashes, first.hashes)
    assert.equal(first.hashes.length, first.replay.finalTick)
    assert.ok(new Set(first.hashes).size > 4000, '状态要真的在变')
    assert.ok(first.replay.commands.length > 50 && first.count('departed') > 0)
    console.log(`  ${first.replay.finalHash} ${first.last?.type}，${first.replay.finalTick} 步，指令 ${first.replay.commands.length} 条`)
  })

  test(`${name}：文件与脚本重新生成的逐字节相同`, () => {
    assert.equal(readFileSync(tripUrl(name), 'utf8'), toText(driveTrip(name).replay))
  })
}

test('每份行程都演到了它要演的情形', () => {
  const speeding = play('speeding'), overrun = play('overrun'), emergency = play('emergency'), restless = play('restless')
  assert.ok(speeding.count('overspeed') > 5 && speeding.last?.type === 'finished')
  assert.deepEqual([overrun.count('missed'), overrun.last?.type], [1, 'failed'])
  assert.deepEqual([emergency.count('intervention'), emergency.last?.type], [1, 'finished'])
  assert.ok(emergency.snapshots.some(({ atc, train }) => atc.intervention === 'emergency' && train.v === 0))
  const realigned = play('short-realign').events.filter((event) => event.type === 'arrived')
  assert.deepEqual(realigned.map((event) => [event.station, event.realigned, event.errorM < -0.25]), [[1, false, true], [1, true, false], [2, false, true], [2, true, false]])
  assert.ok(restless.replay.commands.filter(([, change]) => change.handle !== undefined).length > 700)
  const reasons = new Set(restless.events.flatMap((event) => event.type === 'doorRefused' ? [event.reason] : []))
  assert.ok(reasons.has('moving') && reasons.has('wrongSide'))
})

test('ideal：五项评分用到的原始数据都在满分范围内', () => {
  const { events, snapshots, count } = play('ideal')
  assert.deepEqual([count('overspeed'), count('intervention'), count('doorRefused'), count('finished')], [0, 0, 0, 1])
  assert.ok(events.every((event) => event.type !== 'doorClosing' || !event.early))
  const arrived = events.filter((event) => event.type === 'arrived')
  assert.equal(arrived.length, 2)
  for (const { tick, errorM, decelAtStop, realigned } of arrived) {
    const lateS = snapshots[tick]?.scheduleDeltaS ?? NaN // 第 tick 步之后的快照
    assert.ok(Math.abs(errorM) <= 0.1 && !realigned && decelAtStop <= 0.35 && Math.abs(lateS) <= 5)
    console.log(`  误差 ${errorM.toFixed(4)} m，停下时 ${decelAtStop.toFixed(3)} m/s²，与时刻表差 ${lateS.toFixed(2)} s`)
  }
  const { regrips, shortestCoast } = handling(snapshots)
  assert.ok(regrips <= 2, `重新加大制动 ${regrips} 次`)
  assert.ok(shortestCoast >= 50, `最短惰行 ${shortestCoast} 步`)
  console.log(`  重新加大制动 ${regrips} 次，牵引转制动之间最短惰行 ${shortestCoast} 步`)
})

/** 全程合计，比每次进站分开算更严。定义见 docs/01 第 5 节 */
function handling(snapshots: readonly Snapshot[]) {
  let regrips = 0, shortestCoast = Infinity, coast = Infinity, peak = 0, valley = Infinity
  for (const { train } of snapshots) {
    if (train.v === 0) { peak = 0; valley = Infinity; coast = Infinity; continue }
    if (train.handle > 0) coast = 0
    else if (train.handle === 0) coast++
    else shortestCoast = Math.min(shortestCoast, coast)
    const ratio = train.brakeRatio
    if (valley === Infinity) {
      peak = Math.max(peak, ratio)
      if (ratio <= peak - 0.1) valley = ratio
    } else {
      valley = Math.min(valley, ratio)
      if (ratio >= valley + 0.1) { regrips++; peak = ratio; valley = Infinity }
    }
  }
  return { regrips, shortestCoast }
}
