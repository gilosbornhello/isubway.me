import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { resample, type Flat, type Point } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import { openTracks } from './city-viaducts.ts'
import type { Fixture } from './street-furnish.ts'
import type { Footways } from './street-people.ts'
import { milesOf, spotOn, type Way } from './street-net.ts'

// 街道给轨道让路的总关：路网进画面之前全从这里过一遍。人、车、停车位、路灯都照过了关的路摆，所以也进不了轨道。
// 顺着轨道的先去掉靠轨道一侧的人行道和停车，再往外挪，再收窄；横穿的在两侧断开；资料写明在上面过的只画到桥头。

/** 轨道中心两侧各留多宽，推定：车体限界约 1.9 m，槽墙到 3.1 m，围栏再往外。有了围栏以围栏外沿为准 */
export const KEEP_M = 6
/** 轨面在路面上下这么近，画面里就是贴着地走：再低有顶盖，再高是桥，底下走得了人和车。推定 */
export const LEVEL_M = 5
/** 只走人和自行车的小路矮一点也过得去：轨面这么高，梁底离地 2 m 多。推定 */
export const WALK_M = 4
/** 高低刚出这个范围，路用这么长的高差慢慢挪回原位；一条路最多挪这么远；横着多斜以上算顺着走 */
const EASE_M = 1.5, PUSH_M = 8, ALONG = 0.8
const STEP_M = 2, CELL_M = 40, STUB_M = 12

export interface TrackRoom {
  /** 小路用的一份：高架矮到 WALK_M 就算过得去 */
  readonly walk?: TrackRoom
  /** 离贴地的轨道中心不到 KEEP_M + spareM */
  touches(at: Flat, spareM?: number): boolean
  /** needM 以内压得最深的一点贴地轨道，deepM 是还差多远才让得开。高低快要出范围的渐渐少算 */
  deepest(at: Flat, needM: number): Hit | null
  /** 从 fromY 立到 toY 的东西碰到哪一条轨道：高架的从梁底算起，车顶以上不算 */
  struck(at: Flat, fromY: number, toY: number, spareM?: number): Hit | null
}
export interface Hit { readonly at: Flat; readonly deepM: number }
/** 梁底比轨面低、车和接触网比轨面高多少，推定 */
const BELOW_M = 2.1, ABOVE_M = 5
/** 轨面高度每 30 m 取一点，中间差这么多 */
const SLACK_M = 0.4
/** 本线、对向、大站车另走的和站里没有车走的股道，深埋的不算 */
export const lowTracks = (network: Pick<MetroNetwork, 'routes' | 'tracks' | 'stationTracks'>, heights: TrackHeights): Point[][] => openTracks(network, heights, -LEVEL_M - EASE_M)
const addTo = <T>(map: Map<number, T[]>, key: number, own: T): void => { const list = map.get(key); if (list) list.push(own); else map.set(key, [own]) }
export function createTrackRoom(lines: readonly (readonly Point[])[]): TrackRoom {
  const cells = new Map<number, (readonly [Point, Point])[]>(), keyOf = (i: number, j: number) => i * 1e6 + j, cellOf = (v: number) => Math.floor(v / CELL_M)
  for (const line of lines) resample(line, CELL_M * 0.75, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })).forEach((b, i, all) => {
    const a = all[i - 1]
    if (a) for (const key of new Set([a, b].map((p) => keyOf(cellOf(p.x), cellOf(p.z))))) addTo(cells, key, [a, b])
  })
  /** weigh 是这一高度的轨道算几成 */
  const worst = (at: Flat, needM: number, weigh: (y: number) => number): Hit | null => {
    let deepM = 0, best: Flat | null = null
    for (let i = cellOf(at.x) - 1; i <= cellOf(at.x) + 1; i++) for (let j = cellOf(at.z) - 1; j <= cellOf(at.z) + 1; j++) for (const [a, b] of cells.get(keyOf(i, j)) ?? []) {
      const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))), x = a.x + dx * t, z = a.z + dz * t, deep = (needM - Math.hypot(x - at.x, z - at.z)) * weigh(a.y + (b.y - a.y) * t)
      if (deep > deepM) { deepM = deep; best = { x, z } }
    }
    return best && { at: best, deepM }
  }
  /** 轨面高出范围多少，在范围里是负的 */
  const roomUpTo = (highM: number, outOf = (y: number) => Math.max(y - highM, -LEVEL_M - y)): TrackRoom => ({
    deepest: (at, needM) => worst(at, needM, (y) => Math.max(0, Math.min(1, 1 - outOf(y) / EASE_M))),
    touches: (at, spareM = 0) => worst(at, KEEP_M + spareM, (y) => (outOf(y) <= SLACK_M ? 1 : 0)) !== null,
    struck: (at, fromY, toY, spareM = 0) => worst(at, KEEP_M + spareM, (y) => (Math.abs(y) <= LEVEL_M + SLACK_M && fromY < 1 || toY > y - BELOW_M && fromY < y + ABOVE_M ? 1 : 0)),
  })
  return { ...roomUpTo(LEVEL_M), walk: roomUpTo(WALK_M) }
}

