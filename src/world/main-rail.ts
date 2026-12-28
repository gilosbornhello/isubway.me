import { isShanghai } from '../line/city-facts.ts'
import { resample, type Flat } from './city-geometry.ts'
import { parkedOn, type Parked } from './main-rail-cars.ts'
import { LID, lidOver, METRO_CAR_M, METRO_HALF_M, type MetroCrossing, type MetroRoom } from './main-rail-metro.ts'
import { RAIL_AT_M, railAtOf } from './rail-gauge.ts'
import { createLineMap, passes } from './street-deck.ts'

// 国铁股道的形状：道砟床、钢轨、接触网、站台和雨棚。国铁不画列车；地铁停车场里停几列不动的，见 main-rail-cars.ts。不写任何标志。
// 走向和站台外框照资料；其余是推定或示意，每个数旁边写明。画的部分在 main-rail-draw.ts。

/** 和 street-tiles.ts 的 TileRail 同一种写法，只列用得到的几项 */
export interface MainTrack { readonly id: number; readonly points: readonly Flat[]; readonly power: 'overhead' | 'none' | 'unknown'; readonly bridge: boolean; readonly tunnel: boolean; readonly layer: number; readonly ends: readonly [number, number]; /** 地图上的线名 */ readonly name?: string; /** 米。不给就是 1.435 */ readonly gaugeM?: number; /** metro：地铁自己的场线 */ readonly owner?: string }
export interface MainPoint { readonly id: number; readonly kind: 'switch' | 'crossing' | 'buffer' | 'door'; readonly at: Flat }
export interface MainPlatform { readonly id: number; readonly shape: 'area' | 'line'; readonly points: readonly Flat[] }
export interface MainRailData {
  readonly tracks: readonly MainTrack[]; readonly points: readonly MainPoint[]; readonly platforms: readonly MainPlatform[]
  /** 和地面的路相交在哪几处。桥有才抬高，过河沟的小桥贴着地走；地面股道有就是平交道口 */
  roadsOn(track: MainTrack): readonly Flat[]
  /** 头顶上地铁的轨面高，没有就是 Infinity。门架和承力索要让开 */
  coverAt(at: Flat): number
  /** 从 at 朝 heading 站着，两边最近的地面地铁股道中线离多远：左、右。没有就是 Infinity。路堤的坡脚要让开。不写就当没有 */
  besideAt?(at: Flat, heading: number): readonly [number, number]
  /** 近旁的地铁露天股道：接着它走、跨过它、让开它。不写就当没有 */
  readonly metro?: MetroRoom
  /** 头顶已经有资料里的雨棚或站房，那一层由楼来画，这里不再搭 */
  isRoofed(at: Flat): boolean
}

/** 轨面离地。推定：道砟和轨枕的厚度加起来约这么多 */
export const RAIL_M = 0.6
/** 高站台比轨面高 1.25 m：国铁旅客站台的公开标准 */
const PLATFORM_M = 1.25
/** 桥上的轨面高。推定：没有逐处高程。短桥只让出路面净空；长桥按上下次序一层层加。引道坡度也是推定 */
const OVER_ROAD_M = 6.2, LONG_M = 250, VIADUCT_M = 8, LAYER_M = 5, SLOPE = 0.02
/** 桥面：半宽、梁厚。桥墩跟着取点走，约 25 m 一个。示意 */
const DECK_HALF_M = 2.6, DECK_THICK_M = 1.5, LEAST_DECK_M = 1.5
/** 只画了一条线的站台按这么宽画，两边还要给股道让出 1.75 m。推定 */
const STAND_WIDE_M = 8, STAND_CLEAR_M = 1.75, LEAST_STAND_M = 0.6
/** 地铁梁底比它的轨面低约 2.6 m，再留半米 */
const UNDER_METRO_M = 3.1
/** 支柱间距、接触线高、承力索高、横梁高。示意：干线常见的大致尺寸 */
/** 平交道口：轨面离路面、落平的半长、引坡够到多远、取点多密。示意 */
const LEVEL_RAIL_M = 0.08, LEVEL_HALF_M = 6, LEVEL_REACH_M = 40, LEVEL_STEP_M = 6
const SPAN_M = 50, CONTACT_M = 6, CARRIER_M = 7.3, BEAM_M = 7.9
const ROOF_M = 5.2, STEP_M = 25
/** 站台和雨棚一截多长，也是雨棚柱的间距。示意 */
const BAY_M = 14
/** 画到多远：道床、钢轨断面、导线、支柱。两百米外只剩道床、算式里的轨枕轨线和支柱 */
export const REACH = { bed: 1100, rail: 170, wire: 200, post: 500 } as const
/** 找门架要跨哪几股时多看这么远，免得边上的邻股被截掉、支柱立到它上面 */
const EDGE_M = 200
/** 三角形上限，床面和支柱合计不过 2 万 */
export const MOST = { quads: 6800, boxes: 600 } as const

export const PART = { ballast: 0, bank: 1, tile: 2, edge: 3, roof: 4, wire: 5, steel: 6, concrete: 7, level: 8, post: 9, red: 10, wall: 11, /** 停着的列车 */ car: 12, /** 箱梁和护栏的侧面 */ girder: 13 } as const
export interface Vertex { readonly x: number; readonly y: number; readonly z: number }
export interface Quad { readonly corners: readonly [Vertex, Vertex, Vertex, Vertex]; readonly normal: readonly [number, number, number]; /** 每个角的横向、里程 */ readonly at: readonly (readonly [number, number])[]; readonly part: number }
/** 一只方块：中心底面、宽（横向）、高、长（纵向）、朝向 */
export interface Box extends Vertex { readonly wide: number; readonly high: number; readonly long: number; readonly heading: number; /** 不写是灰的 */ readonly ink?: 'red' | 'pale' | 'dark' }

interface Spot extends Vertex { readonly m: number; readonly heading: number; /** 路堤往两边最多放多宽，从中线量 */ readonly roomM?: readonly [number, number]; /** 桥面和旁边的正线连着，这一侧没有护栏 */ readonly isOpen?: readonly [boolean, boolean] }
const lengthOf = (points: readonly Flat[]): number => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - (points[i]?.x ?? p.x), p.z - (points[i]?.z ?? p.z)), 0)

/** 折线取密 */
export const finer = (points: readonly Flat[], stepM: number): Flat[] => resample(points, stepM, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }))
/** 两头各接在哪里。尽头各算各的 */
const endsOf = ({ id, ends: [a, b] }: MainTrack): readonly [string | number, string | number] => [a < 0 ? `${id}a` : a, b < 0 ? `${id}b` : b]
const deckOf = (track: MainTrack, isOverRoad: boolean): number => {
  if (!track.bridge) return RAIL_M
  if (lengthOf(track.points) >= LONG_M) return VIADUCT_M + LAYER_M * (Math.max(1, track.layer) - 1)
  return isOverRoad ? OVER_ROAD_M : RAIL_M
}

