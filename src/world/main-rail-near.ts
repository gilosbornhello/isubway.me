import type { Mesh } from 'three'
import type { RealRoad, StreetTile, StreetTiles } from '../line/street-tiles.ts'
import { realBody, type Body } from './building-body.ts'
import { isWithin } from './building-shape.ts'
import { LEAP_M } from './catch-up.ts'
import type { Flat, Point } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import { createMainRail } from './main-rail-draw.ts'
import { finer, planSteps, REACH, type MainRailData, type MainRailPlan, type MainTrack } from './main-rail.ts'
import type { MetroRoom } from './main-rail-metro.ts'
import { createPace, type Pace } from './pace.ts'
import { mainRailGauge } from './power-supply.ts'
import { createLineMap } from './street-deck.ts'

// 把街道格子里的国铁数据接到画法上：哪座桥底下有路、哪一处头顶是地铁，都在这里查。

const WALKED: ReadonlySet<RealRoad['class']> = new Set(['footway', 'pedestrian', 'cycleway'])
/** 一串点占的方框，东西南北 */
type Box = readonly [west: number, east: number, north: number, south: number]
function boxOf(points: readonly Flat[]): Box {
  let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
  for (const { x, z } of points) { west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z) }
  return [west, east, north, south]
}
const NEAR_M = 0.1
/** 两个方框隔开了，里面的线就不会相交 */
const isApart = (a: Box, b: Box): boolean => a[0] > b[1] + NEAR_M || a[1] < b[0] - NEAR_M || a[2] > b[3] + NEAR_M || a[3] < b[2] - NEAR_M
/** 两条折线在平面上相交在哪几处。by 是 b 的方框：路有几千条，多半隔得远，先比方框 */
const crossings = (a: readonly Flat[], b: readonly Flat[], by: Box): Flat[] => a.flatMap((q, i) => {
  const p = a[i - 1]
  return p && !isApart(boxOf([p, q]), by) ? b.flatMap((s, j): Flat[] => {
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

/** 国铁路堤最宽约 14 m，再加让开的一截 */
const FOOT_REACH_M = 18
/** 旁边和国铁同在地面的地铁股道离多远，左右各一个 */
export function metroBeside(runs: readonly (readonly Point[])[]): (at: Flat, heading: number) => readonly [number, number] {
  const map = createLineMap(runs)
  return (at, heading) => {
    const sin = Math.sin(heading), cos = Math.cos(heading), out: [number, number] = [Infinity, Infinity]
    for (const { a, b } of map.around(at, FOOT_REACH_M, -99, 4)) {
      const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))), x = a.x + dx * t - at.x, z = a.z + dz * t - at.z, across = x * cos + z * sin
      if (Math.abs(x * sin - z * cos) > 6 || a.y + (b.y - a.y) * t > 4) continue
      const side = across < 0 ? 0 : 1
      out[side] = Math.min(out[side], Math.abs(across))
    }
    return out
  }
}

/** 抬高的小桥两头引道有多长 */
const RAMP_M = 300
/** isShown：这栋楼画不画。给地标让掉的不画，它的棚子就不算 */
export function railDataOf(...from: Parameters<typeof dataSteps>): MainRailData {
  const steps = dataSteps(...from)
  for (;;) { const step = steps.next(); if (step.done) return step.value }
}
/** 分成小步，理由同 planSteps */
function* dataSteps(tiles: readonly StreetTile[], coverAt: (at: Flat) => number, isShown: (body: Body) => boolean, besideAt?: MainRailData['besideAt'], metro?: MetroRoom): Generator<void, MainRailData> {
  const rails = tiles.flatMap(({ rail }) => (rail ? [rail] : [])), roads = tiles.flatMap((tile) => tile.roads).filter((road) => !road.bridge && !road.tunnel && !WALKED.has(road.class)), platforms = rails.flatMap((one) => one.platforms)
  const tracks = rails.flatMap((one) => one.tracks).map((track): MainTrack => { const gaugeM = mainRailGauge(track.name); return gaugeM === null || gaugeM === 1.435 ? track : { ...track, gaugeM } })
  yield
  const low: Flat[] = [], roofs: StreetTile['buildings'][number][] = []
  for (const { tunnel, points } of tracks) if (!tunnel) { low.push(...finer(points, 8).filter((p) => coverAt(p) < 14)); yield }
  for (const own of tiles.flatMap((tile) => tile.buildings)) {
    const body = platforms.some(({ points }) => own.ring.some((p) => points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 300))) && realBody(own)
    if (body && isShown(body)) roofs.push(own)
    yield
  }
  const boxes = roads.map(({ points }) => boxOf(points))
  return {
    tracks, points: rails.flatMap(({ points }) => points), platforms, coverAt, ...(besideAt && { besideAt }), ...(metro && { metro }),
    isRoofed: (at) => roofs.some(({ ring }) => isWithin(ring, at)),
    // 引道够得着的地方有地铁桥压着，就抬不起来：国铁从桥下过，净空不能丢
    roadsOn: ({ points, bridge }: MainTrack) => {
      if (bridge && low.some((p) => points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < RAMP_M))) return []
      const own = boxOf(points)
      return roads.flatMap((road, i) => { const by = boxes[i]; return by && !isApart(own, by) ? crossings(points, road.points, by) : [] })
    },
  }
}

