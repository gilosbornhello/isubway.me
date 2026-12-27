import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockingOf, createEventWatch, type EventWatch } from '../../src/app/metro-events-run.ts'
import { limitAt } from '../../src/core/metro-atc.ts'
import { aheadSpans, eventsStart, planEvents, tailAt, type Busy, type EventKind, type PlannedEvent } from '../../src/core/metro-events.ts'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroSim } from '../../src/core/metro.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { drivable, IDLE, pilotOf, routes } from './metro-limits.shared.ts'

const STOPS = [0, 1600, 3200, 4800, 6400, 8000, 9600], LIMITS = [{ fromM: -200, toM: 9800, kmh: 80 }]
const BASE = { busy: 'peak' as Busy, stopsM: STOPS, limits: LIMITS, lengthM: 140, blocking: 'moving' as const }

test('平常一件都没有；忙时最多一件、两件，不重样，隔得够开；同样的种子排得一样', () => {
  const seen = new Set<EventKind>()
  for (let seed = 0; seed < 400; seed++) {
    assert.deepEqual(planEvents({ ...BASE, seed, busy: 'calm' }), [])
    assert.equal(planEvents({ ...BASE, seed, busy: 'some' }).length, 1)
    const two = planEvents({ ...BASE, seed })
    assert.deepEqual(two, planEvents({ ...BASE, seed }))
    assert.ok(two.length <= 2 && new Set(two.map(({ kind }) => kind)).size === two.length)
    if (two[0] && two[1]) assert.ok(two[1].stop - two[0].stop >= 1)
    for (const { kind } of two) seen.add(kind)
  }
  assert.deepEqual([...seen].sort(), ['ahead', 'crowd', 'hold', 'obstruct', 'slow'])
})

test('前车后面的允许速度：固定闭塞按空着的分区给 0、20、45、65，一格 200 米', () => {
  // 前车尾巴在 1050，压着 1000 至 1200 那一格
  const at = (x: number) => limitAt([{ fromM: -500, toM: 3000, kmh: 80 }, ...aheadSpans('fixed', 1050, 1000)].sort((a, b) => a.fromM - b.fromM), x, 1)
  assert.deepEqual([100, 250, 450, 650, 850].map(at), [80, 65, 45, 20, 0])
})

test('移动闭塞能跟得更近：离前车 50 米为 0，往回按 0.6 m/s² 推。手算 30 km/h 要留 57.9 米', () => {
  const spans = aheadSpans('moving', 1000, 0), thirty = spans.find(({ kmh }) => kmh === 30)
  assert.ok(Math.abs((thirty?.toM ?? 0) - (950 - 57.87)) < 0.58)
  assert.deepEqual(spans.map(({ kmh }) => kmh), [60, 45, 30, 15, 0])
  // 准移动：后界停在分区的分界上，前车在格子里走，它不动
  assert.deepEqual(aheadSpans('quasi', 1010, 0).at(-1)?.fromM, aheadSpans('quasi', 1190, 0).at(-1)?.fromM)
  assert.notDeepEqual(aheadSpans('moving', 1010, 0).at(-1)?.fromM, aheadSpans('moving', 1190, 0).at(-1)?.fromM)
})

test('前车放行后越走越远：手算 10 秒走 50 米，26 秒走 288 米', () => {
  const event = { kind: 'ahead', stop: 0, tailM: 1000, clearTicks: 500 } as const
  assert.deepEqual([0, 500, 1000, 1800].map((tick) => tailAt(event, tick)), [1000, 1000, 1050, 1288])
})

test('各线照资料里的信号制式分三类', () => {
  assert.deepEqual(['1', '3', '4', '2', '10', 'pujiang'].map((line) => blockingOf(lineCabOf(line).signal.value)), ['fixed', 'moving', 'moving', 'moving', 'moving', 'moving'])
})

