import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { createMetroTape, readTape } from '../../src/core/metro-tape.ts'
import type { MetroCommand } from '../../src/core/metro.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'

const command = (handle: number, more: Partial<MetroCommand> = {}): MetroCommand => ({ handle, emergency: false, creep: false, assist: false, door: 'none', ...more })
const PLAN = { stations: ['a', 'b', 'c'], stopsM: [0, 1800, 3600], passes: [] }, quiet = (): void => undefined

test('录什么读出来就是什么，匀着推的手柄只占一条', () => {
  const tape = createMetroTape(), turns = [command(0, { door: 'close' }), ...Array.from({ length: 80 }, (_, i) => command((i + 1) * 12)), command(-1000, { emergency: true, assist: true }), command(0, { creep: true }), command(3), command(3)]
  turns.forEach((own, i) => tape.add(own, i % 3 === 0 && i > 81))
  assert.deepEqual([...readTape(tape.write())], turns.map((own, i) => ({ command: own, isAuto: i % 3 === 0 && i > 81 })))
  const ramp = createMetroTape()
  for (let i = 1; i <= 80; i++) ramp.add(command(i * 12), false)
  assert.ok(ramp.write().length < 12, ramp.write())
})

test('剪到第几步，就和只录到那一步一样，接着录也对', () => {
  const whole = createMetroTape(), part = createMetroTape()
  for (let i = 0; i < 50; i++) { whole.add(command(i * 7 % 40), false); if (i < 23) part.add(command(i * 7 % 40), false) }
  whole.cut(23)
  assert.equal(whole.write(), part.write())
  whole.add(command(500), true)
  part.add(command(500), true)
  assert.equal(whole.write(), part.write())
  assert.equal(createMetroTape(whole.write()).write(), whole.write())
})

test('坏的录带读不进来', () => {
  for (const text of ['(', '(1,2)', '(0,0,0)', '(zz,zz,0)', '(1,0,zzz)', '?', '(1,0,0,0)']) assert.throws(() => [...readTape(text)], RangeError, text)
})

test('一趟车录下来重放，哈希逐位相同；接手过也一样；录一小时不超过 200 KB', () => {
  const tape = createMetroTape(), pilot = createAutoPilot({ level: 'GoA4', rules: METRO_RULES, play: AUTO_PLAY, stops: 3 })
  const run = createMetroRun({ plan: PLAN, assist: true, pilot, tape, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  run.frame(0)
  for (let ms = 20; ms < 500_000 && !run.now.finished; ms += 20) {
    if (ms === 60_000) run.press('brake', 'key', ms)
    if (ms === 61_000) run.release('brake', 'key', ms)
    if (ms === 63_000) pilot.toggle(ms)
    run.frame(ms)
  }
  assert.ok(run.now.finished)
  const text = tape.write(), again = createMetroRun({ plan: PLAN, assist: false, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  assert.equal(tape.ticks, run.now.tick)
  again.catchUp(readTape(text))
  assert.equal(again.hash(), run.hash())
  assert.ok(text.length / run.now.timeS * 3600 < 200_000, `${text.length} 字，${run.now.timeS} 秒`)
})

test('重开这一段，录带也退回去，之后重放仍然相同', () => {
  const tape = createMetroTape(), run = createMetroRun({ plan: PLAN, assist: true, tape, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  let ms = 0
  const to = (end: number): void => { while (ms < end) { ms += 20; run.frame(ms) } }, tap = (action: 'close' | 'traction'): void => { run.press(action, 'key', ms + 1); run.release(action, 'key', ms + 2) }
  run.frame(0)
  tap('close'); to(4000); tap('traction'); to(20_000)
  assert.ok(run.now.v > 0)
  run.pause('player'); run.restartSection(); run.frame(ms)
  tap('traction'); tap('traction'); to(ms + 9000)
  assert.equal(tape.ticks, run.now.tick)
  const again = createMetroRun({ plan: PLAN, assist: true, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  again.catchUp(readTape(tape.write()))
  assert.equal(again.hash(), run.hash())
})
