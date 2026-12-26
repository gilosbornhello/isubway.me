import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createStreetPlan } from '../../src/world/city-street-plan.ts'
import { carLamp, createRuns, moversNear, VEHICLE_M, type Mover, type Tide } from '../../src/world/street-flow.ts'
import { createNet, isEntering, laneKey, waysOfStreet, waysOfTiles, type Net } from '../../src/world/street-net.ts'
import { SAMPLE, SIGNALS } from './street-net.shared.ts'

// 路口的去向、相位和车流：一条出口车道只接一条进口车道；车不叠、不闯红灯、不跳；同一时刻总是同一批。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), kind = createStreetScenes(network).kinds.find(({ id }) => id === 'avenue') ?? assert.fail()
const real = createNet(waysOfTiles([SAMPLE], () => kind), { signals: SIGNALS })
const work = createStreetPlan({ network, city: read<ShanghaiCity>('city'), corridor: read<ShanghaiCorridor>('corridor') })
let plan
for (;;) { const step = work.next(); if (step.done) { plan = step.value; break } }
const long = plan.streets.find((s) => s.kind.id === 'avenue' && s.lengthM > 900) ?? assert.fail(), sketch = createNet(waysOfStreet(long))
const DAY: Tide = { night: 0, busy: 1 }, centre = long.points[long.points.length >> 1] ?? assert.fail()
const CASES: readonly (readonly [name: string, net: Net, at: Flat])[] = [['真实路网', real, { x: 150, z: 150 }], ['示意街道', sketch, centre]]
const WIDE_M = (m: Mover) => (m.kind === 'bus' || m.kind === 'truck' || m.kind === 'sprinkler' ? 2.4 : ['ebike', 'bike', 'trike'].includes(m.kind) ? 0.6 : 1.8)
/** 两个长方形叠了多少，负的是隔开 */
function overlap(a: Mover, b: Mover): number {
  let least = Infinity
  for (const turn of [a.turnRad, a.turnRad + Math.PI / 2, b.turnRad, b.turnRad + Math.PI / 2]) {
    const reach = (m: Mover) => VEHICLE_M[m.kind] / 2 * Math.abs(Math.cos(m.turnRad - turn)) + WIDE_M(m) / 2 * Math.abs(Math.sin(m.turnRad - turn))
    least = Math.min(least, reach(a) + reach(b) - Math.abs((b.x - a.x) * Math.cos(turn) + (b.z - a.z) * Math.sin(turn)))
  }
  return least
}

test('每条出口车道最多接一条进口车道，有信号的路口认得出来', () => {
  assert.equal([...real.nodes.values()].filter((n) => n.kind === 'cross').length, 5)
  for (const node of real.nodes.values()) {
    const to = [...node.moves.values()].map(laneKey)
    assert.equal(new Set(to).size, to.length)
  }
})

for (const [name, net, at] of CASES) {
  const runs = createRuns(net), seen = (timeS: number) => moversNear(runs, at, 700, timeS, DAY)
  test(`${name}：车不叠车`, (t) => {
    let worst = 0, most = 0, words = ''
    for (let timeS = 0; timeS < 260; timeS += 1.7) {
      const all = seen(timeS).filter((m) => m.shown > 0.6)
      most = Math.max(most, all.length)
      for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) if (Math.hypot(a.x - b.x, a.z - b.z) < 13) { const by = overlap(a, b); if (by > worst) { worst = by; words = `${timeS.toFixed(1)} s ${a.kind} ${a.id} 和 ${b.kind} ${b.id} (${a.x.toFixed(0)}, ${a.z.toFixed(0)})` } }
    }
    t.diagnostic(`最多 ${most} 辆`)
    assert.ok(most > 40, `只有 ${most} 辆`)
    assert.ok(worst < 0.12, `叠了 ${worst.toFixed(2)} m：${words}`)
  })
  test(`${name}：时间不动车不动，往前走不跳，也不倒车`, () => {
    assert.deepEqual(seen(33), seen(33))
    for (let timeS = 5; timeS < 180; timeS += 3.1) {
      const before = new Map(seen(timeS).map((m) => [m.id, m]))
      for (const m of seen(timeS + 0.1)) {
        const last = before.get(m.id)
        if (!last) { if (m.shown > 0.3) { const near = Math.min(...[...before.values()].map((b) => Math.hypot(b.x - m.x, b.z - m.z))); assert.ok(near < 2 || Math.hypot(m.x - at.x, m.z - at.z) > 690, `${m.id} 在 ${timeS} s 忽然出现，离最近的 ${near.toFixed(1)} m`) } continue }
        const movedM = (m.x - last.x) * Math.cos(m.turnRad) + (m.z - last.z) * Math.sin(m.turnRad)
        assert.ok(movedM > -0.12 && movedM < 1.9, `${m.id} 一下子走了 ${movedM.toFixed(2)} m`)
      }
    }
  })
}

test('红灯时没有车越过停止线', () => {
  const runs = createRuns(real)
  for (const node of real.nodes.values()) if (node.kind === 'cross') for (const arm of node.arms) {
    const enter = arm.enter
    if (!enter) continue
    const way = isEntering(enter), stopping = runs.filter((run) => run.toS !== null && run.toLane !== null && [...node.moves].some(([from, to]) => laneKey(to) === run.toLane && from.startsWith(`${enter.road.id}:${way}:`)))
    for (let timeS = 0; timeS < 170; timeS += 0.7) if (carLamp(node, arm.phase, timeS) === 0) for (const run of stopping) {
      const end = run.points.at(-1) ?? assert.fail()
      for (const m of moversNear([run], end, 20, timeS, DAY)) {
        const noseM = (m.x - end.x) * Math.cos(m.turnRad) + (m.z - end.z) * Math.sin(m.turnRad) + VEHICLE_M[m.kind] / 2
        assert.ok(noseM < 0.6, `${m.id} 在 ${timeS.toFixed(1)} s 越线 ${noseM.toFixed(1)} m`)
      }
    }
  }
})
