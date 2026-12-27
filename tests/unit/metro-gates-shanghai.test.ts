import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gatesFor, worldOf } from '../../src/app/metro-events-world.ts'
import { AUTO_OFF, autoAsk, stepAuto, switchOff, switchOn, type AutoPlan } from '../../src/core/metro-auto.ts'
import { missesOf } from '../../src/core/metro-shift.ts'
import { createMetroSim, type MetroCommand } from '../../src/core/metro.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { gateCounts, gateOf } from '../../src/line/metro-gates.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 上海全网带着站台门开：每条线都停得进、开得了门、走得掉。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
/** 每条线站最多的一条交路 */
const LONGEST = network.lines.map(({ id }) => network.routes.filter(({ line }) => line === id).reduce((best, own) => (own.stops.length > best.stops.length ? own : best)).id)
const tripOf = (id: string) => { const plan = planTrip(routes.route(id)), rules = rulesOf(fleetOf(id)); return { plan, rules, gates: gatesFor(plan.stations) } }

test('除了没有查到的磁浮，上海每一站都登记了门的种类，都画得出来', () => {
  const bare = network.routes.flatMap(({ id, stops }) => stops.filter(({ station }) => gateOf(station, id) === null).map(({ station }) => station))
  assert.ok(gateCounts('maglev') === null && bare.length > 0 && bare.every((id) => id.startsWith('maglev/')), [...new Set(bare)].join())
})

test('每条线从头开到尾：辅助进站都停在 0.3 米以内，门开得了、关得上、走得掉', (t) => {
  let worstM = 0, stops = 0
  for (const id of LONGEST) {
    const { plan, rules, gates } = tripOf(id), sim = createMetroSim(plan.stopsM, rules, undefined, undefined, worldOf(undefined, undefined, gates).world)
    for (let i = 0; i < 1_500_000 && !sim.snapshot().finished; i++) {
      const { v, door, stop, assisting, needNeutral } = sim.snapshot(), isThere = v === 0 && door.state === 'closed' && Math.abs(stop.distanceM) < 3
      for (const event of sim.step({ ...IDLE, assist: true, handle: needNeutral || isThere || door.state !== 'closed' ? 0 : 1000, door: isThere ? 'open' : door.boarded === 1 && !assisting ? 'close' : 'none' })) if (event.type === 'arrived') { stops++; worstM = Math.max(worstM, Math.abs(event.errorM)); assert.ok(Math.abs(event.errorM) <= 0.3, `${id} 第 ${event.stop} 站差 ${event.errorM}`) }
    }
    assert.ok(sim.snapshot().finished, `${id} 没有开完`)
  }
  t.diagnostic(`${LONGEST.length} 条线 ${stops} 次停站，最多差 ${worstM.toFixed(3)} m`)
})

test('开一整个班：自动停车短一次，人只对到 3 米以内就交还，系统自己挪到 0.3 米以内才开门，全程走完', () => {
  for (const id of LONGEST.filter((own) => !own.startsWith('maglev'))) {
    const { plan, rules, gates: { gatesM } } = tripOf(id), sim = createMetroSim(plan.stopsM, rules, undefined, undefined, worldOf(undefined, undefined, { ...(gatesM && { gatesM }) }).world)
    const auto: AutoPlan = { level: 'GoA2', rules, play: AUTO_PLAY, stops: plan.stopsM.length, misses: missesOf(77, plan.stopsM.length), ...(gatesM && { gatesM }) }
    let state = switchOn(AUTO_OFF, sim.snapshot(), 0), aligned = 0
    for (let i = 0; i < 1_500_000 && !sim.snapshot().finished; i++) {
      const now = sim.snapshot()
      if (!state.isOn) {
        if (now.stop.alignment === 'ok' && now.v === 0 && !now.creeping) { assert.ok(Math.abs(now.stop.distanceM) > 0.3, '交还时还没对准站台门'); state = switchOn(state, now, 0) } else sim.step({ ...IDLE, creep: now.stop.alignment !== 'ok' })
        continue
      }
      const ask = autoAsk(state, now, auto)
      if (ask === 'align') { aligned++; state = switchOff(state); continue }
      const next = stepAuto(state, now, sim.save().drive, ask !== null, auto)
      state = next.state
      for (const { type } of sim.step(next.command)) { assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(type), `${id} ${type}`); if (type === 'doorOpened') assert.ok(Math.abs(sim.snapshot().stop.distanceM) <= 0.3, `${id} 没对准就开了门`) }
    }
    assert.ok(sim.snapshot().finished && aligned === 1, `${id}：没有开完，或者没有短那一次`)
  }
})
