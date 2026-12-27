import type { BridgeKind, StreetStyle } from '../line/street-style.ts'
import { isHeld } from '../line/span-bridges.ts'
import { createShanghaiRoutes } from '../line/shanghai-route.ts'
import type { PierPlan, PierSpot } from '../line/pier-plan.ts'
import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { Vector3, type BufferGeometry } from 'three'
import type { Block } from './city-blocks.ts'
import { createBars } from './city-bridge.ts'
import type { Deck, Flat, Point, Rgb } from './city-geometry.ts'
import { bridgeRuns } from './city-viaducts.ts'
import { inkOf } from './city-style.ts'
import { ticks, type Range } from './frame.ts'

// 一座城自己的高架桥：哪一段是哪一种，柱子立在哪，全市那一份怎么画。列车近旁的一份见 rail-bridge-own.ts。
// 桥的种类和尺寸全在 data/<城市>/street-style.json 的 bridges 里。上海没有这一项，不走这里。

/** 离写明的那一段这么近就算在上面；两股道并在一起算一座桥，最多隔这么远 */
const ON_M = 25, TWIN_M = 12, CELL_M = 60
/** 全市那一份的桥面比近旁画的低一点，被它盖住 */
const SUNK_M = 0.46
/** 孤零零一股道，两根柱子也至少分开这么多 */
const LEAST_HALF_M = 2.3
/** 高低差这么多就不是同一座桥 */
const STACK_M = 2.5
/** 并排的两股高低差过了这么多，就不架在同一道横梁上：高的那股的梁会伸进低的那股的车里 */
const LEVEL_M = 0.9
/** 车顶连设备离轨面多高，和 main-rail-metro.ts 同一个数 */
const CAR_M = 4
/** 拱的柱子挪开以后，架在上面的横梁多高 */
const CROSS_M = 1.2
/** 柱子放不下、空过去的是第几排。拱要跨过它连成一孔 */
type Gaps = ReadonlyMap<number, unknown>
export interface Spot { readonly kind: BridgeKind; /** 顺着写明的那一段走了多远，两个方向一样，拱和柱子才对得齐。没写明的是 null */ readonly alongM: number | null; /** 写明的第几段 */ readonly span?: number; readonly gaps?: Gaps | undefined }
interface Reach { readonly kind: BridgeKind; readonly span: number; readonly gaps: Gaps | undefined; readonly line: readonly (Flat & { readonly m: number })[]; readonly west: number; readonly east: number; readonly north: number; readonly south: number }
/** 让路表里，写明的第几段空过去的几排记在哪一格 */
export const gapsOf = (span: number): string => `span${span}`
let plan: PierPlan | null = null, stands = new Map<string, Stand[]>()
let usual: BridgeKind | null = null, reaches: readonly Reach[] = [], kinds: readonly BridgeKind[] = []

