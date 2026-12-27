import { Vector3 } from 'three'
import { hillOn, railOn, spanBridges, type SpanBridge, type SpanShape } from '../line/span-bridges.ts'
import type { Rgb } from './city-geometry.ts'
import { WOODS } from './city-sights.ts'
import { BARE, steps, type Pen } from './city-landmarks-pen.ts'
import { inkOf } from './city-style.ts'
import { brick, mast } from './sight-skin.ts'

// 走地铁的过江悬索桥：塔、桁架、锚碇并进地标的形体，主缆和吊索跟着细索走。尺寸全在城市资料里，这里只有画法。
// 坐标顺着桥：x 沿桥，z 横过桥。

/** 石墩和锚碇。不用地标的石头色，那种颜色会画上窗 */
const GRANITE: Rgb = [0.66, 0.64, 0.59], BRICK: Rgb = [0.5, 0.36, 0.3], PAVED: Rgb = [0.7, 0.69, 0.66]
const STONE = mast(), BRICKS = brick(), WOOD: Rgb = [0.52, 0.45, 0.37]
const inkRgb = (hex: string): Rgb => { const v = inkOf(hex); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255] }
const on = (pen: Pen, { at: [x, z], axisDeg, centreM }: SpanBridge, draw: () => void): void => { const turn = axisDeg * Math.PI / 180; pen.within(x - Math.sin(turn) * centreM, z + Math.cos(turn) * centreM, turn, draw) }

/** 一座塔：几根柱子往上收，中间一层层横梁和斜撑。轨面上下那一层空着，车从里面过 */
function drawTower(pen: Pen, { rail }: SpanBridge, shape: SpanShape, s: number): void {
  const { topM, legs, alongM: [low, high], acrossM, isOpen, levels, pier: [longM, wideM, footM], piers, balls } = shape, ink = inkRgb(shape.ink), deckM = railOn(rail, s), clearM = deckM + shape.trussM[1] + 3
  for (let k = 0; k < piers; k++) { const wide = wideM / piers - (piers - 1) * 3, z = piers === 1 ? 0 : (k - 0.5) * (wideM / 2 + 3); pen.box(s, z, longM, wide, 0, footM, GRANITE) }
  const at = (leg: readonly [number, number], y: number, end = 0): Rgb => { const t = (y - footM) / (topM - footM); return [s + end * (low + (high - low) * t) / 2, y, leg[0] + (leg[1] - leg[0]) * t] }
  // 桥面以下一层，以上分几层
  const rows = [footM, Math.max(footM + 1, deckM + shape.trussM[0] - 1), ...steps(levels - 2).map((t) => clearM + (topM - clearM) * t)]
  for (const leg of legs) {
    if (isOpen) for (const end of [-1, 1]) pen.bar(at(leg, footM, end), at(leg, topM, end), acrossM, ink)
    else rows.slice(1).forEach((y, i) => { const from = rows[i] ?? 0, wide = low + (high - low) * ((from + y) / 2 - footM) / (topM - footM); pen.bar(at(leg, from), at(leg, y), wide, ink, acrossM, false) })
    if (balls) { const [, , z] = at(leg, topM); pen.ball(balls, topM + balls, ink, s, z) }
  }
  const ends = isOpen ? [-1, 1] : [0], brace = (a: Rgb, b: Rgb, m = 0.7): void => { pen.bar(a, b, m, ink, m, false) }
  rows.forEach((y, i) => {
    const up = rows[i + 1]
    for (const end of ends) legs.slice(1).forEach((leg, k) => {
      const mate = legs[k] ?? leg, isWide = leg[0] - mate[0] > 11
      if (i > 0) brace(at(mate, y, end), at(leg, y, end), isWide && !isOpen ? 1.6 : 1)
      // 过车的那一层不能有斜撑；中间一孔敞着，只有高塔架的上面几层拉斜撑
      if (up === undefined || i === 1 || (isWide && !isOpen)) return
      brace(at(mate, y, end), at(leg, up, end)); brace(at(leg, y, end), at(mate, up, end))
    })
    if (isOpen && up !== undefined) for (const leg of legs) { brace(at(leg, y, -1), at(leg, up, 1), 0.5); brace(at(leg, y, 1), at(leg, up, -1), 0.5) }
  })
  const [first, last] = [legs[0], legs.at(-1)]
  if (first && last) pen.bar(at(first, topM - 0.8), at(last, topM - 0.8), high + 1, ink, 1.6)
}

