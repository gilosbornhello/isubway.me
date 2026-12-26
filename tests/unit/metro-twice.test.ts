import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMetroSim, startOf } from '../../src/core/metro.ts'
import { cityRulesOf, type CityNetwork } from '../../src/line/city-pack.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { readFiles } from '../../tools/city-packs.ts'

// 一趟车在同一站停两次（“6”字形的线）。拿三田线改：第 10 站改成又一次停第 4 站。
type Stop = { station: string; m: number }
const files = readFiles('tokyo'), RUN = 'mita-meguro-to-nishi-takashimadaira', rules = cityRulesOf(files.fleets, RUN)
const routeWith = (edit: (stops: Stop[]) => void) => {
  const network = structuredClone(files.network) as CityNetwork, own = network.routes.find(({ id }) => id === RUN) ?? assert.fail(RUN)
  edit(own.stops as Stop[]) // 是刚复制出来的，可以改
  return createShanghaiRoutes(network).route(RUN)
}
const again = (stops: Stop[]): void => { const [first, second] = [stops[3], stops[9]]; if (first && second) second.station = first.station }

test('同一站停两次：按第几站取里程，两次各是各的', () => {
  const route = routeWith(again), { stops } = route.info, plan = planTrip(route), twice = stops[3]?.station ?? ''
  assert.deepEqual(plan.stations, stops.map(({ station }) => station))
  assert.deepEqual(plan.stopsM, stops.map(({ m }) => m))
  assert.ok((plan.stopsM[9] ?? NaN) > (plan.stopsM[8] ?? NaN) && plan.stopsM[9] !== plan.stopsM[3])
  assert.doesNotThrow(() => createMetroSim(plan.stopsM, rules, startOf(plan.stopsM)))
  // 从这一站开到这一站，就是绕一圈到第二次
  assert.deepEqual(planTrip(route, twice, twice).stopsM, stops.slice(3, 10).map(({ m }) => m))
  // 越站车也一样
  assert.deepEqual(planTrip(route, undefined, undefined, [twice, stops[0]?.station ?? '', stops[26]?.station ?? '']).stopsM, [0, 3, 9, 26].map((i) => stops[i]?.m))
})

test('里程不递增的照旧报错，不会因为按第几站取就放过去', () => {
  const cases: readonly [string, (stops: Stop[]) => void][] = [
    ['两站里程写反', (stops) => { const [a, b] = [stops[5], stops[6]]; if (a && b) [a.m, b.m] = [b.m, a.m] }],
    ['两站里程相同', (stops) => { const [a, b] = [stops[5], stops[6]]; if (a && b) b.m = a.m }],
    ['第二次停写成第一次的里程', (stops) => { again(stops); const [a, b] = [stops[3], stops[9]]; if (a && b) b.m = a.m }],
  ]
  for (const [name, edit] of cases) {
    const { stopsM } = planTrip(routeWith(edit))
    assert.throws(() => createMetroSim(stopsM, rules, startOf(stopsM)), /站的里程要递增/, name)
  }
  assert.throws(() => planTrip(routeWith(() => {}), '没有这一站'), /不停 没有这一站/)
})
