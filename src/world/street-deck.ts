import { BufferAttribute, BufferGeometry, type ShaderMaterial } from 'three'
import { isShanghai } from '../line/city-facts.ts'
import type { DugPier } from '../line/pier-plan.ts'
import type { RoadDeckPoint } from '../line/road-decks.ts'
import type { Block } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import { cellKey, type Flat, type Point } from './city-geometry.ts'
import { CUT_FACE, make, OPEN_COVER, OVER_HOLE, PALETTE, rgb, type CityUniforms } from './city-material.ts'
import { pointOn, type Street, type StreetPoint } from './city-street-plan.ts'
import { snowOn } from './snow.ts'
import { DECK_PAINT, LAYOUT } from './street-paint.ts'

// 高架路和匝道。资料里每条线是单向一幅，照各自的宽度和车道数画，两幅之间露出缝，各有各的防撞墙。
// 主体是全城一张网格；镜头附近再加沥青标线、防撞墙和导流线。列车上方的一截剖开，切口画成实心的混凝土断面。

/** 一幅桥面。编号小的在先：宽的先来，窄的汇到它身上 */
export interface DeckLine extends Street { readonly points: readonly RoadDeckPoint[] }
const STEP_M = 10
/** 护栏里侧到最近的车道至少留这么多 */
const SHOULDER_M = 0.65, WALL_M = 0.42, WALL_HIGH_M = 0.92
/** 街道抬起来的桥，梁薄一点，下面才过得了车；路面由街道那一层画，见 street-over.ts */
export const isStreetDeck = ({ points }: Pick<DeckLine, 'points'>): boolean => points[0]?.lanes === 0
const depthOf = (halfM: number, isStreet: boolean): number => (isStreet ? 0.95 : 1.15 + halfM * 0.1)
/** 桥底平的一截占半幅的这么多，往外斜着收上去；外沿还有护栏垂下来 */
const FOOT = 0.56, SKIRT_M = 0.55
/** (x, z) 正上方的桥底多高，不在这幅桥底下是 null */
export function undersideAt(points: readonly RoadDeckPoint[], { x, z }: Flat): number | null {
  let low = Infinity
  points.forEach((b, i) => {
    const a = points[i - 1]
    if (!a) return
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))), awayM = Math.hypot(a.x + dx * t - x, a.z + dz * t - z), halfM = a.halfM + (b.halfM - a.halfM) * t
    if (awayM > halfM + 0.03) return
    const y = a.y + (b.y - a.y) * t, deepM = depthOf(halfM, a.lanes === 0), slopeM = y - deepM * Math.min(1, (halfM - awayM) / (halfM * (1 - FOOT)))
    low = Math.min(low, awayM > halfM - WALL_M ? Math.min(slopeM, y - SKIRT_M) : slopeM)
  })
  return low === Infinity ? null : low
}

// ---- 找旁边的线 ----

