import assert from 'node:assert/strict'
import { test } from 'node:test'
import { idealRunS, plannedRunS } from '../../src/core/metro-score.ts'
import type { MetroCommand } from '../../src/core/metro.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { driveTrip, IDLE, tripFrom, tripOf } from './metro-limits.shared.ts'

const FLAT = [{ fromM: -200, toM: 20_000, kmh: 80 }]
const plan = { stations: ['a', 'b', 'c'], stopsM: [0, 1500, 3000], passes: [] }
const free = () => tripFrom(plan, FLAT, 140, METRO_RULES)

test('理想时分：与匀加速、匀速、匀减速的手算相差不到 3%；限速越低越慢；1 号线三站段与原来的计划接近', () => {
  const rules = { ...METRO_RULES, rollingMs2: 1e-9, dragAtTopMs2: 1e-9, fullForceToMs: 30 }, at = (kmh: number) => idealRunS(0, 1500, { limits: [{ fromM: -200, toM: 2000, kmh }], lengthM: 140 }, rules)
  const v = 77 / 3.6, up = v * v / 2, down = v * v / 2 / rules.assistMs2, hand = v + v / rules.assistMs2 + (1500 - up - down) / v
  assert.ok(Math.abs(at(80) / hand - 1) < 0.03, `${at(80)} ${hand}`)
  assert.ok(at(45) > at(60) && at(60) > at(80))
  const { plan: own, limits, rules: line1 } = tripOf('1-xinzhuang-to-fujin-road', { from: '1/xujiahui', to: '1/changshu-road' })
  const planned = own.stopsM.slice(1).map((m, i) => plannedRunS(idealRunS(own.stopsM[i] ?? 0, m, { limits, lengthM: 186.48 }, line1)))
  assert.ok(Math.abs((planned[0] ?? 0) - 110) <= 10 && Math.abs((planned[1] ?? 0) - 100) <= 10, planned.join())
})

test('五项各扣各的：抢着关门、走着开门、冲过不停、拍紧急制动、晚点都有原因', () => {
  const own = free(), now = () => own.sim.snapshot(), until = (command: Partial<MetroCommand>, done: () => boolean) => { for (let i = 0; i < 60_000 && !done(); i++) own.step({ ...IDLE, ...command }); assert.ok(done()) }
  own.step({ door: 'close' })
  until({}, () => now().door.locked)
  until({ handle: 1000 }, () => now().v > 15)
  own.step({ door: 'open' })
  until({ handle: 200 }, () => now().stop.index === 2)
  own.step({ emergency: true })
  until({}, () => now().v === 0)
  for (let i = 0; i < 5000; i++) own.step({})
  until({ handle: 500 }, () => now().v > 8)
  until({ assist: true }, () => now().v === 0)
  until({ creep: true }, () => now().stop.alignment === 'ok' && now().v === 0)
  until({ door: 'open' }, () => now().door.state === 'open')
  own.step({ door: 'close' })
  until({}, () => now().finished)
  const { score, stops } = own.watch.report(), of = (code: string) => score?.reasons.find((reason) => reason.code === code)
  assert.deepEqual([of('missed')?.points, of('openedMoving')?.points, of('manualEmergency')?.points, of('late')?.station], [15, 3, 25, 2])
  assert.equal(of('closedEarly')?.points, 2)
  assert.deepEqual([stops[0]?.errorM, stops[1]?.errorM], [null, null])
  assert.equal(score?.total, Object.values(score?.items ?? {}).reduce((sum, points) => sum + points, 0))
})

test('重开区间退回发车那一刻：后来的违规和曲线都不算，再开一遍与没开过那一段相同', () => {
  const one = free(), two = free()
  for (const own of [one, two]) own.step({ door: 'close' })
  for (const own of [one, two]) for (let i = 0; i < 160; i++) own.step({})
  const mark = JSON.parse(JSON.stringify(two.watch.mark())) as ReturnType<typeof two.watch.mark>
  for (let i = 0; i < 3000; i++) two.step({ handle: 1000 })
  two.step({ emergency: true })
  two.watch.rewind(mark)
  assert.deepEqual(two.watch.report(), one.watch.report())
  two.watch.rewind(null)
  assert.deepEqual(two.watch.report().samples, [])
})

test('曲线和停站照约定的形状：里程从起点算，停站误差齐全，手柄是司机的', () => {
  const own = free()
  driveTrip(own)
  const { samples, stops } = own.watch.report()
  assert.deepEqual(Object.keys(samples[0] ?? {}).sort(), ['atS', 'handle', 'limitKmh', 'm', 'speedKmh'])
  assert.deepEqual(stops.map(({ m, station }) => [m, station]), [[0, 'a'], [1500, 'b'], [3000, 'c']])
  assert.ok(stops.slice(1).every(({ errorM }) => errorM !== null && Math.abs(errorM) < 1))
  assert.ok(Math.abs((samples.at(-1)?.m ?? 0) - 3000) < 1 && samples.every(({ limitKmh }) => limitKmh === 80))
})
