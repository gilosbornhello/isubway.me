// 地面上哪里能立高架的柱子：不挡车走的线，不压停着的车、斑马线、路口中间和国铁。路网和画面用的是同一套算法。
import type { StreetTile } from '../src/line/street-tiles.ts'
import type { Flat, Point } from '../src/world/city-geometry.ts'
import { METRO_HALF_M, metroRoom } from '../src/world/main-rail-metro.ts'
import { createRuns } from '../src/world/street-flow.ts'
import { footprints } from '../src/world/street-furnish.ts'
import { createNet, laneOffM, lanesOf, nearestOn, spotOn, waysOfTiles, ZEBRA_M, type Road, type Way } from '../src/world/street-net.ts'
import { cornersOf } from '../src/world/street-paint.ts'
import { turned, turnedTile } from '../src/world/street-side.ts'

/** 公交车半宽再留一点；柱边离路缘；停着的车从路缘往里占多宽；国铁股道中线两边的限界；离路口中心这么远以内算路口中间 */
export const BUS_M = 1.3, KERB_M = 0.26, PARKED_M = 2.1, RAIL_M = 2.44, MIDDLE_M = 9
const CELL_M = 40, REACH_M = 160
type Seg = { readonly a: Flat; readonly b: Flat; readonly halfM: number }
export type Harm = 'lane' | 'parked' | 'zebra' | 'cross' | 'rail' | 'metro' | 'kerb' | 'alley'
export interface Floor {
  /** 半宽 halfM 的柱子立在这里碍着什么，null 是都不碍。topM 是柱顶高，给了就连从桥底下过的地铁也算 */ harmAt(at: Flat, halfM: number, topM?: number): Harm | null
  /** lowM 到 highM 之间有一道横梁经过这里，碰不碰底下那条地铁的车 */ isTracked(at: Flat, lowM: number, highM: number): boolean
  isBuilt(at: Flat): boolean
  /** 在大路口的边角上：离中心 MIDDLE_M 以外，没有车经过 */ isCorner(at: Flat, halfM: number): boolean
  /** 顺着 turnRad、从桥中线底下过的那条街 */ streetAt(at: Flat, turnRad: number): Road | null
  readonly roads: readonly Road[]
}
const away = ({ x, z }: Flat, { a, b }: Seg): number => { const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0; return Math.hypot(x - a.x - dx * t, z - a.z - dz * t) }
const isIn = (ring: readonly Flat[], { x, z }: Flat): boolean => { let own = false; ring.forEach((a, i) => { const b = ring.at(i - 1) ?? a; if (a.z > z !== b.z > z && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) own = !own }); return own }
/** 按格子存，找附近的 */
function grid<T>() {
  const cells = new Map<number, T[]>(), key = (i: number, j: number) => i * 1_000_003 + j, cell = (v: number) => Math.floor(v / CELL_M)
  return {
    put(points: readonly Flat[], moreM: number, own: T): void {
      const xs = points.map(({ x }) => x), zs = points.map(({ z }) => z)
      for (let i = cell(Math.min(...xs) - moreM); i <= cell(Math.max(...xs) + moreM); i++) for (let j = cell(Math.min(...zs) - moreM); j <= cell(Math.max(...zs) + moreM); j++) { const k = key(i, j), list = cells.get(k); if (list) list.push(own); else cells.set(k, [own]) }
    },
    near: ({ x, z }: Flat): readonly T[] => cells.get(key(cell(x), cell(z))) ?? [],
  }
}