/** 一条线上的一截 */
interface Piece { readonly a: Point; readonly b: Point }
interface Beside { readonly line: number; readonly m: number; readonly y: number; /** 在右边多远，左边为负 */ readonly sideM: number; readonly turnRad: number }
/** 这几截里有没有从 (x, z) 旁边不到 reachM 处过、那里又高过 lowM 低于 highM 的 */
export function passes(pieces: readonly Piece[], { x, z }: Flat, reachM: number, lowM: number, highM: number): boolean {
  for (const { a, b } of pieces) {
    const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0, y = a.y + (b.y - a.y) * t
    if (y > lowM && y < highM && Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < reachM) return true
  }
  return false
}
/** 一批线，按格子找得到一点旁边有哪几条 */
export function createLineMap<P extends Point>(lines: readonly (readonly P[])[]) {
  const CELL_M = 48, cells = new Map<number, number[]>(), keyOf = (i: number, j: number) => i * 100_003 + j, cellOf = (v: number) => Math.floor(v / CELL_M), miles: number[][] = []
  lines.forEach((line, k) => {
    const at = [0]
    miles.push(at)
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]
      if (!a || !b) continue
      at.push((at[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.z - a.z))
      for (let x = cellOf(Math.min(a.x, b.x)); x <= cellOf(Math.max(a.x, b.x)); x++) for (let z = cellOf(Math.min(a.z, b.z)); z <= cellOf(Math.max(a.z, b.z)); z++) { const key = keyOf(x, z), own = cells.get(key); if (own) own.push(k, i); else cells.set(key, [k, i]) }
    }
  })
  return {
    /** 离 (x, z) 不到 reachM、高低又够得着 lowM 到 highM 的几截。先收好再挨处问 passes，不必每处都翻格子 */
    around({ x, z }: Flat, reachM: number, lowM: number, highM: number, except = -1): { readonly a: P; readonly b: P }[] {
      const out: { readonly a: P; readonly b: P }[] = [], seen = new Set<number>()
      for (let i = cellOf(x - reachM); i <= cellOf(x + reachM); i++) for (let j = cellOf(z - reachM); j <= cellOf(z + reachM); j++) {
        const own = cells.get(keyOf(i, j))
        if (own) for (let n = 0; n < own.length; n += 2) {
          const k = own[n] ?? 0, at = own[n + 1] ?? 1, a = lines[k]?.[at - 1], b = lines[k]?.[at]
          if (k === except || !a || !b || (a.y < lowM && b.y < lowM) || (a.y > highM && b.y > highM) || seen.has(k * 4096 + at)) continue
          if (Math.max(a.x, b.x) < x - reachM || Math.min(a.x, b.x) > x + reachM || Math.max(a.z, b.z) < z - reachM || Math.min(a.z, b.z) > z + reachM) continue
          seen.add(k * 4096 + at)
          out.push({ a, b })
        }
      }
      return out
    },
    /** 每条线只报最近的一处；投影落在端点外面的不算 */
    beside(p: StreetPoint, reachM: number, except = -1): Beside[] {
      const best = new Map<number, Beside>(), c = Math.cos(p.turnRad), s = Math.sin(p.turnRad), far = new Set<number>()
      for (let x = cellOf(p.x - reachM); x <= cellOf(p.x + reachM); x++) for (let z = cellOf(p.z - reachM); z <= cellOf(p.z + reachM); z++) {
        const own = cells.get(keyOf(x, z))
        if (own) for (let n = 0; n < own.length; n += 2) {
          const k = own[n] ?? 0, i = own[n + 1] ?? 1, seen = k * 4096 + i
          if (k === except || far.has(seen)) continue
          far.add(seen)
          const a = lines[k]?.[i - 1], b = lines[k]?.[i]
          if (!a || !b) continue
          const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / square)) : 0, ox = a.x + dx * t - p.x, oz = a.z + dz * t - p.z, sideM = oz * c - ox * s
          if (Math.abs(ox * c + oz * s) > 4 || Math.abs(sideM) > reachM || Math.abs(best.get(k)?.sideM ?? Infinity) <= Math.abs(sideM)) continue
          best.set(k, { line: k, m: (miles[k]?.[i - 1] ?? 0) + Math.sqrt(square) * t, y: a.y + (b.y - a.y) * t, sideM, turnRad: Math.atan2(dz, dx) })
        }
      }
      return [...best.values()]
    },
  }
}

/** 一点离最近的桥面外沿多远，最多答到 mostM，在桥面底下是 0 */
export function awayFromDecks(decks: readonly DeckLine[]): (at: Flat, mostM: number) => number {
  const map = createLineMap(decks.map(({ points }) => points)), wideM = decks.reduce((most, { points }) => points.reduce((m, { halfM }) => Math.max(m, halfM), most), 0)
  return ({ x, z }, mostM) => map.around({ x, z }, wideM + mostM, -Infinity, Infinity).reduce((least, { a, b }) => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    return Math.max(0, Math.min(least, Math.hypot(a.x + dx * t - x, a.z + dz * t - z) - Math.max(a.halfM, b.halfM)))
  }, mostM)
}

// ---- 每一处的断面 ----

