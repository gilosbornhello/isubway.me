import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import type { TrackRoom } from './street-clear.ts'
import type { Fixture } from './street-furnish.ts'
import type { Body } from './street-models.ts'
import { milesOf, spotOn, type Way } from './street-net.ts'

// 有轨电车的平交道口：人和车停在两边等，谁也不过去。道口现场怎么管没有查到，全部推定。

/** 车头、人离道口铺面多远；一边最多等几辆；路不到这么宽的小巷一边只等一辆 */
const WAIT = { carM: 2.6, manM: 1.2, gapM: 6.4, most: 3, alleyM: 2.6 } as const
/** 有道口的几条路上，两边各停着的车和站着的人。isFree 问这里有没有别的路口和轨道 */
export function gateQueues(ways: readonly Way[], { isGate, isOnRail }: Pick<TrackRoom, 'isGate' | 'isOnRail'>, isFree: (at: Flat) => boolean): { readonly cars: readonly Fixture[]; readonly people: readonly Body[] } {
  const cars: Fixture[] = [], people: Body[] = []
  if (!isGate || !isOnRail) return { cars, people }
  for (const way of ways) {
    const line = { points: way.points, at: milesOf(way.points) }, longM = line.at.at(-1) ?? 0, inside: number[] = []
    let isOver = false
    for (let m = 0; m <= longM; m += 1) { const p = spotOn(line, m); if (isGate(p)) inside.push(m); isOver ||= isOnRail(p) }
    const first = inside[0], last = inside.at(-1)
    if (!isOver || first === undefined || last === undefined) continue
    const seed = way.id % 1e9
    for (const [k, [edgeM, back]] of ([[first, -1], [last, 1]] as const).entries()) {
      const on = (m: number) => m > 1 && m < longM - 1
      // 靠右等着，车头朝道口。right 是顺着路走时的右手，迎面来的在另一边
      const isNarrow = way.halfM < WAIT.alleyM, count = way.paint === 'path' ? 0 : isNarrow ? (chance(seed, k, 331) < 0.4 ? 1 : 0) : 1 + Math.floor(chance(seed, k, 331) * WAIT.most)
      for (let i = 0; i < count; i++) {
        const m = edgeM + back * (WAIT.carM + i * WAIT.gapM), p = spotOn(line, m, isNarrow ? 0 : -back * way.halfM / 2)
        if (!on(m + back * 2.6) || isGate(p) || !isFree(p)) break
        const pick = chance(seed, k * 8 + i, 332)
        cars.push({ kind: pick < 0.6 ? 'sedan' : pick < 0.9 ? 'suv' : 'van', x: p.x, y: 0.01, z: p.z, turnRad: p.turnRad + (back === 1 ? Math.PI : 0), tone: chance(seed, k * 8 + i, 333) })
      }
      const walkM = back === 1 ? way.walkL : way.walkR, offM = way.paint === 'path' ? 0 : -back * (way.halfM + walkM / 2)
      if (way.paint !== 'path' && walkM < 1.5) continue
      for (let i = 0; i < 1 + Math.floor(chance(seed, k, 334) * 3); i++) {
        const m = edgeM + back * (WAIT.manM + 0.7 * chance(seed, k * 8 + i, 335)), p = spotOn(line, m, offM + (i - 1) * 0.65)
        if (on(m) && !isGate(p) && isFree(p)) people.push({ x: p.x, y: way.paint === 'path' ? 0.02 : 0.15, z: p.z, turnRad: p.turnRad + (back === 1 ? Math.PI : 0) + 0.5 * (chance(seed, k * 8 + i, 336) - 0.5), tone: chance(seed, k * 8 + i, 337), stepRad: 0, stride: 0, shown: 1 })
      }
    }
  }
  return { cars, people }
}
