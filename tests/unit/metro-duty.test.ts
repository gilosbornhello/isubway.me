import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDutyLog, dutyNow, DWELL_S, isOnTime, planDuty, plannedElapsedS, sumDuty } from '../../src/core/metro-duty.ts'
import { createMetroSim, type MetroCommand, type MetroEvent } from '../../src/core/metro.ts'
import { idealRunS, plannedRunS } from '../../src/core/metro-score.ts'
import { isTurned, plannedTurnS, stepTurn, TURN_START, turnSteps, type TurnState } from '../../src/core/turnback.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'

const TRIP = { stopsM: [0, 1500, 3300], limits: [{ fromM: -200, toM: 3500, kmh: 80 }], lengthM: 140 }, START = 8 * 3600
const command = (handle: number, more: Partial<MetroCommand> = {}): MetroCommand => ({ handle, emergency: false, creep: false, assist: false, door: 'none', ...more })

test('时刻表：整秒，首站 30 秒后发车，每段是推算时分，每站停 25 秒，末站不发车', () => {
  const { stops } = planDuty(TRIP, METRO_RULES, START), run = (from: number, to: number) => plannedRunS(idealRunS(from, to, TRIP, METRO_RULES))
  const a = START + 30, b = a + run(0, 1500), c = b + DWELL_S + run(1500, 3300)
  assert.deepEqual(stops, [{ arriveS: null, departS: a }, { arriveS: b, departS: b + DWELL_S }, { arriveS: c, departS: null }])
  assert.ok(stops.every(({ arriveS, departS }) => [arriveS, departS].every((at) => at === null || Number.isInteger(at))))
})

test('走到哪里该用多久：两头是 0 和整段时分，中间一直往上走', () => {
  const plan = planDuty(TRIP, METRO_RULES, START), at = [0, 200, 700, 1400, 1500].map((x) => plannedElapsedS(plan, 0, x))
  assert.equal(at[0], 0)
  assert.ok(Math.abs((at.at(-1) ?? 0) - (plan.runs[0]?.runS ?? 0)) < 1e-9)
  at.forEach((value, i) => assert.ok(i === 0 || value > (at[i - 1] ?? 0)))
})

test('晚发 40 秒看得到，开快一点能赶回来；记下的到发时刻和步数对得上', () => {
  const plan = planDuty(TRIP, METRO_RULES, START), sim = createMetroSim(TRIP.stopsM, METRO_RULES), log = createDutyLog(3, START), events: MetroEvent[] = []
  const step = (own: MetroCommand): void => { for (const event of sim.step(own)) { log.note(event, sim.snapshot()); events.push(event) } }
  const now = () => dutyNow(plan, log.facts, sim.snapshot())
  while (sim.snapshot().timeS < 67) step(command(0))
  assert.deepEqual([now().at, now().index, Math.round(now().lateS)], ['stop', 0, 37])
  step(command(0, { door: 'close' }))
  while (sim.snapshot().door.state !== 'closed') step(command(0))
  assert.equal(now().at, 'stop')
  while (sim.snapshot().x < 100) step(command(1000, { assist: true }))
  const started = now().lateS
  assert.ok(now().at === 'run' && started > 37 && started < 45, String(started))
  for (let i = 0; i < 20_000 && sim.snapshot().door.state !== 'open'; i++) { const own = sim.snapshot(); step(own.v === 0 && own.stop.alignment === 'ok' ? command(0, { door: 'open' }) : command(own.assisting || own.v === 0 && own.x > 1000 ? 0 : 1000, { assist: true })) }
  const [first, second] = log.facts, arrived = events.find(({ type }) => type === 'arrived'), departed = events.find(({ type }) => type === 'departed')
  assert.ok(arrived && departed && first && second)
  assert.equal(second.arriveS, START + ((arrived?.tick ?? 0) + 1) * 0.02)
  assert.equal(first.departS, START + ((departed?.tick ?? 0) + 1) * 0.02)
  assert.ok((second.arriveS ?? 0) - (plan.stops[1]?.arriveS ?? 0) < started - 5, '赶回来一些')
  log.cut(100)
  assert.deepEqual(log.facts[1], { arriveS: null, departS: null, errorM: null, isSkipped: false })
})

test('准点：差 5 秒算准，5.1 秒不算；没停的站不算准点；早发要数出来', () => {
  assert.deepEqual([isOnTime(5), isOnTime(-5), isOnTime(5.1)], [true, true, false])
  const { stops } = planDuty(TRIP, METRO_RULES, START), blank = { arriveS: null, departS: null, errorM: null, isSkipped: false }, end = stops[2]?.arriveS ?? 0
  const sum = sumDuty({ stops }, [{ ...blank, departS: START + 20 }, { ...blank, isSkipped: true }, { ...blank, arriveS: end - 4 }])
  assert.deepEqual(sum, { called: 2, stopped: 1, onTime: 1, meanS: 4, lastS: -4, early: 1 })
})

test('换端：没按就不动，次序不能跳，走完 186 米要 155 秒，无人驾驶的线人不用走', () => {
  const steps = turnSteps('cab', 186, 3)
  assert.deepEqual(steps.map(({ id }) => id), ['close', 'neutral', 'remove', 'walk', 'activate'])
  assert.equal(steps[3]?.takesS, 155)
  assert.equal(plannedTurnS(steps), 210) // 3+2+6+155+10+30=206
  let state: TurnState = TURN_START
  for (let i = 0; i < 500; i++) state = stepTurn(state, false, steps)
  assert.deepEqual([state.index, state.tick], [0, 500])
  for (let i = 0; i < 100_000 && !isTurned(state, steps); i++) state = stepTurn(state, true, steps)
  assert.equal(state.tick, 500 + 176 * 50)
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
  assert.deepEqual(turnSteps('system', 40, 3).map(({ id }) => id), ['close', 'switch'])
})