/** 两层的拱桥：下层一块大板托着站台和两股道，上层的路由柱子和横梁托着，江里三孔拱 */
function drawArch(pen: Pen, { rail, arch }: SpanBridge): void {
  if (!arch) return
  const { springs, footM, crownM, ribAtM, postAtM, posts: [from, to, everyM], deckHalfM, deckM: [low, high], beamM: [under, over], feet } = arch, ink = inkRgb(arch.ink), y = railOn(rail, (from + to) / 2), first = springs[0] ?? 0, last = springs.at(-1) ?? 0
  pen.box((from - 12 + to) / 2, 0, to - from + 12, deckHalfM * 2, y + low, y + high, ink)
  for (let s = from; s <= to; s += everyM) { pen.box(s, 0, 0.9, postAtM * 2 + 0.6, y + under, y + over, ink); for (const side of [-1, 1]) pen.box(s, side * postAtM, 0.55, 0.45, y + high, y + under, ink) }
  for (const s of feet) for (const side of [-1, 0, 1]) pen.box(s, side * 9, 1.4, 1.8, 0, y + low, ink)
  for (const s of springs) pen.box(s, 0, s === first || s === last ? 4 : 7, ribAtM * 2 + 3, 0, footM, GRANITE)
  // 中间一孔是整的拱，两边各半个，拱顶靠着岸
  springs.slice(1).forEach((b, k) => {
    const a = springs[k] ?? b, isMain = k === 1, top = isMain ? (a + b) / 2 : k === 0 ? a : b, reach = isMain ? (b - a) / 2 : b - a, count = isMain ? 14 : 7, at = (i: number, side: number): Rgb => { const s = a + (b - a) * i / count; return [s, footM + (crownM - footM) * (1 - ((s - top) / reach) ** 2), side * ribAtM] }
    for (const side of [-1, 1]) for (let i = 1; i <= count; i++) pen.bar(at(i - 1, side), at(i, side), 1, ink, 1.5, false)
  })
}
const LINING: Rgb = [0.3, 0.31, 0.32], HOLE = { halfM: 2.65, highM: 4.7, lowM: 1.6 } as const
/** 示意的山坡，和山坡里那一段还没低到地面以下的洞 */
function drawHill(pen: Pen, bridge: SpanBridge): void {
  const { hill, holes, rail } = bridge
  if (!hill || !holes) return
  const { from, face, to, halfM } = hill, wasCasting = pen.isCasting, topAt = (s: number, off: number): Vector3 => new Vector3(s, hillOn(bridge, s, off), off)
  pen.isCasting = false
  const front = steps(5).map((t) => from + (face - from) * t), back = steps(18).map((t) => face + (to - face) * t), outs = [0, 7, 15, 24, 34, 47, 64].map((m) => halfM + m)
  for (const [rows, offs] of [[[...front, ...back.slice(1)], outs], [[...front, ...back.slice(1)], outs.map((m) => -m)], [back, [-halfM, 0, halfM]]] as const) rows.slice(1).forEach((b, i) => { offs.slice(1).forEach((p, k) => { const a = rows[i] ?? b, q = offs[k] ?? p; if (Math.max(...[a, b].flatMap((s) => [q, p].map((off) => hillOn(bridge, s, off)))) > 0.05) pen.band([topAt(a, q), topAt(a, p)], [topAt(b, q), topAt(b, p)], WOODS[(i * 5 + k * 7) % WOODS.length] ?? GRANITE, false, 1) }) })
  // 洞口的墙让出两个洞，两边的山坡用矮墙挡住
  const y = railOn(rail, face), top = hillOn(bridge, face, 0), mouths = holes.at.map(([own]) => own?.[1] ?? 0).sort((a, b) => a - b), edges = [-halfM, ...mouths.flatMap((off) => [off - HOLE.halfM, off + HOLE.halfM]), halfM]
  edges.slice(1).forEach((b, i) => { const a = edges[i] ?? b; if (i % 2 === 0) pen.box(face, (a + b) / 2, 1, b - a, 0, top + 0.4, GRANITE); else { pen.box(face, (a + b) / 2, 1, b - a, y + HOLE.highM, top + 0.4, GRANITE); pen.box(face, (a + b) / 2, 1, b - a, 0, y - HOLE.lowM, GRANITE) } })
  front.slice(1).forEach((b, i) => { const a = front[i] ?? b; for (const side of [-1, 1]) pen.box((a + b) / 2, side * halfM, b - a, 0.6, 0, hillOn(bridge, b, side * halfM) + 0.4, GRANITE) })
  // 洞：两面墙一个顶，斜着往下
  for (const line of holes.at) line.slice(1).forEach((b, i) => {
    const a = line[i] ?? b, count = Math.ceil((b[0] - a[0]) / 40), at = (t: number, off: number, up: number): Rgb => { const s = a[0] + (b[0] - a[0]) * t; return [s, railOn(rail, s) + up, a[1] + (b[1] - a[1]) * t + off] }
    for (let k = 1; k <= count; k++) for (const [off, up, wide, high] of [[-HOLE.halfM - 0.15, 1.6, 0.3, 6.4], [HOLE.halfM + 0.15, 1.6, 0.3, 6.4], [0, HOLE.highM + 0.15, HOLE.halfM * 2, 0.3]] as const) pen.bar(at((k - 1) / count, off, up), at(k / count, off, up), wide, LINING, high, false)
  })
  pen.isCasting = wasCasting
}