/** 从左到右：沥青铺到哪里、车道占哪里、哪边有护栏、哪边是导流线。横向都从中线量，右为正 */
export interface Shape { readonly halfM: number; readonly lanes: number; readonly laneM: number; readonly left: number; readonly right: number; readonly wallL: boolean; readonly wallR: boolean; readonly goreL: boolean; readonly goreR: boolean; /** 旁边隔多远是另一幅，没有是 Infinity */ readonly freeL: number; readonly freeR: number }
export interface Decks { shapeAt(deck: DeckLine, m: number): Shape; /** 第 lane 组（0 靠右）的车道中线离桥面中线多远 */ laneOffM(deck: DeckLine, m: number, lane: 0 | 1, pick: number): number }

function sizeAt({ points, at }: DeckLine, m: number): { readonly halfM: number; readonly lanes: number; readonly laneM: number } {
  let i = 1
  while (i < points.length - 1 && (at[i] ?? 0) < m) i++
  const a = points[i - 1], b = points[i], fromM = at[i - 1] ?? 0, t = Math.max(0, Math.min(1, (m - fromM) / Math.max(0.01, (at[i] ?? 0) - fromM))), halfM = a && b ? a.halfM + (b.halfM - a.halfM) * t : 6, // 收窄的一截先收掉一条车道，不把几条都挤窄
    lanes = Math.max(1, Math.min(a?.lanes ?? 1, Math.floor((halfM * 2 - (WALL_M + SHOULDER_M) * 2) / 2.9)))
  return { halfM, lanes, laneM: Math.min(3.75, (halfM * 2 - (WALL_M + SHOULDER_M) * 2) / lanes) }
}
export function createDecks(decks: readonly DeckLine[]): Decks {
  const map = createLineMap(decks.map(({ points }) => points)), indexOf = new Map(decks.map(({ id }, i) => [id, i])), kept = new Map<string, Shape>()
  function measure(deck: DeckLine, m: number): Shape {
    const own = indexOf.get(deck.id) ?? -1, p = pointOn(deck, m), size = sizeAt(deck, m), { halfM, lanes, laneM } = size, laneHalfM = lanes * laneM / 2
    let left = -halfM, right = halfM, wallL = true, wallR = true, goreL = false, goreR = false, freeL = Infinity, freeR = Infinity
    for (const other of map.beside(p, 24, own)) {
      const there = decks[other.line]
      if (!there || Math.abs(other.y - p.y) > 1.8 || Math.abs(Math.cos(other.turnRad - p.turnRad)) < 0.7) continue
      const its = sizeAt(there, other.m), from = other.sideM - its.halfM, to = other.sideM + its.halfM, isRight = other.sideM > 0
      if (isRight) freeR = Math.min(freeR, from - halfM); else freeL = Math.min(freeL, -halfM - to)
      if (from < halfM - 0.1 && to > halfM - WALL_M) wallR = false
      if (to > -halfM + 0.1 && from < -halfM + WALL_M) wallL = false
      if (other.line > own) continue
      // 对方在先：它的沥青照旧，自己只画露在外面的；两边车道线之间画导流线
      const itsLanes = its.lanes * its.laneM / 2, edge = isRight ? other.sideM - itsLanes : other.sideM + itsLanes
      if (from <= left && to >= right) { left = right = 0; continue }
      if (from >= halfM || to <= -halfM) continue
      if (isRight) { right = Math.min(right, Math.max(left, edge)); goreR = edge > laneHalfM + 0.3 } else { left = Math.max(left, Math.min(right, edge)); goreL = edge < -laneHalfM - 0.3 }
    }
    return { halfM, lanes, laneM, left, right, wallL, wallR, goreL, goreR, freeL, freeR }
  }
  const shapeAt = (deck: DeckLine, m: number): Shape => {
    const k = Math.max(0, Math.round(Math.min(m, deck.lengthM) / STEP_M)), key = `${deck.id}:${k}`, own = kept.get(key)
    if (own) return own
    if (kept.size > 30_000) kept.clear()
    const shape = measure(deck, Math.min(deck.lengthM, k * STEP_M))
    kept.set(key, shape)
    return shape
  }
  const centre = ({ lanes, laneM }: Pick<Shape, 'lanes' | 'laneM'>, lane: 0 | 1, pick: number): number => {
    const many = lane === 0 ? Math.ceil(lanes / 2) : Math.max(1, Math.floor(lanes / 2)), own = lane === 0 ? Math.floor(pick * many) : lanes - 1 - Math.floor(pick * many)
    return lanes * laneM / 2 - (Math.max(0, own) + 0.5) * laneM
  }
  return { shapeAt, laneOffM: (deck, m, lane, pick) => { const t = m % STEP_M / STEP_M, a = centre(sizeAt(deck, m - m % STEP_M), lane, pick), b = centre(sizeAt(deck, m - m % STEP_M + STEP_M), lane, pick); return a + (b - a) * t } }
}