/** 找一个种子，排出来正好只有这一件 */
function rideWith(kind: EventKind, blocking: 'fixed' | 'moving' = 'moving'): { readonly sim: MetroSim; readonly watch: EventWatch; readonly event: PlannedEvent; step(command?: Partial<MetroCommand>): readonly MetroEvent[] } {
  for (let seed = 0; seed < 500; seed++) {
    const watch = createEventWatch({ ...BASE, blocking, seed, busy: 'some', plan: { stations: STOPS.map(String), stopsM: STOPS }, rules: METRO_RULES }), [event] = watch.events
    if (event?.kind !== kind) continue
    const sim = createMetroSim(STOPS, METRO_RULES, undefined, undefined, watch.world)
    return { sim, watch, event, step(command = {}) {
      const all = { ...IDLE, ...command }, before = sim.snapshot(), events = sim.step(watch.before(all, before))
      watch.after(before, sim.snapshot(), events, all.handle)
      return events
    } }
  }
  return assert.fail(`没有排出 ${kind}`)
}
type Rig = ReturnType<typeof rideWith>
/** 照提示开，停在 done 成立时 */
function driveUntil({ sim, watch, step }: Rig, done: () => boolean): MetroEvent[] {
  const drive = pilotOf(METRO_RULES), all: MetroEvent[] = []
  for (let i = 0; i < 400_000 && !done(); i++) all.push(...step(drive(sim.snapshot(), watch.sight(sim.snapshot()))))
  assert.ok(done(), '没有等到')
  return all
}

test('扣车：没放行就推手柄，车不动，记一次；放行后能走', () => {
  const rig = rideWith('hold'), { sim, watch, event, step } = rig
  driveUntil(rig, () => sim.snapshot().stop.index === event.stop + 1)
  assert.deepEqual(watch.moment(sim.snapshot()), { kind: 'hold', phase: 'held' })
  for (let i = 0; i < 100; i++) step({ handle: 1000 })
  assert.equal(sim.snapshot().v, 0)
  assert.equal(watch.outcomes()[0]?.faults, 1)
  while (watch.moment(sim.snapshot())?.kind === 'hold' && sim.snapshot().v === 0) step({ handle: sim.snapshot().tick % 2 ? 0 : 1000 })
  assert.ok(sim.snapshot().v > 0)
})

test('夹住：门关到一半自己打开，拿开以后再关才关得上；着急再关记一次', () => {
  const rig = rideWith('obstruct'), { sim, watch, event, step } = rig
  driveUntil(rig, () => sim.snapshot().stop.index === event.stop && sim.snapshot().door.boarded === 1)
  step({ door: 'close' })
  const until = (state: string): void => { for (let i = 0; i < 1000 && sim.snapshot().door.state !== state; i++) step() ; assert.equal(sim.snapshot().door.state, state) }
  until('opening')
  until('open')
  assert.equal(sim.snapshot().door.boarded, 1, '不用再等一遍上下客')
  assert.deepEqual(watch.moment(sim.snapshot()), { kind: 'obstruct', phase: 'stuck' })
  step({ door: 'close' })
  for (let i = 0; i < 1000 && watch.moment(sim.snapshot())?.phase === 'stuck'; i++) step()
  assert.equal(watch.outcomes()[0]?.faults, 1)
  for (let i = 0; i < 1000 && sim.snapshot().door.state !== 'open'; i++) step()
  step({ door: 'close' })
  until('closed')
  assert.equal(sim.snapshot().stop.index, event.stop + 1)
})

test('客流多：上下客要多等几秒，早关门关不上', () => {
  const rig = rideWith('crowd'), { sim, watch, event, step } = rig
  assert.ok(event.kind === 'crowd')
  driveUntil(rig, () => sim.snapshot().stop.index === event.stop && sim.snapshot().door.state === 'open')
  const from = sim.snapshot().tick
  assert.ok(step({ door: 'close' }).some((own) => own.type === 'doorRefused'))
  while (sim.snapshot().door.boarded < 1) step()
  assert.equal(sim.snapshot().tick - from, METRO_RULES.boardS * 50 + event.extraTicks + 1, '被拒的那一步不算上下客，这是原来就有的')
  assert.equal(watch.outcomes()[0]?.faults, 1)
})

test('前车和临时限速：不理会就自动制动，记一次；不会失败，车还能接着开', () => {
  for (const kind of ['ahead', 'slow'] as const) for (const blocking of ['fixed', 'moving'] as const) {
    const rig = rideWith(kind, blocking), { sim, watch, event, step } = rig
    driveUntil(rig, () => sim.snapshot().stop.index === event.stop + 1)
    let least = Infinity
    for (let i = 0; i < 20_000 && watch.outcomes()[0]?.tookS === null && sim.snapshot().stop.index === event.stop + 1 && sim.snapshot().stop.distanceM > 300; i++) {
      const { intervention, needHandleNeutral } = watch.sight(sim.snapshot())
      step({ handle: needHandleNeutral || intervention !== 'none' ? 0 : 1000 })
      if (kind === 'ahead' && watch.moment(sim.snapshot())?.kind === 'ahead') least = Math.min(least, (watch.spans().find(({ kmh }) => kmh === 0)?.toM ?? Infinity) - sim.snapshot().x)
    }
    assert.ok((watch.outcomes()[0]?.faults ?? 0) >= 1, `${kind} ${blocking}`)
    assert.ok(least > 20, `离前车尾巴最近 ${least} 米`)
  }
})

