import assert from 'node:assert/strict'
import { test } from 'node:test'
import { paceAt, type PacePlan } from '../../src/app/metro-pace.ts'
import { createDutyLog, planDuty, sumDuty } from '../../src/core/metro-duty.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { deskOf, guideOf } from '../../src/ui/metro-guide.ts'
import { drivable, IDLE, routes, tripOf } from './metro-limits.shared.ts'

/** 只看屏幕上那句话和亮着的键开一趟，看到以后过 delayTicks 才动手。isSoft 是拉得轻、最后几十米慢慢停的人。回返每站早晚 */
function drive(id: string, delayTicks: number, from?: string, to?: string, isSoft = false) {
  const own = tripOf(id, { ...(from && { from }), ...(to && { to }) }), { sim, watch, rules, plan, limits } = own, { lengthM } = fleetOf(id)
  const trip = { stopsM: plan.stopsM, limits, lengthM }, duty = planDuty(trip, rules, 35_970, 36_000, dwellsOf(routes, plan.stations)), log = createDutyLog(plan.stations.length, 35_970)
  const pacing: PacePlan = { rules, limits, lengthM }
  const said = new Set<string>(), queue: { readonly line: string; readonly ready: readonly string[]; readonly targetMs2: number; readonly limitKmh: number }[] = []
  let handle = 0, about = Infinity, isBraking = false, now = sim.snapshot()
  for (let i = 0; i < 1_000_000 && !now.finished; i++) {
    if (i % 10 === 0) {
      const pace = paceAt(duty, log.facts, now, pacing), sight = watch.sight(now), [, line] = guideOf(now, handle, '', null, rules, null, null, null, true, pace)
      said.add(line.replace(/\d+/g, 'N'))
      queue.push({ line, ready: deskOf(now, handle, false, rules, null, null, pace).ready, targetMs2: sight.shouldBrake ? sight.needMs2 : 0, limitKmh: sight.isNear ? sight.soonKmh : sight.limitKmh })
    }
    let door: 'none' | 'open' | 'close' = 'none'
    const seen = i % 10 === 0 && queue.length > delayTicks / 10 ? queue.shift() : undefined
    if (now.v === 0) isBraking = false
    if (seen) {
      if (seen.ready.includes('close') && /按 R 关门/.test(seen.line)) door = 'close'
      else if (seen.ready.includes('openLeft')) { door = 'open'; handle = 0 }
      const kmh = now.v * 3.6
      if (now.v === 0) about = Infinity // 说过的速度记到下一站
      about = Number(/[开慢]到 (\d+) km/.exec(seen.line)?.[1] ?? about)
      if (now.v === 0 || !now.door.locked) handle = /按住 W 起动/.test(seen.line) ? 1000 : 0
      else {
        // 刹车看车上的减速度提示，和真人一样提前收
        if (now.needMs2 >= (isSoft ? 0.6 : now.v > 3 ? 0.65 : 0.3)) isBraking = true
        const ms2 = Math.max(isBraking ? now.needMs2 : 0, seen.targetMs2)
        if (ms2 > 0) handle = isSoft ? -Math.max(50, Math.min(1000, Math.round(ms2 * 20) * 50)) : -Math.min(1000, Math.round(ms2 / rules.serviceBrakeMs2 * 1000))
        else if (/点几下 S，慢到/.test(seen.line)) handle = -200
        else if (/收回牵引/.test(seen.line) || kmh >= Math.min(about, seen.limitKmh - 3)) handle = 0
        else { const lowKmh = Math.min(about, seen.limitKmh), isLow = kmh < lowKmh - Math.min(5, lowKmh / 8) || /按住 W 加速/.test(seen.line); if (isLow || handle < 0) handle = isLow ? 1000 : 0 }
      }
    }
    const events = own.step({ ...IDLE, handle, door })
    now = sim.snapshot()
    for (const event of events) log.note(event, now)
  }
  assert.ok(now.finished, `${id} 没开完`)
  const sum = sumDuty(duty, log.facts), gaps = duty.stops.map(({ arriveS }, i) => (arriveS === null ? 0 : (log.facts[i]?.arriveS ?? Infinity) - arriveS))
  return { ...sum, gaps, said }
}

test('照屏幕提示自己开：没到点不叫关门、不叫起动，每站都准点，没有一站早发。1 号线徐家汇到常熟路来回和全程，立刻动手、晚一秒、拉得轻都一样', () => {
  const out = '1-xinzhuang-to-fujin-road', back = '1-fujin-road-to-xinzhuang'
  for (const [delay, isSoft] of [[0, false], [50, false], [50, true]] as const) for (const [id, from, to] of [[out, '1/xujiahui', '1/changshu-road'], [back, '1/changshu-road', '1/xujiahui'], [out]] as const) {
    const { early, onTime, called, gaps, said } = drive(id, delay, from, to, isSoft), told = `${id} 晚 ${delay / 50} 秒${isSoft ? '，拉得轻' : ''}：${gaps.map((gap) => gap.toFixed(1)).join(' ')}`
    assert.equal(early, 0, told)
    assert.equal(onTime, called, told)
    assert.ok([...said].some((line) => /上下客好了。还有 N 秒发车/.test(line)), [...said].join(' / '))
  }
})

test('照屏幕提示自己开：19 条线各开一条全程，每站都准点，没有早发', () => {
  const firsts = [...new Map(drivable.map((route) => [route.line, route.id])).values()]
  assert.equal(firsts.length, 19)
  for (const id of firsts) {
    const { early, onTime, called, gaps } = drive(id, 50)
    assert.deepEqual([early, onTime], [0, called], `${id}：${gaps.map((gap) => gap.toFixed(1)).join(' ')}`)
  }
})