/** 停着的一辆占多大一块：离路缘 0.1 米到 PARKED_M。每格都算停满 */
export function createFloor(tiles: readonly StreetTile[], bents: readonly Flat[], kind: Way['kind'], metro: readonly (readonly Point[])[] = []): Floor {
  // 全城的路太多，只接桥底下和附近的
  const close = new Set(bents.flatMap(({ x, z }) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${Math.floor(x / REACH_M) + i},${Math.floor(z / REACH_M) + j}`))))
  const isClose = ({ points }: { readonly points: readonly Flat[] }): boolean => points.some((b, i) => { const a = points[i - 1] ?? b, n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / REACH_M) || 1; return Array.from({ length: n + 1 }, (_, k) => close.has(`${Math.floor((a.x + (b.x - a.x) * k / n) / REACH_M)},${Math.floor((a.z + (b.z - a.z) * k / n) / REACH_M)}`)).includes(true) })
  const own = tiles.map((tile) => turnedTile({ ...tile, roads: tile.roads.filter(isClose) }))
  // 桥上的路不占地面；路网接法照旧，所以接好再剔
  const lifted = new Set(tiles.flatMap(({ roads }) => roads.filter(({ bridge }) => bridge).map(({ id }) => id)))
  const net = createNet(waysOfTiles(own, () => kind), { signals: new Set(tiles.flatMap(({ junctions }) => junctions.filter(({ signals }) => signals).map(({ id }) => id))) })
  const roads = net.roads.filter(({ id }) => !lifted.has(id)), streets = roads.filter(({ paint }) => paint === 'street')
  const surfaces = grid<{ readonly seg: Seg; readonly road: Road; readonly fromM: number }>(), paths = grid<Seg>(), rails = grid<Seg>(), boxes = grid<{ readonly ring: readonly Flat[]; readonly at: Flat }>()
  for (const road of roads) if (road.paint === 'street' || road.paint === 'alley') road.points.forEach((b, i) => { const a = road.points[i - 1]; if (a) surfaces.put([a, b], road.halfM + 3, { seg: { a, b, halfM: road.halfM }, road, fromM: road.at[i - 1] ?? 0 }) })
  for (const { points, road } of createRuns(net)) if (!lifted.has(road.id)) points.forEach((b, i) => { const a = points[i - 1]; if (a) paths.put([a, b], 4, { a, b, halfM: 0 }) })
  for (const { at, legs, kind: how } of net.nodes.values()) if (how !== 'mid' && legs.length > 2 && !legs.some(({ road }) => lifted.has(road.id))) { const ring = cornersOf(legs).flatMap(({ inner }) => inner); if (ring.length > 2) boxes.put(ring, 2, { ring, at }) }
  for (const { points, bridge, tunnel } of tiles.flatMap(({ rail }) => rail?.tracks ?? [])) if (!bridge && !tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) rails.put([a, b], 4, { a, b, halfM: RAIL_M }) })
  const below = metroRoom(metro)
  const built = footprints(tiles)
  /** 压着路口的，离路口中心多远 */
  const boxOf = (at: Flat, halfM: number): number | null => { let best: number | null = null; for (const { ring, at: c } of boxes.near(at)) if (isIn(ring, at) || ring.some((b, i) => away(at, { a: ring.at(i - 1) ?? b, b, halfM: 0 }) < halfM)) best = Math.min(best ?? Infinity, Math.hypot(at.x - c.x, at.z - c.z)); return best }
  return {
    roads, isTracked: (at, lowM, highM) => below.hits(at, METRO_HALF_M, lowM, highM), isBuilt: built, isCorner: (real, halfM) => boxOf(turned(real), halfM) !== null,
    harmAt(real, halfM, topM = 0) {
      if (topM > 0 && below.hits(real, RAIL_M + halfM, 0, topM)) return 'metro'
      if (rails.near(real).some((seg) => away(real, seg) < seg.halfM + halfM)) return 'rail'
      const at = turned(real)
      if (paths.near(at).some((seg) => away(at, seg) < BUS_M + halfM)) return 'lane'
      const box = boxOf(at, halfM)
      if (box !== null) return box < MIDDLE_M ? 'cross' : null
      let isAlley = false
      for (const { seg, road } of surfaces.near(at)) {
        const offM = away(at, seg), inM = road.halfM - offM
        if (inM <= -KERB_M - halfM + 0.02) continue
        const m = nearestOn(road, at), isMain = road.paint === 'street', [from, to] = [m - road.cut[0], road.lengthM - road.cut[1] - m]
        if (isMain && (from < -0.01 || to < -0.01)) continue // 路口那一块归上面管
        if (isMain && [[from, 0], [to, 1]].some(([d = 0, end]) => road.zebra[end === 0 ? 0 : 1] && d > ZEBRA_M[0] - halfM && d < ZEBRA_M[1] + halfM) && inM > -halfM) return 'zebra'
        if (!isMain) { isAlley = true; continue }
        if (inM < halfM) return 'kerb'
        if (road.parkM > 0 && inM < PARKED_M + halfM) return 'parked'
      }
      return isAlley ? 'alley' : null
    },
    streetAt(real, turnRad) {
      const at = turned(real), heading = at === real ? turnRad : -turnRad
      let best: Road | null = null, bestM = Infinity
      for (const { seg: { a, b, halfM }, road } of surfaces.near(at)) {
        if (road.paint !== 'street') continue
        const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, offM = away(at, { a, b, halfM })
        if (offM < bestM && offM < halfM + 1.5 && Math.abs(Math.cos(heading) * (b.x - a.x) + Math.sin(heading) * (b.z - a.z)) / longM > 0.9) { best = road; bestM = offM }
      }
      return best
    },
  }
}
/** 路里能站柱子的几条线离路中线多远：每条车道的外侧，靠路缘的那条除外 */
export function linesOf(road: Road): number[] {
  const out = new Set<number>()
  for (const way of [1, -1] as const) for (let lane = 0; lane < lanesOf(road, way); lane++) for (const side of [-1, 1]) { const off = laneOffM(road, way, lane) + side * road.laneM / 2; if (Math.abs(off) > 1 && road.halfM - Math.abs(off) > PARKED_M) out.add(Math.round(off * 100) / 100) }
  return [...out]
}