/** 两份资料画的是同一股道，平面上差十几厘米。接头对到地铁的尽头上，差的这点往里匀开，轨不错开 */
const JOIN_EASE_M = 60
export function joined(tracks: readonly MainTrack[], joinAt: MetroRoom['joinAt']): readonly MainTrack[] {
  const moved = new Map<string | number, Flat>()
  for (const track of tracks) {
    const { points } = track, [a, b] = points, y = points.at(-2), z = points.at(-1)
    if (a && b && y && z) endsOf(track).forEach((node, i) => { const at = i ? z : a, own = joinAt(at, i ? y : b); if (own) moved.set(node, { x: own.x - at.x, z: own.z - at.z }) })
  }
  return tracks.map((track) => {
    const [from, to] = endsOf(track).map((node) => moved.get(node))
    if (!from && !to) return track
    const longM = lengthOf(track.points), easeM = Math.min(JOIN_EASE_M, longM / 2), share = (m: number) => { const t = Math.max(0, 1 - m / easeM); return t * t * (3 - 2 * t) }, fine = finer(track.points, 5)
    let m = 0
    return { ...track, points: fine.map((p, i) => {
      const q = fine[i - 1] ?? p
      m += Math.hypot(p.x - q.x, p.z - q.z)
      const a = share(m), b = share(longM - m)
      return { x: p.x + (from?.x ?? 0) * a + (to?.x ?? 0) * b, z: p.z + (from?.z ?? 0) * a + (to?.z ?? 0) * b }
    }) }
  })
}

/** 隔 10 米问一次，断得比这长就是离开过正线 */
const PIN_GAP_M = 15
/** 场线跟着正线走的几处 */
type Pins = readonly { readonly m: number; readonly y: number; /** 只有立交处有：离开这么远，按坡度才够得着正线 */ readonly farM?: number }[]
/** 地铁出入段线比国铁陡：地铁设计规范 GB 50157 里车场出入线最大 35‰。真的多陡没有逐处资料，推定 */
const slopeOf = ({ owner }: MainTrack): number => (owner === 'metro' ? 0.035 : SLOPE)
/** 每个端点的轨面高。桥先定高，再顺着相接的股道按坡度降到地面，不出现台阶。
 *  capAt 是道床伸进地铁车体的几处：渡线并过来，两股同高，不许比地铁高。先只有上海用，别的城画面不变。
 *  joinAt 是和地铁接着走的那几头：同一股道，高低照地铁的，旁边的桥离它多远就只能差出多少坡，不许各高各的 */
export function endHeights(tracks: readonly MainTrack[], deckAt: (track: MainTrack) => number, joinAt?: MetroRoom['joinAt'], overAt: (track: MainTrack) => readonly Over[] = () => [], pinAt: (track: MainTrack) => Pins = () => [], capAt: (track: MainTrack) => Pins = () => []): ReadonlyMap<string | number, number> {
  type Heights = Map<string | number, number>
  const out: Heights = new Map(), most: Heights = new Map(), links = tracks.map((track) => ({ ends: endsOf(track), dropM: lengthOf(track.points) * slopeOf(track) }))
  const raise = (at: string | number, y: number): boolean => { const isUp = y > (out.get(at) ?? RAIL_M) + 0.01; if (isUp) out.set(at, y); return isUp }
  const lower = (at: string | number, y: number): boolean => { const isDown = y < (most.get(at) ?? Infinity) - 0.01; if (isDown) most.set(at, y); return isDown }
  tracks.forEach((track) => {
    const longM = lengthOf(track.points)
    endsOf(track).forEach((at, i) => { raise(at, deckAt(track)); for (const own of overAt(track)) raise(at, own.y - Math.max(0, Math.abs(own.m - (i ? longM : 0)) - own.halfM) * SLOPE); for (const own of pinAt(track)) { const dropM = Math.abs(own.m - (i ? longM : 0)) * slopeOf(track); raise(at, own.y - dropM); lower(at, own.y + dropM) } for (const own of capAt(track)) lower(at, own.y + Math.abs(own.m - (i ? longM : 0)) * SLOPE) })
    const { points } = track, [a, b] = points, y = points.at(-2), z = points.at(-1)
    if (joinAt && a && b && y && z) endsOf(track).forEach((at, i) => { const own = i ? joinAt(z, y) : joinAt(a, b); if (own) { raise(at, own.y); lower(at, own.y) } })
  })
  // 一段段往外传，传到哪头都不再动为止。每过一段都要降，所以一定停得下来
  for (let isMoving = true; isMoving;) {
    isMoving = false
    for (const { ends: [a, b], dropM } of links) for (const [from, to] of [[a, b], [b, a]] as const) {
      if (raise(to, (out.get(from) ?? RAIL_M) - dropM)) isMoving = true
      if (most.size && lower(to, (most.get(from) ?? Infinity) + dropM)) isMoving = true
    }
  }
  for (const [at, y] of most) if (y < (out.get(at) ?? RAIL_M)) out.set(at, y)
  return out
}

/** 地铁的轨面不到这么高，算贴着地走 */
const LOW_METRO_M = 4
/** 国铁在自己里程 m 处跨过路堑里的地铁，轨面至少这么高 */
interface Over { readonly m: number; readonly y: number; /** 桥往两头各伸多远 */ readonly halfM: number }
/** 从地铁上面过，轨面差多少：车高、梁厚、道砟，再留一点。推定 */
const OVER_METRO_M = 5.8
/** 一段股道。bridge 是这一段本身架着空 */
interface Stretch { readonly spots: readonly Spot[]; readonly isBridge: boolean }
/** 贴着地的国铁股道和地铁平面相交，总有一条在上。地铁已经往路堑里走的，国铁架一座小桥跨过去；
 *  地铁也在地面的，国铁在路堑里从底下过。画面里的地是平的，挖不出那道路堑，底下看不见的一截就断开。谁上谁下资料没写，推定 */
const overOf = (crossed: readonly MetroCrossing[]): Over[] => crossed.filter(({ y, sin }) => y < 0 && sin > CROSS_SIN).map(({ m, y, sin }) => ({ m, y: y + OVER_METRO_M, halfM: (METRO_HALF_M + CROWN_M + 1) / sin }))
/** 比这还平的是道岔，不是一上一下 */
const CROSS_SIN = 0.2
function stretchesOf(spots: readonly Spot[], crossed: readonly MetroCrossing[], roads: readonly Flat[]): readonly Stretch[] {
  const at = (m: number): Spot | undefined => { const i = spots.findIndex((p) => p.m >= m), b = spots[i], a = spots[i - 1]; if (!a || !b) return b; const t = (m - a.m) / (b.m - a.m || 1); return { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, m } }
  const under = crossed.filter(({ m, y, sin }) => sin > CROSS_SIN && y >= 0 && (at(m)?.y ?? 0) > y + 0.25 && (at(m)?.y ?? Infinity) < y + 4).map(({ m, sin }) => ({ m, halfM: (METRO_HALF_M + CROWN_M) / sin, isBridge: false }))
  const cuts = [...under, ...overOf(crossed).map((own) => ({ ...own, isBridge: true })), ...roads.map((c) => spotBy(spots, c)).filter(({ y }) => y > ROAD_UNDER_M).map(({ m }) => ({ m, halfM: ROAD_HALF_M, isBridge: true }))].map(({ m, halfM, isBridge }) => ({ from: m - halfM, to: m + halfM, isBridge })).sort((a, b) => a.from - b.from)
  if (!cuts.length) return [{ spots, isBridge: false }]
  const out: Stretch[] = [], lastM = spots.at(-1)?.m ?? 0
  const put = (from: number, to: number, isBridge: boolean): void => {
    const a = at(Math.max(0, from)), b = at(Math.min(lastM, to))
    if (a && b && b.m - a.m > 0.1) out.push({ spots: [a, ...spots.filter(({ m }) => m > a.m && m < b.m), b], isBridge })
  }
  let m = 0
  for (const { from, to, isBridge } of cuts) { put(m, from, false); if (isBridge) put(Math.max(m, from), to, true); m = Math.max(m, to) }
  put(m, lastM, false)
  return out
}

