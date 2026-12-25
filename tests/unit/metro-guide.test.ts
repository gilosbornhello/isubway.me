import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { createMetroSim, type MetroCommand } from '../../src/core/metro.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf, serviceOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { deskOf, guideOf, passAhead } from '../../src/ui/metro-guide.ts'

// 提示、台面小窗和手柄都照这列车自己的参数说话；路过不停的站只说通过，不说开门。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), TO_LAKE = '16-longyang-road-to-dishui-lake'
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }

test('大站车从罗山路开到新场：三座小站只提示通过；小站上不说开门、不算过站；到新场才让开门', () => {
  const rules = rulesOf(fleetOf(TO_LAKE)), plan = planTrip(routes.route(TO_LAKE), '16/luoshan-road', '16/xinchang', serviceOf(TO_LAKE, 'express')?.stops), sim = createMetroSim(plan.stopsM, rules)
  const said = new Set<string>(), windows: number[] = []
  let atPlatform = 0, isBraking = false
  sim.step({ ...IDLE, door: 'close' })
  for (let i = 0; i < 60_000; i++) {
    const now = sim.snapshot(), pass = passAhead(plan.passes, now.x), handle = !now.door.locked ? 0 : isBraking ? -Math.min(1000, Math.round(now.needMs2 / rules.serviceBrakeMs2 * 1000)) : 1000
    isBraking ||= now.v > 0 && now.needMs2 >= 0.6
    const [, line] = guideOf(now, handle, '新场', null, rules, pass && { station: pass.station, distanceM: pass.m - now.x }), { ready, next } = deskOf(now, handle, false, rules)
    said.add(line)
    if (next) windows.push(next.codeKmh)
    if (plan.passes.some(({ m }) => Math.abs(m - now.x) < 100)) {
      atPlatform++
      assert.ok(!/开门|停过|没有停/.test(line) && !ready.includes('openLeft'), line)
    }
    for (const { type } of sim.step({ ...IDLE, handle })) assert.notEqual(type, 'skipped')
    if (now.v === 0 && now.stop.alignment === 'ok' && now.door.locked) break
  }
  assert.ok(atPlatform > 0)
  for (const { station } of plan.passes) assert.ok([...said].some((line) => line.includes(station) && line.includes('不停')), `没有说通过 ${station}`)
  assert.ok([...said].some((line) => line.startsWith('停准了')))
  assert.ok(Math.max(...windows) > 100 && Math.max(...windows) <= 120, `小窗最多 ${Math.max(...windows)}`)
})

test('该拉多少制动，按这列车的常用制动算；不给参数时与原来相同', () => {
  const plan = planTrip(routes.route(TO_LAKE)), at = { ...createMetroSim(plan.stopsM, rulesOf(fleetOf(TO_LAKE))).save(), door: 'closed' as const, stop: 1, v: 20, x: (plan.stopsM[1] ?? 0) - 250 }
  const now = createMetroSim(plan.stopsM, rulesOf(fleetOf(TO_LAKE)), at).snapshot(), pull = (id: string) => guideOf(now, 0, '', null, rulesOf(fleetOf(id)))[1]
  assert.match(guideOf(now, 0, '', null)[1], /−80%/)
  assert.match(pull('1-xinzhuang-to-fujin-road'), /−75%/)
})

test('正在开的这一趟用这列车的参数；从上一站重开、从头再开都不变', () => {
  const plan = planTrip(routes.route(TO_LAKE), undefined, undefined, serviceOf(TO_LAKE, 'direct')?.stops)
  const run = createMetroRun({ plan, rules: rulesOf(fleetOf(TO_LAKE)), assist: false, onEvent: () => undefined, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  let nowMs = 0
  const frames = (count: number) => { for (let i = 0; i < count; i++) run.frame(nowMs += 100) }
  const fastest = (): number => {
    frames(1)
    run.press('traction', 'test', nowMs)
    frames(1200)
    run.release('traction', 'test', nowMs)
    return run.now.v * 3.6
  }
  run.press('close', 'door', nowMs)
  run.release('close', 'door', nowMs)
  frames(40)
  assert.ok(fastest() > 110)
  run.restartSection()
  assert.ok(fastest() > 110)
  assert.equal(run.tally.served, 0)
  assert.deepEqual(run.tally.skipped, [])
})

test('到站前先有降速：代替「离站多少米开始刹车」；该为进站刹车时仍先说进站，不给就照旧', () => {
  const rules = rulesOf(fleetOf('1-fujin-road-to-xinzhuang')), start = createMetroSim([0, 2000], rules).snapshot(), plan = '前方 400 m 限速 50，到之前先减速。'
  const now = { ...start, v: 20, needNeutral: false, door: { ...start.door, state: 'closed' as const, locked: true }, stop: { ...start.stop, index: 1, distanceM: 1500, alignment: 'away' as const } }
  const say = (own: typeof now, words: string | null) => guideOf(own, 0, '', null, rules, null, null, words)[1]
  assert.equal(say(now, plan), plan)
  assert.match(say(now, null), /离站约 \d+ m 开始刹车/)
  assert.match(say({ ...now, shouldBrake: true, needMs2: 0.7 }, plan), /按住 S/)
})
