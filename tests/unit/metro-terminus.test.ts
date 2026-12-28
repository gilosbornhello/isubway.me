import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endOf, limitAt, readLimits, untilEnd } from '../../src/core/metro-atc.ts'
import { aimOf, type AutoPlan } from '../../src/core/metro-auto.ts'
import { aheadAt, parkOf } from '../../src/core/metro-traffic.ts'
import { createMetroSim } from '../../src/core/metro.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { planTraffic } from '../../src/line/metro-traffic.ts'
import { limitText } from '../../src/ui/text.metro-limits.zh.ts'
import { network, routes } from './metro-platforms.shared.ts'

// 开进终点站：限速牌和驾驶台不说终点以后的限速，前车不停到图外面去。上海每条能开的交路都量。

const drivable = network.routes.filter(({ line }) => line !== 'maglev')

test('限速牌：终点以前的变化一处不少，终点以后的一处不说，冲过一点也还是原来的限速', () => {
  let hidden = 0
  for (const { id } of drivable) {
    const route = routes.route(id), plan = planTrip(route), fleet = fleetOf(id), rules = rulesOf(fleet), all = tripLimits(limitsOf(id), plan, route.loop), endM = plan.stopsM.at(-1) ?? 0, own = untilEnd(all, endM)
    for (let x = Math.max(0, endM - 3000); x < endM; x += 7) {
      const at = { x, v: 15, a: 0 }, before = readLimits(all, at, fleet.lengthM, rules), now = readLimits(own, at, fleet.lengthM, rules, endM)
      assert.equal(now.limitKmh, before.limitKmh, `${id} ${x}`)
      if (before.next && x + before.next.aheadM < endM) assert.deepEqual(now.next, before.next, `${id} ${x}`)
      else { assert.equal(now.next, null, `${id} ${x}`); if (before.next) hidden++ }
      assert.ok(now.drop === null || x + now.drop.aheadM < endM)
    }
    for (const x of [endM, endM + 1, endM + 3]) assert.deepEqual([limitAt(own, x, fleet.lengthM), readLimits(own, { x, v: 0, a: 0 }, fleet.lengthM, rules, endM).next], [limitAt(all, endM - 0.01, fleet.lengthM), null], id)
  }
  assert.ok(hidden > 0, '以前确实说过终点以后的')
})

test('限速牌写“到这趟终点不变”时，从这里到终点停稳，限速真的一处不变。哪一站都可能是短程的终点，每座站都当终点量', () => {
  let said = 0
  for (const { id } of drivable) {
    const route = routes.route(id), plan = planTrip(route), { lengthM } = fleetOf(id), rules = rulesOf(fleetOf(id)), all = tripLimits(limitsOf(id), plan, route.loop)
    for (const endM of plan.stopsM.slice(1)) {
      const own = untilEnd(all, endM), edges = all.flatMap(({ fromM, toM }) => [fromM, fromM + 0.01, toM, toM + lengthM + 0.01]).filter((m) => m < endM)
      for (let x = Math.max(0, endM - 2000); x < endM; x += 97) {
        const { next, limitKmh } = readLimits(own, { x, v: 15, a: 0 }, lengthM, rules, endM)
        if (next) continue
        said++
        for (const m of [...edges.filter((edge) => edge > x), endM - 0.01]) assert.equal(limitAt(all, m, lengthM), limitKmh, `${id}：终点 ${endM.toFixed(0)}，在 ${x.toFixed(0)} 看 ${m.toFixed(0)}`)
      }
    }
  }
  assert.ok(said > 1000 && limitText.toEnd === '到这趟终点不变', String(said))
})

test('终点怎么说：两公里以内是前方，停准了或冲过了才是已到；中途停站不说', () => {
  const at = (x: number, v: number, isLast: boolean, alignment = 'away') => endOf({ x, v, stop: { isLast, alignment } }, 10_000)
  assert.deepEqual([at(7999, 20, false), at(8000, 20, false), at(9999, 1, true, 'ok'), at(9990, 0, true, 'short'), at(10_000, 0, true, 'ok'), at(9000, 0, false, 'ok'), at(10_004, 3, true, 'over')], [null, 'ahead', 'ahead', 'ahead', 'here', 'ahead', 'here'])
})

test('驾驶台：开到终点停下，目标速度归零，不指后面的限速；进站途中也只指到终点', () => {
  for (const { id } of drivable) {
    const route = routes.route(id), plan = planTrip(route), fleet = fleetOf(id), rules = rulesOf(fleet), endM = plan.stopsM.at(-1) ?? 0
    const auto: AutoPlan = { level: 'GoA2', rules, play: AUTO_PLAY, stops: plan.stopsM.length, limits: tripLimits(limitsOf(id), plan, route.loop), lengthM: fleet.lengthM }, now = createMetroSim(plan.stopsM, rules).snapshot(), last = plan.stopsM.length - 1
    for (const offM of [0, 0.2, 2]) assert.deepEqual(aimOf({ ...now, x: endM + offM, v: 0, stop: { index: last, isLast: true, distanceM: -offM, alignment: 'ok' } }, auto), { kmh: 0, target: null }, id)
    for (let leftM = 1; leftM < 1500; leftM += 11) {
      const { target } = aimOf({ ...now, x: endM - leftM, v: 10, stop: { index: last, isLast: true, distanceM: leftM, alignment: 'away' } }, auto)
      assert.ok(target && target.aheadM <= leftM, `${id} 离终点 ${leftM}`)
    }
  }
})