/** 沿一股道取点，弯处原来的点都留着。平交道口旁边取密，好让轨面落平 */
export function spotsOf(track: MainTrack, heights: ReadonlyMap<string | number, number>, deckM: number, levels: readonly Flat[], overs: readonly Over[] = [], pins: Pins = []): Spot[] {
  const { points } = track, longM = lengthOf(points), [a, b] = endsOf(track), slope = slopeOf(track)
  const from = heights.get(a) ?? RAIL_M, to = heights.get(b) ?? RAIL_M, take = (stepM: number) => finer(points, stepM), rough = take(STEP_M)
  const close = track.bridge ? [] : levels.filter((c) => rough.some((p) => Math.hypot(c.x - p.x, c.z - p.z) < LEVEL_REACH_M)), flat = close.length || overs.length ? take(LEVEL_STEP_M) : rough
  let m = 0
  const spots = flat.map((p, i): Spot => {
    const q = flat[i - 1] ?? p, n = flat[i + 1] ?? p
    m += Math.hypot(p.x - q.x, p.z - q.z)
    // 两头各按坡度往下走，取高的一条：长股道中间落在地面上，短的直接连过去
    const free = Math.max(Math.min(deckM, from + m * slope, to + (longM - m) * slope), from - m * slope, to - (longM - m) * slope, ...overs.map((own) => own.y - Math.max(0, Math.abs(own.m - m) - own.halfM) * SLOPE)), k = pins.findIndex((own) => own.m >= m), b0 = pins[k - 1], b1 = pins[k]
    // 并排的一段连着正线走，中间不往下塌
    const y = b0 && b1 && b1.m - b0.m < PIN_GAP_M ? b0.y + (b1.y - b0.y) * (m - b0.m) / (b1.m - b0.m || 1) : Math.max(Math.min(free, ...pins.map((own) => own.y + Math.abs(own.m - m) * slope)), ...pins.map((own) => own.y - Math.abs(own.m - m) * slope))
    return { x: p.x, z: p.z, y, m, heading: Math.atan2(n.x - q.x, q.z - n.z) }
  })
  // 到了道口落到和路面齐平。引坡和这一股别处一样陡，不然两边对不上，接头处就有台阶。
  // 还在引道半坡上的不是平交：硬落下去，桥头就是几米高的台阶
  const near = close.filter((c) => spotBy(spots, c).y < RAIL_M + 0.1)
  return near.length ? spots.map((p) => ({ ...p, y: near.reduce((least, c) => Math.min(least, LEVEL_RAIL_M + Math.max(0, Math.hypot(c.x - p.x, c.z - p.z) - LEVEL_HALF_M) * (isShanghai() ? slope : SLOPE)), p.y) })) : spots
}
/** 离 at 最近的一点 */
const spotBy = (spots: readonly Spot[], at: Flat): Spot => spots.reduce((best, p) => (Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z) ? p : best))
/** 引道上轨面有这么高，底下的路就过得去车，架一小段桥；不到的路堤压着路。半长盖得住一条路。推定 */
const ROAD_UNDER_M = 4.5, ROAD_HALF_M = 8

