import type { Mesh } from 'three'
import type { RealRoad, StreetTile, StreetTiles } from '../line/street-tiles.ts'
import { realBody, type Body } from './building-body.ts'
import { isWithin } from './building-shape.ts'
import type { Flat, Point } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import { createMainRail } from './main-rail-draw.ts'
import { finer, planMainRail, REACH, type MainRailData, type MainRailPlan, type MainTrack } from './main-rail.ts'
import { createLineMap } from './street-deck.ts'

// 把街道格子里的国铁数据接到画法上：哪座桥底下有路、哪一处头顶是地铁，都在这里查。

const WALKED: ReadonlySet<RealRoad['class']> = new Set(['footway', 'pedestrian', 'cycleway'])
/** 两条折线在平面上相交在哪几处 */
const crossings = (a: readonly Flat[], b: readonly Flat[]): Flat[] => a.flatMap((q, i) => {
  const p = a[i - 1]
  return p ? b.flatMap((s, j): Flat[] => {
    const r = b[j - 1] ?? s, ux = q.x - p.x, uz = q.z - p.z, vx = s.x - r.x, vz = s.z - r.z, turn = ux * vz - uz * vx, t = ((r.x - p.x) * vz - (r.z - p.z) * vx) / turn, k = ((r.x - p.x) * uz - (r.z - p.z) * ux) / turn
    return t >= 0 && t < 1 && k >= 0 && k < 1 ? [{ x: p.x + ux * t, z: p.z + uz * t }] : []
  }) : []
})

/** 桥面连栏板半宽约 4.7 m，再加一点余量，这么近才算在头顶 */
const UNDER_M = 7
/** 地铁高架在哪里、多高。runs 是一段段露天轨道，y 是轨面 */
export function metroCover(runs: readonly (readonly Point[])[]): (at: Flat) => number {
  const map = createLineMap(runs)
  return (at) => {
    let low = Infinity
    // 和国铁同在地面的不算头顶
    for (const { a, b } of map.around(at, UNDER_M, 4, 99)) {
      const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t
      if (y > 4 && Math.hypot(a.x + dx * t - at.x, a.z + dz * t - at.z) < UNDER_M) low = Math.min(low, y)
    }
    return low
  }
}

/** 抬高的小桥两头引道有多长 */
const RAMP_M = 300
/** isShown：这栋楼画不画。给地标让掉的不画，它的棚子就不算 */
export function railDataOf(tiles: readonly StreetTile[], coverAt: (at: Flat) => number, isShown: (body: Body) => boolean): MainRailData {
  const rails = tiles.flatMap(({ rail }) => (rail ? [rail] : [])), roads = tiles.flatMap((tile) => tile.roads).filter((road) => !road.bridge && !road.tunnel && !WALKED.has(road.class)), platforms = rails.flatMap((one) => one.platforms)
  const tracks = rails.flatMap((one) => one.tracks), low = tracks.filter(({ tunnel }) => !tunnel).flatMap(({ points }) => finer(points, 8)).filter((p) => coverAt(p) < 14)
  const roofs = tiles.flatMap((tile) => tile.buildings).filter((own) => {
    const body = platforms.some(({ points }) => own.ring.some((p) => points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 300))) && realBody(own)
    return body && isShown(body)
  })
  return {
    tracks, points: rails.flatMap(({ points }) => points), platforms, coverAt,
    isRoofed: (at) => roofs.some(({ ring }) => isWithin(ring, at)),
    // 引道够得着的地方有地铁桥压着，就抬不起来：国铁从桥下过，净空不能丢
    roadsOn: ({ points, bridge }: MainTrack) => (bridge && low.some((p) => points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < RAMP_M)) ? [] : roads.flatMap((road) => crossings(points, road.points))),
  }
}

/** 这么近才算看得见，资料条上说一句 */
const SEEN_M = 200
export interface NearRail {
  readonly mesh: Mesh
  update(focus: Flat): void
  /** 近旁的国铁股道有没有地图没写接触网的。近旁没有股道是 null */
  noteAt(focus: Flat): 'written' | 'unwritten' | null
  dispose(): void
}
export function createNearRail({ tiles, uniforms, coverAt, isShown }: { readonly tiles: StreetTiles; readonly uniforms: CityUniforms; readonly coverAt: (at: Flat) => number; readonly isShown: (body: Body) => boolean }): NearRail {
  const layer = createMainRail(uniforms)
  let here: readonly StreetTile[] = [], plan: MainRailPlan | null = null
  return {
    mesh: layer.mesh,
    update(focus) {
      const now = tiles.near(focus.x, focus.z, REACH.bed).filter(({ rail }) => rail)
      if (!plan || now.length !== here.length || now.some((tile) => !here.includes(tile))) {
        here = now
        plan = planMainRail(railDataOf(now, coverAt, isShown))
      }
      layer.show(plan, focus)
    },
    noteAt(focus) {
      const close = plan?.runs.filter(({ spots }) => spots.some((p) => Math.hypot(p.x - focus.x, p.z - focus.z) < SEEN_M)) ?? []
      return close.length === 0 ? null : close.some(({ track }) => track.power === 'unknown') ? 'unwritten' : 'written'
    },
    dispose: () => layer.dispose(),
  }
}