/** 石塔：桥面以下实心，以上三根石柱托着两个尖拱，顶上一整块。整座塔往上略收 */
function drawStone(pen: Pen, { rail }: SpanBridge, { topM, legs, alongM, trussM, pier: [longM, wideM, footM] }: SpanShape, s: number, [springM, apexM, halfM, off]: NonNullable<SpanShape['arches']>): void {
  const [low = 0, high = low] = legs.at(-1) ?? [], floorM = railOn(rail, s) + trussM[0], headM = apexM + 1.2, side = (y: number): number => low + (high - low) * y / topM, along = (y: number): number => (alongM[0] + (alongM[1] - alongM[0]) * y / topM) / 2
  /** 一段石头，left、right 给每个高度的两边 */
  const mass = (from: number, to: number, left: (y: number) => number, right: (y: number) => number, moreM = 0): void => {
    const z = (left(from) + right(from)) / 2
    pen.within(s, z, 0, () => { pen.loft([from, to].map((y) => { const a = along(y) + moreM, l = left(y) - z - moreM, r = right(y) - z + moreM; return { y, outline: [[-a, l], [a, l], [a, r], [-a, r]] } }), GRANITE) })
  }
  const full = [(y: number) => -side(y), side] as const
  pen.box(s, 0, longM, wideM, 0, footM, GRANITE)
  mass(footM, floorM, ...full); mass(floorM - 1.6, floorM, ...full, 0.5)
  mass(floorM, headM, () => halfM - off, () => off - halfM)
  mass(headM, topM, ...full); mass(topM - 5, topM - 3.8, ...full, 0.5); mass(topM - 1.4, topM + 0.2, ...full, 0.9)
  const bow = (halfM ** 2 + (apexM - springM) ** 2) / 2 / halfM, rise = steps(10).map((t) => { const u = (2 * t - 1) * halfM; return [u, springM + Math.sqrt(Math.max(0, bow ** 2 - (Math.abs(u) + bow - halfM) ** 2))] as const })
  for (const way of [-1, 1]) {
    mass(floorM, headM, way < 0 ? full[0] : () => off + halfM, way < 0 ? () => -off - halfM : full[1])
    const row = (end: number, isTop: boolean): Vector3[] => rise.map(([u, y]) => new Vector3(s + end * along(isTop ? headM : y), isTop ? headM : y, way * off + u)), inside = new Vector3(s, headM + 40, way * off)
    for (const end of [-1, 1]) pen.band(row(end, false), row(end, true), GRANITE, false, undefined, inside)
    pen.band(row(-1, false), row(1, false), GRANITE, false, undefined, inside)
  }
}
/** 石砌的引桥：两面墙跟着路面斜下去，墙上一排砌死的砖拱；横街处空开，换成钢梁 */
function drawWalls(pen: Pen, { rail }: SpanBridge, { walls = [], trussM: [low], floorHalfM }: SpanShape): void {
  const top = (s: number): number => Math.max(0.1, railOn(rail, s) + low + 0.5), sorted = [...walls].sort((a, b) => a[0] - b[0])
  for (const [from, to, halfM] of sorted) {
    const count = Math.max(1, Math.round((to - from) / 24)), at = steps(count).map((t) => from + (to - from) * t), row = (z: number, isTop: boolean): Vector3[] => at.map((s) => new Vector3(s, isTop ? top(s) : 0, z)), inside = new Vector3((from + to) / 2, -9, 0)
    for (const z of [-halfM, halfM]) pen.band(row(z, false), row(z, true), GRANITE, false, undefined, inside)
    pen.clad(BARE, () => { pen.band(row(-halfM, true), row(halfM, true), PAVED, false, 1) })
    for (const s of [from, to]) pen.band([-halfM, halfM].map((z) => new Vector3(s, 0, z)), [-halfM, halfM].map((z) => new Vector3(s, top(s), z)), GRANITE, false, undefined, inside)
    const many = Math.floor((to - from) / 12)
    for (let i = 0; i < many; i++) {
      const s = from + (to - from) * (i + 0.5) / many, crownM = top(s) - 2.2
      if (crownM > 4) for (const way of [-1, 1]) { const z = way * (halfM + 0.12), arc = steps(8).map((t) => { const a = Math.PI * t; return new Vector3(s - 3.9 * Math.cos(a), crownM - 3.9 + 3.9 * Math.sin(a), z) }); pen.clad(BRICKS, () => { pen.band(arc.map(({ x }) => new Vector3(x, 0, z)), arc, BRICK, false, undefined, inside) }) }
    }
  }
  sorted.slice(1).forEach(([to], i) => { const from = sorted[i]?.[1] ?? to; if (to - from < 90) pen.bar([from, railOn(rail, from) + low, 0], [to, railOn(rail, to) + low, 0], floorHalfM * 2, PAVED, 1, false) })
}