const beside = ({ x, y, z, heading }: Spot, across: number, up: number): Vertex => ({ x: x + Math.cos(heading) * across, y: y + up, z: z + Math.sin(heading) * across })
/** 沿两点之间拉一张面。cut 给出断面上的两个角：横向、离轨面多高、横向、离轨面多高。sideways 是法线往右歪多少 */
function sweep(a: Spot, b: Spot, cut: (s: Spot) => readonly [number, number, number, number], sideways: number, part: number, mark?: number): Quad {
  const [x0, h0, x1, h1] = cut(a), [u0, g0, u1, g1] = cut(b)
  return {
    corners: [beside(a, x0, h0), beside(b, u0, g0), beside(b, u1, g1), beside(a, x1, h1)], normal: [Math.cos(a.heading) * sideways, Math.sqrt(1 - sideways * sideways), Math.sin(a.heading) * sideways],
    at: [[mark ?? x0, a.m], [mark ?? u0, b.m], [mark ?? u1, b.m], [mark ?? x1, a.m]], part,
  }
}
/** 道床截面：横向、离轨面多高。相邻股道的坡脚互相穿过去，看着是连成一片的 */
const CROWN_M = 1.75, TOP_M = -0.2
/** 车场里股道一股挨一股，出入段线放不开坡，两边都立挡墙。推定 */
const YARD_ROOM_M = [2.1, 2.1] as const
/** 坡脚离地铁中线至少这么远：车体、第三轨和道床都在里面。再近就不放坡，改立挡墙。推定 */
const BESIDE_M = 3.2, ROOM_STEP_M = 5
/** 每一点往两边能放多宽。一点管到前后两点为止，中间拉直了也不会伸过去 */
function roomed(spots: readonly Spot[], besideAt: ((at: Vertex, heading: number) => readonly [number, number]) | undefined, clearM: number): readonly Spot[] {
  if (!besideAt) return spots
  const spans = spots.slice(1).map((b, i): readonly [number, number] => {
    const a = spots[i] ?? b, count = Math.max(1, Math.ceil((b.m - a.m) / ROOM_STEP_M))
    if (Math.max(a.y, b.y) <= RAIL_M + 0.01) return [Infinity, Infinity]
    return Array.from({ length: count + 1 }, (_, k) => besideAt({ x: a.x + (b.x - a.x) * k / count, y: a.y + (b.y - a.y) * k / count, z: a.z + (b.z - a.z) * k / count }, a.heading)).reduce<readonly [number, number]>((least, one) => [Math.min(least[0], one[0]), Math.min(least[1], one[1])], [Infinity, Infinity])
  })
  return spots.map((s, i) => { const [p, q] = [spans[i - 1], spans[i]]; return { ...s, roomM: [Math.min(p?.[0] ?? Infinity, q?.[0] ?? Infinity) - clearM, Math.min(p?.[1] ?? Infinity, q?.[1] ?? Infinity) - clearM] } })
}
/** 路基顶、轨枕照轨距的比例缩放。横坐标记回 1435 mm 的，着色器里的轨线和轨枕才对得上 */
function bedOf(a: Spot, b: Spot, lift: number, isBridge: boolean, share: number, isBoxed: boolean, isNear: boolean): Quad[] {
  const halfOf = CROWN_M * share, inked = (own: Quad): Quad => (share === 1 ? own : { ...own, at: own.at.map(([x, m]) => [x / share, m] as const) })
  const foot = (s: Spot) => -s.y + 0.03, top = (s: Spot) => Math.max(TOP_M, foot(s) + 0.01), low = (s: Spot) => Math.max(foot(s), TOP_M - DECK_THICK_M)
  const crown = (halfM: number, part: number): Quad => inked(sweep(a, b, (s) => [-halfM, top(s) + lift, halfM, top(s) + lift], 0, part))
  if (!isBridge) {
    if (Math.max(a.y, b.y) < 0.3) return [crown(halfOf, PART.level)]
    const slope = (s: Spot) => (top(s) - foot(s)) * 1.5, wide = (s: Spot, sign: number) => Math.min(slope(s), Math.max(0, (s.roomM?.[sign < 0 ? 0 : 1] ?? Infinity) - halfOf))
    return [crown(halfOf, PART.ballast), ...[-1, 1].map((sign): Quad => {
      const isWall = wide(a, sign) < slope(a) || wide(b, sign) < slope(b), side = sweep(a, b, (s) => [sign * halfOf, top(s) + lift, sign * (halfOf + wide(s, sign)), foot(s)], sign * (isWall ? 0.95 : 0.55), isWall ? PART.wall : PART.bank)
      // 挡墙的横坐标记离墙顶多深，压顶才画得平
      return isWall ? { ...side, at: [[0, a.m], [0, b.m], [top(b) - foot(b), b.m], [top(a) - foot(a), a.m]] } : side
    })]
  }
  // 桥上：道砟两边是挡砟墙和梁的侧面，底下封住，不浮在半空
  const edge = (s: Spot, sign: number) => sign * Math.min(DECK_HALF_M, Math.max(LEAST_DECK_M, s.roomM?.[sign < 0 ? 0 : 1] ?? Infinity))
  const footShare = isNear ? GIRDER.footShare : 1
  if (isBoxed) return [
    inked(sweep(a, b, (s) => [edge(s, -1), TOP_M + lift, edge(s, 1), TOP_M + lift], 0, PART.ballast)),
    ...[-1, 1].flatMap((sign) => { const k = sign < 0 ? 0 : 1; const isJoined = [a, b].some((s) => s.roomM?.[k] === -Infinity); return isJoined ? [] : girderOf(a, b, sign, edge, low, ![a, b].some((s) => s.isOpen?.[k]), isNear) }),
    ...(a.y > 2 ? [sweep(a, b, (s) => [edge(s, -1) * footShare, low(s), edge(s, 1) * footShare, low(s)], 0, PART.concrete)] : []),
  ]
  return [inked(sweep(a, b, (s) => [edge(s, -1), TOP_M + lift, edge(s, 1), TOP_M + lift], 0, PART.ballast)), ...[-1, 1].filter((sign) => ![a, b].some((s) => s.roomM?.[sign < 0 ? 0 : 1] === -Infinity || s.isOpen?.[sign < 0 ? 0 : 1])).map((sign) => sweep(a, b, (s) => [edge(s, sign), TOP_M + 0.35, edge(s, sign), low(s)], sign, PART.concrete)), ...(a.y > 2 ? [sweep(a, b, (s) => [edge(s, -1), low(s), edge(s, 1), low(s)], 0, PART.concrete)] : [])]
}
/** 箱梁断面，照正线那座桥的比例：护栏顶、挑檐下沿、挑檐根、梁底，各离轨面多高；腹板上下两头占桥面半宽的几成。推定 */
const GIRDER = { kerbM: TOP_M + 0.35, lipM: -0.6, rootM: -0.9, rootShare: 0.6, footShare: 0.5, /** 再远就画成一张面，明暗照样分得出 */ nearM: 250 } as const
/** 一侧的护栏、挑檐底和腹板。横坐标记离护栏顶多深，着色器照着分明暗，远看不是一整片板。贴着地的矮桥只有看得见的上半截 */
function girderOf(a: Spot, b: Spot, sign: number, edge: (s: Spot, sign: number) => number, low: (s: Spot) => number, hasKerb: boolean, isNear: boolean): Quad[] {
  const { kerbM, lipM, rootM, rootShare, footShare } = GIRDER, high = (h: number) => (s: Spot) => Math.max(h, low(s)), lip = high(lipM), root = high(rootM)
  const face = (from: number, to: (s: Spot) => number, deep: readonly [(s: Spot) => number, (s: Spot) => number], sideways: number): Quad => {
    const own = sweep(a, b, (s) => [edge(s, sign) * from, deep[0](s), to(s), deep[1](s)], sign * sideways, PART.girder), markOf = (s: Spot, k: 0 | 1) => kerbM - deep[k](s)
    return { ...own, at: [[markOf(a, 0), a.m], [markOf(b, 0), b.m], [markOf(b, 1), b.m], [markOf(a, 1), a.m]] }
  }
  if (!isNear) return hasKerb ? [face(1, (s) => edge(s, sign), [() => kerbM, low], 1)] : []
  return [
    ...(hasKerb ? [face(1, (s) => edge(s, sign), [() => kerbM, lip], 1)] : []),
    face(1, (s) => edge(s, sign) * rootShare, [lip, root], 0.6), face(rootShare, (s) => edge(s, sign) * footShare, [root, low], 0.95),
  ]
}
/** 场线刚从正线分出去，桥面连着正线的，这一侧没有护栏 */
const openSide = (roomM: number): number => (roomM < LEAST_DECK_M ? -Infinity : roomM)
/** 正线的栏板给场线让开的那一截（见 rail-mouths.ts），两座桥面连成一片，场线这一侧也不立护栏：中线相距不到这么远，正线比场线低不过、高不过这么多 */
const MOUTH = { apartM: 6.4, belowM: 1.2, aboveM: 2.4 } as const
function opened(spots: readonly Spot[], metro: MetroRoom): readonly Spot[] {
  // sides 问的是车占的高低，换算成轨面在 belowM 到 aboveM 之间
  const own = roomed(spots, ({ x, y, z }, heading) => metro.sides({ x, z }, heading, y - MOUTH.belowM + METRO_CAR_M[1], y + MOUTH.aboveM + METRO_CAR_M[0]), 0)
  return spots.map((s, i) => { const [l = Infinity, r = Infinity] = own[i]?.roomM ?? [], isOpen = [l < MOUTH.apartM, r < MOUTH.apartM] as const; return isOpen[0] || isOpen[1] ? { ...s, isOpen } : s })
}
const HEAD_M = 0.036
function railsOf(a: Spot, b: Spot, railAtM: number): Quad[] {
  const low = Math.max(TOP_M, -Math.min(a.y, b.y))
  return [-railAtM, railAtM].flatMap((c) => [0, -1, 1].map((n) => sweep(a, b, () => (n ? [c + n * HEAD_M, 0, c + n * HEAD_M, low] : [c - HEAD_M, 0, c + HEAD_M, 0]), n, PART.steel, n)))
}
/** 导线：宽度在着色器里撑到看得见，这里两边重在一条线上，横向记 ±1 */
const wireOf = (a: Vertex, b: Vertex, heading: number): Quad => ({ corners: [a, b, b, a], normal: [Math.cos(heading) * 0.7071, 0.7071, Math.sin(heading) * 0.7071], at: [[-1, 0], [-1, 0], [1, 0], [1, 0]], part: PART.wire })
function wiresOf(a: Spot, b: Spot, coverAt: (at: Flat) => number, lids?: Lids): Quad[] {
  // 承力索在两根支柱之间垂下来一点
  const sag = (s: Spot) => Math.min(CARRIER_M - 0.9 * Math.sin(Math.PI * (s.m / SPAN_M % 1)), Math.max(CONTACT_M + 0.15, coverAt(s) - UNDER_METRO_M - s.y))
  const count = lids?.length ? Math.max(1, Math.ceil((b.m - a.m) / HANG.stepM)) : 1, spots = Array.from({ length: count + 1 }, (_, i): Spot => { const t = i / count; return i === 0 ? a : i === count ? b : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, m: a.m + (b.m - a.m) * t, heading: a.heading } })
  const lowOf = (s: Spot): number => contactAt(lids, s.m), highOf = (s: Spot): number => Math.min(sag(s), Math.max(lowOf(s) + 0.15, upAt(lids, s.m)))
  return spots.slice(1).flatMap((q, i) => { const p = spots[i] ?? q; return [wireOf(beside(p, 0, lowOf(p)), beside(q, 0, lowOf(q)), a.heading), wireOf(beside(p, 0, highOf(p)), beside(q, 0, highOf(q)), a.heading)] })
}