// ---- 网格 ----

/** 主体和护栏的面：桥面、混凝土、护栏 */
const SKIN = { top: 0, slab: 1, wall: 2 } as const
/** 沥青和标线比桥面主体高出这么多 */
const PAINT_UP_M = 0.07
class Body {
  readonly position: number[] = []
  readonly normal: number[] = []
  /** 离中线、里程、半宽、哪一种 */
  readonly skin: number[] = []
  /** 这一处桥面多高。剖口按它揭，整个断面一起画或一起不画，不会揭掉路面留下桥底 */
  readonly deckY: number[] = []
  readonly index: number[] = []
  add(x: number, y: number, z: number, normal: readonly [number, number, number], deckY: number, ...skin: readonly [number, number, number, number]): number { this.deckY.push(deckY); this.normal.push(...normal); this.skin.push(...skin); return this.position.push(x, y, z) / 3 - 1 }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['skin', 4], ['deckY', 1]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this[name]), size))
    return geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
}
/** 一排点和上一排之间铺面。pairs 是每一面的两个点，从外面看过去先左后右 */
function strip(body: Body, last: readonly number[] | null, row: readonly number[]): void {
  if (last) for (let k = 0; k < row.length; k += 2) { const a = last[k] ?? 0, b = row[k] ?? 0, c = row[k + 1] ?? 0, d = last[k + 1] ?? 0; body.index.push(a, c, b, a, d, c) }
}
/** 折点上取前后方向的平均 */
const acrossAt = (points: readonly Flat[], i: number): readonly [number, number] => {
  const a = points[i - 1] ?? points[i], p = points[i], b = points[i + 1] ?? points[i]
  if (!a || !p || !b) return [0, 1]
  const from = Math.atan2(p.z - a.z, p.x - a.x), to = Math.atan2(b.z - p.z, b.x - p.x), [q, r] = i === 0 ? [to, to] : i === points.length - 1 ? [from, from] : [from, to], turn = Math.atan2(Math.sin(q) + Math.sin(r), Math.cos(q) + Math.cos(r)), long = 1 / Math.max(0.7, Math.cos((r - q) / 2))
  return [-Math.sin(turn) * long, Math.cos(turn) * long]
}
/** 低到这里就不再架空，两侧落成挡土墙 */
const GROUNDED_M = 3
/** 全城的桥面主体：顶、两侧往里收、底。前后也封口 */
export function deckBodies(decks: readonly Pick<DeckLine, 'points' | 'at'>[]): BufferGeometry {
  const body = new Body()
  for (const { points, at } of decks) {
    let last: number[] | null = null
    points.forEach((p, i) => {
      const [sx, sz] = acrossAt(points, i), m = at[i] ?? 0, isLow = p.y < GROUNDED_M, low = isLow ? -0.3 : p.y - depthOf(p.halfM, p.lanes === 0), footM = isLow ? p.halfM : p.halfM * FOOT, long = Math.hypot(sx, sz) || 1
      const put = (offM: number, y: number, normal: readonly [number, number, number], kind: number) => body.add(p.x + sx * offM, y, p.z + sz * offM, normal, p.y, offM, m, p.halfM, kind), out = (sign: number): readonly [number, number, number] => (isLow ? [sx / long * sign, 0, sz / long * sign] : [sx / long * sign * 0.45, -0.89, sz / long * sign * 0.45])
      const row = [
        put(-p.halfM, p.y, [0, 1, 0], SKIN.top), put(p.halfM, p.y, [0, 1, 0], SKIN.top), put(p.halfM, p.y, out(1), SKIN.slab), put(footM, low, out(1), SKIN.slab),
        put(footM, low, [0, -1, 0], SKIN.slab), put(-footM, low, [0, -1, 0], SKIN.slab), put(-footM, low, out(-1), SKIN.slab), put(-p.halfM, p.y, out(-1), SKIN.slab),
      ]
      strip(body, last, row)
      const ends = i === 0 ? 1 : i === points.length - 1 ? -1 : 0, [a = 0, b = 0, , c = 0, , d = 0] = row
      if (ends === 1) body.index.push(a, c, b, a, d, c); else if (ends === -1) body.index.push(a, b, c, a, c, d)
      last = row
    })
  }
  return body.build()
}

