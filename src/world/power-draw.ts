import type { PowerKind } from '../line/metro-power.ts'
import { drawnInOf } from './rail-gauge.ts'
import { isCarried, platformSides, reachOf, TROUGH, type ExteriorPath } from './exterior-path.ts'
import { ticks, type Range, type Section, type Vec3 } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { MAST_BAND, RAIL_BAND } from './rail-mouths.ts'
import { banded, between, lay, tube, type RailView } from './rail-view.ts'
import { clearOf, USUAL } from './rail-clear.ts'
import { wideRoof } from './rail-wide.ts'
import { createOverhead, SPAN_M, wireHalfM, wireMarks, type Overhead } from './rail-wire.ts'
import { hallsIn } from './station-hall.ts'
import { drawCap, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 线路上看得见的供电：架空接触网、第三轨、导向梁里的供电轨。都画进近景线路那一张网格，不多一次绘制。
// 尺寸、支柱间距、第三轨在哪一侧、在哪里断开都没有逐处资料，是示意；哪条线用哪一种，见 power-supply.ts。

const LOOK = {
  wire: finish(0x7d5a3c, 0.5), weight: finish(0x8a8f8c, 0.9), carrier: finish(0x6a6d6c, 0.6), bar: finish(0xaab0b1, 0.4), hanger: finish(0x7f8688, 0.6), insulator: finish(0x7a4a38, 0.5), mast: finish(0x9aa3a5, 0.6),
  rail: finish(0xb8bdbd, 0.35), top: finish(0xd5dadb, 0.25), foot: finish(0x6b5b4f, 0.8), cover: finish(0xd8d2b8, 0.7), bracket: finish(0x6f7472, 0.8), feeder: finish(0xb06f3c, 0.4), backing: finish(0x2d3233, 0.8),
} as const

/** 短构件：柱子、横臂、吊架、支架。放样只有四周的面，两头也要封上，不然正面看是空的 */
function drawPost(pen: Pen, frame: ExteriorPath['frame'], range: Range, outline: Shape, face: Finish): void {
  lay(pen, frame, range, [], { outline, finishes: [face], stepM: 6 })
  const [a, b, c, d] = outline
  if (!a || !b || !c || !d) return
  const lower = [[d[0], d[1]], [c[0], c[1]]] as const, upper = [[a[0], a[1]], [b[0], b[1]]] as const
  drawCap(pen, frame, range.fromM, lower, upper, face)
  drawCap(pen, frame, range.toM, lower, upper, face, { isAway: true })
}

// ---- 接触网 ----

/** 接触线离轨面：洞里低，露天高，下坡时慢慢过渡。推定，照地铁常见做法 */
export const CONTACT = { underM: USUAL.wireUnderM, openM: USUAL.wireOpenM, fromDepthM: 0.5, toDepthM: 4.5 } as const
/** 0 是露天，1 是洞里 */
function sunkAt({ frame, groundY }: ExteriorPath, m: number): number {
  const t = Math.max(0, Math.min(1, (groundY - frame.at(m).y - CONTACT.fromDepthM) / (CONTACT.toDepthM - CONTACT.fromDepthM)))
  return t * t * (3 - 2 * t)
}
export const contactHeightAt = (path: ExteriorPath, m: number): number => { const { wireUnderM, wireOpenM } = clearOf(path); return wireOpenM + (wireUnderM - wireOpenM) * sunkAt(path, m) }

/** 支柱和桥墩同一处，每 30 m 一根。承力索、拉出值见 rail-wire.ts */
const MAST = { everyM: SPAN_M, lateralM: 4.1, halfM: 0.11, topM: 6.1 } as const
/** 一跨里五根吊弦的位置，按跨距的几分之几 */
const DROPPERS = [0.13, 0.31, 0.5, 0.69, 0.87] as const, SHORT_DROPPERS = [0.25, 0.75] as const
const pairs = (marks: readonly number[]): (readonly [number, number])[] => marks.slice(1).map((to, i) => [marks[i] ?? to, to] as const)
/** 一个锚段多长、下锚处的坠砣几块。推定：常见 1200 至 1500 m，真实位置未知 */
export const TENSION = { everyM: 1200, weights: 12 } as const
/** 洞里是刚性悬挂：一根铝排，隔一段一个吊架 */
const HANGER = { everyM: 8, barM: 0.11, intoM: 0.02 } as const
const WIRE = { contactM: 0.008, carrierM: 0.007, dropperM: 0.004, earthM: 0.006 } as const
/** 支柱、吊弦、绝缘子画细到多远；再远只剩线和一根柱子 */
const DETAIL = [{ behindM: 10, aheadM: 110 }, { behindM: 95, aheadM: 65 }] as const, RIGID = [{ behindM: 6, aheadM: 58 }, { behindM: 0, aheadM: 0 }] as const
/** 跟车的镜头离线路大约多远：看过去的线至少有这么远 */
const OUTSIDE_M = 32
/** 从 fromM 到 toM 有没有矮桥。环线上每圈都算 */
function isByLow({ lows, lapM }: ExteriorPath, fromM: number, toM: number): boolean {
  return lows?.some((low) => { const by = lapM === undefined ? 0 : Math.round(((fromM + toM) / 2 - low.fromM) / lapM) * lapM; return low.toM + by > fromM && low.fromM + by < toM }) ?? false
}
/** 里程 m、离中线 lateral 处头上的矮桥，桥底离轨面多高。没有是 null */
function lowOver({ frame, lows }: ExteriorPath, m: number, lateral: number): number | null {
  if (!lows) return null
  const own = frame.at(m), [x, , z] = own.place(lateral, 0)
  for (const low of lows) { const y = low.undersideAt({ x, z }); if (y !== null) return y - own.y }
  return null
}
const known = new WeakMap<ExteriorPath, Overhead>()
/** 这条线的架空线走向，画线和受电弓共用 */
export function overheadOf(path: ExteriorPath): Overhead {
  const own = known.get(path) ?? createOverhead(path, { heightAt: (m) => contactHeightAt(path, m), sunkAt: (m) => sunkAt(path, m), isByPlatform: (m) => platformAt(path, m, 1) !== null, isByLow: (m) => isByLow(path, m - SPAN_M, m + SPAN_M) })
  known.set(path, own)
  return own
}

/** 里程 m 挨着哪座站台，不挨着是 null。marginM 是两头多让多少 */
export function platformAt(path: ExteriorPath, m: number, marginM = 0): number | null {
  const { lapM } = path
  const index = path.stopsM.findIndex((own, i) => {
    const { behindM, aheadM } = reachOf(path, i), stopM = lapM === undefined ? own : own + Math.round((m - own) / lapM) * lapM
    return m > stopM - behindM - marginM && m < stopM + aheadM + marginM
  })
  return index < 0 ? null : index
}

/** 露天的支柱立在行车方向右边，左边常挨着对向轨道。右边是站台，或者是开左门的侧式站画在右边的对向轨道，就不立，线照样拉过去 */
function mastAt(path: ExteriorPath, m: number): boolean {
  if (path.masts?.isFree) return path.masts.isFree(m)
  const index = platformAt(path, m, 1), side = mastSideAt(path, m)
  if (path.besides?.isFree(m, 0, side) === false || path.mouths?.hits(m, 0, side, MAST_BAND)) return false
  if (index === null) return true
  return !platformSides(path, index).includes(side) && !hallsIn(path, { fromM: m - 1, toM: m + 1 }).some(({ trackM }) => trackM !== null && trackM * side > 0)
}
const mastSideAt = (path: ExteriorPath, m: number): -1 | 1 => path.masts?.sideAt(m) ?? 1
/** 掉过头来看同一条线：里程变号，左右互换。支柱只有一种画法，立在左边时照这个画 */
const turned = new WeakMap<ExteriorPath, { readonly path: ExteriorPath; readonly line: Overhead }>()
function turnedOf(path: ExteriorPath, line: Overhead): { readonly path: ExteriorPath; readonly line: Overhead } {
  const known = turned.get(path)
  if (known) return known
  const { frame } = path, at = (m: number): Section => {
    const own = frame.at(-m), place = (lateral: number, height: number): Vec3 => own.place(-lateral, height)
    return { ...own, heading: own.heading + Math.PI, slope: -own.slope, place, placeOnTrack: place }
  }
  const made = { path: { ...path, frame: { fromM: -frame.toM, toM: -frame.fromM, at } }, line: { wireAt: (m: number) => line.wireAt(-m), carrierAt: (m: number) => line.carrierAt(-m), lateralAt: (m: number) => -line.lateralAt(-m), supportsIn: () => [] } }
  turned.set(path, made)
  return made
}

export type SupplyZone = 'cut' | 'trough' | 'bridge' | 'level'
export interface SupplyPart { readonly part: Range; readonly zone: SupplyZone; /** 隧道从多高切开，切掉的吊架不画 */ readonly lidM: number; /** 不给就全画细 */ readonly view?: RailView }

function* drawOverhead(pen: Pen, path: ExteriorPath, own: SupplyPart): Generator<void> {
  const { part, zone, lidM, view } = own, { frame } = path, line = overheadOf(path), eyeM = view?.eyeM === undefined ? view?.atM : view.eyeM, away = (m: number) => { const alongM = m - (eyeM ?? m); return view && !view.isCab ? Math.hypot(alongM, OUTSIDE_M) : alongM }, { near, far } = banded(part, view, ...DETAIL)
  const run = (range: Range, everyM: number, at: (m: number) => Vec3, halfM: number, face: Finish, count: number): void => {
    // 三棱的线从侧面看只有四分之三宽，补回来
    const marks = wireMarks(range, everyM), slim = count === 3 ? 1.35 : 1
    marks.slice(1).forEach((to, i) => { const from = marks[i] ?? to; tube(pen, at(from), at(to), [wireHalfM(halfM, away(from) * slim), wireHalfM(halfM, away(to) * slim)], face, [from, to], count) })
  }
  // 磨损面在下，中心抬高半根线，滑板正好贴着
  const contactAt = (m: number): Vec3 => { const [x, y, z] = line.wireAt(m); return [x, y + WIRE.contactM, z] }
  run(part, zone === 'cut' ? 12 : MAST.everyM / 2, contactAt, WIRE.contactM, LOOK.wire, zone === 'cut' ? 3 : 4)
  yield
  if (zone === 'cut') { drawRigid(pen, path, own, line); return }
  if (near) run(near, MAST.everyM / 6, line.carrierAt, WIRE.carrierM, LOOK.carrier, 3)
  for (const range of far) run(range, MAST.everyM / 4, line.carrierAt, WIRE.carrierM, LOOK.carrier, 3)
  yield
  // 多取一跨，两头不满一跨的也挂得上吊弦
  if (near) for (const [from, to] of pairs(line.supportsIn({ fromM: near.fromM - MAST.everyM, toM: near.toM + MAST.everyM }))) for (const t of to - from < MAST.everyM ? SHORT_DROPPERS : DROPPERS) {
    const m = from + (to - from) * t
    if (m > near.fromM && m < near.toM) tube(pen, contactAt(m), line.carrierAt(m), wireHalfM(WIRE.dropperM, away(m) * 0.9), LOOK.carrier, [m, m], 3)
  }
  for (const m of line.supportsIn(part)) {
    if (m + 0.22 > part.toM) continue
    yield
    if (isUnderLow(path, m)) { drawHanger(pen, path, m, line, away(m)); continue }
    if (!hasMast(path, m)) continue
    // 引道上的柱子立在挡墙里
    const lateral = zone === 'trough' ? (platformAt(path, m, TROUGH.cellM) === null ? TROUGH.wallM : TROUGH.stationWallM) + TROUGH.thickM / 2 : MAST.lateralM
    const isNear = near !== null && m >= near.fromM && m < near.toM
    const side = mastSideAt(path, m), one = side > 0 ? { path, line } : turnedOf(path, line), at = side > 0 ? m : -m - 2 * MAST.halfM
    drawMast(pen, one.path, at, lateral, isNear, one.line, away(m))
    if (isNear && zone !== 'trough' && Math.abs(m % TENSION.everyM) < 1e-6 && !isByLow(path, m - MAST.everyM, m + 1)) drawWeights(pen, one.path, at, lateral, one.line)
    // 柱顶一根架空地线，连着相邻两根柱子
    if (zone === 'trough' || m % MAST.everyM !== 0 || !hasMast(path, m + MAST.everyM) || m + MAST.everyM > part.toM || isByLow(path, m, m + MAST.everyM)) continue
    const top = (at: number): Vec3 => frame.at(at).place(side * (lateral + 0.28), contactHeightAt(path, at) + MAST.topM - CONTACT.openM - 0.12), a = top(m), b = top(m + MAST.everyM), hang = (at: number): Vec3 => { const t = (at - m) / MAST.everyM, [x, y, z] = between(a, b, t); return [x, y - 0.35 * 4 * t * (1 - t), z] }
    run({ fromM: m, toM: m + MAST.everyM }, isNear ? MAST.everyM / 4 : MAST.everyM / 2, hang, WIRE.earthM, LOOK.carrier, 3)
  }
}
const hasMast = (path: ExteriorPath, m: number): boolean => mastAt(path, m) && !isCarried(path, m) && !isUnderLow(path, m)
/** 柱子连腕臂有没有一处伸到矮桥底下 */
const isUnderLow = (path: ExteriorPath, m: number): boolean => isByLow(path, m - 1, m + 1) && [m - 0.2, m + 0.5].some((at) => [0, 1.5, 3, 4.5].some((by) => lowOver(path, at, by * mastSideAt(path, m)) !== null))
/** 矮桥底下不立柱子：桥底垂一根绝缘的短吊柱托住承力索，旁边一根吊柱伸出定位器。样子是推定，照低净空处的常见做法 */
function drawHanger(pen: Pen, path: ExteriorPath, m: number, line: Overhead, awayM: number): void {
  const x = line.lateralAt(m), topM = lowOver(path, m, x), own = path.frame.at(m), side = mastSideAt(path, m), wire = line.wireAt(m)[1] - own.y, carrier = line.carrierAt(m)[1] - own.y, aside = x + side * 0.75, asideTopM = lowOver(path, m, aside)
  if (topM === null || asideTopM === null) return
  const pole = (a: readonly [number, number], b: readonly [number, number], r: number, face: Finish): void => tube(pen, own.place(...a), own.place(...b), wireHalfM(r, awayM), face, [m, m], 4)
  pole([x, topM], [x, carrier], 0.03, LOOK.insulator)
  pole([aside, asideTopM], [aside, wire + 0.26], 0.026, LOOK.hanger)
  pole([aside, wire + 0.28], [x, wire + 0.03], 0.011, LOOK.bar)
}

/** 洞里：接触线夹在铝排底下，吊架吊在洞顶 */
function drawRigid(pen: Pen, path: ExteriorPath, { part, lidM, view }: SupplyPart, line: Overhead): void {
  const { frame } = path, post = (range: Range, outline: Shape, face: Finish): void => drawPost(pen, frame, range, outline, face), baseAt = (m: number) => contactHeightAt(path, m) + 2 * WIRE.contactM
  const { near, far } = banded(part, view, ...RIGID)
  for (const range of far) lay(pen, frame, range, [], { stepM: 12, finishes: [LOOK.bar], outline: (m) => { const x = line.lateralAt(m), h = baseAt(m); return [[x + 0.04, h + HANGER.barM], [x + 0.02, h], [x - 0.02, h], [x - 0.04, h + HANGER.barM]] } })
  if (near) lay(pen, frame, near, [], { stepM: 6, finishes: [LOOK.bar], outline: (m) => { const x = line.lateralAt(m), h = baseAt(m); return [[x - 0.045, h + HANGER.barM], [x + 0.045, h + HANGER.barM], [x + 0.02, h + 0.05], [x + 0.02, h], [x - 0.02, h], [x - 0.02, h + 0.05], [x - 0.045, h + HANGER.barM]] } })
  const { roofM: soffitM, radiusM, centreM } = clearOf(path)
  if (lidM < soffitM + HANGER.intoM) return
  for (const m of ticks(part, HANGER.everyM)) {
    const bore = path.mate?.boreAt(m), roofM = path.bore && bore === 'wide' ? wideRoof(path.bore.radiusM) : (bore === 'room' || bore === 'box' ? soffitM : centreM + radiusM) + HANGER.intoM
    const x = line.lateralAt(m), low = baseAt(m) + HANGER.barM, at = { fromM: m, toM: m + 0.07 }
    if (!near || m < near.fromM || m >= near.toM) { // 远处只留迎面看得见的两块
      drawCap(pen, frame, m, [[x - 0.32, low + 0.12], [x + 0.32, low + 0.12]], [[x - 0.32, low + 0.17], [x + 0.32, low + 0.17]], LOOK.hanger)
      drawCap(pen, frame, m, [[x - 0.045, low], [x + 0.045, low]], [[x - 0.045, low + 0.12], [x + 0.045, low + 0.12]], LOOK.insulator)
      continue
    }
    post(at, rectangle(x - 0.045, x + 0.045, low, low + 0.12), LOOK.insulator)
    post(at, rectangle(x - 0.32, x + 0.32, low + 0.12, low + 0.17), LOOK.hanger)
    for (const side of [-0.3, 0.3]) post(at, rectangle(x + side - 0.015, x + side + 0.015, low + 0.17, roofM), LOOK.hanger)
  }
}

/** H 形钢柱带柱脚；平腕臂、斜腕臂、定位管、定位器，根部两只棒形绝缘子。远处只画柱子和平腕臂 */
function drawMast(pen: Pen, path: ExteriorPath, m: number, lateral: number, isNear: boolean, line: Overhead, awayM: number): void {
  const { frame } = path, post = (range: Range, outline: Shape, face: Finish): void => drawPost(pen, frame, range, outline, face), { halfM } = MAST, middleM = m + halfM
  const contact = contactHeightAt(path, m), [, wireY] = line.wireAt(m), [, carrierY] = line.carrierAt(m), base = frame.at(m), carrier = carrierY - base.y, wire = wireY - base.y, x = line.lateralAt(m), topM = contact + MAST.topM - CONTACT.openM, inner = lateral - halfM
  if (!isNear) {
    post({ fromM: m, toM: m + 2 * halfM }, rectangle(inner, lateral + halfM, -0.6, topM), LOOK.mast)
    post({ fromM: m + 0.08, toM: m + 0.14 }, rectangle(x, inner, carrier - 0.03, carrier + 0.03), LOOK.hanger)
    return
  }
  for (const by of [0, 2 * halfM - 0.03]) post({ fromM: m + by, toM: m + by + 0.03 }, rectangle(inner, lateral + halfM, -0.4, topM), LOOK.mast)
  post({ fromM: m + 0.03, toM: m + 2 * halfM - 0.03 }, rectangle(lateral - 0.012, lateral + 0.012, -0.4, topM), LOOK.mast)
  post({ fromM: m - 0.09, toM: m + 2 * halfM + 0.09 }, rectangle(inner - 0.09, lateral + halfM + 0.09, -0.42, -0.36), LOOK.bracket)
  const spot = (across: number, h: number): Vec3 => frame.at(middleM).place(across, h), pole = (a: readonly [number, number], b: readonly [number, number], r: number, face: Finish, count = 4): void => tube(pen, spot(...a), spot(...b), wireHalfM(r, awayM), face, [middleM, middleM], count)
  // 平腕臂在上，斜腕臂从柱子低处撑到承力索下面
  const lowM = wire + 0.32, rootTop = inner - 0.42, rootLow = inner - 0.38
  pole([rootTop, carrier + 0.02], [x - 0.12, carrier + 0.02], 0.026, LOOK.hanger)
  const nose = [x + 0.25, carrier - 0.02] as const, foot = [rootLow, lowM + 0.16] as const, slope = (t: number) => [foot[0] + (nose[0] - foot[0]) * t, foot[1] + (nose[1] - foot[1]) * t] as const
  pole(foot, nose, 0.026, LOOK.hanger)
  pole(slope(0.12), [x + 0.28, wire + 0.3], 0.018, LOOK.hanger)
  // 定位器从定位管斜着伸下来，夹住接触线
  pole([x + (x > 0 ? -0.35 : 0.85), wire + 0.28], [x, wire + 0.03], 0.011, LOOK.bar)
  for (const [from, h] of [[rootTop, carrier + 0.02], [rootLow, lowM + 0.16]] as const) {
    pole([inner, h], [from, h], 0.022, LOOK.insulator, 4)
    for (let i = 0; i < 3; i++) { const at = from + 0.07 + i * 0.1; pole([at, h], [at + 0.045, h], 0.055, LOOK.insulator, 4) }
  }
}

/** 下锚：两串坠砣吊在柱子外侧，补偿绳从滑轮下来；接触线和承力索在前一跨里慢慢抬高、拉到柱子上 */
function drawWeights(pen: Pen, path: ExteriorPath, m: number, lateral: number, line: Overhead): void {
  const { frame } = path, topM = contactHeightAt(path, m) + 0.9, stackM = 1.1, slabM = 0.085
  for (const by of [-0.32, 0.34]) {
    const at = m + MAST.halfM + by
    for (let i = 0; i < TENSION.weights; i++) drawPost(pen, frame, { fromM: at - 0.13, toM: at + 0.13 }, rectangle(lateral - 0.13, lateral + 0.13, stackM + i * slabM, stackM + i * slabM + slabM * 0.72), LOOK.weight)
    tube(pen, frame.at(at).place(lateral, stackM), frame.at(at).place(lateral, topM), 0.012, LOOK.carrier, [at, at], 4)
    drawPost(pen, frame, { fromM: at - 0.15, toM: at + 0.15 }, rectangle(lateral - 0.03, lateral + 0.03, topM - 0.12, topM + 0.18), LOOK.bracket)
    const before = m - MAST.everyM
    if (before < frame.fromM) continue
    const from = by < 0 ? line.wireAt(before) : line.carrierAt(before), [x, y, z] = from
    tube(pen, [x, y + 0.1, z], frame.at(at).place(lateral - 0.1, topM), WIRE.carrierM * 1.4, LOOK.carrier, [before, at], 3)
  }
}

// ---- 第三轨 ----

/** 离轨道中线、集电靴从下面贴着的高度，断口多长。推定：照直流 1500 V 下部受流的常见做法 */
export const THIRD_RAIL = { lateralM: 1.46, contactM: 0.18, gapM: 12, bracketM: 5 } as const
/**
 * 从上面取电的。轨中心离本侧走行轨内侧 700 mm、轨顶高出走行轨 140 mm，差不过 5 mm：北京 5 号线公开（宋家庄停车场接触轨安装，http://www.9to.com/Article/show-2683.html ），别处推定。
 * 防护板宽 216 mm、厚 38 mm，平架在轨的正上方：纽约 1904 年公开（8½×1½ 英寸，https://www.nycsubway.org/wiki/The_New_York_Subway:_Chapter_05,_System_of_Electrical_Supply ），别处推定。
 * 板底离轨顶多高没有查到，推定 80 mm，够靴子伸进去；轨高 100 mm 也是推定。
 */
export const TOP_RAIL = { lateralM: 1.4175, contactM: 0.14, deepM: 0.1, gapM: 0.08, boardHalfM: 0.108, boardM: 0.038 } as const
/** 第三轨中心离轨道中线，跟着轨距收放：离走行轨的距离不变 */
export const thirdRailAt = (path: ExteriorPath): number => (path.isTopContact ? TOP_RAIL : THIRD_RAIL).lateralM - drawnInOf(path)
export interface RailSpan extends Range { readonly side: -1 | 1 }
/** 隔几米看一眼有没有场线过，断口两头各多让这么远 */
const BREAK_M = 3
const spans = new WeakMap<ExteriorPath, RailSpan[]>()
/**
 * 第三轨在哪一侧、从哪里到哪里。没有公开资料，推定：
 * 站台处放在站台对侧，乘客碰不到；两侧都有站台或没有资料时放左边。相邻两站不在同一侧，就在两站正中断开换边。道岔处的断口也没有逐处资料，照画出来的场线推定。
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
  // 场线从道岔里岔出去的一截断开，车轮和转向架才过得去。
  const { mouths, offAt } = path
  // 断开的后半截接在队尾，轮到它时再往下找。两头剩的太短的不立
  if (mouths) for (const span of out) for (let m = span.fromM; m < span.toM; m += BREAK_M) if (mouths.hits(m, offAt?.(m) ?? 0, span.side, RAIL_BAND)) { out.push({ ...span, fromM: m + BREAK_M }); span.toM = m - BREAK_M }
  const whole = out.filter(({ fromM, toM }) => toM - fromM > THIRD_RAIL.gapM)
  spans.set(path, whole)
  return whole
}
/** 断口两头往上翘，靴子才接得顺 */
const RAMP = { longM: 6, riseM: 0.09 } as const

const RAIL_DETAIL = [{ behindM: 8, aheadM: 52 }, { behindM: 0, aheadM: 40 }] as const
interface TopPart { readonly at: number; readonly stepM: number; readonly isNear: boolean; riseAt(m: number): number; box(x0: number, x1: number, h0: number, h1: number): (m: number) => Shape; /** 这根支架画不画 */ isSkipped(m: number): boolean }
/** 从上面取电：轨坐在绝缘子上，顶面磨亮；防护板由外侧的弯臂架在上方，朝车的一面空着，靴子从那里伸进来 */
function drawTopRail(pen: Pen, frame: ExteriorPath['frame'], range: Range, { at, stepM, isNear, riseAt, box, isSkipped }: TopPart): void {
  const { contactM: topM, deepM, gapM, boardHalfM: half, boardM } = TOP_RAIL, boardLowM = topM + gapM, boardTopM = boardLowM + boardM
  lay(pen, frame, range, [], { stepM, finishes: isNear ? [LOOK.top, LOOK.foot] : [LOOK.rail], outline: box(at - 0.035, at + 0.035, topM - deepM, topM) })
  lay(pen, frame, range, [], { stepM, finishes: [LOOK.cover], outline: box(at - half, at + half, boardLowM, boardTopM) })
  for (const m of ticks(range, THIRD_RAIL.bracketM)) {
    if (isSkipped(m)) continue
    const up = riseAt(m), own = { fromM: m, toM: m + 0.12 }
    drawPost(pen, frame, own, box(at - 0.06, at + 0.06, -0.42 - up, topM - deepM)(m), LOOK.insulator)
    if (!isNear) continue
    drawPost(pen, frame, { fromM: m - 0.06, toM: m + 0.18 }, box(at - 0.1, at + 0.12, -0.42 - up, -0.34 - up)(m), LOOK.bracket)
    // 弯臂：从轨底外侧伸出去，立起来，托住板的外沿
    drawPost(pen, frame, { fromM: m + 0.03, toM: m + 0.09 }, box(at + 0.03, at + half + 0.02, topM - deepM, topM - deepM + 0.025)(m), LOOK.bracket)
    drawPost(pen, frame, { fromM: m + 0.03, toM: m + 0.09 }, box(at + half, at + half + 0.02, topM - deepM + 0.025, boardTopM)(m), LOOK.bracket)
  }
}
function drawThirdRail(pen: Pen, path: ExteriorPath, { part, view }: SupplyPart): void {
  if (path.berth?.isGuideway) return // 走导向梁的胶轮车旁边没有走行轨，怎么取电没有查到
  const { frame, isTopContact = false } = path, { contactM: low, bracketM } = THIRD_RAIL, at = thirdRailAt(path)
  for (const { side, fromM, toM } of thirdRailSpans(path)) {
    const own = { fromM: Math.max(part.fromM, fromM), toM: Math.min(part.toM, toM) }
    if (own.toM - own.fromM < 0.5) continue
    // 靴子从下面顶着的，两头往上翘；从上面压着的，两头往下弯
    const riseAt = (m: number) => (isTopContact ? -RAMP.riseM : RAMP.riseM) * Math.max(0, 1 - Math.min(m - fromM, toM - m) / RAMP.longM) ** 1.6
    const box = (x0: number, x1: number, h0: number, h1: number) => (m: number): Shape => rectangle(Math.min(side * x0, side * x1), Math.max(side * x0, side * x1), h0 + riseAt(m), h1 + riseAt(m))
    const bent = (points: readonly (readonly [number, number])[]) => (m: number): Shape => { const up = riseAt(m), own = points.map(([x, h]) => [side * x, h + up] as const); return side > 0 ? own : own.reverse() }
    const { near, far } = banded(own, view, ...RAIL_DETAIL)
    for (const [range, isNear] of [...(near ? [[near, true] as const] : []), ...far.map((range) => [range, false] as const)]) {
      // 弯头那几米要短一些的步子才弯得出来
      const isEnd = range.fromM < fromM + RAMP.longM || range.toM > toM - RAMP.longM, stepM = isEnd ? 1.5 : isNear ? 6 : 12
      if (isTopContact) { drawTopRail(pen, frame, range, { at, stepM, isNear, riseAt, box, isSkipped: (m) => m + 0.12 > own.toM || (view !== undefined && Math.abs(m - view.atM) > 150) }); continue }
      lay(pen, frame, range, [], { stepM, finishes: [LOOK.rail], outline: box(at - 0.04, at + 0.04, low, low + 0.09) })
      // 防护罩盖住顶面和外侧，顶上往外斜好排水；朝车的一面和底下留给集电靴
      lay(pen, frame, range, [], { stepM, finishes: [LOOK.cover], outline: bent([[at - 0.09, low + 0.1], [at - 0.08, low + 0.15], [at + 0.1, low + 0.14], [at + 0.15, low + 0.1], [at + 0.15, low - 0.02]]) })
      for (const m of ticks(range, bracketM)) {
        if (m + 0.12 > own.toM || (view && Math.abs(m - view.atM) > 150)) continue // 再远支架不到一个像素
        if (!isNear) { drawPost(pen, frame, { fromM: m, toM: m + 0.12 }, box(at + 0.02, at + 0.11, -0.42, low + 0.1)(m), LOOK.bracket); continue }
        // 绝缘支架：底座、立臂、托住轨腰的爪，罩子上一道卡箍
        drawPost(pen, frame, { fromM: m - 0.06, toM: m + 0.18 }, box(at - 0.06, at + 0.2, -0.42, -0.34)(m), LOOK.bracket)
        drawPost(pen, frame, { fromM: m, toM: m + 0.12 }, box(at + 0.05, at + 0.11, -0.34, low + 0.1)(m), LOOK.insulator)
        drawPost(pen, frame, { fromM: m + 0.02, toM: m + 0.1 }, box(at + 0.03, at + 0.06, low + 0.02, low + 0.08)(m), LOOK.bracket)
        drawPost(pen, frame, { fromM: m + 0.02, toM: m + 0.1 }, box(at - 0.095, at + 0.155, low + 0.1, low + 0.156)(m), LOOK.cover)
      }
    }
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
    lay(pen, path.frame, part, [], { stepM: 6, finishes: [LOOK.backing], outline: face(0.004, lowM, highM) })
    lay(pen, path.frame, part, [], { stepM: 6, finishes: [LOOK.feeder], outline: face(0.009, middleM - railM / 2, middleM + railM / 2) })
  }
}

const DRAW: Readonly<Record<PowerKind, (pen: Pen, path: ExteriorPath, own: SupplyPart) => Generator<void> | void>> = { catenary: drawOverhead, 'third-rail': drawThirdRail, 'guide-rail': drawBeamRails }
/** 没有指定供电方式的线路什么都不画：三站任务自己画了隧道里的接触网 */
export function* supplySteps(pen: Pen, path: ExteriorPath, own: SupplyPart): Generator<void> {
  if (path.supply) yield* DRAW[path.supply](pen, path, own) ?? []
}
export const drawSupply = (pen: Pen, path: ExteriorPath, own: SupplyPart): void => { for (const _ of supplySteps(pen, path, own)); }