/** 塔、桁架、桥面底板、锚碇和边跨的桥架，并进地标 */
export function drawSpans(pen: Pen): void {
  for (const bridge of spanBridges()) {
    const { rail, shape, towers } = bridge
    if (bridge.arch) on(pen, bridge, () => { drawArch(pen, bridge); drawHill(pen, bridge) })
    if (!shape || !towers) continue
    const { trusses, trussM: [low, high], panelM, posts, floorHalfM, anchors, midTowers } = shape, ink = inkRgb(shape.ink), y = (s: number): number => railOn(rail, s)
    on(pen, bridge, () => {
      for (const s of towers.at) { const { arches } = shape; if (arches) pen.clad(STONE, () => { drawStone(pen, bridge, shape, s, arches) }); else drawTower(pen, bridge, shape, s) }
      if (shape.walls) pen.clad(STONE, () => { drawWalls(pen, bridge, shape) })
      for (const [from, to, halfM] of anchors) pen.box((from + to) / 2, 0, to - from, halfM * 2, 0, Math.min(y(from), y(to)) + low - 0.6, GRANITE)
      for (const s of midTowers) for (const off of trusses) for (const end of [-3, 3]) pen.bar([s + end * 1.6, 0, off], [s + end, y(s) + low, off], 1.1, ink)
      const first = Math.max(...anchors.filter(([from]) => from < 0).map(([from]) => from)), last = Math.min(...anchors.filter(([from]) => from > 0).map(([, to]) => to)), count = Math.round((last - first) / panelM), at = (i: number, off: number, up: number): Rgb => { const s = first + (last - first) * i / count; return [s, y(s) + up, off] }
      const wasCasting = pen.isCasting
      pen.isCasting = false
      for (let i = 0; i < count; i++) {
        // 弦杆和底板四格一根，弯得很缓，看不出折
        if (i % 4 === 0) { const n = Math.min(count, i + 4); pen.bar(at(i, 0, low), at(n, 0, low), floorHalfM * 2, ink, 0.9, false); for (const off of trusses) for (const up of [low, high]) pen.bar(at(i, off, up), at(n, off, up), 0.45, ink, 0.65, false); if (shape.walk) { const [halfM, upM] = shape.walk; pen.bar(at(i, 0, upM), at(n, 0, upM), halfM * 2, WOOD, 0.4, false) } }
        for (const off of trusses) { pen.bar(at(i, off, i % 2 ? high : low), at(i + 1, off, i % 2 ? low : high), 0.35, ink, 0.45, false); if (posts) pen.bar(at(i, off, low), at(i, off, high), 0.35, ink, 0.35, false) }
      }
      pen.isCasting = wasCasting
    })
  }
}