/** 拆开的路段和路口，编号往上加这么多 */
export const SPLIT_ID = 1e11
type Steps<T> = Generator<void, T>
const lineOf = ({ points }: Pick<Way, 'points'>) => ({ points, at: milesOf(points) })
interface Look extends Flat { readonly turnRad: number; /** 折点处横向拉长几倍，和路面的铺法一样 */ readonly long: number }
/** 每隔 stepM 一点，折点另加一点，横向取角平分 */
function spotsOf(way: Pick<Way, 'points'>, stepM: number): Look[] {
  const line = lineOf(way), lengthM = line.at.at(-1) ?? 0, n = Math.max(1, Math.ceil(lengthM / stepM)), bends: number[] = []
  // 要挪的线两点不能挨得太近，不然会扭成一个尖角；只是量一量的，和路面一样每个折点都看
  const leastM = stepM > STEP_M ? 1.5 : 0.6
  for (const m of line.at.slice(1, -1)) if (m > leastM && m < lengthM - leastM && (stepM <= STEP_M || m - (bends.at(-1) ?? -9) > leastM)) bends.push(m)
  return [...Array.from({ length: n + 1 }, (_, i) => lengthM * i / n).filter((m) => !bends.some((own) => Math.abs(own - m) < 1.2)), ...bends].sort((a, b) => a - b).map((m) => {
    const p = spotOn(line, m), a = spotOn(line, m - 0.3).turnRad, b = spotOn(line, m + 0.3).turnRad, halfRad = Math.atan2(Math.sin(b - a), Math.cos(b - a)) / 2
    return { x: p.x, z: p.z, turnRad: a + halfRad, long: 1 / Math.max(0.6, Math.cos(halfRad)) }
  })
}
/** 从 p 横着走 off 米，正的在右 */
const aside = ({ x, z, turnRad }: Flat & { readonly turnRad: number }, off: number): Flat => ({ x: x - Math.sin(turnRad) * off, z: z + Math.cos(turnRad) * off })
/** at 在 p 的横向多远，正的在右 */
const sideOf = (at: Flat, p: Look) => (at.z - p.z) * Math.cos(p.turnRad) - (at.x - p.x) * Math.sin(p.turnRad)
const farOf = (a: Flat, b: Flat) => Math.hypot(a.x - b.x, a.z - b.z)
const leftOf = (way: Way) => way.halfM + Math.max(way.walkL, way.gapL), rightOf = (way: Way) => way.halfM + way.walkR
/** 这一处整幅路面有没有碰到轨道的地盘。小路弯得急，铺面的外角多伸出去一点 */
const isHit = (way: Way, p: Look, room: TrackRoom, spareM = way.paint === 'path' ? 1.2 : 0.6): boolean => {
  const left = leftOf(way) * p.long, wide = left + rightOf(way) * p.long, n = Math.ceil(wide / 3)
  return room.touches(p, wide + spareM) && Array.from({ length: n + 1 }, (_, i) => wide * i / n - left).some((off) => room.touches(aside(p, off), spareM))
}
/** 逐个算，每 many 个让一步 */
function* stepped<T, R>(list: readonly T[], work: (own: T) => R, many = 6): Steps<R[]> {
  const out: R[] = []
  for (const own of list) if (out.push(work(own)) % many === 0) yield
  return out
}
/** 只留机动车道，减掉几条、每条多宽 */
function narrowed(way: Way, laneM: number, bikeM: number, less: number): Way {
  const fwd = Math.max(1, way.fwd - less), back = way.back && Math.max(1, way.back - less)
  return { ...way, fwd, back, laneM, bikeM, parkM: 0, halfM: ((fwd + back) * laneM + (back ? 2 : 1) * bikeM + way.medianM) / 2 + (back ? 0 : 0.35) }
}
/** 顺着轨道的一段往外挪。isFree 问挪过去的外沿是不是空地，不是就算没挪成 */
function* pushed(way: Way, room: TrackRoom, isFree: (at: Flat, way: Way) => boolean): Steps<{ readonly way: Way; readonly isGood: boolean }> {
  let isMoved = false, isGood = true
  const points = yield* stepped(spotsOf(way, 6), (p): Flat => {
    const hits = ([[1, rightOf(way)], [-1, leftOf(way)]] as const).flatMap(([side, wideM]) => {
      const hit = room.deepest(p, KEEP_M + 1.1 + wideM), off = hit ? sideOf(hit.at, p) : 0
      return hit && off * side > 0 && Math.abs(off) > ALONG * farOf(hit.at, p) ? [{ side, deepM: hit.deepM }] : []
    }), [hit] = hits
    if (!hit) return aside(p, 0)
    isMoved = true
    const outM = -hit.side * Math.min(PUSH_M, hit.deepM), edge = outM - hit.side * (hit.side > 0 ? leftOf(way) : rightOf(way))
    if (hits.length > 1 || hit.deepM > PUSH_M || [outM, (outM + edge) / 2, edge].some((off) => !isFree(aside(p, off), way))) isGood = false
    return aside(p, outM)
  })
  const own = isMoved ? { ...way, points } : way
  return { way: own, isGood: isGood && !(yield* stepped(spotsOf(own, STEP_M), (p) => isHit(own, p, room))).includes(true) }
}
/** 一条路让开轨道以后剩下的几段。两头断在哪里看 ends 是不是 -1 */
function* yielded(way: Way, room: TrackRoom, isFree: (at: Flat, way: Way) => boolean): Steps<Way[]> {
  const looks = spotsOf(way, STEP_M), isIn = yield* stepped(looks, (p) => isHit(way, p, room)), hits = looks.filter((_, i) => isIn[i])
  // 贴着边过去的不和前后并成一条：并起来的接头处拐弯，外角会伸出去
  if (hits.length === 0) return (yield* stepped(looks, (p) => isHit(way, p, room, 4))).includes(true) ? [{ ...way, isShut: false }] : [way]
  // 轨道在哪一侧，哪一侧就不留人行道
  const line = lineOf(way), sides = yield* stepped(hits, (p) => { const hit = room.deepest(p, 60); return hit ? sideOf(hit.at, p) : 0 })
  const isAlong = hits.length * STEP_M > (way.halfM + KEEP_M) * 3, bare: Way = isAlong ? { ...way, ...(sides.some((off) => off > 0) && { walkR: 0 }), ...(sides.some((off) => off < 0) && { walkL: 0, gapL: 0 }) } : way
  const tries = way.fwd > 0 && isAlong ? [narrowed(bare, way.laneM, way.bikeM, 0), narrowed(bare, 2.7, 0, 0), narrowed(bare, 2.7, 0, 1)] : [bare]
  // 都挪不开就留在原地断开，不挪到别的路上去
  for (const each of tries) { const next = yield* pushed(each, room, isFree); if (next.isGood) return [{ ...next.way, isShut: false }] }
  const own = tries.at(-1) ?? bare
  const spots = spotsOf(own, STEP_M), cut = yield* stepped(spots, (p) => isHit(own, p, room)), runs: (typeof spots)[] = [[]]
  for (const [i, p] of spots.entries()) { if (cut[i]) runs.push([]); else runs.at(-1)?.push(p) }
  return runs.flatMap((run, k): Way[] => {
    const isFirst = run[0] === spots[0], isLast = run.at(-1) === spots.at(-1)
    // 两头都断开的街到不了，短的一截也不留。断口再退一点：少了后面一段，端头的朝向会变
    // 宽路的短头比自己还宽，路口的铺面一退就伸过轨道
    if (run.length * STEP_M < (way.paint === 'street' ? Math.max(STUB_M, way.halfM * 3) : STUB_M) || (way.paint === 'street' && !isFirst && !isLast)) return []
    return [{ ...own, id: way.id + k * SPLIT_ID, points: run.slice(isFirst ? 0 : 2, isLast ? undefined : -2).map((p) => aside(p, 0)), isShut: false, ends: [isFirst ? way.ends[0] : -1, isLast ? way.ends[1] : -1], cutEnds: [!isFirst, !isLast] }]
  })
}

