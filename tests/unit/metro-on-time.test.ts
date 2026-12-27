import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { createMetroRun, type MetroRun } from '../../src/app/metro-run.ts'
import { closeAtTicks, createDutyLog, planDuty, plannedElapsedS, sumDuty } from '../../src/core/metro-duty.ts'
import { cruiseShares, LEAST_TIMED_CRUISE } from '../../src/core/metro-score.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { readAt } from '../../src/ui/curve.ts'

// 按时刻表、照平时的方式开：系统开的一趟该准点；回看到终点有读数。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network)

test('照提示按，系统开的一趟多数站准点，没有一站早发：1 号线全程和 4 号线一圈，立刻按或两秒后按', () => {
  for (const line of ['1', '4']) for (const waitTicks of [0, 100]) {
    const info = network.routes.find((own) => own.line === line) ?? assert.fail(line), route = routes.route(info.id), fleet = fleetOf(route.id), rules = rulesOf(fleet)
    const first = info.stops[0]?.station ?? assert.fail(line), plan = planTrip(route, first, route.loop ? first : info.stops.at(-1)?.station ?? first)
    const trip = { stopsM: plan.stopsM, limits: tripLimits(limitsOf(route.id), plan, route.loop), lengthM: fleet.lengthM }, duty = planDuty(trip, rules, 35_970, 36_000, dwellsOf(routes, plan.stations)), log = createDutyLog(plan.stations.length, duty.startS)
    const pilot = createAutoPilot({
      level: 'GoA2', rules, play: AUTO_PLAY, stops: plan.stations.length, ...trip, cruise: cruiseShares(trip, rules, LEAST_TIMED_CRUISE), closeAtTick: closeAtTicks(duty, 'GoA2'),
      lateS({ tick, x, stop }) { const leg = stop.index - 1, departS = duty.stops[leg]?.departS; return departS == null ? 0 : duty.startS + tick / 50 - departS - plannedElapsedS(duty, leg, x) },
    })
    const quiet = () => undefined, own: { run?: MetroRun } = {}
    const run = own.run = createMetroRun({ plan, rules, assist: false, pilot, onEvent: (event) => { if (own.run) log.note(event, own.run.now) }, onPause: quiet, onView: quiet, onAssist: quiet })
    let was: string | null = null, since = 0
    run.frame(0)
    for (let ms = 20; !run.now.finished && ms < 6_000_000; ms += 20) {
      run.frame(ms)
      const ask = pilot.ask(run.now), due = ask === 'close' && (pilot.closeInS(run.now) ?? 0) > 0 ? null : ask
      since = due === was ? since + 1 : 0
      was = due
      if (due && since === waitTicks) pilot.confirm(ms)
    }
    const { onTime, called, early } = sumDuty(duty, log.facts)
    assert.ok(run.now.finished)
    assert.equal(early, 0, `${line} 号线早发 ${early} 站`)
    assert.ok(onTime >= called * (waitTicks ? 0.95 : 0.9), `${line} 号线等 ${waitTicks / 50} 秒：${called} 站准点 ${onTime} 站`)
  }
})

test('停车点比曲线最后一格多几厘米，照最后一格读；差得远才算没开到', () => {
  const sample = (m: number, atS: number) => ({ m, speedKmh: 0, limitKmh: 80, handle: 0, atS }), samples = [sample(0, 0), sample(2630.4, 220)]
  assert.equal(readAt(samples, 2630.44)?.atS, 220)
  assert.equal(readAt(samples, 2640), null)
})