/** 这么近才算看得见，资料条上说一句 */
const SEEN_M = 200
/** 开着车换一批格子，每帧算这么久，最迟多久算好。见 pace.ts */
const WORK_MS = 1.5, DUE_MS = 1000
export interface NearRail {
  readonly mesh: Mesh
  /** isHurried：等待页挡着，或者跳过来以后附近还没到齐，到一格就一口气算完；开着车就每帧算一点，备好之前旧的先留着 */
  update(focus: Flat, isHurried: boolean, pace?: Pace): void
  /** 近旁的国铁股道有没有地图没写接触网的。近旁没有股道是 null */
  noteAt(focus: Flat): 'written' | 'unwritten' | null
  dispose(): void
}
export function createNearRail({ tiles, uniforms, coverAt, besideAt, metro, isShown }: { readonly tiles: StreetTiles; readonly uniforms: CityUniforms; readonly coverAt: (at: Flat) => number; readonly besideAt: MainRailData['besideAt']; readonly metro: MetroRoom; readonly isShown: (body: Body) => boolean }): NearRail {
  const layer = createMainRail(uniforms), own = createPace()
  /** drawn 是正画着的那几格，here 是正在算的 */
  let drawn: readonly StreetTile[] = [], here: readonly StreetTile[] = [], plan: MainRailPlan | null = null, work: Generator<void, MainRailPlan> | null = null, last: Flat | null = null, sinceMs = 0
  const isSame = (a: readonly StreetTile[], b: readonly StreetTile[]): boolean => a.length === b.length && a.every((tile) => b.includes(tile))
  const isOn = ({ box: [west, north, east, south] }: StreetTile, { x, z }: Flat): boolean => x > west - SEEN_M && x < east + SEEN_M && z > north - SEEN_M && z < south + SEEN_M
  return {
    mesh: layer.mesh,
    update(focus, isHurried, pace = own) {
      const now = tiles.near(focus.x, focus.z, REACH.bed).filter(({ rail }) => rail)
      // 停了一段没画、一格都接不上、脚下这一格还没画出来，旧的留着也没用
      const isNow = isHurried || !plan || !last || Math.hypot(last.x - focus.x, last.z - focus.z) > LEAP_M || !now.some((tile) => drawn.includes(tile)) || now.some((tile) => isOn(tile, focus) && !drawn.includes(tile))
      last = { x: focus.x, z: focus.z }
      // 分步算到一半又到一格：手上这批先算完换上，再算下一批，不从头来
      if (!isSame(now, work ? here : drawn) && (isNow || !work) || !plan && !work) {
        here = now
        sinceMs = performance.now()
        work = (function* () { return yield* planSteps(yield* dataSteps(now, coverAt, isShown, besideAt, metro)) })()
      }
      const fromMs = performance.now(), mostMs = isNow || !work ? Infinity : pace.give(WORK_MS, DUE_MS, sinceMs)
      while (work && performance.now() - fromMs < mostMs) { const step = work.next(); if (step.done) { plan = step.value; drawn = here; work = null } }
      pace.took(fromMs)
      if (plan) layer.show(plan, focus, isNow, pace)
    },
    noteAt(focus) {
      const close = plan?.runs.filter(({ track, spots }) => track.owner !== 'metro' && spots.some((p) => Math.hypot(p.x - focus.x, p.z - focus.z) < SEEN_M)) ?? []
      return close.length === 0 ? null : close.some(({ track }) => track.power === 'unknown') ? 'unwritten' : 'written'
    },
    dispose: () => layer.dispose(),
  }
}
