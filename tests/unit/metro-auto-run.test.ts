import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAutoPilot, type AutoPilot } from '../../src/app/metro-auto-run.ts'
import { createMetroRun, type MetroRun } from '../../src/app/metro-run.ts'
import type { AutoLevel } from '../../src/core/metro-auto.ts'
import type { MetroEvent } from '../../src/core/metro.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'

// 自动运行接到真正的一趟车上：接手、交还、暂停、重开，和帧率。
const PLAN = { stations: ['a', 'b', 'c'], stopsM: [0, 1800, 3600], passes: [] }
interface Ride { readonly run: MetroRun; readonly pilot: AutoPilot; readonly events: MetroEvent[]; to(ms: number, stepMs?: number): void; readonly ms: number }
function start(level: AutoLevel): Ride {
  const events: MetroEvent[] = [], quiet = () => undefined, pilot = createAutoPilot({ level, rules: METRO_RULES, play: AUTO_PLAY, stops: 3 })
  const run = createMetroRun({ plan: PLAN, assist: false, pilot, onEvent: (event) => events.push(event), onPause: quiet, onView: quiet, onAssist: quiet })
  let ms = 0
  run.frame(0)
  return { run, pilot, events, get ms() { return ms }, to(end, stepMs = 20) { while (ms < end) { ms = Math.min(end, ms + stepMs); run.frame(ms) } } }
}
/** 差多少 */
const gap = (a: number, b: number): number => Math.abs(a - b)

test('无人值守的线放着不管，自己开到底', () => {
  const { run, to, events } = start('GoA4')
  to(400_000, 100)
  assert.ok(run.now.finished)
  assert.deepEqual([run.tally.served, run.tally.skipped.length], [2, 0])
  assert.ok(events.every(({ type }) => type !== 'doorRefused'))
})

test('推一下手柄就是接手：从系统推着的位置接着走，交还也一样，牵引力不跳', () => {
  const ride = start('GoA4'), { run, pilot } = ride
  ride.to(20_000)
  assert.ok(pilot.isOn && run.now.v > 3)
  const handle = run.handle, { drive } = run.save()
  run.press('brake', 'key', ride.ms + 5)
  run.release('brake', 'key', ride.ms + 10)
  ride.to(ride.ms + 20)
  assert.equal(pilot.isOn, false)
  assert.ok(gap(run.handle, handle) <= 50 + AUTO_PLAY.handlePerStep, `${handle} → ${run.handle}`)
  assert.ok(gap(run.save().drive, drive) <= METRO_RULES.jerkMs3 * 0.02 + 1e-9)
  const mine = run.handle
  ride.to(ride.ms + 2000)
  assert.equal(run.handle, mine, '接手后系统不再动手柄')
  pilot.toggle(ride.ms + 1)
  ride.to(ride.ms + 20)
  assert.ok(pilot.isOn && gap(run.handle, mine) <= AUTO_PLAY.handlePerStep)
  ride.to(400_000, 100)
  assert.ok(run.now.finished && run.tally.served === 2)
})

test('点接手不动手柄：车照原来的力气走', () => {
  const ride = start('GoA4'), { run, pilot } = ride
  ride.to(20_000)
  const handle = run.handle
  pilot.toggle(ride.ms + 1)
  ride.to(ride.ms + 500)
  assert.deepEqual([pilot.isOn, run.handle], [false, handle])
})

test('司机值守：键盘上的关门、开门照样能用，按紧急制动后要点继续', () => {
  const ride = start('GoA2'), { run, pilot } = ride, tap = (action: 'close' | 'openLeft') => { run.press(action, 'key', ride.ms + 1); run.release(action, 'key', ride.ms + 2) }
  ride.to(1000)
  assert.equal(pilot.ask(run.now), 'close')
  tap('close')
  ride.to(6000)
  assert.equal(pilot.ask(run.now), 'confirm')
  pilot.confirm(ride.ms + 1); ride.to(7000)
  assert.equal(pilot.ask(run.now), 'depart')
  pilot.confirm(ride.ms + 1); ride.to(25_000)
  run.press('emergency', 'key', ride.ms + 1); ride.to(ride.ms + 600); run.release('emergency', 'key', ride.ms + 1); ride.to(ride.ms + 30_000)
  assert.deepEqual([run.now.v, pilot.isOn, pilot.ask(run.now)], [0, true, 'resume'])
  pilot.confirm(ride.ms + 1); ride.to(ride.ms + 150_000, 100)
  assert.deepEqual([run.now.stop.alignment, pilot.ask(run.now)], ['ok', 'open'])
  tap('openLeft')
  ride.to(ride.ms + 4000)
  assert.equal(run.tally.served, 1)
})

test('失焦暂停再接着开，仍是系统在开；重开区间、重开全程都从头等起', () => {
  const ride = start('GoA4'), { run, pilot } = ride
  ride.to(20_000)
  run.pause('interrupted'); run.resume()
  ride.to(21_000)
  assert.ok(pilot.isOn)
  run.restartSection()
  assert.deepEqual([run.now.v, pilot.isOn], [0, true])
  ride.to(60_000)
  assert.ok(run.now.x > 100)
  run.restartTrip()
  ride.to(460_000, 100)
  assert.ok(run.now.finished && run.tally.served === 2)
})

test('同样的操作，每秒 60 帧和 13 帧结果逐位相同', () => {
  const play = (frameMs: number) => {
    const ride = start('GoA2'), { run, pilot } = ride
    for (const [ms, does] of [[1000, 'main'], [5000, 'main'], [6000, 'main'], [20_010, 'brake'], [24_005, 'toggle'], [140_003, 'main']] as const) {
      ride.to(ms, frameMs)
      if (does === 'main') pilot.confirm(ms + 3)
      else if (does === 'toggle') pilot.toggle(ms + 3)
      else { run.press('brake', 'key', ms + 3); run.release('brake', 'key', ms + 400) }
    }
    ride.to(200_000, frameMs)
    return run.save()
  }
  const slow = play(77), fast = play(1000 / 60)
  assert.deepEqual({ ...slow, tick: 0, doorTicks: 0, boardTicks: 0 }, { ...fast, tick: 0, doorTicks: 0, boardTicks: 0 })
  assert.ok(gap(slow.tick, fast.tick) <= 5)
})

test('到终点说得清谁开的：全自动、中途接手、从头自己开；重开作废的那一段不算', () => {
  const all = start('GoA4')
  all.to(400_000, 100)
  assert.equal(all.pilot.driven(all.run.now).manualS, 0)
  const ride = start('GoA4'), { run, pilot } = ride
  ride.to(20_000)
  pilot.toggle(ride.ms + 1); ride.to(30_000)
  pilot.toggle(ride.ms + 1); ride.to(40_000)
  const { autoS, manualS } = pilot.driven(run.now)
  assert.ok(gap(manualS, 10) < 0.1 && gap(autoS + manualS, run.now.tick * 0.02) < 0.1, `${autoS} ${manualS}`)
  run.restartSection()
  assert.equal(pilot.driven(run.now).manualS, 0, '接手那段在关门以后，已经作废')
  pilot.toggle(ride.ms + 1); ride.to(ride.ms + 200)
  run.restartTrip()
  ride.to(ride.ms + 2000)
  assert.equal(pilot.driven(run.now).autoS, 0, '重开前就接手了，这一趟全是自己开')
})