/** 从桥底下过，线顺着压低：承力索离梁底 gapM，接触线再低 dropM，最低到 leastM；往两头每米抬 slope。推定，照低净空处的常见做法 */
const HANG = { gapM: 0.25, dropM: 0.2, leastM: 4.05, slope: 0.02, stepM: 5 } as const
/** 一股道上压着桥的几处：沿它走了多远，承力索最高能离轨面多高 */
type Lids = readonly { readonly m: number; readonly upM: number }[]
const upAt = (lids: Lids | undefined, m: number): number => lids?.reduce((up, own) => Math.min(up, own.upM + Math.abs(own.m - m) * HANG.slope), Infinity) ?? Infinity
const contactAt = (lids: Lids | undefined, m: number): number => Math.min(CONTACT_M, Math.max(HANG.leastM, upAt(lids, m) - HANG.dropM))
type LidAt = (at: Vertex, track?: MainTrack) => number
/** 正线桥和场线自己的桥，梁底多高。自己这股的桥不算 */
function lidsOf(runs: readonly Run[], metro: MetroRoom): LidAt {
  const own = runs.filter(({ track }) => track.bridge), map = createLineMap(own.map(({ track, spots }) => spots.map(({ x, y, z }) => ({ x, y, z, id: track.id }))))
  return (at, track) => Math.min(metro.lidAt(at), lidOver(map.around(at, LID.reachM, at.y + LID.clearM + LID.yardM, 99).filter(({ a }) => a.id !== track?.id), at, LID.yardM))
}
/** 每股道哪几处要压低。桥离接头近，压低的一截接着往邻股传，接头处两边一样高 */
function* hungUnder(runs: readonly Run[], lidAt: LidAt): Generator<void, ReadonlyMap<number, Lids>> {
  const wired = runs.filter(({ track }) => track.power === 'overhead'), out = new Map<number, { readonly m: number; readonly upM: number }[]>(), nodes = new Map<number, number>()
  for (const { track, spots } of wired) { yield; spots.slice(1).forEach((b, i) => {
    const a = spots[i] ?? b, count = Math.max(1, Math.ceil((b.m - a.m) / HANG.stepM))
    for (let k = 0; k <= count; k++) { const t = k / count, y = a.y + (b.y - a.y) * t, upM = lidAt({ x: a.x + (b.x - a.x) * t, y, z: a.z + (b.z - a.z) * t }, track) - y - HANG.gapM; if (upM < CARRIER_M) out.set(track.id, [...out.get(track.id) ?? [], { m: a.m + (b.m - a.m) * t, upM }]) }
  }) }
  if (!out.size) return out
  const tracks = [...new Map(wired.map(({ track }) => [track.id, track])).values()].map(({ id, ends, points }) => ({ id, ends: [[ends[0], 0], [ends[1], lengthOf(points)]] as const }))
  for (let isMoving = true; isMoving;) {
    isMoving = false
    for (const { id, ends } of tracks) for (const [node, m] of ends) {
      const upM = upAt(out.get(id), m), its = nodes.get(node) ?? Infinity
      if (node < 0) continue
      if (upM < Math.min(its, CARRIER_M) - 0.01) { nodes.set(node, upM); isMoving = true }
      else if (its < upM - 0.01) { out.set(id, [...out.get(id) ?? [], { m, upM: its }]); isMoving = true }
    }
  }
  return out
}

/** 支柱半边宽连余量；给地铁让位时最多往外推多远 */
const POST_M = 0.25, PUSH_M = 14
interface Across { readonly at: number; readonly isWired: boolean; /** 接触线离轨面 */ readonly wireM: number }
interface Run { readonly track: MainTrack; readonly spots: readonly Spot[]; readonly lids?: Lids }
/** 门架：每隔 SPAN_M 一道，跨过并排的几股；太宽就在股道之间的空当里加一根支柱 */
function* gantriesOf(runs: readonly Run[], { coverAt, metro }: MainRailData, isNear: (at: Flat) => boolean, lidAt?: LidAt): Generator<void, Box[]> {
  const out: Box[] = [], done: { readonly at: Spot; readonly from: number; readonly to: number }[] = []
  const local = (at: Spot, p: Flat): readonly [number, number] => { const dx = p.x - at.x, dz = p.z - at.z, sin = Math.sin(at.heading), cos = Math.cos(at.heading); return [dx * sin - dz * cos, dx * cos + dz * sin] }
  for (const { track, spots, lids } of runs) if (track.power === 'overhead') for (const at of spots.filter((p, i) => isNear(p) && Math.floor(p.m / SPAN_M) !== Math.floor((spots[i - 1]?.m ?? -1) / SPAN_M))) {
    if (done.some((one) => { const [along, across] = local(one.at, at); return Math.abs(along) < SPAN_M * 0.6 && across > one.from - 1 && across < one.to + 1 })) continue
    const crossed: Across[] = runs.flatMap((other) => (other.track === track ? [] : other.spots).flatMap((p, i): Across[] => {
      const q = other.spots[i + 1]
      if (!q || Math.abs(p.x - at.x) + Math.abs(p.z - at.z) > 160) return []
      const [a0, c0] = local(at, p), [a1, c1] = local(at, q)
      if ((a0 < 0) === (a1 < 0)) return []
      const t = a0 / (a0 - a1), y = p.y + (q.y - p.y) * t
      return Math.abs(y - at.y) > 2 ? [] : [{ at: c0 + (c1 - c0) * t, isWired: other.track.power === 'overhead', wireM: y - at.y + contactAt(other.lids, p.m + (q.m - p.m) * t) }]
    })).concat({ at: 0, isWired: true, wireM: contactAt(lids, at.m) }).sort((p, q) => p.at - q.at)
    // 桥上的支柱立在桥面上，地面的立在地上
    const footM = track.bridge ? TOP_M : -at.y, isBlocked = (c: number): boolean => metro?.hits(beside(at, c, 0), METRO_HALF_M + POST_M, at.y + footM, at.y + BEAM_M) ?? false
    // 边上紧挨着地铁，支柱就再往外立，跨到地铁那一边去
    const postAt = (c: number, sign: number): number => { let best = c; while (isBlocked(best) && Math.abs(best - c) < PUSH_M) best += sign * 0.5; return best }
    // 只留和这一股连着的：隔开 14 m 以上，多半中间是别的东西
    let group = 0
    const groups = crossed.map((one, i) => (one.at - (crossed[i - 1]?.at ?? one.at) < 14 ? group : ++group)), mine = groups[crossed.findIndex((one) => one.at === 0)], own = crossed.filter((_, i) => groups[i] === mine), from = postAt((own[0]?.at ?? 0) - 3.1, -1), to = postAt((own.at(-1)?.at ?? 0) + 3.1, 1)
    done.push({ at, from, to })
    yield
    // 地铁桥底下立不下门架，导线从桥下穿过去
    if (Array.from({ length: Math.ceil((to - from) / 5) + 1 }, (_, i) => beside(at, Math.min(to, from + i * 5), 0)).some((p) => Math.min(coverAt(p) - UNDER_METRO_M, lidAt?.(p) ?? Infinity) < at.y + BEAM_M + 0.4)) continue
    // 推出去这么远还立不下，也从底下穿过去
    if (isBlocked(from) || isBlocked(to)) continue
    const posts = [from]
    own.forEach(({ at: q }, i) => { const p = own[i - 1]?.at ?? q; if (q - p > 4.6 && q - (posts.at(-1) ?? from) > 22) if (!isBlocked((p + q) / 2)) posts.push((p + q) / 2) })
    // 单股、双股：一边一根，不搭横梁也行；横梁统一画，省得分两套
    posts.push(to)
    for (const c of posts) out.push({ ...beside(at, c, footM), wide: 0.32, high: BEAM_M + 0.3 - footM, long: 0.32, heading: at.heading })
    out.push({ ...beside(at, (from + to) / 2, BEAM_M), wide: to - from, high: 0.4, long: 0.28, heading: at.heading })
    for (const { at: c, isWired, wireM } of own) if (isWired) out.push({ ...beside(at, c, isShanghai() ? wireM : CONTACT_M), wide: 0.07, high: BEAM_M - (isShanghai() ? wireM : CONTACT_M), long: 0.07, heading: at.heading })
  }
  return out
}