/** 搭城以前定一次，和 dressCity 一起 */
export function layBridges(own: StreetStyle['bridges'] | undefined, network: MetroNetwork, piers?: PierPlan | null): void {
  plan = piers ?? null
  stands = new Map()
  usual = own?.kinds[own.usual] ?? null
  kinds = own ? Object.values(own.kinds) : []
  if (!own) { reaches = []; return }
  const routes = createShanghaiRoutes(network)
  reaches = own.spans.flatMap(({ line, from, to, kind: name, moreM: [before, after] = [0, 0] }, span): Reach[] => {
    const kind = own.kinds[name], info = network.routes.find((route) => route.line === line && [from, to].every((id) => route.stops.some(({ station }) => station === id)))
    if (!kind || !info) return []
    const route = routes.route(info.id), fromM = route.stop(from).m, toM = route.stop(to).m, way = Math.sign(toM - fromM), a = Math.max(0, Math.min(route.lengthM, fromM - way * before)), b = Math.max(0, Math.min(route.lengthM, toM + way * after)), startM = Math.min(a, b)
    const on = [startM, ...ticks({ fromM: startM, toM: Math.max(a, b) }, 10).filter((m) => m > startM), Math.max(a, b)].map((m) => { const { x, z } = route.poseAt(m); return { x, z, m: m - startM } }), xs = on.map(({ x }) => x), zs = on.map(({ z }) => z)
    return [{ kind, span, gaps: piers?.near[gapsOf(span)], line: on, west: Math.min(...xs) - ON_M, east: Math.max(...xs) + ON_M, north: Math.min(...zs) - ON_M, south: Math.max(...zs) + ON_M }]
  })
}
export function bridgeAt({ x, z }: Flat): Spot | null {
  if (!usual) return null
  const plain = usual
  let near = ON_M, out: Spot = { kind: usual, alongM: null }
  for (const { kind, span, gaps, line, west, east, north, south } of reaches) if (x > west && x < east && z > north && z < south) line.forEach((b, i) => {
    const a = line[i - 1]
    if (!a || Math.abs(a.x - x) + Math.abs(a.z - z) > ON_M * 3) return
    const dx = b.x - a.x, dz = b.z - a.z, long2 = dx * dx + dz * dz || 1, on = ((x - a.x) * dx + (z - a.z) * dz) / long2, t = Math.max(0, Math.min(1, on)), awayM = Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
    if (awayM < near) { near = awayM; // 有头有尾，还没走到的地方照平常的桥立柱子。拱要连着画到头，不截
      out = !isVault(kind) && (i === 1 ? on < 0 : i === line.length - 1 && on > 1) ? { kind: plain, alongM: null } : { kind, span, gaps, alongM: a.m + (b.m - a.m) * t } }
  })
  return out
}
/** 走到第几排柱子。桁架照各孔的长短，头一根在起点后五米，换种类的那一处取样粗，免得漏掉 */
function bentNoOf(kind: BridgeKind, alongM: number): number {
  const { truss, everyM } = kind
  // 拱的头一孔也要有脚：起点以前算 -1，过了起点就立第 0 排
  if (!truss) return isVault(kind) && alongM <= 0 ? -1 : Math.floor(alongM / everyM)
  let at = 5, no = 0
  for (const m of [0, ...truss.spansM]) { at += m; if (alongM >= at) no++ }
  return no
}
/** 桥底在轨面以下多深。拱在柱子处深、跨中浅 */
export function lowOf({ lowM: [crown, foot], everyM }: BridgeKind, alongM: number, gaps?: Gaps): number {
  const at = alongM / everyM
  let from = Math.floor(at), to = from + 1
  while (gaps?.has(from)) from--
  while (gaps?.has(to)) to++
  return crown + (foot - crown) * (2 * (at - from) / (to - from) - 1) ** 2
}
/** 柱顶连横梁在轨面以下多深。钢的横梁顶着枕木底下，拱的柱子接到拱脚 */
export const legTopOf = ({ lowM: [middle, leg] }: BridgeKind): number => (middle !== leg ? leg : 0.66)
/** 横着看，两根柱子离本线中线多远。byM 是最左、最右一股道 */
export function legsOf({ legs: { outM, isOne } }: BridgeKind, [left, right]: readonly [number, number]): readonly [number, number] {
  const middle = (left + right) / 2, half = isOne ? 0 : Math.max(LEAST_HALF_M, (right - left) / 2 + outM)
  return [middle - half, middle + half]
}
/** 横梁从哪到哪 */
export function beamOf(kind: BridgeKind, by: readonly [number, number]): readonly [number, number] {
  const [l, r] = legsOf(kind, by), { outM, acrossM, isOne } = kind.legs
  return isOne ? [by[0] - outM, by[1] + outM] : [l - acrossM / 2, r + acrossM / 2]
}
/** from 处还是、to 处已经不是，换过来的那一点 */
function seamOf(isStill: (at: number) => boolean, from: number, to: number): number {
  for (let i = 0; i < 12; i++) { const middle = (from + to) / 2; if (isStill(middle)) from = middle; else to = middle }
  return to
}
/** 把一段按桥的种类分开。null 是没有自己的资料，照原来的画 */
export function partsOf(at: (m: number) => Flat, { fromM, toM }: Range): { readonly range: Range; readonly kind: BridgeKind }[] | null {
  if (!usual) return null
  const out: { range: Range; kind: BridgeKind }[] = [], marks = [fromM, ...ticks({ fromM, toM }, 10).filter((m) => m > fromM), toM]
  marks.slice(1).forEach((to, i) => {
    const from = marks[i] ?? to, kind = bridgeAt(at((from + to) / 2))?.kind, last = out.at(-1)
    if (kind && last?.kind === kind) last.range = { fromM: last.range.fromM, toM: to }
    else if (kind && last && (kind.isSingle || last.kind.isSingle)) { const m = seamOf((t) => bridgeAt(at(t))?.kind === last.kind, from - 5, (from + to) / 2); last.range = { fromM: last.range.fromM, toM: m }; out.push({ range: { fromM: m, toM: to }, kind }) }
    else if (kind) out.push({ range: { fromM: from, toM: to }, kind })
  })
  return out
}

