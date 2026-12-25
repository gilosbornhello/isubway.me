import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLimitWatch, dropFirst, limitEvidence, type DriveMode } from '../../src/app/metro-limits-run.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { metroEvidence } from '../../src/app/report-facts.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { resultText } from '../../src/ui/text.result.zh.ts'
import { deskOf } from '../../src/ui/metro-guide.ts'
import { drivable, pilotOf, tripOf } from './metro-limits.shared.ts'

// 限速看守接进正在开的一趟：冲过限速会制动，重开时跟着退回，轻松开和没有看守时开得一模一样。

const { plan, limits, rules } = tripOf('1-fujin-road-to-xinzhuang', { from: '1/peoples-square' })
function startOf(mode: DriveMode | null) {
  const watch = mode === null ? undefined : createLimitWatch({ mode, plan, limits, lengthM: 140, rules })
  let timeMs = 0
  const run = createMetroRun({ plan, rules, assist: false, ...(watch ? { watch } : {}), onEvent() {}, onPause() {}, onView() {}, onAssist() {} })
  const go = (seconds: number): void => { for (let i = 0; i < seconds * 50; i++) run.frame(timeMs += 20) }
  const tap = (action: 'close' | 'neutral'): void => { run.press(action, 'test', timeMs); run.release(action, 'test', timeMs) }
  go(0.1)
  tap('close')
  go(6)
  run.press('traction', 'test', timeMs)
  go(3)
  run.release('traction', 'test', timeMs)
  return { run, watch, go }
}

test('一直推着：按限速开会被制动，从上一站重开后曲线、扣分和防护都退回发车时', () => {
  const { run, watch, go } = startOf('limits')
  assert.ok(watch)
  let seen = 'none'
  for (let i = 0; i < 200 && seen === 'none'; i++) { go(0.5); seen = watch.sight(run.now).intervention }
  assert.equal(seen, 'service')
  const before = watch.report().samples.length
  run.restartSection()
  assert.deepEqual([watch.sight(run.now).intervention, watch.sight(run.now).needHandleNeutral, run.now.v], ['none', false, 0])
  assert.ok(watch.report().samples.length < before)
  assert.equal(watch.report().score?.items.speed, 25)
})

test('轻松开和不给看守，每一步都一样', () => {
  const easy = startOf('easy'), bare = startOf(null)
  easy.go(90)
  bare.go(90)
  assert.ok(easy.run.now.v > 0)
  assert.deepEqual(easy.run.save(), bare.run.save())
  assert.equal(easy.watch?.report().score, null)
})

test('限速没有资料时，挑错记录只写未知，不出现数值；有时写明数值和等级', () => {
  const written = (kmh: number | null, isCited: boolean): string | undefined => {
    const facts = metroEvidence(null, '莘庄', fleetOf('1-fujin-road-to-xinzhuang'), limitEvidence(kmh, isCited)).filter(({ field }) => field === 'speedLimit')
    assert.equal(facts.length, 1)
    return facts.map(({ value, level }) => resultText.report.evidence('speedLimit', value, level))[0]
  }
  for (const isCited of [false, true]) assert.equal(written(null, isCited), '限速 · 未知')
  assert.equal(written(80, false), '限速 80 km/h · 推定')
  assert.doesNotMatch(written(60, true) ?? '', /推定|未知/)
})

test('小屏的「最快」：按限速开时不高于红针，也赶得及前方降速；轻松开和原来逐位一样', () => {
  let shown = 0, capped = 0
  for (const { id } of drivable) for (const mode of ['limits', 'easy'] as const) {
    const { sim, watch, rules, limits, step } = tripOf(id, { mode }), drive = pilotOf(rules)
    for (let i = 0; i < 40_000 && !sim.snapshot().finished; i++) {
      const now = sim.snapshot(), sight = watch.sight(now)
      if (i % 25 === 0) {
        const old = deskOf(now, 0, false, rules), desk = deskOf(now, 0, false, rules, null, watch.mostKmh(now))
        if (mode === 'easy') assert.deepEqual(desk, old)
        else if (desk.next && old.next) {
          const { codeKmh } = desk.next
          shown++
          if (codeKmh < old.next.codeKmh) capped++
          assert.ok(codeKmh <= sight.limitKmh && codeKmh <= old.next.codeKmh, `${id} ${now.x}：${codeKmh}`)
          for (const { fromM, kmh } of limits) if (fromM > now.x) assert.ok((codeKmh / 3.6) ** 2 - (kmh / 3.6) ** 2 <= 2 * rules.assistMs2 * (fromM - now.x) + 1e-6, `${id} ${now.x} 赶不及降到 ${kmh}`)
        }
      }
      step(drive(now, sight))
    }
  }
  assert.ok(shown > 1000 && capped > 100, `${shown} ${capped}`)
})

test('小屏那张图的情形：限速 50 的地方离站 779 m，写 50，不写 80；轻松开还写 80', () => {
  const { stopsM: [, stopM = 0] } = plan, x = stopM - 779, snapshot = tripOf('1-fujin-road-to-xinzhuang', { from: '1/peoples-square' }).sim.snapshot()
  const now = { ...snapshot, x, v: 80 / 3.6, door: { ...snapshot.door, state: 'closed' as const }, stop: { ...snapshot.stop, index: 1, distanceM: 779 } }
  const code = (mode: DriveMode) => deskOf(now, 0, false, rules, null, createLimitWatch({ mode, plan, limits, lengthM: 140, rules }).mostKmh(now)).next?.codeKmh
  assert.deepEqual([code('limits'), code('easy')], [50, 80])
})

test('先为哪一处减速：最近的先说；已经够慢、或该先为进站刹车，就不说', () => {
  const start = tripOf('1-fujin-road-to-xinzhuang').sim.snapshot(), near = { aheadM: 1000, kmh: 95, isTail: false }, far = { aheadM: 1400, kmh: 75 }
  const first = (kmh: number, distanceM: number, next: typeof near | null = near) => dropFirst({ ...start, v: kmh / 3.6, stop: { ...start.stop, distanceM } }, { next, drop: far }, rules)?.kmh
  assert.deepEqual([first(113, 4540), first(90, 4540), first(70, 4540), first(113, 900)], [95, 75, undefined, undefined])
  assert.equal(first(113, 4540, { ...near, isTail: true }), 75)
})