/** 最长一条边的走向：站台是长条，沿它排柱子 */
function longWay(ring: readonly Flat[]): number {
  return ring.reduce((best, p, i) => { const q = ring[(i + 1) % ring.length] ?? p, longM = Math.hypot(q.x - p.x, q.z - p.z); return longM > best.longM ? { longM, heading: Math.atan2(q.x - p.x, p.z - q.z) } : best }, { longM: 0, heading: 0 }).heading
}
/** 站台外圈。只有一条线的往两边展开，碰到股道就收窄 */
function standOf({ shape, points }: MainPlatform, map: ReturnType<typeof createLineMap>): readonly Flat[] {
  if (shape === 'area') return points
  let halfM = STAND_WIDE_M / 2
  while (halfM > 0.8 && points.some((p) => { const reachM = halfM + STAND_CLEAR_M; return passes(map.around(p, reachM, -99, 99), p, reachM, -99, 99) })) halfM -= 0.1
  const row = (sign: number) => points.map((p, i) => { const a = points[i - 1] ?? p, b = points[i + 1] ?? p, longM = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: p.x - sign * halfM * (b.z - a.z) / longM, z: p.z + sign * halfM * (b.x - a.x) / longM } })
  return [...row(1), ...row(-1).reverse()]
}
type Span = readonly [number, number]
function* platformOf(ring: readonly Flat[], isRoofed: MainRailData['isRoofed'], hits: MetroRoom['hits']): Generator<void, { readonly quads: Quad[]; readonly boxes: Box[] }> {
  const heading = longWay(ring), sin = Math.sin(heading), cos = Math.cos(heading), middle = ring.reduce((sum, p) => ({ x: sum.x + p.x / ring.length, z: sum.z + p.z / ring.length }), { x: 0, z: 0 })
  const localOf = (p: Flat): readonly [number, number] => [(p.x - middle.x) * cos + (p.z - middle.z) * sin, (p.x - middle.x) * sin - (p.z - middle.z) * cos]
  const quads: Quad[] = [], boxes: Box[] = [], floorM = RAIL_M + PLATFORM_M, topM = floorM + ROOF_M, local = ring.map(localOf), along = local.map(([, m]) => m), from = Math.min(...along), longM = Math.max(...along) - from, count = Math.ceil(longM / BAY_M)
  const cityOf = (c: number, m: number, y = 0): Vertex => ({ x: middle.x + cos * c + sin * m, y, z: middle.z + sin * c - cos * m })
  /** 站台在这一处从哪边到哪边 */
  const cut = (m: number): readonly [number, number] => {
    const hits = local.flatMap(([c0, m0], i) => { const [c1, m1] = local[(i + 1) % local.length] ?? [c0, m0]; return (m0 < m) === (m1 < m) ? [] : [c0 + (c1 - c0) * (m - m0) / (m1 - m0)] })
    return [Math.min(...hits), Math.max(...hits)]
  }
  /** 站台这一处从 low 到 high 这一截里，给地铁让完还剩哪一段。地铁从中间穿过去的，留宽的那半边 */
  const roomIn = ([c0, c1]: Span, m: number, low: number, high: number): Span => {
    let best: Span = [0, 0], from: number | null = null
    const count = Math.max(1, Math.ceil((c1 - c0) / 0.2))
    for (let i = 0; i <= count + 1; i++) {
      const c = c0 + (c1 - c0) * i / count, isFree = i <= count && !hits(cityOf(c, m), METRO_HALF_M, low, high)
      if (isFree) from ??= c
      else if (from !== null) { const to = c0 + (c1 - c0) * (i - 1) / count; if (to - from > best[1] - best[0]) best = [from, to]; from = null }
    }
    return best
  }
  // 外圈每个角的前后都切一刀，宽窄变化照原样，不会斜着盖到股道上
  const cuts = [...along.flatMap((m) => [m - 0.05, m + 0.05]), ...Array.from({ length: count }, (_, i) => from + longM * i / count)].filter((m) => m > from && m < from + longM).sort((a, b) => a - b)
  for (const [i, m1] of cuts.slice(1).entries()) {
    yield
    const m0 = cuts[i] ?? m1, [a0, a1] = cut(m0), [b0, b1] = cut(m1), wide = Math.min(a1 - a0, b1 - b0), middleC = (a0 + a1 + b0 + b1) / 4, m = (m0 + m1) / 2
    if (m1 - m0 < 0.01 || wide <= 0) continue
    const slab = (y: number, low: number, top: number, face: number): number | null => {
      const side = (c: number, d: number, p: number, q: number, normal: Quad['normal']) => quads.push({ corners: [cityOf(c, p, low), cityOf(d, q, low), cityOf(d, q, y), cityOf(c, p, y)], normal, at: [[0, p], [0, q], [1, q], [1, p]], part: face })
      const put = ([a0, a1]: Span, [b0, b1]: Span, m0: number, m1: number, isFirst: boolean, isLast: boolean): void => {
        quads.push({ corners: [cityOf(a0, m0, y), cityOf(b0, m1, y), cityOf(b1, m1, y), cityOf(a1, m0, y)], normal: [0, 1, 0], at: [[a0, m0], [b0, m1], [b1, m1], [a1, m0]], part: top })
        side(a0, b0, m0, m1, [-cos, 0, -sin]); side(a1, b1, m0, m1, [cos, 0, sin])
        if (isFirst) side(a0, a1, m0, m0, [-sin, 0, cos])
        if (isLast) side(b0, b1, m1, m1, [sin, 0, -cos])
      }
      const isEnd = i === cuts.length - 2, reachM = Math.max(a1, b1) - middleC + METRO_HALF_M + (m1 - m0) / 2
      if (!hits(cityOf(middleC, m), reachM, low, y)) { put([a0, a1], [b0, b1], m0, m1, i === 0, isEnd); return middleC }
      // 挨着地铁：切细了一片片让，车从旁边过得去。收得不剩什么的几片不画
      const n = Math.ceil((m1 - m0) / 2), rows = Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return roomIn([a0 + (b0 - a0) * t, a1 + (b1 - a1) * t], m0 + (m1 - m0) * t, low, y) })
      const isKept = (k: number): boolean => { const p = rows[k], q = rows[k + 1]; return p !== undefined && q !== undefined && Math.min(p[1], q[1]) - Math.max(p[0], q[0]) >= LEAST_STAND_M }
      rows.slice(1).forEach((q, k) => { const p = rows[k]; if (p && isKept(k)) put(p, q, m0 + (m1 - m0) * k / n, m0 + (m1 - m0) * (k + 1) / n, k === 0 ? i === 0 : !isKept(k - 1), k === n - 1 ? isEnd : !isKept(k + 1)) })
      const [from, to] = rows[Math.floor(n / 2)] ?? [0, 0]
      return to - from < LEAST_STAND_M ? null : (from + to) / 2
    }
    slab(floorM, 0, PART.tile, PART.edge)
    // 太窄的站台撑不起雨棚。有没有雨棚资料里没写，画的是示意。柱子一排立在中间
    if (wide < 4.5 || isRoofed(cityOf(middleC, m))) continue
    const postC = slab(topM, topM - 0.5, PART.roof, PART.roof)
    if (postC !== null && m1 - m0 > 6 && !hits(cityOf(postC, m), METRO_HALF_M + POST_M, floorM, topM)) boxes.push({ ...cityOf(postC, m, floorM), wide: 0.5, high: ROOF_M - 0.3, long: 0.5, heading })
  }
  return { quads, boxes }
}