const near = (a: number, b: number, byM: number) => Math.abs(a - b) < byM
const isAlike = (a: Shape, b: Shape): boolean => a.lanes === b.lanes && a.wallL === b.wallL && a.wallR === b.wallR && a.goreL === b.goreL && a.goreR === b.goreR && near(a.halfM, b.halfM, 0.02)
/** 直的、断面没变的几步并成一段 */
function* reaches(deck: DeckLine, decks: Decks, at: Flat, reachM: number): Generator<{ readonly fromM: number; readonly toM: number; readonly a: Shape; readonly b: Shape } | null> {
  const isIn = (m: number) => { const p = pointOn(deck, m); return Math.hypot(p.x - at.x, p.z - at.z) < reachM }
  for (let fromM = 0; fromM < deck.lengthM - 0.5;) {
    let toM = Math.min(deck.lengthM, fromM + STEP_M)
    if (!isIn((fromM + toM) / 2)) { fromM = toM; yield null; continue }
    const a = decks.shapeAt(deck, fromM), p = pointOn(deck, fromM)
    let b = decks.shapeAt(deck, toM)
    while (toM < deck.lengthM && toM - fromM < 80 && isAlike(a, b)) {
      const nextM = Math.min(deck.lengthM, toM + STEP_M), next = decks.shapeAt(deck, nextM), q = pointOn(deck, nextM), k = (toM - fromM) / (nextM - fromM), middle = pointOn(deck, toM)
      if (!isAlike(b, next) || !near(middle.x, p.x + (q.x - p.x) * k, 0.06) || !near(middle.z, p.z + (q.z - p.z) * k, 0.06) || !near(middle.y, p.y + (q.y - p.y) * k, 0.03) || !near(b.left, a.left + (next.left - a.left) * k, 0.12) || !near(b.right, a.right + (next.right - a.right) * k, 0.12)) break
      toM = nextM
      b = next
    }
    yield { fromM, toM, a, b }
    fromM = toM
  }
}
/** 防撞墙立在桥身外沿上：桥身在哪里拐，它就在哪里拐，左右伸出去的方向也一样。只取两头的话，弯桥中间桥身会从墙面里戳出来，侧面看是一条条细黑缝 */
function edgeSpots(deck: DeckLine, fromM: number, toM: number) {
  const { points, at } = deck
  return [fromM, ...at.filter((m) => m > fromM + 0.05 && m < toM - 0.05), toM].map((m) => {
    let i = 1
    while (i < points.length - 1 && (at[i] ?? 0) < m) i++
    const beforeM = at[i - 1] ?? 0, t = Math.max(0, Math.min(1, (m - beforeM) / Math.max(0.01, (at[i] ?? 0) - beforeM))), a = (points[i - 1]?.halfM ?? 0) * (1 - t), b = (points[i]?.halfM ?? 0) * t, halfM = a + b, [ax, az] = acrossAt(points, i - 1), [bx, bz] = acrossAt(points, i)
    return { m, p: pointOn(deck, m), shape: { halfM }, sx: (ax * a + bx * b) / (halfM || 1), sz: (az * a + bz * b) / (halfM || 1) }
  })
}
/** 防撞墙画到多远：再远不到两个像素高，只留桥面的边 */
const WALLS_M = 600
export interface DeckNear { readonly paint: BufferGeometry; readonly walls: BufferGeometry }
/** 镜头附近的沥青、标线、导流线和防撞墙。每算几段让出来一次 */
export function* deckDetail(lines: readonly DeckLine[], decks: Decks, at: Flat, reachM: number): Generator<void, DeckNear> {
  const lists: number[][] = LAYOUT.map(() => []), index: number[] = [], body = new Body()
  let count = 0, sinceLast = 0
  for (const deck of lines) for (const own of reaches(deck, decks, at, reachM)) {
    if (sinceLast++ % 12 === 11) yield
    if (!own) continue
    const { fromM, toM, a, b } = own, spots = ([[fromM, a], [toM, b]] as const).map(([m, shape]) => { const p = pointOn(deck, m), before = pointOn(deck, Math.max(0, m - 1)).turnRad, turn = Math.atan2(Math.sin(before) + Math.sin(p.turnRad), Math.cos(before) + Math.cos(p.turnRad)); return { m, p, shape, sx: -Math.sin(turn), sz: Math.cos(turn) } })
    if (!isStreetDeck(deck) && (a.right - a.left > 0.1 || b.right - b.left > 0.1)) {
      for (const { m, p, shape, sx, sz } of spots) for (const off of [shape.left, shape.right]) {
        ;[[p.x + sx * off, p.y + PAINT_UP_M, p.z + sz * off], [off, m, a.lanes * a.laneM / 2, 0], [a.lanes, a.goreR || b.goreR ? 1 : 0, a.laneM, a.goreL || b.goreL ? 1 : 0], [0, 0, 0, 40], [chance(deck.id, 1, 280), DECK_PAINT]].forEach((values, i) => { lists[i]?.push(...values) })
      }
      index.push(count, count + 2, count + 1, count + 1, count + 2, count + 3)
      count += 4
    }
    const middle = pointOn(deck, (fromM + toM) / 2)
    const edge = isShanghai() ? edgeSpots(deck, fromM, toM) : spots // 别的城的画面先不动
    if (Math.hypot(middle.x - at.x, middle.z - at.z) < WALLS_M) for (const sign of [-1, 1] as const) {
      if (!(sign === 1 ? a.wallR && b.wallR : a.wallL && b.wallL)) continue
      let last: number[] | null = null
      // 从右往左看过去里外相反，换一下先后
      for (const { m, p, shape, sx, sz } of sign === 1 ? edge : [...edge].reverse()) {
        const put = (inM: number, y: number, normal: readonly [number, number, number]) => body.add(p.x + sx * sign * (shape.halfM - inM), p.y + y, p.z + sz * sign * (shape.halfM - inM), normal, p.y, sign * (shape.halfM - inM), m, shape.halfM, SKIN.wall), nx = sx * sign, nz = sz * sign
        const row = [put(WALL_M, 0, [-nx * 0.95, 0.3, -nz * 0.95]), put(0.24, WALL_HIGH_M, [-nx * 0.95, 0.3, -nz * 0.95]), put(0.24, WALL_HIGH_M, [0, 1, 0]), put(-0.03, WALL_HIGH_M, [0, 1, 0]), put(-0.03, WALL_HIGH_M, [nx, 0, nz]), put(-0.03, -SKIRT_M, [nx, 0, nz])]
        strip(body, last, row)
        last = row
      }
    }
  }
  yield
  const paint = new BufferGeometry()
  LAYOUT.forEach(([name, size], i) => { paint.setAttribute(name, new BufferAttribute(new Float32Array(lists[i] ?? []), size)) })
  paint.setIndex(new BufferAttribute(new Uint32Array(index), 1))
  return { paint, walls: body.build() }
}