test('前车到了终点：尾轨放得下的停在图上有的轨道里，车尾离停车点至少 64 米；放不下的在站台上就撤掉', (t) => {
  const parked: string[] = [], gone: string[] = []
  for (const { id, line } of drivable) {
    const route = routes.route(id)
    if (route.loop) continue
    const { ahead } = planTraffic({ routes, route, plan: { stations: planTrip(route).stations }, clockS: 36_000, departS: 36_000, seed: 1 }), { run, departS, headwayS, lengthM } = ahead, endM = run.stopsM.at(-1) ?? 0, parkM = parkOf(ahead)
    const arriveS = departS - headwayS + (run.arriveS.at(-1) ?? 0)
    let lastX = 0
    for (let s = -60; s < 200; s += 0.5) {
      const { x, shown = 1, v } = aheadAt(ahead, arriveS + s, [])
      if (shown > 0) {
        assert.ok(x <= Math.max(route.endM, endM) + 1e-6, `${id}：车头开到图外 ${(x - route.endM).toFixed(1)} 米`)
        assert.ok(x >= lastX - 1e-6 && v <= 34)
        lastX = x
      }
      if (s > 100) assert.equal(shown, parkM === null ? 0 : 1, id)
    }
    if (parkM === null) gone.push(`${line} ${run.stopsM.length > 0 ? route.info.stops.at(-1)?.station : ''}`)
    else { assert.ok(lastX - lengthM - endM >= 64 - 1e-6, id); parked.push(`${route.info.stops.at(-1)?.station} ${(lastX - lengthM - endM).toFixed(0)}`) }
  }
  t.diagnostic(`停在尾轨 ${new Set(parked).size}：${[...new Set(parked)].join('，')}`)
  t.diagnostic(`撤掉 ${new Set(gone).size}：${[...new Set(gone)].join('，')}`)
  assert.ok(parked.length > 0 && gone.length > 0)
})

test('前车未走，挡在终点前一段：放行以后也不会开到图外面', () => {
  for (const { id } of drivable) {
    const route = routes.route(id)
    if (route.loop) continue
    const { ahead } = planTraffic({ routes, route, plan: { stations: planTrip(route).stations }, clockS: 36_000, departS: 36_000, seed: 1 }), { run, departS, lengthM } = ahead, last = run.legs.length, tailM = (run.stopsM[last] ?? 0) - lengthM - 20
    const left = run.departS.slice(0, last).map((s) => departS + s), startS = left.at(-1) ?? 0, event = { kind: 'ahead', stop: last - 1, tailM, clearTicks: 500 } as const
    for (let s = 0; s < 120; s += 0.25) {
      const { x, shown = 1 } = aheadAt(ahead, startS + s, left, { event, startS })
      assert.ok(shown === 0 || x <= Math.max(route.endM, (run.stopsM[last] ?? 0) + 32) + 1e-6, `${id} ${s}`)
    }
  }
})

/** 停在站外不走的前车，车尾离停车点多远。不画的没有 */
const gapOf = (id: string): number | null => {
  const route = routes.route(id), { ahead } = planTraffic({ routes, route, plan: { stations: planTrip(route).stations }, clockS: 36_000, departS: 36_000, seed: 1 }), parkM = parkOf(ahead)
  return route.loop || parkM === null ? null : parkM - ahead.lengthM
}

test('前车车尾离停车点不到 150 米的，只有写明的 6 条交路；多一条、少一条都不过', () => {
  assert.deepEqual(drivable.filter(({ id }) => (gapOf(id) ?? Infinity) < 150).map(({ id }) => id).sort(), ['1-fujin-road-to-xinzhuang', '15-zizhu-hi-tech-park-to-gucun-park', '5-fengxian-xincheng-to-xinzhuang', '5-minhang-development-zone-to-xinzhuang', '7-huamu-road-to-meilan-lake', 'pujiang-shendu-highway-to-huizhen-road'])
})

test('一直加着牵引冲过终点，直到被防护停下，也碰不到停在站外的前车', (t) => {
  let mostM = 0, leastM = Infinity
  for (const { id } of drivable) {
    const gapM = gapOf(id)
    if (gapM === null) continue
    const { stopsM } = planTrip(routes.route(id)), endM = stopsM.at(-1) ?? 0, sim = createMetroSim(stopsM.slice(-2), rulesOf(fleetOf(id)))
    let hasStopped = false, x = 0
    for (let i = 0; i < 60_000 && !hasStopped; i++) {
      const { door } = sim.snapshot(), isReady = door.state === 'closed'
      sim.step({ handle: isReady ? 1000 : 0, emergency: false, creep: false, door: door.boarded === 1 && !isReady ? 'close' : 'none', assist: false })
      const now = sim.snapshot()
      x = Math.max(x, now.x)
      hasStopped = now.v === 0 && now.x > endM - 500
    }
    assert.ok(hasStopped, `${id} 没有停下`)
    mostM = Math.max(mostM, x - endM)
    leastM = Math.min(leastM, gapM - (x - endM))
    assert.ok(x - endM < gapM, `${id}：冲过 ${(x - endM).toFixed(1)} 米，前车车尾在 ${gapM.toFixed(0)} 米`)
  }
  t.diagnostic(`最多冲过 ${mostM.toFixed(1)} 米，离前车最近还有 ${leastM.toFixed(1)} 米`)
})