/** 两条路接在一起，这里又离接头不远：本来就叠着 */
const isAtJoint = (at: Flat, { points, ends }: Way, other: Way): boolean => ([[points[0], ends[0]], [points.at(-1), ends[1]]] as const).some(([tip, end]) => tip && end >= 0 && other.ends.includes(end) && farOf(tip, at) < 40)
/** raised 是资料写明在上面过的路。地面画不出跨线桥，碰着轨道的整座不画，路只到桥头 */
export function* clearWays(ways: readonly Way[], room: TrackRoom, isBuilt: (at: Flat) => boolean = () => false, raised: ReadonlySet<number> = new Set()): Steps<{ readonly ways: Way[]; readonly fences: Fixture[] }> {
  const isBy = yield* stepped(ways, (way) => way.points.length > 1 && spotsOf(way, 20).some((p) => room.deepest(p, KEEP_M + 40) !== null)), isNear = ways.filter((_, i) => isBy[i]), touched = new Set(isNear)
  if (isNear.length === 0) return { ways: [...ways], fences: [] }
  const lost = new Set<number>(), gone = new Set<Way>(), queue: Way[] = []
  for (const way of isNear) if (raised.has(way.id) && (yield* stepped(spotsOf(way, STEP_M), (p) => isHit(way, p, room))).includes(true)) queue.push(way)
  const decks = ways.filter(({ id }) => raised.has(id))
  yield
  for (const way of queue) { gone.add(way); for (const end of way.ends) if (end >= 0 && !lost.has(end)) { lost.add(end); queue.push(...decks.filter((own) => !gone.has(own) && own.ends.includes(end))) } if (gone.size % 6 === 0) yield }
  const streets = yield* stepped(isNear.filter((way) => way.paint === 'street' && !gone.has(way)), (way) => ({ way, spots: spotsOf(way, 6) }))
  const isFree = (at: Flat, way: Way): boolean => !isBuilt(at) && !streets.some(({ way: other, spots }) => other.id !== way.id && !isAtJoint(at, way, other) && spots.some((p) => farOf(p, at) < other.halfM))
  yield
  let out: Way[] = []
  for (const way of ways) if (!gone.has(way)) {
    const kept = touched.has(way) ? yield* yielded(way, (way.paint === 'path' && room.walk) || room, isFree) : [way]
    for (const [i, end] of way.ends.entries()) if (end >= 0 && !kept.some((own) => own.ends[i] === end)) lost.add(end)
    out.push(...kept)
    if (touched.has(way)) yield
  }
  const legs = new Map<number, { readonly way: Way; readonly i: 0 | 1; readonly tip: Flat }[]>()
  for (const way of out) if (way.paint === 'street') for (const i of [0, 1] as const) { const end = way.ends[i], tip = i === 0 ? way.points[0] : way.points.at(-1); if (end >= 0 && tip && room.deepest(tip, KEEP_M + 40)) addTo(legs, end, { way, i, tip }) }
  yield
  const moved = new Map<Way, [number, number]>()
  // 两幅路夹着轨道、资料里算一个路口的，拆成两边各一个，路口的铺面就不会横过轨道
  for (const [id, list] of legs) {
    const groups: (typeof list)[] = []
    for (const leg of list) {
      const own = groups.filter((group) => group.some(({ tip }) => !spotsOf({ points: [tip, leg.tip] }, STEP_M).some((p) => room.touches(p, 1.5))))
      groups.push([leg, ...own.flat()])
      for (const group of own) groups.splice(groups.indexOf(group), 1)
    }
    if (groups.length > 1) groups.forEach((group, k) => { lost.add(id + k * SPLIT_ID); for (const { way, i } of group) { const ends = moved.get(way) ?? [...way.ends]; ends[i] = id + k * SPLIT_ID; moved.set(way, ends) } })
  }
  yield
  out = out.map((way) => { const ends = moved.get(way); return ends ? { ...way, isShut: false, ends } : way })
  // 断口往回到前一个岔得开的路口，整段不放车和人
  const isStreet = ({ paint }: Way) => paint === 'street', shut = new Set(out.filter((way) => isStreet(way) && way.cutEnds)), dead = new Map<number, Way[]>()
  for (const way of out) if (isStreet(way)) for (const end of way.ends) if (end >= 0) addTo(dead, end, way)
  yield
  for (const end of lost) { const [own, more] = dead.get(end) ?? []; if (own && !more) shut.add(own) }
  for (const way of shut) for (const end of way.ends) { const open = (dead.get(end) ?? []).filter((own) => !shut.has(own)); if (open.length === 1 && open[0]) shut.add(open[0]) }
  yield
  const fences: Fixture[] = []
  out = yield* stepped(out, (way) => {
    if (way.paint !== 'lot' && way.paint !== 'lawn') for (const i of [0, 1] as const) if (way.cutEnds?.[i] || (lost.has(way.ends[i]) && dead.get(way.ends[i])?.length === 1 && isStreet(way))) {
      // 断口横着一排围挡，宽到人行道外沿
      const line = lineOf(way), wideM = way.halfM * 2 + way.walkL + way.walkR, n = Math.ceil(wideM / 4)
      for (let k = 0; k < n; k++) { const p = spotOn(line, i === 0 ? 0.3 : (line.at.at(-1) ?? 0) - 0.3, (k + 0.5) * wideM / n - way.halfM - way.walkL); if (!room.touches(p)) fences.push({ kind: 'hoarding', x: p.x, y: 0, z: p.z, turnRad: p.turnRad + Math.PI / 2, tone: 0.9, size: [wideM / n / 4, 0.6, 1] }) }
    }
    return shut.has(way) ? { ...way, isShut: true } : way
  }, 500)
  return { ways: out, fences }
}