test('前车挡住的那一段到晚了，准点不扣分', () => {
  const rig = rideWith('ahead'), { sim, watch, event, step } = rig
  driveUntil(rig, () => sim.snapshot().stop.index === event.stop + 1)
  for (let i = 0; i < 6000; i++) step() // 多等两分钟
  driveUntil(rig, () => sim.snapshot().finished)
  const late = watch.report().score?.reasons.filter(({ item, station }) => item === 'schedule' && station === event.stop + 1) ?? assert.fail('没有成绩')
  assert.deepEqual(late, [])
})

test('存一下再接着走，结果逐位相同', () => {
  const drive = (isRewound: boolean): string => {
    const rig = rideWith('ahead', 'fixed'), { sim, watch, event } = rig
    driveUntil(rig, () => sim.snapshot().stop.index === event.stop + 1)
    if (isRewound) {
      const mark = structuredClone(watch.mark())
      watch.rewind(mark)
    }
    driveUntil(rig, () => sim.snapshot().stop.index === event.stop + 1 && sim.snapshot().v === 0 && sim.snapshot().stop.alignment === 'ok')
    return sim.hash()
  }
  assert.equal(drive(false), drive(true))
})

test('每条交路都赢得了：照提示开的司机遇到高峰，没有自动制动，也没有做错', () => {
  const kinds = new Set<EventKind>()
  for (const [i, route] of drivable.entries()) {
    const geometry = routes.route(route.id), fleet = fleetOf(route.id), rules = rulesOf(fleet), plan = planTrip(geometry), limits = tripLimits(limitsOf(route.id), plan, geometry.loop)
    const watch = createEventWatch({ seed: i * 7 + 3, busy: 'peak', plan, limits, lengthM: fleet.lengthM, blocking: blockingOf(lineCabOf(route.line).signal.value), rules }), sim = createMetroSim(plan.stopsM, rules, undefined, undefined, watch.world), drive = pilotOf(rules)
    const lastEvent = Math.max(0, ...watch.events.map(({ stop }) => stop)) + 2
    // 司机本来就是 10 步看一次画面
    let now = sim.snapshot(), sight = watch.sight(now)
    for (let tick = 0; tick < 600_000 && !now.finished && now.stop.index < lastEvent; tick++) {
      if (now.tick % 10 === 0) sight = watch.sight(now)
      const wanted = { ...IDLE, ...drive(now, sight) }, held = watch.moment(now)
      // 提示说了停在哪里：到点停住，停住以后不再往前蹭
      const needMs2 = held?.kind === 'ahead' ? now.v * now.v / (2 * Math.max(0.5, held.aheadM)) : 0
      if (held?.kind === 'ahead' && held.aheadM < 1) wanted.handle = -500
      else if (needMs2 > 0.5) wanted.handle = Math.min(wanted.handle, -Math.min(1000, Math.round(needMs2 / rules.serviceBrakeMs2 * 1000)))
      const isWaiting = held?.kind === 'ahead' && now.v === 0 && held.aheadM < 100
      const command = isWaiting || (held?.kind === 'hold' && held.phase === 'held' && now.door.state === 'closed') ? { ...wanted, handle: 0 } : held?.kind === 'obstruct' && held.phase === 'stuck' ? { ...wanted, door: 'none' as const } : wanted
      const events = sim.step(watch.before(command, now)), before = now
      now = sim.snapshot()
      watch.after(before, now, events, command.handle)
    }
    for (const { kind, faults, tookS } of watch.outcomes()) {
      kinds.add(kind)
      assert.deepEqual([faults, tookS !== null], [0, true], `${route.id} ${kind}`)
    }
  }
  assert.equal(kinds.size, 5)
})

test('没有事件时，状态和限速都是原来那一份', () => {
  assert.deepEqual(eventsStart([]).marks, [])
  const watch = createEventWatch({ ...BASE, seed: 1, busy: 'calm', plan: { stations: STOPS.map(String), stopsM: STOPS }, rules: METRO_RULES })
  assert.equal(watch.spans(), LIMITS)
})
