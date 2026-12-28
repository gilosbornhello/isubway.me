import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fnv1a64 } from '../../src/core/hash.ts'
import { idealRunS } from '../../src/core/metro-score.ts'
import { fleetOf, serviceOf } from '../../src/line/metro-fleet.ts'
import { rides } from '../../src/line/metro-rides.ts'
import { deskOf, guideOf } from '../../src/ui/metro-guide.ts'
import { dropFirst } from '../../src/app/metro-limits-run.ts'
import { pilotOf, tripOf } from './metro-limits.shared.ts'

// 磁浮的刹车提示、辅助进站按它自己的制动另算。19 条地铁和轻轨一位都不许跟着变：
// 下面的数是改之前（8a82ada4b）照样开一遍记下来的，每一步的提示、台面、限速预告和车停在哪里都压在里面。
const BEFORE: Readonly<Record<string, string>> = {
  1: '67d584c32c994b03', 2: '1c9c9f4c00d3c59a', 3: '436c8e09d4e92de0', 4: '19bd51e803d3eb95', 5: 'b8c4f826bd720ea3', 6: '041192b775411419', 7: '8230a77acbe50b63', 8: 'dd3286d9550f2d0c', 9: '113a13f09cb5c9b6', 10: 'f069c8696719218f', 11: '3d12bab890d0fc9e', 12: '953a7b04df000e49', 13: 'a213092ba04744a6', 14: '955e87e261445c5d', 15: 'e601887b71832e21', 16: '9dbf7838044dc972', 17: 'b48f2a07fa9feb60', 18: '0e6422b069fe2cb9', pujiang: 'd789f02ad9e54c11',
}

/** 辅助开着、关着各开一遍，把看得见的和仿真的状态压成一个数 */
function printOf(id: string): string {
  const ride = rides().find((own) => own.id === id)
  assert.ok(ride)
  const { route, from, to, service } = ride, only = service ? serviceOf(route, service)?.stops : undefined, seen: string[] = [fleetOf(route).id, fleetOf(route).id]
  for (const assist of [false, true]) {
    const { sim, watch, rules, plan, limits, step } = tripOf(route, { from, to, ...(only && { only }) }), drive = pilotOf(rules, assist)
    plan.stopsM.slice(1).forEach((toM, i) => seen.push(String(idealRunS(plan.stopsM[i] ?? 0, toM, { limits, lengthM: fleetOf(route).lengthM }, rules))))
    let now = sim.snapshot(), sight = watch.sight(now)
    for (let i = 0; i < 100_000 && !now.finished; i++) {
      if (i % 10 === 0) sight = watch.sight(now)
      const command = drive(now, sight), handle = command.handle ?? 0
      if (i % 50 === 0) seen.push(guideOf(now, handle, '站', null, rules).join(), JSON.stringify([deskOf(now, handle, assist, rules).next, dropFirst(now, sight, rules), watch.mostKmh(now), sight.needMs2, sight.shouldBrake, now.needMs2, now.shouldBrake]), sim.hash())
      step(command)
      now = sim.snapshot()
    }
    assert.ok(now.finished)
    seen.push(sim.hash())
  }
  return fnv1a64(new TextEncoder().encode(seen.join('\n')))
}

test('19 条线的提示、辅助进站、限速预告和参考时分，和磁浮另算之前逐位相同', () => {
  const now = Object.fromEntries(rides().map(({ id }) => [id, printOf(id)]))
  assert.equal(Object.keys(now).length, 19)
  assert.deepEqual(now, BEFORE)
})