/** 道岔旁边的转辙机箱、尽头的车挡。照资料的位置，样子是示意 */
function pointBoxes({ kind, at }: MainPoint, runs: readonly Run[]): Box[] {
  let best: Spot | undefined, bestM = 40, end = 1, share = 1
  for (const { track, spots } of runs) spots.forEach((p, i) => { const awayM = Math.hypot(p.x - at.x, p.z - at.z); if (awayM < bestM) { best = p; bestM = awayM; share = railAtOf(track) / RAIL_AT_M; end = i === 0 ? -1 : 1 } })
  if (!best || kind === 'crossing') return []
  const here: Spot = { ...best, x: at.x, z: at.z }
  // 库门：墙上一个黑洞，宽高是常见的单股库门，示意
  if (kind === 'door') return [{ ...here, y: 0, wide: 4.2, high: 5.4, long: 1, heading: here.heading, ink: 'dark' }]
  if (kind === 'switch') return [{ ...beside(here, 2 * share, TOP_M - 0.05), wide: 0.5, high: 0.4, long: 1.1, heading: here.heading }]
  const back = (m: number): Spot => ({ ...here, x: here.x - Math.sin(here.heading) * m * end, z: here.z + Math.cos(here.heading) * m * end })
  return [
    ...[-0.75, 0.75].map((c): Box => ({ ...beside(back(0.6), c * share, TOP_M), wide: 0.22, high: 1.3, long: 1.2, heading: here.heading })),
    { ...beside(back(1.3), 0, 0.55), wide: 2.4, high: 0.5, long: 0.25, heading: here.heading, ink: 'red' },
  ]
}

/** 场线的桥和正线层号不同又相交，就是立交。从上面过要让出正线的接触网、承力索和自己的梁厚，从底下过要让出正线的梁厚和车高。前一个数是比正线高多少，后一个是按 35‰ 离开多远才够得着正线，米。推定 */
const OVER = [8, 229] as const, UNDER = [-6.9, 197] as const
/** 立交处中间和车体加桥面的两边；比这还平的是道岔 */
const SPLIT_AT_M = [-4.4, 0, 4.4], SPLIT_SIN = 0.15
/** 够不着的那段比这么多股短轨接起来还短 */
const SPLIT_ROUNDS = 20
/** 场线该多高。和正线立交的，交叉处定死；旁边按坡度够不着正线的那一段不再跟正线并排，顺着接头让到邻股 */
function pinsOf(tracks: readonly MainTrack[], crossed: ReadonlyMap<MainTrack, readonly MetroCrossing[]>, metro: MetroRoom | undefined): ReadonlyMap<MainTrack, Pins> {
  /** 从每个接头往外，还有多远够不着；一圈圈往邻股传 */
  const left = new Map<string | number, number>(), leftAt = (at: string | number) => left.get(at) ?? -1, keep = (at: string | number, m: number) => left.set(at, Math.max(leftAt(at), m))
  const own = tracks.filter(({ owner }) => owner === 'metro').map((track) => ({ track, ends: endsOf(track), longM: lengthOf(track.points), split: (track.bridge && crossed.get(track) || []).flatMap(({ m, y, sin, layer = track.layer }) => {
    const [riseM, farM] = track.layer > layer ? OVER : UNDER
    return layer === track.layer || sin < SPLIT_SIN ? [] : SPLIT_AT_M.map((c) => ({ m: m + c / sin, y: y + riseM, farM }))
  }) }))
  for (let i = 0; i < SPLIT_ROUNDS; i++) for (const { ends: [a, b], longM, split } of own) {
    for (const { m, farM } of split) { keep(a, farM - m); keep(b, farM - longM + m) }
    keep(a, leftAt(b) - longM); keep(b, leftAt(a) - longM)
  }
  return new Map(own.map(({ track, ends: [a, b], longM, split }) => [track, split.length ? split : metro?.alongside(finer(track.points, 10), track.bridge ? track.layer : undefined).filter(({ m }) => m >= leftAt(a) && longM - m >= leftAt(b)) ?? []]))
}

