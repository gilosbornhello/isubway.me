import type { RealSpot, StreetTile } from '../line/street-tiles.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import type { VehicleKind } from './street-flow.ts'
import type { Fixture } from './street-furnish.ts'
import { isInside, milesOf, nearestOn, spotOn, type Road, type Way } from './street-net.ts'

// 路外停着的车：资料里标了停车场的地方一排排停，小区里的支路靠一边停，大门口有门卫亭和道闸。
// 停车场的范围和大门的位置照资料，怎么排、停了几成是推定。

const STALL = { wideM: 2.5, deepM: 5.2, aisleM: 6, inM: 1.2 } as const
/** 编号和道路、出入口的铺装错开 */
const LOT_ID = 7e14
/** 车辆段、国铁站场：最上面一块地是铁路用地的地方，不停汽车。自己标了停车场的除外 */
export function yardsOf(tiles: readonly StreetTile[]): (at: Flat) => boolean {
  const own = tiles.filter(({ areas }) => areas.some(({ kind }) => kind === 'railway'))
  return (at) => own.some(({ areas }) => areas.filter(({ ring }) => isInside(ring, at)).at(-1)?.kind === 'railway')
}
const carAt = (at: Flat, turnRad: number, seed: number, i: number): Fixture => { const pick = chance(seed, i, 300), kind: VehicleKind = pick < 0.56 ? 'sedan' : pick < 0.88 ? 'suv' : 'van'; return { kind, x: at.x, y: 0.01, z: at.z, turnRad, tone: chance(seed, i, 301) } }

export interface Lots { /** 一排排车位的地面 */ readonly ways: readonly Way[]; readonly cars: readonly Fixture[] }
/** isFree：这里没有路、水和房子。base 只借来补齐路的其他几项 */
export function lotsOf(tiles: readonly StreetTile[], isKept: (at: Flat) => boolean, isFree: (at: Flat, spareM: number) => boolean, kindAt: (at: Flat) => Way['kind']): Lots {
  const ways: Way[] = [], cars: Fixture[] = [], seen = new Set<number>()
  for (const { id, kind, ring } of tiles.flatMap(({ areas }) => areas)) {
    if (kind !== 'parking' || seen.has(id) || ring.length < 3) continue
    seen.add(id)
    const middle = { x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length, z: ring.reduce((sum, p) => sum + p.z, 0) / ring.length }
    if (!isKept(middle)) continue
    // 顺着最长的一条边排
    let longM = 0, turnRad = 0
    ring.forEach((b, i) => { const a = ring.at(i - 1) ?? b, m = Math.hypot(b.x - a.x, b.z - a.z); if (m > longM) { longM = m; turnRad = Math.atan2(b.z - a.z, b.x - a.x) } })
    const c = Math.cos(turnRad), s = Math.sin(turnRad), at = (u: number, v: number): Flat => ({ x: middle.x + u * c - v * s, z: middle.z + u * s + v * c }), us = ring.map((p) => (p.x - middle.x) * c + (p.z - middle.z) * s), vs = ring.map((p) => (p.z - middle.z) * c - (p.x - middle.x) * s)
    const [west, east, north, south] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)], seed = id % 1e9, fits = (u: number, v: number): boolean => [-1, 1].every((a) => [-1, 1].every((b) => isInside(ring, at(u + a * STALL.wideM / 2, v + b * STALL.deepM / 2)))) && isFree(at(u, v), 2.4)
    // 两排车尾对尾，中间留走道
    for (let v = north + STALL.inM + STALL.deepM / 2, row = 0; v < south - STALL.deepM / 2; row++, v += row % 2 === 1 ? STALL.deepM + STALL.aisleM : STALL.deepM) {
      let from: number | null = null
      const close = (to: number): void => { if (from !== null && to - from > STALL.wideM * 1.5) ways.push({ id: LOT_ID + seed * 64 + row, points: [at(from, v), at(to, v)], rank: 0, paint: 'lot', fwd: 0, back: 0, halfM: STALL.deepM / 2, laneM: STALL.wideM, bikeM: 0, parkM: 0, medianM: 0, walkL: 0, walkR: 0, gapL: 0, kind: kindAt(middle), salt: seed, name: null, ends: [-1, -1] }); from = null }
      for (let k = 0, u = west + STALL.inM; u < east; k++, u += STALL.wideM) {
        if (!fits(u + STALL.wideM / 2, v)) { close(u); continue }
        from ??= u
        if (chance(seed + row * 97, k, 302) < 0.66) cars.push(carAt(at(u + STALL.wideM / 2, v), turnRad + (row % 2 === 1 ? 1 : -1) * Math.PI / 2, seed + row * 97, k))
      }
      close(east)
    }
  }
  return { ways, cars }
}

const SIDE = { everyM: 6, share: 0.42, leastM: 40 } as const
/** 小区支路边上停的车：只停一边，路口和拐弯处空着 */
export function sideParked(roads: readonly Road[], isFree: (at: Flat, spareM: number) => boolean): Fixture[] {
  return roads.filter((road) => road.paint === 'alley' && road.lengthM > SIDE.leastM && ['estate', 'lane', 'town', 'campus', 'centre', 'avenue'].includes(road.kind.id)).flatMap((road) => {
    const seed = road.id % 1e9, side = chance(seed, 1, 303) < 0.5 ? 1 : -1, out: Fixture[] = []
    for (let i = 0, m = 9; m < road.lengthM - 9; i++, m += SIDE.everyM) {
      if (chance(seed, i, 304) > SIDE.share) continue
      const p = spotOn(road, m, side * (road.halfM - 0.75)), ahead = spotOn(road, m + 3), behind = spotOn(road, m - 3)
      if (Math.cos(ahead.turnRad - behind.turnRad) > 0.97 && isFree(p, 4)) out.push(carAt(p, p.turnRad + (side === 1 ? 0 : Math.PI), seed, i))
    }
    return out
  })
}

/** 大门：门卫亭和一根道闸，横在进门的小路上 */
export function gatesOf(spots: readonly RealSpot[], ways: readonly Way[], isFree: (at: Flat, spareM: number) => boolean): Fixture[] {
  const alleys = ways.filter(({ paint }) => paint === 'alley').map(({ points, halfM }) => ({ points, halfM, at: milesOf(points) }))
  return spots.flatMap((spot): Fixture[] => {
    if (spot.kind !== 'gate') return []
    let best = 9, own: (typeof alleys)[number] | null = null
    for (const line of alleys) { const p = spotOn(line, nearestOn(line, spot.at)), awayM = Math.hypot(p.x - spot.at.x, p.z - spot.at.z); if (awayM < best) { best = awayM; own = line } }
    if (!own) return []
    const m = nearestOn(own, spot.at), booth = spotOn(own, m, -own.halfM - 1.3), arm = spotOn(own, m, -own.halfM + 0.1)
    return isFree(booth, 1) ? [{ kind: 'gateHouse', x: booth.x, y: 0, z: booth.z, turnRad: booth.turnRad, tone: 0.5 }, { kind: 'boom', x: arm.x, y: 0, z: arm.z, turnRad: arm.turnRad, tone: 0.5, size: [1, 1, own.halfM * 2 - 0.3] }] : []
  })
}
