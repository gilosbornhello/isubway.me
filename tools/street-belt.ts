// 露天正线两旁的防护绿带。地图在这一条里什么都没画，画面上就是一片光草坪。
// 上海高架和地面线两边多半种着树、围着绿篱，但哪一段有、多宽没有逐处资料：整条都是推定，写在 source.json 的 belts 里。
import type { WholeArea } from './street-areas.ts'
import { isFarmland } from '../src/world/greenery.ts'
import type { DraftBuilding, DraftRoad, DraftTile, DraftTrack, Step } from './street-encode.ts'
import { outlinesOf } from './street-rail.ts'
import { areaOf, awayFrom, boxOf, createGrid, isInRing, isSimple, slimLine, type Ring, type Shape } from './street-shape.ts'
import { metres, steps, type City } from './street-source.ts'

/** 从最近一股正线的中线量：桥下的种植带到 fromM 为止，绿带到 toM 为止 */
export interface BeltConfig { readonly basis: string; readonly fromM: number; readonly toM: number }
/** 离路边、楼、水和场地、别的股道至少这么远。路边留出人行道和行道树 */
const ROAD_M = 5, WALK_M = 1.5, HOUSE_M = 4, TRACK_M = 7
const CELL = steps(4), LEAST_M2 = 260
/** 每隔这么长断一处口子，不然整条线一眼望去全是一道绿墙。约四段里空一段 */
const RUN_M = 160, SKIP_EVERY = 4

const keyOf = (i: number, j: number): number => (i + 2 ** 20) * 2 ** 21 + j + 2 ** 20, iOf = (key: number): number => Math.floor(key / 2 ** 21) - 2 ** 20, jOf = (key: number): number => key % 2 ** 21 - 2 ** 20
type Side = readonly [Step, Step]
const sidesOf = (points: readonly Step[]): Side[] => points.flatMap((b, i): Side[] => { const a = points[i - 1]; return a ? [[a, b]] : [] })

/** 画面把这一格没画的地都当田画。照同一条规则认，两边才对得上 */
export function isField({ areas, buildings }: Pick<DraftTile, 'areas' | 'buildings'>): boolean {
  const flat = <T extends { readonly ring: readonly Step[] }>(own: T) => ({ ...own, ring: own.ring.map(([x, z]) => ({ x: metres(x), z: metres(z) })) })
  return isFarmland({ areas: areas.map(flat), buildings: buildings.map(flat) })
}

/** 过了线的尽头：不绕到前面去 */
const isPast = (x: number, z: number, [ax, az]: Step, [bx, bz]: Step): boolean => (x - bx) * (bx - ax) + (z - bz) * (bz - az) > 0

/** 一格一格描出来的边是锯齿，画面上绿篱和镶边会跟着拐。先按格子的边长取每一小段的中点，再把差不到 2.5 m 的弯拉直：一级台阶高 4 m，正好抹平。拉坏了就用原来的 */
const SMOOTH_M = 2.5
export function smoothed(ring: Ring): Ring {
  const middles = ring.flatMap((a, i): Step[] => {
    const b = ring[(i + 1) % ring.length] ?? a, many = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL)), at = (k: 0 | 1, t: number) => Math.round(a[k] + (b[k] - a[k]) * t)
    return Array.from({ length: many }, (_, n): Step => [at(0, (n + 0.5) / many), at(1, (n + 0.5) / many)])
  }), [first] = middles
  if (!first) return ring
  // 圈没有头尾：从离起点最远的一点分成两半，各自拉直
  const awayOf = (p: Step): number => Math.hypot(p[0] - first[0], p[1] - first[1]), far = middles.reduce((best, p, i) => (awayOf(p) > awayOf(middles[best] ?? first) ? i : best), 0)
  const slim = [...slimLine(middles.slice(0, far + 1), steps(SMOOTH_M)).slice(0, -1), ...slimLine([...middles.slice(far), first], steps(SMOOTH_M)).slice(0, -1)]
  return isSimple(slim) ? slim : ring
}

