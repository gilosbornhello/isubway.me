import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJournalStore } from '../../src/app/journal-store.ts'
import { planDuty } from '../../src/core/metro-duty.ts'
import { plannedTurnS, turnSteps } from '../../src/core/turnback.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { dwellsOf, easesHere } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf, runsOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { FIRST_SHIFT_LINE, shiftS } from '../../src/line/metro-shift.ts'
import { shiftText } from '../../src/ui/text.shift.zh.ts'
import { drivable, routes } from './metro-limits.shared.ts'

// 「上一个班」第一次默认哪条线、以后记住哪条线，和成绩单上系统开的一趟怎么写。

test('第一次默认的线：有人开的线里，它一个来回最短；两头都是资料里有来源的终点', () => {
  const all = drivable.filter(({ line }) => lineCabOf(line).way.value !== 'GoA4').flatMap((info) => [undefined, ...runsOf(info)].map((run) => {
    const route = routes.route(info.id), fleet = fleetOf(info.id), rules = rulesOf(fleet), plan = { ...planTrip(route, run?.stops[0], run?.stops.at(-1)), ...easesHere() }
    const { stops } = planDuty({ ...plan, limits: tripLimits(limitsOf(info.id), plan, route.loop), lengthM: fleet.lengthM }, rules, 36_000, 36_000, dwellsOf(routes, plan.stations))
    const seconds = shiftS({ route, back: routes.route(info.opposite), departS: 36_000, tripS: (stops.at(-1)?.arriveS ?? 0) - 36_000, turnS: route.loop ? 0 : plannedTurnS(turnSteps('cab', fleet.lengthM, rules.doorCloseS)), of: route.loop ? 1 : 2 })
    return { id: info.id, line: info.line, minutes: (seconds ?? Infinity) / 60 }
  })).sort((a, b) => a.minutes - b.minutes)
  console.log(all.slice(0, 6).map(({ id, minutes }) => `${id} ${minutes.toFixed(0)} 分`).join('；'))
  assert.equal(all[0]?.line, FIRST_SHIFT_LINE)
  assert.equal(all[0]?.id, '5-minhang-development-zone-to-xinzhuang')
  assert.ok((all[0]?.minutes ?? 99) < 60)
})

test('记住上次的线：选过的最新；清空手册一起清掉；存不下也不出错', () => {
  const items = new Map<string, string>(), store = createJournalStore(() => ({ getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) }, removeItem: (key) => { items.delete(key) }, key: (i) => [...items.keys()][i] ?? null, get length() { return items.size }, clear: () => items.clear() }))
  assert.equal(store.lastLine(), null)
  store.saveLine('17')
  assert.equal(store.lastLine(), '17')
  store.clear()
  assert.equal(store.lastLine(), null)
  const broken = createJournalStore(() => { throw new Error('不让用') })
  broken.saveLine('1')
  assert.equal(broken.lastLine(), null)
})

test('成绩单：系统开的一趟，得分写明是值守的，准点写明是系统开的；自己开的照旧', () => {
  assert.deepEqual([shiftText.score(100, true), shiftText.onTime(0, 1, true)], ['值守 100 分', '系统开，0/1 站'])
  assert.deepEqual([shiftText.score(90, false), shiftText.onTime(1, 1, false)], ['90 分', '1/1 站'])
  assert.match(shiftText.rule, /系统开的一趟，早到晚到不算你的/)
})
