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
// 下面的数是照样开一遍记下来的，每一步的提示、台面、限速预告和车停在哪里都压在里面。最早记于 8a82ada4b。
// 2026-12-27 换过一次，监督者同意。8447 个取样处有 163 处的话不同，都是有意改的，台面一处没变：
// 160 处，19 条线都有，离站 7 到 37 米：“刹得正好，稳住”改成“再拉一点，拉到约 −N%，停前再松”。
// 3 处，1 条线，37 到 40 km/h：都是叫刹，低限速处叫得早了，要拉的多少跟着变。
const BEFORE: Readonly<Record<string, string>> = {
  1: 'b8d717188f405b23', 2: '376748143b9b3cc6', 3: 'd12ad857ed7f140d', 4: '51b5d4a97582b44f', 5: 'e5fa628c23fcc606', 6: '75c04328dc40fd18', 7: 'd28684f4d7ebbb9a', 8: 'ff5eb06c4ed1db73', 9: '31514dd5912570eb', 10: 'f5fcea22a69cbc7f', 11: '15c8fdd98fa2de4e', 12: 'a6414c27eb497f9b', 13: '29cfcfb4648bcc60', 14: 'd58b782f75ffe3ee', 15: '1b80386db3edc05d', 16: '774df11bfbaf1406', 17: 'eeb7638a886bb96a', 18: '1b7df42a7e558fb1', pujiang: '500714260d06604b',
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