const rgbOf = (hex: string): Rgb => { const v = inkOf(hex); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255] }
/** 桥墩的色调一格里，0 是原来的素混凝土，往上依次是第几种桥 */
const toneOf = (kind: BridgeKind): number => (kinds.indexOf(kind) + 1) / 8
/** 着色器里桥墩的颜色 */
export const pierInk = (old: string): string => (kinds.length === 0 ? old : `(${kinds.reduceRight((rest, { pier }, i) => `fract(vCode) > ${((i + 0.5) / 8).toFixed(4)} && fract(vCode) < ${((i + 1.5) / 8).toFixed(4)} ? vec3(${rgbOf(pier).map((v) => v.toFixed(3)).join()}) : ${rest}`, old)})`)

/** 一排柱子：在哪条股道的中线上，朝哪，最左、最右一股道离它多远 */
export interface Bent extends Point { readonly kind: BridgeKind; readonly by: readonly [number, number]; readonly turnRad: number; /** 写明的第几段、第几排 */ readonly span: number | undefined; readonly bent: number }
/** 柱子往外、往里挪过以后横梁从哪到哪 */
export function bentOf(kind: BridgeKind, by: readonly [number, number], spot?: PierSpot): { readonly legs: readonly number[]; readonly beam: readonly [number, number]; readonly beamM: number } {
  const { acrossM, isOne, beamM } = kind.legs, usualLegs = legsOf(kind, by), legs = spot?.legs.length ? spot.legs : isOne ? [usualLegs[0]] : usualLegs, [l, r] = beamOf(kind, by)
  // 紧挨着一条低得多的股道：只有一根，托梁只够托住自己的纵梁，车从旁边过得去
  if (spot?.isSlim) { const [at = 0] = spot.legs; return { legs: [at], beam: [Math.min(-kind.farM, at - acrossM / 2), Math.max(kind.farM, at + acrossM / 2)], beamM: beamM || CROSS_M } }
  // 拱平常没有横梁，柱子挪开了才要一根
  return { legs, beam: [Math.min(l, ...legs.map((x) => x - acrossM / 2)), Math.max(r, ...legs.map((x) => x + acrossM / 2))], beamM: beamM || (spot ? CROSS_M : 0) }
}
/** 立好的一排：位置是挪过以后的，横的朝 turnRad 右边为正 */
export interface Stand extends Point { readonly kind: BridgeKind; readonly turnRad: number; readonly legs: readonly number[]; readonly beam: readonly [number, number]; readonly beamM: number }
function standOf({ x, y, z, kind, by, turnRad }: Bent, spot?: PierSpot): Stand {
  const alongM = spot?.alongM ?? 0
  return { kind, turnRad, y, x: x + Math.cos(turnRad) * alongM, z: z + Math.sin(turnRad) * alongM, ...bentOf(kind, by, spot) }
}
function blocksOf({ x, z, kind, turnRad, legs, beam: [from, to], beamM }: Stand, y: number): Block[] {
  const at = (off: number): Flat => ({ x: x - Math.sin(turnRad) * off, z: z + Math.cos(turnRad) * off }), topM = y - legTopOf(kind), own = { eastWestM: kind.legs.alongM, northSouthM: kind.legs.acrossM, heightM: topM - beamM, baseM: 0, turnRad, kind: 'mapped' as const, tone: toneOf(kind) }
  return [...legs.map((off) => ({ ...own, ...at(off) })), ...(beamM > 0 ? [{ ...own, ...at((from + to) / 2), northSouthM: to - from, heightM: beamM, baseM: topM - beamM }] : [])]
}
const keyOf = (x: number, z: number): string => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
const keep = <T>(map: Map<string, T[]>, key: string, own: T): void => { const list = map.get(key); if (list) list.push(own); else map.set(key, [own]) }
const around = <T>(map: ReadonlyMap<string, readonly T[]>, { x, z }: Flat, see: (own: T) => void): void => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const own of map.get(keyOf(x + i * CELL_M, z + j * CELL_M)) ?? []) see(own) }
/** 这里 spareM 以内立着高架的柱子 */
export function isStood(at: Flat, spareM: number): boolean {
  let isNear = false
  around(stands, at, ({ x, z, kind, turnRad, legs }) => { isNear ||= legs.some((off) => Math.hypot(x - Math.sin(turnRad) * off - at.x, z + Math.cos(turnRad) * off - at.z) < spareM + kind.legs.acrossM / 2) })
  return isNear
}
/** 列车近旁一段里的几排，和全市那一份立在同一处。asideM 是它的中线在本线右边多远，isBack 是朝向相反 */
export function standsAlong(at: (m: number) => Flat & { readonly y?: number; readonly heading: number }, { fromM, toM }: Range, kind: BridgeKind): { readonly m: number; readonly asideM: number; readonly isBack: boolean; readonly stand: Stand }[] {
  const out = new Map<Stand, { m: number; asideM: number; isBack: boolean; stand: Stand }>()
  for (const tick of [...ticks({ fromM, toM }, CELL_M / 2), toM]) around(stands, at(tick), (stand) => {
    if (stand.kind !== kind || out.has(stand)) return
    let m = tick, asideM = 0
    // 弯道上一次投不准，再投两次
    for (let i = 0; i < 3; i++) { const { x, z, heading } = at(m), dx = stand.x - x, dz = stand.z - z; asideM = dx * Math.cos(heading) + dz * Math.sin(heading); m += dx * Math.sin(heading) - dz * Math.cos(heading) }
    // 上下交叉的另一座桥，柱子是它自己的
    const { heading, y = stand.y } = at(m)
    if (m >= fromM && m < toM && Math.abs(asideM) < TWIN_M * 2 && Math.abs(stand.y - y) < STACK_M) { out.set(stand, { m, asideM, stand, isBack: Math.sin(heading) * Math.cos(stand.turnRad) - Math.cos(heading) * Math.sin(stand.turnRad) < 0 }) }
  })
  return [...out.values()]
}