/** 桥面主体和防撞墙。剖口里露出的背面一律画成断面的颜色，看上去就是切开的实心梁 */
export const deckMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 skin; attribute float deckY; varying vec4 vSkin; varying vec3 vNormal; varying float vWidePx; varying float vDeckY;
  void main() { vDeckY = deckY + ${PAINT_UP_M}; vSkin = skin; vNormal = normal; put(position); vWidePx = skin.z * 2.0 * pxPerRad / length(vSeen); }`, `
  varying vec4 vSkin; varying vec3 vNormal; varying float vWidePx; varying float vDeckY;
  ${OPEN_COVER} ${CUT_FACE}
  void main() {
    openCover(vDeckY);
    float foot = max(length(dFdx(vAt)), length(dFdy(vAt))), kind = floor(vSkin.w + 0.5), fine = 1.0 - smoothstep(0.1, 0.4, foot), edgeM = 99.0;
    if (coverM.y > 0.0 && vDeckY > coverM.x) edgeM = min(awayFrom(cover[0], cover[1]), awayFrom(cover[1], cover[2])) - coverM.y;
    vec3 n = normalize(vNormal), own = vec3(0.0), c;
    if (!gl_FrontFacing && coverM.y > 0.0) {
      // 断面：桥面板和护栏的切口。没切开的时候看得见背面，是在桥底下抬头看护栏垂下来的一截
      gl_FragColor = vec4(haze(cutFace(9.0)), 1.0);
      return;
    }
    if (kind < 0.5) {
      float offM = abs(vSkin.x), isNear = smoothstep(4.0, 20.0, vWidePx);
      c = mix(vec3(${rgb(PALETTE.road).map((v) => v.toFixed(3)).join(', ')}), vec3(0.53, 0.53, 0.525), isNear);
      c = mix(c, vec3(0.88, 0.875, 0.85), smoothstep(0.12 + foot, 0.05, abs(offM - vSkin.z + 1.2)) * 0.6 * isNear);
      own = c * vec3(1.0, 0.8, 0.5) * night * 0.42;
    } else {
      c = vec3(${rgb(PALETTE.deck).map((v) => v.toFixed(3)).join(', ')}) * (kind > 1.5 ? 1.05 : 0.95);
      // 一跨一跨的接缝，护栏上沿一道积灰。上海只画在护栏上：桥底的从车里看是一截截断开的黑杠
      c *= 1.0 - 0.3 * smoothstep(0.1 + foot, 0.04, abs(fract(vSkin.y / 30.0) - 0.5) * 30.0) * fine${isShanghai() ? ' * step(1.5, kind)' : ''};
      if (kind > 1.5) c *= 1.0 - 0.12 * step(0.975, fract(vSkin.y / 5.0)) * fine;
      c = lit(c, n);
      own = kind > 1.5 ? c * vec3(1.0, 0.8, 0.5) * night * 0.16 : own;
    }
    ${snowOn('kind < 0.5 ? 0.85 * smoothstep(vSkin.z - 1.4, vSkin.z - 0.7, abs(vSkin.x)) : step(0.7, n.y) * 0.9')}
    c = mix(cutFace(edgeM), c, smoothstep(0.55, 0.62 + foot, edgeM)); // 切口上沿：一道深边，里面露出板厚
    float fade = 1.0 - smoothstep(hazeM.x, hazeM.y, length(vSeen));
    gl_FragColor = vec4(haze(c) + own * fade, 1.0);
  }`, { side: 2, ...OVER_HOLE })

// ---- 桥墩 ----

const PIER = { everyM: 30, thickM: 1.7, railM: 4.3, platformM: 10.5, mostM: 17, apartM: 6, stationM: 125, deckM: 6.6 } as const
/** 量近不近时多收一点，免得四舍五入漏掉边上的 */
const SLACK_M = 0.01
/**
 * 一幅一排墩。正下方有轨道的，改成门式：两根柱子立在轨道桥两边，上面一根横梁。样子是推定。
 * dug 是引道槽边上要照资料改立的几根：这里看不到路在哪，由 tools/piers.ts 先算好
 */
export function* deckPiers(decks: readonly DeckLine[], rails: readonly (readonly Point[])[], stops: readonly Flat[], dug: readonly DugPier[] = []): Generator<void, Block[]> {
  const out: Block[] = [], tracks = createLineMap(rails), beside = createLineMap(decks.map(({ points }) => points)), taken = new Map<number, Flat[]>(), cell = (v: number) => Math.floor(v / 20)
  const isTaken = (p: Flat, apartM: number): boolean => {
    const i = cell(p.x), j = cell(p.z)
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (taken.get(cellKey(a, b))?.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < apartM)) return true
    return false
  }
  // 车站按格子记，每根墩子只问旁边九格
  const nearStops = new Map<string, Flat[]>(), stopCell = (v: number) => Math.floor(v / PIER.stationM)
  for (const stop of stops) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const key = `${stopCell(stop.x) + a},${stopCell(stop.z) + b}`, own = nearStops.get(key); if (own) own.push(stop); else nearStops.set(key, [stop]) }
  const isAtStation = (p: Flat): boolean => (nearStops.get(`${stopCell(p.x)},${stopCell(p.z)}`) ?? []).some((stop) => Math.hypot(stop.x - p.x, stop.z - p.z) < PIER.stationM)
  for (const [k, deck] of decks.entries()) for (let m = Math.min(PIER.everyM / 2, deck.lengthM / 2); m < deck.lengthM; m += PIER.everyM) {
    if (k % 24 === 23) yield
    const p = pointOn(deck, m), { halfM } = sizeAt(deck, m), topM = p.y - depthOf(halfM, isStreetDeck(deck)) + 0.1
    if (topM < 1.4 || beside.beside(p, 6, k).some((other) => other.line < k && Math.abs(other.y - p.y) < 1.8)) continue
    const at = (offM: number): Flat => ({ x: p.x - Math.sin(p.turnRad) * offM, z: p.z + Math.cos(p.turnRad) * offM }), clearM = isAtStation(p) ? PIER.platformM : PIER.railM
    // 不能落柱的地方：轨道桥、站台，和从底下穿过去的别的桥面
    // 先收近处的，正中放不下再把两边够得到的也收来
    const gather = (reachM: number) => {
      const rails = tracks.around(p, clearM + reachM + SLACK_M, -0.6, p.y), under = beside.around(p, PIER.deckM + reachM + SLACK_M, 1, p.y - 3, k)
      return (offM: number, halfWideM: number): boolean => passes(rails, at(offM), clearM + halfWideM, -0.6, p.y) || passes(under, at(offM), PIER.deckM + halfWideM, 1, p.y - 3)
    }
    const wideM = Math.max(1.5, Math.min(3.2, halfM * 0.48)), stand = (offM: number, widthM: number, highM: number): void => { out.push({ ...at(offM), eastWestM: PIER.thickM, northSouthM: widthM, heightM: highM, baseM: 0, deckM: p.y + PAINT_UP_M, turnRad: p.turnRad, kind: 'mapped', tone: 0 }) }
    const take = (own: Flat): void => { const key = cellKey(cell(own.x), cell(own.z)); taken.set(key, [...(taken.get(key) ?? []), own]) }, post = (offM: number, widthM: number, highM: number): void => { const own = at(offM); if (isTaken(own, 2.4)) return; take(own); stand(offM, widthM, highM) }
    const beam = (left: number, right: number): void => { out.push({ ...at((left + right) / 2), eastWestM: PIER.thickM + 0.3, northSouthM: right - left + 2.2, heightM: 1.7, baseM: topM - 1.7, deckM: p.y + PAINT_UP_M, turnRad: p.turnRad, kind: 'mapped', tone: 0 }) }
    if (!gather(wideM / 2)(0, wideM / 2)) {
      if (isTaken(at(0), PIER.apartM)) continue
      const own = dug.find(([x = 0, z = 0]) => Math.hypot(x / 10 - p.x, z / 10 - p.z) < 1)
      if (!own) { post(0, wideM, topM); continue }
      // 原来那一处仍算占着，别的墩才不跟着变
      take(at(0))
      const [, , left = 0, right = 0, ...legs] = own, hasBeam = left < right
      for (const leg of legs) stand(leg / 10, 1.7, topM - (hasBeam ? 0.4 : 0))
      if (hasBeam) beam(left / 10, right / 10)
      continue
    }
    const isBarred = gather(PIER.mostM + 0.85)
    const free = (sign: 1 | -1): number => { for (let offM = 1.5; offM <= PIER.mostM; offM += 0.5) if (!isBarred(sign * offM, 0.85)) return sign * offM; return sign * 99 }
    const left = free(-1), right = free(1)
    if (left < -PIER.mostM || right > PIER.mostM) continue
    post(left, 1.7, topM - 0.4); post(right, 1.7, topM - 0.4)
    beam(left, right)
  }
  return out
}