/** 和镜头在哪无关的部分，一批数据只算一次 */
export interface MainRailPlan { readonly data: MainRailData; readonly runs: readonly Run[]; readonly stands: readonly { readonly ring: readonly Flat[]; readonly quads: readonly Quad[]; readonly boxes: readonly Box[] }[]; readonly parked: readonly Parked[]; readonly lidAt?: LidAt }
export function planMainRail(data: MainRailData): MainRailPlan {
  const steps = planSteps(data)
  for (;;) { const step = steps.next(); if (step.done) return step.value }
}
/** 分成小步，开车时换一批格子每帧只算一点。整份一口气算完要二十多毫秒，那一帧就掉了 */
export function* planSteps(data: MainRailData): Generator<void, MainRailPlan> {
  const { metro } = data, above = data.tracks.filter(({ tunnel }) => !tunnel), open = metro ? joined(above, metro.joinAt) : above, met = new Map<MainTrack, readonly Flat[]>(), crossed = new Map<MainTrack, readonly MetroCrossing[]>()
  for (const [i, track] of open.entries()) { met.set(track, data.roadsOn(above[i] ?? track)); crossed.set(track, metro?.crossed(track.points) ?? []); yield }
  // 桥跨过贴着地的地铁，和跨过路一样要让出净空
  const deckAt = (track: MainTrack) => pinAt(track).find(({ farM }) => farM)?.y ?? Math.max(deckOf(track, (met.get(track) ?? []).length > 0), ...(track.bridge ? (crossed.get(track) ?? []).filter(({ y }) => y < LOW_METRO_M).map(({ y }) => y + OVER_ROAD_M) : []))
  const overAt = (track: MainTrack) => (track.bridge ? [] : overOf(crossed.get(track) ?? [])), pins = pinsOf(open, crossed, metro), pinAt = (track: MainTrack) => pins.get(track) ?? [], levels = open.flatMap((track) => (track.bridge ? [] : met.get(track) ?? [])), caps = new Map<MainTrack, Pins>()
  yield
  if (isShanghai() && metro) for (const track of open) if (track.owner !== 'metro' && !track.bridge) { caps.set(track, metro.alongside(finer(track.points, 10), undefined, METRO_HALF_M + CROWN_M)); yield }
  const heights = endHeights(open, deckAt, metro?.joinAt, overAt, pinAt, (track) => caps.get(track) ?? [])
  yield
  const laid: Run[] = []
  for (const track of open) {
    const spots = spotsOf(track, heights, deckAt(track), levels, overAt(track), pinAt(track))
    laid.push(...(track.bridge ? [{ spots, isBridge: true }] : stretchesOf(spots, crossed.get(track) ?? [], met.get(track) ?? [])).map((own) => (own.isBridge
      ? { track: track.bridge ? track : { ...track, bridge: true }, spots: roomed(track.owner === 'metro' && metro?.isLevelled ? opened(own.spots, metro) : own.spots, metro && (({ x, y, z }, heading) => metro.sides({ x, z }, heading, y + TOP_M - DECK_THICK_M, y + TOP_M + 0.35)), METRO_HALF_M).map((s) => (track.owner === 'metro' && s.roomM ? { ...s, roomM: [openSide(s.roomM[0]), openSide(s.roomM[1])] as const } : s)) }
      : { track, spots: track.owner === 'metro' ? own.spots.map((s) => ({ ...s, roomM: YARD_ROOM_M })) : roomed(own.spots, data.besideAt, BESIDE_M) })))
    yield
  }
  const lidAt = metro && isShanghai() ? lidsOf(laid, metro) : undefined, lids = lidAt && (yield* hungUnder(laid, lidAt)), runs = laid.map((run): Run => { const own = lids?.get(run.track.id); return own ? { ...run, lids: own } : run })
  const lines = runs.map(({ spots }) => spots), map = createLineMap(lines)
  // 接着地铁走的那一股，停在尽头的车还占着一截，站台照样要让。机场线虹桥2号航站楼站，地图上的站台边离股道中线只有 1.1 到 1.45 m，车半宽就有 1.65 m。退到 METRO_HALF_M，推定
  // joined 只给接着地铁的几股换新对象，凭这个认
  const onward = createLineMap(isShanghai() ? runs.flatMap(({ track, spots }) => (track.bridge || above.includes(track) ? [] : [spots])) : [])
  const hits: MetroRoom['hits'] = (at, reachM, low, high) => metro?.hits(at, reachM, low, high) || passes(onward.around(at, reachM, low, high), at, reachM, low, high)
  yield
  const stands: MainRailPlan['stands'][number][] = []
  for (const one of data.platforms) { const ring = standOf(one, map); yield; stands.push({ ring, ...yield* platformOf(ring, data.isRoofed, hits) }) }
  return { data, runs, ...(lidAt && { lidAt }), parked: parkedOn(runs.filter(({ track }) => track.owner === 'metro' && !track.bridge).map(({ track, spots }) => ({ spots, roads: data.roadsOn(track) })), lines, metro, RAIL_M), stands }
}

/** 这一处四周该画的东西：近的先画，到上限为止，所以一大片编组场也不会超。远处只留道床，轨线由着色器画 */
export interface MainRailParts { readonly quads: readonly Quad[]; readonly boxes: readonly Box[] }
export function mainRailAround(plan: MainRailPlan, focus: Flat): MainRailParts {
  const steps = mainRailSteps(plan, focus)
  for (;;) { const step = steps.next(); if (step.done) return step.value }
}
/** 分成小步，开车时每帧只做一点 */
export function* mainRailSteps({ data, runs, stands, parked, lidAt }: MainRailPlan, focus: Flat): Generator<void, MainRailParts> {
  const away = (p: Flat): number => Math.hypot(p.x - focus.x, p.z - focus.z), pieces: { readonly awayM: number; readonly quads: readonly Quad[] }[] = [], piers: Box[] = []
  let count = 0
  for (const { track, spots, lids } of runs) { if (count++ % 24 === 23) yield; spots.forEach((a, i) => {
    const b = spots[i + 1], awayM = Math.min(away(a), b ? away(b) : Infinity)
    if (!b || awayM > REACH.bed) return
    // 道岔处两股叠在一起，按编号错开几毫米，不闪
    pieces.push({ awayM, quads: bedOf(a, b, (track.id % 5) * 0.004, track.bridge, railAtOf(track) / RAIL_AT_M, data.metro?.isLevelled === true, awayM < GIRDER.nearM) })
    if (awayM < REACH.rail) pieces.push({ awayM: awayM + 200, quads: railsOf(a, b, railAtOf(track)) })
    if (awayM < REACH.wire && track.power === 'overhead') pieces.push({ awayM: awayM + 300, quads: wiresOf(a, b, data.coverAt, lids) })
    if (track.bridge && a.y > 3 && !data.metro?.hits(a, METRO_HALF_M + 1.3, 0, a.y + TOP_M - DECK_THICK_M)) piers.push({ x: a.x, y: 0, z: a.z, wide: 2.2, high: a.y + TOP_M - DECK_THICK_M, long: 1.4, heading: a.heading, ink: 'pale' })
  }) }
  yield
  const near = stands.map((one) => ({ awayM: Math.min(...one.ring.map(away)), ...one })).filter(({ awayM }) => awayM < REACH.bed), quads: Quad[] = []
  pieces.push(...near, ...parked.map(({ at, quads }) => ({ awayM: away(at), quads })).filter(({ awayM }) => awayM < REACH.bed))
  for (const piece of pieces.sort((a, b) => a.awayM - b.awayM)) { if (quads.length + piece.quads.length > MOST.quads) break; quads.push(...piece.quads) }
  yield
  const nearRuns = runs.map(({ spots, ...own }) => ({ ...own, spots: spots.filter((p) => away(p) < REACH.post + EDGE_M) })).filter(({ spots }) => spots.length > 1)
  const boxes = [...yield* gantriesOf(nearRuns, data, (at) => away(at) < REACH.post, lidAt), ...piers, ...near.flatMap((one) => one.boxes), ...data.points.filter(({ at }) => away(at) < REACH.rail).flatMap((point) => pointBoxes(point, nearRuns))]
  return { quads, boxes: boxes.sort((a, b) => away(a) - away(b)).slice(0, MOST.boxes) }
}
