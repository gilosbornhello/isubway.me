// 离露天轨道远的楼，外框坐标改用粗一倍的格子（0.5 m），省体积。楼一栋不少，路、铁路、绿地都不动。
// 连成一片的楼用同一种格子：一半粗一半细，接缝处会露缝。收粗后会新压上车行道或人行道的，那一片也照旧。
import type { DraftBuilding, DraftRoad, Step } from './street-encode.ts'
import { COARSE, STEP_M } from '../src/line/street-tiles-codec.ts'
import { areaOf, boxOf, createGrid, gapOf, isSimple, type Grid } from './street-shape.ts'

/** 相隔半米以内算连着，单位 0.25 m */
const JOINED = 2
/** 差不到这么多算刚好挨着，不算压上 */
const SAME = 0.04

const gapOfRings = (a: readonly Step[], b: readonly Step[]): number => Math.min(...a.map((p, i) => gapToRing(b, p, a[(i + 1) % a.length] ?? p)))
const gapToRing = (ring: readonly Step[], a: Step, b: Step): number => Math.min(...ring.map((p, i) => gapOf(p, ring[(i + 1) % ring.length] ?? p, a, b)))

/** 落到粗格子上，重合的角去掉。不成形了是 null */
export function coarseRing(ring: readonly Step[]): Step[] | null {
  const all = ring.map(([x, z]): Step => [Math.round(x / COARSE) * COARSE, Math.round(z / COARSE) * COARSE])
  const out = all.filter(([x, z], i) => { const last = all[(i + all.length - 1) % all.length]; return !last || last[0] !== x || last[1] !== z })
  return out.length >= 3 && Math.sign(areaOf(out)) === Math.sign(areaOf(ring)) && isSimple(out) ? out : null
}

type Road = Pick<DraftRoad, 'points' | 'widthM' | 'class' | 'tunnel' | 'bridge'>
/** 地面上的路按段存：这一段、车行道半宽、连人行道的半宽 */
function edgesOf(roads: readonly Road[], walkM: (road: Road) => number): Grid<{ readonly a: Step; readonly b: Step; readonly halves: readonly number[] }> {
  const grid = createGrid<{ readonly a: Step; readonly b: Step; readonly halves: readonly number[] }>(200)
  // 路宽写进格子时收到 0.25 m，比的时候也用收过的
  for (const road of roads) if (!road.tunnel && !road.bridge) road.points.forEach((b, i) => {
    const a = road.points[i - 1], half = Math.round(road.widthM / STEP_M) / 2, walk = walkM(road) / STEP_M, { x0, z0, x1, z1 } = boxOf(a ? [a, b] : [b]), reach = half + walk
    if (a) grid.add({ a, b, halves: walk > 0 ? [half, half + walk] : [half] }, { x0: x0 - reach, z0: z0 - reach, x1: x1 + reach, z1: z1 + reach })
  })
  return grid
}

/** 直接改 buildings。返回改了几栋 */
export function coarsen(buildings: readonly DraftBuilding[], openTracks: Grid<readonly [Step, Step]>, keep: number, roads: readonly Road[] = [], walkM: (road: Road) => number = () => 0): number {
  const edges = edgesOf(roads, walkM)
  /** 原来没碰着，收粗以后碰着了 */
  const bumps = (was: readonly Step[], now: readonly Step[]): boolean => edges.near(boxOf(now), 0).some(({ a, b, halves }) => { const after = gapToRing(now, a, b), before = after < (halves.at(-1) ?? 0) ? gapToRing(was, a, b) : 0; return halves.some((half) => after < half - SAME && before >= half - SAME) })
  const group = buildings.map((_, i) => i), near = createGrid<number>(200), kept = new Set<number>(), rings = buildings.map(({ ring }) => coarseRing(ring))
  const top = (i: number): number => { let own = i; while (group[own] !== own) own = group[own] ?? own; group[i] = own; return own }
  buildings.forEach(({ ring }, i) => {
    const box = boxOf(ring)
    for (const other of near.near(box, JOINED)) if (top(other) !== top(i) && gapOfRings(ring, buildings[other]?.ring ?? []) <= JOINED) group[top(other)] = top(i)
    near.add(i, box)
  })
  buildings.forEach(({ ring }, i) => { const now = rings[i]; if (!now || openTracks.near(boxOf(ring), keep).some(([a, b]) => gapToRing(ring, a, b) <= keep) || bumps(ring, now)) kept.add(top(i)) })
  let count = 0
  buildings.forEach((own, i) => { const ring = rings[i]; if (ring && !kept.has(top(i))) { own.was = own.ring; own.ring = ring; own.isCoarse = true; count++ } })
  return count
}