/** 立着的东西碰到轨道的：往外挪到刚好让开，挪不到空地就不要。高架下的灯杆顶进桥面也算。
 * 只挪灯杆：带灯箱和牌子的杆子挪了会和灯错开 */
export function* keptClear(list: readonly Fixture[], room: TrackRoom, sizeOf: (own: Fixture) => { readonly tallM: number; readonly wideM: number }, isFree: (at: Flat) => boolean): Steps<Fixture[]> {
  return (yield* stepped(list, (own) => {
    const { tallM, wideM } = sizeOf(own), spareM = Math.max(0, wideM - 3), hit = room.struck(own, own.y, own.y + tallM, spareM)
    if (!hit) return [own]
    const awayM = farOf(own, hit.at), k = (hit.deepM + 0.1) / (awayM || 1), next = { ...own, x: own.x + (own.x - hit.at.x) * k, z: own.z + (own.z - hit.at.z) * k }
    return own.kind === 'lamp' && awayM > 1 && isFree(next) && !room.struck(next, own.y, own.y + tallM, spareM) ? [next] : []
  }, 100)).flat()
}
/** 过街的人从斑马线外 9 m 走来、走开，这一截碰到轨道的不过街 */
export const clearCrossings = ({ walks, zebras }: Footways, room: TrackRoom): Footways => ({ walks, zebras: zebras.filter(({ road, m, end }) => ![0, 5, 10].some((goM) => room.touches(spotOn(road, m + (end === 0 ? goM : -goM)), road.halfM + 2))) })