export function readBelts({ openTracks, reach }: Pick<City, 'openTracks' | 'reach'>, lines: readonly (readonly Step[])[], { fromM, toM }: BeltConfig, taken: { readonly roads: readonly DraftRoad[]; readonly buildings: readonly Pick<DraftBuilding, 'ring'>[]; readonly areas: readonly { readonly shape: Shape }[]; readonly tracks: readonly DraftTrack[] }): WholeArea[] {
  const from = steps(fromM), to = steps(toM), cells = new Set<number>()
  const near = createGrid<{ side: Side; clear: number }>(steps(100)), solid = createGrid<{ ring: Ring; holes: readonly Ring[]; clear: number }>(steps(100))
  for (const { points, class: kind, widthM, tunnel } of taken.roads) if (!tunnel) for (const side of sidesOf(points)) near.add({ side, clear: steps(widthM / 2 + (/^(footway|pedestrian|cycleway)$/.test(kind) ? WALK_M : ROAD_M)) }, boxOf([...side]))
  for (const { points, tunnel } of taken.tracks) if (!tunnel) for (const side of sidesOf(points)) near.add({ side, clear: steps(TRACK_M) }, boxOf([...side]))
  for (const { ring } of taken.buildings) solid.add({ ring, holes: [], clear: steps(HOUSE_M) }, boxOf(ring))
  for (const { shape: { outer, holes } } of taken.areas) solid.add({ ring: outer, holes, clear: 0 }, boxOf(outer))
  const isTaken = (x: number, z: number): boolean => {
    const at = { x0: x, z0: z, x1: x, z1: z }
    if (openTracks.near(at, from).some(([a, b]) => awayFrom(x, z, a, b) < from)) return true
    if (near.near(at, steps(40)).some(({ side: [a, b], clear }) => awayFrom(x, z, a, b) < clear)) return true
    return solid.near(at, steps(HOUSE_M)).some(({ ring, holes, clear }) => isInRing(ring, x, z) && !holes.some((hole) => isInRing(hole, x, z)) || clear > 0 && ring.some((p, i) => awayFrom(x, z, p, ring[(i + 1) % ring.length] ?? p) < clear))
  }
  const asked = new Set<number>()
  for (const line of lines) {
    let alongM = 0
    for (const [a, b] of sidesOf(line)) {
      const isGap = Math.floor(alongM / RUN_M) % SKIP_EVERY === SKIP_EVERY - 1, { x0, z0, x1, z1 } = boxOf([a, b])
      alongM += metres(Math.hypot(b[0] - a[0], b[1] - a[1]))
      if (isGap) continue
      for (let i = Math.floor((x0 - to) / CELL); i <= (x1 + to) / CELL; i++) for (let j = Math.floor((z0 - to) / CELL); j <= (z1 + to) / CELL; j++) {
        const key = keyOf(i, j), x = (i + 0.5) * CELL, z = (j + 0.5) * CELL
        if (asked.has(key) || awayFrom(x, z, a, b) > to || a === line[0] && isPast(x, z, b, a) || b === line.at(-1) && isPast(x, z, a, b)) continue
        asked.add(key)
        if (reach.has(x, z) && !isTaken(x, z)) cells.add(key)
      }
    }
  }
  // 只碰一个角的不算连着，描出来才是一条条整的
  const left = new Set(cells), out: WholeArea[] = []
  for (const first of [...cells].sort((a, b) => a - b)) {
    if (!left.delete(first)) continue
    const own = [first]
    for (let n = 0; n < own.length; n++) { const key = own[n] ?? first; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const next = keyOf(iOf(key) + i, jOf(key) + j); if (left.delete(next)) own.push(next) } }
    if (own.length * metres(CELL) ** 2 < LEAST_M2) continue
    for (const { outer, holes } of outlinesOf(new Set(own), iOf, jOf, keyOf)) { const shape = { outer: smoothed(outer), holes: holes.map(smoothed) }; out.push({ osm: `belt/${out.length + 1}`, kind: 'garden', isStrip: true, name: undefined, shape, ring: shape.outer, m2: Math.abs(areaOf(shape.outer)) * metres(1) ** 2 }) }
  }
  return out
}