/** 主缆和吊索 */
export function drawSpanCables(pen: Pen): void {
  for (const bridge of spanBridges()) { const { rail, shape, towers } = bridge; if (shape && towers) on(pen, bridge, () => {
    const { topM, legs, stays, cables, cableM, lowM, sideHung, anchors, trussM: [, high], ink } = shape, [a, b] = towers.at, tint = inkRgb(ink), y = (s: number): number => railOn(rail, s), middle = (a + b) / 2
    const ends = [Math.max(...anchors.filter(([from]) => from < 0).map(([from]) => from)), Math.min(...anchors.filter(([from]) => from > 0).map(([from]) => from))] as const
    cables.forEach((off, k) => {
      // 塔顶靠着自己那根柱子，江心收到桁架上面
      const topOff = cables.length === legs.length ? legs[k]?.[1] ?? off : off, hung = (from: number, to: number, isMain: boolean): void => {
        const [p, q] = [from, to].map((s) => (s === a || s === b ? topM : y(s) + 1)) as [number, number], low = y(middle) + lowM, sagM = isMain ? 0 : sideHung ? 0.045 * (to - from) : 0
        const at = (t: number): Rgb => { const s = from + (to - from) * t, u = 2 * t - 1; return [s, isMain ? low + (topM - low) * u * u : p + (q - p) * t - sagM * (1 - u * u), off + (topOff - off) * (isMain ? u * u : from === a || from === b ? 1 - t : t)] }
        const count = isMain ? 24 : sideHung ? 10 : 1
        for (let i = 1; i <= count; i++) pen.bar(at((i - 1) / count), at(i / count), cableM, tint, cableM, false)
        if (!isMain && !sideHung) return
        const many = Math.round((to - from) / 11)
        for (let i = 1; i < many; i++) { const [s, topY, z] = at(i / many), lowY = y(s) + high; if (topY > lowY + 0.5) pen.bar([s, lowY, z], [s, topY, z], 0.22, tint, 0.22, false) }
      }
      hung(ends[0], a, false); hung(a, b, true); hung(b, ends[1], false)
      if (stays) for (const tower of [a, b]) for (const way of [-1, 1]) for (let i = 1; i <= stays[0]; i++) { const s = tower + way * stays[1] * i / stays[0]; pen.bar([tower, topM - 1, off], [s, y(s) + high, off], 0.2, tint, 0.2, false) }
    })
  }) }
}
