import type { Flat, Point } from './city-geometry.ts'
import type { MetroRoom } from './main-rail-metro.ts'
import { PART, type Quad, type Vertex } from './main-rail.ts'
import { createLineMap } from './street-deck.ts'

// 停车场里停着的列车。哪一股停着车没有资料，挑几股放上，只求场子不空；中性灰，不照哪一型车画，也不动。位置、节数、尺寸都是示意。

/** 一节多长、两节之间空多少、几节、车顶高、半宽、车底高。按常见的地铁大车取整，示意 */
const CAR_M = 22, GAP_M = 0.8, CARS = 6, TOP_M = 3.8, HALF_M = 1.5, FLOOR_M = 0.35
const LONG_M = CARS * (CAR_M + GAP_M), /** 离股道两头留多远 */ END_M = 12, STEP_M = 11
/** 旁边股道的中线比这近就会擦着，路口两边也空出来 */
const CLEAR_M = 3.6, ROAD_M = 12
/** 能停的股道里每这么多股停一列 */
const EVERY = 2

interface Spot extends Point { readonly m: number }
export interface Yard { readonly spots: readonly Spot[]; /** 地面的路从哪几处穿过去 */ readonly roads: readonly Flat[] }
export interface Parked { readonly at: Flat; readonly quads: readonly Quad[] }

function placeAt(spots: readonly Spot[], m: number): Spot | null {
  const i = spots.findIndex((p) => p.m >= m), b = spots[i], a = spots[i - 1] ?? b
  if (!a || !b) return null
  const t = (m - a.m) / (b.m - a.m || 1)
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, m }
}

/** 一节车：两侧、两头、车顶。at 是离轨面多高、沿车走了多远；车头车尾的里程记成负的 */
function carOf(a: Spot, b: Spot): Quad[] {
  const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / longM, uz = (b.z - a.z) / longM, part = PART.car
  const put = (p: Spot, side: number, up: number): Vertex => ({ x: p.x - uz * side * HALF_M, y: p.y + up, z: p.z + ux * side * HALF_M })
  const wall = (p: Spot, i: number, q: Spot, j: number, normal: Quad['normal'], from: number, to: number): Quad => ({ corners: [put(p, i, FLOOR_M), put(q, j, FLOOR_M), put(q, j, TOP_M), put(p, i, TOP_M)], normal, at: [[FLOOR_M, from], [FLOOR_M, to], [TOP_M, to], [TOP_M, from]], part })
  return [
    ...[-1, 1].map((side) => wall(a, side, b, side, [-uz * side, 0, ux * side], 0, CAR_M)),
    wall(a, -1, a, 1, [-ux, 0, -uz], -1, -1), wall(b, -1, b, 1, [ux, 0, uz], -1, -1),
    { corners: [put(a, -1, TOP_M), put(b, -1, TOP_M), put(b, 1, TOP_M), put(a, 1, TOP_M)], normal: [0, 1, 0], at: [[0, 0], [0, 0], [0, 0], [0, 0]], part },
  ]
}

/** yards 是地面上的地铁场线，others 是近旁所有股道。坡上、桥上、岔口、路口、挨着正线的地方都不停 */
export function parkedOn(yards: readonly Yard[], others: readonly (readonly Point[])[], metro: MetroRoom | undefined, levelM: number): Parked[] {
  const map = createLineMap(others)
  const isFree = (p: Spot, turnRad: number, roads: readonly Flat[]): boolean => {
    if (Math.abs(p.y - levelM) > 0.05 || roads.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < ROAD_M)) return false
    if (metro && Math.min(...metro.sides(p, turnRad + Math.PI / 2, p.y, p.y + TOP_M)) < CLEAR_M) return false
    // 贴着的就是自己这一股
    return map.beside({ x: p.x, y: p.y, z: p.z, turnRad }, CLEAR_M).every(({ sideM }) => Math.abs(sideM) < 0.2)
  }
  return yards.flatMap(({ spots, roads }): Parked[] => {
    const first = spots[0], endM = (spots.at(-1)?.m ?? 0) - END_M
    // 按股道头上的坐标挑，不按编号：编号会随读进来的格子变
    if (!first || first.m + END_M + LONG_M > endM || Math.abs(Math.round(first.x) + Math.round(first.z)) % EVERY) return []
    for (let from = first.m + END_M; from + LONG_M <= endM; from += CAR_M) {
      const line = Array.from({ length: Math.ceil(LONG_M / STEP_M) + 1 }, (_, i) => placeAt(spots, from + i * STEP_M)).filter((p) => p !== null)
      const turnAt = (i: number): number => { const a = line[Math.max(0, i - 1)] ?? first, b = line[i + 1] ?? line[i] ?? first; return Math.atan2(b.z - a.z, b.x - a.x) }
      if (!line.every((p, i) => isFree(p, turnAt(i), roads))) continue
      const quads = Array.from({ length: CARS }, (_, i) => [0, CAR_M].map((m) => placeAt(spots, from + i * (CAR_M + GAP_M) + m))).flatMap(([a, b]) => (a && b ? carOf(a, b) : []))
      return [{ at: placeAt(spots, from + LONG_M / 2) ?? first, quads }]
    }
    return []
  })
}