/** 桁架：相邻两排柱子之间一孔，两片，上下弦中间一正一反的斜杆；上弦之间有横撑。没有的城是 null */
function trussesOf(bents: readonly Bent[]): BufferGeometry | null {
  const on = bents.filter(({ kind }) => kind.truss).sort((a, b) => a.bent - b.bent), bars = createBars(), up = new Vector3(0, 1, 0)
  if (!on.length) return null
  const middleOf = ({ x, y, z, by: [l, r], turnRad }: Bent): Vector3 => new Vector3(x - Math.sin(turnRad) * (l + r) / 2, y, z + Math.cos(turnRad) * (l + r) / 2)
  on.forEach((to, i) => {
    const from = on[i - 1], { truss } = to.kind
    if (!from || !truss || from.span !== to.span || to.bent !== from.bent + 1) return
    // 两孔之间留一道缝
    const a = middleOf(from), b = middleOf(to), along = b.clone().sub(a), longM = along.length(), count = Math.max(3, Math.round(longM / truss.panelM)), side = new Vector3().crossVectors(along, up).normalize(), tint = rgbOf(to.kind.color)
    const at = (k: number, x: number, y: number): Vector3 => a.clone().addScaledVector(along, 0.006 + 0.988 * k / count).addScaledVector(side, x * truss.halfM).addScaledVector(up, y)
    for (const x of [-1, 1]) {
      bars.bar(at(0, x, -truss.footM), at(count, x, -truss.footM), side, 0.5, 0.8, tint)
      bars.bar(at(0.5, x, truss.topM), at(count - 0.5, x, truss.topM), side, 0.5, 0.7, tint)
      for (let k = 0; k < count; k++) for (const [p, q] of [[k, k + 0.5], [k + 1, k + 0.5]] as const) bars.bar(at(p, x, -truss.footM), at(q, x, truss.topM), side, 0.4, k === 0 && p < q || k === count - 1 && p > q ? 0.7 : 0.45, tint)
    }
    for (let k = 0; k < count; k++) {
      bars.bar(at(k + 0.5, -1, truss.topM), at(k + 0.5, 1, truss.topM), along.clone().normalize(), 0.35, 0.5, tint)
      if (k + 1 < count) bars.bar(at(k + 0.5, k % 2 ? 1 : -1, truss.topM), at(k + 1.5, k % 2 ? -1 : 1, truss.topM), up, 0.25, 0.25, tint)
    }
  })
  return bars.build()
}

