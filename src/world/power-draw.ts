import type { PowerKind } from '../line/metro-power.ts'
import { platformSides, reachOf, TROUGH, type ExteriorPath } from './exterior-path.ts'
import { ticks, type Range } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { hallsIn } from './station-hall.ts'
import { drawCap, loft, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 线路上看得见的供电：架空接触网、第三轨、导向梁里的供电轨。都画进近景线路那一张网格，不多一次绘制。
// 尺寸、支柱间距、第三轨在哪一侧、在哪里断开都没有逐处资料，是示意；哪条线用哪一种，见 power-supply.ts。

const LOOK = {
  wire: finish(0x7d5a3c, 0.5), carrier: finish(0x6a6d6c, 0.6), bar: finish(0xaab0b1, 0.4), hanger: finish(0x7f8688, 0.6), insulator: finish(0x7a4a38, 0.5), mast: finish(0x9aa3a5, 0.6),
  rail: finish(0xb8bdbd, 0.35), cover: finish(0xd8d2b8, 0.7), bracket: finish(0x6f7472, 0.8), feeder: finish(0xb06f3c, 0.4), backing: finish(0x2d3233, 0.8),
} as const

/** 短构件：柱子、横臂、吊架、支架。放样只有四周的面，两头也要封上，不然正面看是空的 */
function drawPost(pen: Pen, frame: ExteriorPath['frame'], range: Range, outline: Shape, face: Finish): void {
  loft(pen, frame, range, [], { outline, finishes: [face], stepM: 6 })
  const [a, b, c, d] = outline
  if (!a || !b || !c || !d) return
  const lower = [[d[0], d[1]], [c[0], c[1]]] as const, upper = [[a[0], a[1]], [b[0], b[1]]] as const
  drawCap(pen, frame, range.fromM, lower, upper, face)
  drawCap(pen, frame, range.toM, lower, upper, face, { isAway: true })
}

// ---- 接触网 ----

/** 接触线离轨面：洞里低，露天高，下坡时慢慢过渡。推定，照地铁常见做法 */
export const CONTACT = { underM: 4.05, openM: 4.6, fromDepthM: 0.5, toDepthM: 4.5 } as const
/** 0 是露天，1 是洞里 */
function sunkAt({ frame, groundY }: ExteriorPath, m: number): number {
  const t = Math.max(0, Math.min(1, (groundY - frame.at(m).y - CONTACT.fromDepthM) / (CONTACT.toDepthM - CONTACT.fromDepthM)))
  return t * t * (3 - 2 * t)
}
export const contactHeightAt = (path: ExteriorPath, m: number): number => CONTACT.openM + (CONTACT.underM - CONTACT.openM) * sunkAt(path, m)

/** 支柱和桥墩同一处。承力索在柱子处高出接触线 riseM，跨中垂下 sagM */
const MAST = { everyM: 30, lateralM: 4.1, halfM: 0.11, riseM: 1.15, sagM: 0.7, topM: 6.1, dropM: 7.5 } as const
/** 洞里是刚性悬挂：一根铝排，隔一段一个吊架 */
const HANGER = { everyM: 8, barM: 0.11, topM: 4.62 } as const
const STAGGER_M = 0.18
const WIRE_HALF_M = 0.014
const around = (x: number, h: number, halfM: number): Shape => rectangle(x - halfM, x + halfM, h - halfM, h + halfM)
/** 相邻两根柱子一左一右，中间拉直，滑板才磨得匀。洞里居中 */
function staggerAt(path: ExteriorPath, m: number): number {
  const turn = m / (2 * MAST.everyM)
  return STAGGER_M * (4 * Math.abs(turn - Math.floor(turn) - 0.5) - 1) * (1 - sunkAt(path, m))
}

/** 里程 m 挨着哪座站台，不挨着是 null。marginM 是两头多让多少 */
export function platformAt(path: ExteriorPath, m: number, marginM = 0): number | null {
  const { behindM, aheadM } = reachOf(path), { lapM } = path
  const index = path.stopsM.findIndex((own) => {
    const stopM = lapM === undefined ? own : own + Math.round((m - own) / lapM) * lapM
    return m > stopM - behindM - marginM && m < stopM + aheadM + marginM
  })
  return index < 0 ? null : index
}

/** 露天的支柱立在行车方向右边，左边常挨着对向轨道。右边是站台，或者是开左门的侧式站画在右边的对向轨道，就不立，线照样拉过去 */
function mastAt(path: ExteriorPath, m: number): boolean {
  const index = platformAt(path, m, 1)
  if (index === null) return true
  return !platformSides(path, index).includes(1) && !hallsIn(path, { fromM: m - 1, toM: m + 1 }).some(({ trackM }) => trackM !== null && trackM > 0)
}

export type SupplyZone = 'cut' | 'trough' | 'bridge' | 'level'
export interface SupplyPart { readonly part: Range; readonly zone: SupplyZone; /** 隧道从多高切开，切掉的吊架不画 */ readonly lidM: number }

function drawOverhead(pen: Pen, path: ExteriorPath, { part, zone, lidM }: SupplyPart): void {
  const { frame } = path, put = (range: Range, outline: Shape | ((m: number) => Shape), face: Finish, stepM = 6): void => loft(pen, frame, range, [], { outline, finishes: [face], stepM })
  const post = (range: Range, outline: Shape, face: Finish): void => drawPost(pen, frame, range, outline, face)
  const heightAt = (m: number) => contactHeightAt(path, m), xAt = (m: number) => staggerAt(path, m)
  put(part, (m) => around(xAt(m), heightAt(m) + WIRE_HALF_M, WIRE_HALF_M), LOOK.wire)
  if (zone === 'cut') {
    put(part, (m) => { const x = xAt(m), h = heightAt(m) + 2 * WIRE_HALF_M; return rectangle(x - 0.035, x + 0.035, h, h + HANGER.barM) }, LOOK.bar)
    if (lidM < HANGER.topM) return
    for (const m of ticks(part, HANGER.everyM)) {
      const x = xAt(m), low = heightAt(m) + 2 * WIRE_HALF_M + HANGER.barM, at = { fromM: m, toM: m + 0.07 }
      post(at, rectangle(x - 0.045, x + 0.045, low, low + 0.12), LOOK.insulator)
      post(at, rectangle(x - 0.32, x + 0.32, low + 0.12, low + 0.17), LOOK.hanger)
      for (const side of [-0.3, 0.3]) post(at, rectangle(x + side - 0.015, x + side + 0.015, low + 0.17, HANGER.topM), LOOK.hanger)
    }
    return
  }
  const carrierAt = (m: number) => { const t = m / MAST.everyM - Math.floor(m / MAST.everyM); return heightAt(m) + MAST.riseM - MAST.sagM * 4 * t * (1 - t) }
  // 站台上方常有站棚，承力索不进去
  for (const own of openSpans(path, part)) put(own, (m) => around(xAt(m), carrierAt(m), WIRE_HALF_M), LOOK.carrier, MAST.everyM / 8)
  for (const m of ticks(part, MAST.dropM)) {
    if (m % MAST.everyM === 0 || platformAt(path, m, 1) !== null) continue
    put({ fromM: m, toM: m + 0.02 }, rectangle(xAt(m) - 0.008, xAt(m) + 0.008, heightAt(m), carrierAt(m)), LOOK.carrier)
  }
  for (const m of ticks(part, MAST.everyM)) {
    if (m + 0.22 > part.toM || !mastAt(path, m) || path.carries?.(frame.at(m))) continue
    // 引道上的柱子立在挡墙里
    const lateral = zone === 'trough' ? (platformAt(path, m, TROUGH.cellM) === null ? TROUGH.wallM : TROUGH.stationWallM) + TROUGH.thickM / 2 : MAST.lateralM, x = xAt(m), contact = heightAt(m), carrier = carrierAt(m)
    post({ fromM: m, toM: m + 2 * MAST.halfM }, rectangle(lateral - MAST.halfM, lateral + MAST.halfM, -0.6, contact + MAST.topM - CONTACT.openM), LOOK.mast)
    post({ fromM: m + 0.08, toM: m + 0.14 }, rectangle(x, lateral - 0.3, carrier - 0.03, carrier + 0.03), LOOK.hanger)
    post({ fromM: m + 0.08, toM: m + 0.14 }, rectangle(x + 0.1, lateral - 0.3, contact + 0.22, contact + 0.27), LOOK.hanger)
    for (const h of [carrier, contact + 0.245]) post({ fromM: m + 0.04, toM: m + 0.18 }, rectangle(lateral - 0.42, lateral - MAST.halfM, h - 0.06, h + 0.06), LOOK.insulator)
  }
}
/** 去掉站台那几段 */
function openSpans(path: ExteriorPath, part: Range): Range[] {
  const out: { fromM: number; toM: number }[] = [], marks = [part.fromM, ...ticks(part, 6).filter((m) => m > part.fromM && m < part.toM), part.toM]
  marks.forEach((toM, i) => {
    const fromM = marks[i - 1], last = out.at(-1)
    if (fromM === undefined || platformAt(path, (fromM + toM) / 2) !== null) return
    if (last?.toM === fromM) last.toM = toM
    else out.push({ fromM, toM })
  })
  return out
}

// ---- 第三轨 ----

/** 离轨道中线、集电靴从下面贴着的高度，断口多长。推定：照直流 1500 V 下部受流的常见做法 */
export const THIRD_RAIL = { lateralM: 1.46, contactM: 0.18, gapM: 12, bracketM: 5 } as const
export interface RailSpan extends Range { readonly side: -1 | 1 }
const spans = new WeakMap<ExteriorPath, RailSpan[]>()
/**
 * 第三轨在哪一侧、从哪里到哪里。没有公开资料，推定：
 * 站台处放在站台对侧，乘客碰不到；两侧都有站台或没有资料时放左边。相邻两站不在同一侧，就在两站正中断开换边。道岔处的断口没有资料，不画。
 */
export function thirdRailSpans(path: ExteriorPath): RailSpan[] {
  const known = spans.get(path)
  if (known) return known
  const { behindM, aheadM } = reachOf(path), out: { side: -1 | 1; fromM: number; toM: number }[] = []
  path.stopsM.forEach((stopM, i) => {
    const sides = platformSides(path, i), side = sides.length === 1 && sides[0] === -1 ? 1 : -1, last = out.at(-1)
    if (last?.side === side) return
    const before = path.stopsM[i - 1]
    if (!last || before === undefined) { out.push({ side, fromM: path.frame.fromM, toM: path.frame.toM }); return }
    const middleM = (before + aheadM + stopM - behindM) / 2
    last.toM = middleM - THIRD_RAIL.gapM / 2
    out.push({ side, fromM: middleM + THIRD_RAIL.gapM / 2, toM: path.frame.toM })
  })
  spans.set(path, out)
  return out
}
/** 断口两头往上翘，靴子才接得顺 */
const RAMP = { longM: 6, riseM: 0.09 } as const

function drawThirdRail(pen: Pen, path: ExteriorPath, { part }: SupplyPart): void {
  const { frame } = path, { lateralM: at, contactM: low, bracketM } = THIRD_RAIL
  for (const { side, fromM, toM } of thirdRailSpans(path)) {
    const own = { fromM: Math.max(part.fromM, fromM), toM: Math.min(part.toM, toM) }
    if (own.toM - own.fromM < 0.5) continue
    const riseAt = (m: number) => RAMP.riseM * Math.max(0, 1 - Math.min(m - fromM, toM - m) / RAMP.longM)
    const box = (x0: number, x1: number, h0: number, h1: number) => (m: number): Shape => rectangle(Math.min(side * x0, side * x1), Math.max(side * x0, side * x1), h0 + riseAt(m), h1 + riseAt(m))
    loft(pen, frame, own, [], { stepM: 6, finishes: [LOOK.rail], outline: box(at - 0.04, at + 0.04, low, low + 0.09) })
    // 防护罩盖住顶面和外侧，朝车的一面和底下留给集电靴
    loft(pen, frame, own, [], { stepM: 6, finishes: [LOOK.cover], outline: box(at - 0.09, at + 0.15, low + 0.105, low + 0.14) })
    loft(pen, frame, own, [], { stepM: 6, finishes: [LOOK.cover], outline: box(at + 0.11, at + 0.15, low - 0.02, low + 0.105) })
    for (const m of ticks(own, bracketM)) if (m + 0.12 <= own.toM) drawPost(pen, frame, { fromM: m, toM: m + 0.12 }, box(at + 0.02, at + 0.11, -0.42, low + 0.1)(m), LOOK.bracket)
  }
}

// ---- 导向梁 ----

/** 供电轨嵌在导向梁两侧的凹槽里，正负各一根。凹槽用深色底衬表示，尺寸示意 */
export const BEAM_RAIL = { beamHalfM: 0.14, lowM: -0.07, highM: 0.05, railM: 0.035 } as const
function drawBeamRails(pen: Pen, path: ExteriorPath, { part }: SupplyPart): void {
  if (!path.berth?.isGuideway) return // 没有画导向梁，就没有地方嵌
  const { beamHalfM, lowM, highM, railM } = BEAM_RAIL, middleM = (lowM + highM) / 2
  for (const side of [-1, 1]) {
    const face = (outM: number, h0: number, h1: number): Shape => (side < 0 ? [[-beamHalfM - outM, h0], [-beamHalfM - outM, h1]] : [[beamHalfM + outM, h1], [beamHalfM + outM, h0]])
    loft(pen, path.frame, part, [], { stepM: 6, finishes: [LOOK.backing], outline: face(0.004, lowM, highM) })
    loft(pen, path.frame, part, [], { stepM: 6, finishes: [LOOK.feeder], outline: face(0.009, middleM - railM / 2, middleM + railM / 2) })
  }
}

const DRAW: Readonly<Record<PowerKind, (pen: Pen, path: ExteriorPath, own: SupplyPart) => void>> = { catenary: drawOverhead, 'third-rail': drawThirdRail, 'guide-rail': drawBeamRails }
/** 没有指定供电方式的线路什么都不画：三站任务自己画了隧道里的接触网 */
export function drawSupply(pen: Pen, path: ExteriorPath, own: SupplyPart): void {
  if (path.supply) DRAW[path.supply](pen, path, own)
}