/** 一孔拱分成几折。并排几股道在同一处折，桥底才接得齐 */
const RIBS = 6
interface Piece { readonly kind: BridgeKind; readonly points: Point[]; readonly depths: number[] }
const isVault = ({ lowM: [middle, leg] }: BridgeKind): boolean => middle !== leg
/** 全市那一份：桥面和柱子。tracks 是已经取平的一段段露天轨道，贴着地的也要：旁边低下去的股道，横梁要让开。sunk 是连路堑里的也算上的那一份，只用来让。没有自己的资料时是 null */
export function* ownBridges(tracks: readonly (readonly Point[])[], thin: (line: readonly Point[]) => Point[], sunk: readonly (readonly Point[])[] = []): Generator<void, { readonly decks: Deck[]; readonly piers: Block[]; readonly bents: readonly Bent[]; readonly trusses: BufferGeometry | null } | null> {
  if (!usual) return null
  const bridges = bridgeRuns(tracks), cells = new Map<string, { readonly a: Point; readonly b: Point }[]>(), stood = new Map<string, (Point & { readonly kind: BridgeKind; readonly halfM: number })[]>(), pieces: Piece[] = [], bents: Bent[] = []
  for (const line of [...tracks, ...sunk]) line.forEach((b, i) => { const a = line[i - 1]; if (a) keep(cells, keyOf((a.x + b.x) / 2, (a.z + b.z) / 2), { a, b }) })
  /** 一排两根柱子，旁边一起架着的几股道都托住 */
  const stand = ({ kind, span }: Spot, bent: number, p: Point, ux: number, uz: number, isMust = false): void => {
    const offs = [0], lows: number[] = []
    let isStood = false
    around(cells, p, ({ a, b }) => {
      const dx = b.x - a.x, dz = b.z - a.z, t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)
      const y = a.y + (b.y - a.y) * t, off = (a.z + dz * t - p.z) * ux - (a.x + dx * t - p.x) * uz
      if (t < 0 || t > 1 || y > p.y + LEVEL_M) return
      // 低得够不着横梁的，从底下过就是
      if (y < p.y - LEVEL_M) { if (y + CAR_M > p.y - legTopOf(kind) - (kind.legs.beamM || CROSS_M)) lows.push(off) }
      else offs.push(off)
    })
    // 一股挨一股，隔得不远的都算这一排：车站里中间那股离两边远，也要托住。中间夹着一条低下去的，横梁跨不过去，各立各的
    const reach = (side: 1 | -1): number => side * offs.map((v) => v * side).sort((v, w) => v - w).reduce((last, v) => (v - last < TWIN_M && v < TWIN_M * 2 && !lows.some((low) => low * side > last && low * side < v) ? Math.max(last, v) : last), 0), by = [reach(-1), reach(1)] as const
    const [from, to] = beamOf(kind, by), middle = { x: p.x - uz * (from + to) / 2, z: p.z + ux * (from + to) / 2 }
    // 附近有一排，而且那一排托得住这一股，才不再立。桁架的墩在两孔接头，旁边有平常的柱子也要立
    around(stood, middle, ({ x, y, z, kind: own, halfM }) => { const dx = p.x - x, dz = p.z - z; if ((own.truss || !kind.truss) && (!isMust || own === kind) && Math.abs(y - p.y) < LEVEL_M && Math.abs(dx * ux + dz * uz) < Math.min(own.everyM, kind.everyM) * 0.6 && Math.abs(dz * ux - dx * uz) < halfM) isStood = true })
    if (isStood) return
    keep(stood, keyOf(middle.x, middle.z), { ...middle, y: p.y, kind, halfM: (to - from) / 2 })
    bents.push({ ...p, kind, by, turnRad: Math.atan2(uz, ux), span, bent })
  }
  let steps = 0
  for (const line of bridges) {
    let piece = null as Piece | null, wentM = 0, lastBent = 0, lastRib = 0
    for (const [i, b] of line.entries()) {
      const a = line[i - 1]
      if (!a) continue
      const middle = bridgeAt({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }), longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, count = Math.ceil(longM / (middle && isVault(middle.kind) ? 1 : 3.3)), ux = (b.x - a.x) / longM, uz = (b.z - a.z) / longM
      for (let k = i === 1 ? 0 : 1; k <= count; k++) {
        if (steps++ % 400 === 399) yield
        const t = k / count
        let p: Point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
        const spot = bridgeAt(p)
        if (!spot) continue
        const { kind, alongM } = spot, m = alongM ?? wentM + longM * t, bent = bentNoOf(kind, m), ribOf = ({ everyM }: BridgeKind): number => Math.round(m / everyM * RIBS), rib = ribOf(kind), put = (own: Piece): void => { own.points.push(p); own.depths.push(lowOf(own.kind, ribOf(own.kind) / RIBS * own.kind.everyM, spot.gaps) - SUNK_M) }
        if (piece?.kind !== kind) {
          // 两种桥接头的地方底下要有一排，不然前后两个半跨连成一大跨。拱和桁架的头一排自己有准位置
          const last = piece?.kind, single = [kind, last].find((own) => own?.isSingle), from = Math.max(0, k - 1) / count
          if (single) { const s = seamOf((v) => bridgeAt({ x: a.x + (b.x - a.x) * v, z: a.z + (b.z - a.z) * v })?.kind === last, from, t); p = { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * s } }
          if (piece) put(piece)
          if (last && [kind, last].every((own) => !isVault(own) && !own.truss)) stand(single ? { ...spot, kind: single } : spot, bent, p, ux, uz, single !== undefined)
          piece = { kind, points: [], depths: [] }
          pieces.push(piece)
          put(piece)
          lastBent = bent
        } else if ((k === count && (i === line.length - 1 || !isVault(kind))) || (isVault(kind) && rib !== lastRib)) put(piece)
        lastRib = rib
        if (bent !== lastBent) { lastBent = bent; stand(spot, bent, p, ux, uz) }
      }
      wentM += longM
    }
  }
  const decks = pieces.filter(({ points }) => points.length > 1).map(({ kind, points, depths }): Deck => ({ points: (isVault(kind) ? points : thin(points)).map((p) => ({ ...p, y: p.y - SUNK_M })), halfM: kind.farM, depthM: kind.lowM[0] - SUNK_M, color: rgbOf(kind.color), ...(isVault(kind) && { depths }) }))
  for (const own of pieces) {
    const { kind, points } = own, [a, b] = [points[0], points.at(-1)]
    if (!kind.isSingle || !a || !b) continue
    // 大梁高出桥面的那一截，只在整座桥的两边，两股道中间没有
    const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = (a.z - b.z) / longM, nz = (b.x - a.x) / longM, [mate = 0] = pieces.flatMap((twin) => { const [c, d] = [twin.points[0], twin.points.at(-1)]; if (twin === own || twin.kind !== kind || !c || !d) return []; const off = ((c.x + d.x - a.x - b.x) * nx + (c.z + d.z - a.z - b.z) * nz) / 2; return Math.abs(off) < TWIN_M ? [off] : [] })
    for (const side of [-1, 1]) if (side * mate <= 0) decks.push({ points: thin(points).map((p) => ({ x: p.x + nx * side * (kind.sideM - 0.16), z: p.z + nz * side * (kind.sideM - 0.16), y: p.y + kind.edge.topM - 0.05 })), halfM: 0.13, depthM: kind.edge.topM + SUNK_M, color: rgbOf(kind.edge.color) })
  }
  yield
  const piers: Block[] = []
  for (const [i, bent] of bents.entries()) {
    if (i % 1000 === 999) yield
    const spot = plan?.far.get(i)
    if (spot === null || isHeld(bent)) continue
    const own = standOf(bent, spot)
    keep(stands, keyOf(own.x, own.z), own)
    piers.push(...blocksOf(own, bent.y))
  }
  yield
  return { decks, bents, piers, trusses: trussesOf(bents) }
}
