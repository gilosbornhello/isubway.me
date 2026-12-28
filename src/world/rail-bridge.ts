import { LANE, pierKey, type PierSpot } from '../line/pier-plan.ts'
import type { ExteriorPath } from './exterior-path.ts'
import { ticks, type Range, type TrackFrame } from './frame.ts'
import { finish } from './materials.ts'
import { banded, brick, railFinish, tube, type RailView, lay } from './rail-view.ts'
import { betweenTracks } from './rail-mate.ts'
import { drawDigits } from './rail-signs.ts'
import { LEG, SLIM_M } from './street-piers.ts'
import { drawCap, type Pen, type Shape } from './track-mesh.ts'
import { partsOf } from './bridge-style.ts'
import { drawOwnBridge } from './rail-bridge-own.ts'

// 高架桥：箱梁、墩帽、支座、伸缩缝、栏板、疏散步道、电缆槽、泄水口、接地扁铁、落水管、声屏障、轨旁的箱子和里程牌。
// 全部是示意：梁高、墩形、声屏障在哪一段都没有逐处资料。声屏障只放在行车方向左侧，跟车时看车不挡。

const LOOK = {
  deck: railFinish(0xccd1cd, 0.8, 'cast'), soffit: railFinish(0xaeb4b2, 0.85, 'cast'), parapet: railFinish(0xecf0ec, 0.75, 'cast'), coping: finish(0xe2e5e1, 0.7), pier: railFinish(0xb9bfbd, 0.85, 'cast'), cap: finish(0xc3c8c5, 0.8), shoe: finish(0x33393b, 0.8), pipe: finish(0x8f999a, 0.6),
  lid: railFinish(0xb4b9b5, 0.85, 'lid'), post: finish(0x6f7f83, 0.5), panel: finish(0xa8bcc0, 0.3), solid: finish(0x8fa3a4, 0.6), box: finish(0xb9c0be, 0.55), door: finish(0x9aa3a2, 0.5), sign: finish(0xf2f4f1, 0.6),
  walk: railFinish(0xa7ada8, 0.85, 'lid'), side: finish(0x848b88, 0.85), edge: finish(0x737c7d, 0.5), gutter: finish(0x858c88, 0.9), grate: finish(0x3a4142, 0.7), strap: finish(0x9c8466, 0.5), comb: finish(0x7b8486, 0.45), rubber: finish(0x2d3234, 0.85),
} as const

export const PIER_EVERY_M = 30
const DECK_M = -0.42
/** 桥面以上，栏板内侧和外侧 */
const WALL = { innerM: 4.42, outerM: 4.68, topM: 0.75 } as const
const FINE = [{ behindM: 15, aheadM: 75 }, { behindM: 60, aheadM: 60 }] as const, WIDE = [{ behindM: 20, aheadM: 100 }, { behindM: 75, aheadM: 75 }] as const

/** 箱梁：两边翼缘薄，腹板斜着收下去。比全市那一份桥面略宽略低，正好包住它 */
const GIRDER: Shape = [[-4.7, -0.42, 0], [4.7, -0.42, 9.4], [4.7, -0.66, 0.24], [3.05, -0.95, 1.9], [2.72, -2.1, 3.1], [-2.72, -2.1, 8.5], [-3.05, -0.95, 3.1], [-4.7, -0.66, 1.9], [-4.7, -0.42, 0.24]]
const GIRDER_FAR: Shape = [[-4.7, -0.42, 0], [4.7, -0.42, 9.4], [4.7, -0.66, 0.24], [2.72, -2.1, 3.1], [-2.72, -2.1, 8.5], [-4.7, -0.66, 3.1], [-4.7, -0.42, 0.24]]

/** 两股道共一座桥：每一侧都从靠外那股道的中线往外 4.7 m，梁跟着放宽，断面做法不变 */
const HALF_M = 4.7
type Edges = readonly [leftM: number, rightM: number]
const girderOf = ([l, r]: Edges, isFar: boolean): Shape => (isFar
  ? [[l, -0.42, 0], [r, -0.42, r - l], [r, -0.66, 0.24], [r - 2.9, -2.1, 3.1], [l + 2.9, -2.1, r - l - 2.7], [l, -0.66, 3.1], [l, -0.42, 0.24]]
  : [[l, -0.42, 0], [r, -0.42, r - l], [r, -0.66, 0.24], [r - 2.4, -0.95, 2.6], [r - 2.9, -2.1, 3.8], [l + 2.9, -2.1, r - l - 2], [l + 2.4, -0.95, 3.8], [l, -0.66, 2.6], [l, -0.42, 0.24]])
/** 两股道离得比这还远，一根柱子托不住，各立各的 */
export const TWIN_M = 7.5
/** 正中那根柱子的半宽。moreM 是桥面每侧比单股桥宽多少，宽的柱子略粗 */
export const pierHalfM = (moreM: number): number => 1.05 + Math.min(0.4, moreM * 0.2)

/** 一段栏板。noses 说哪一头正对着并过来的桥面：那里的栏板从桥面上慢慢长起来，不是一堵墙突然立着 */
export interface Wall extends Range { readonly noses?: readonly [from: boolean, to: boolean] }
/** 两座桥分开以后，中间的栏板用这么长一段长到全高。推定 */
const NOSE_M = 12
/** 同一座桥上的对向轨道。path 是它自己的线，里程和朝向跟本线一样 */
export interface BridgeMate { readonly path: ExteriorPath; offsetAt(m: number): number }
export interface BridgePart {
  readonly mate?: BridgeMate
  /** 画的不是本线的桥时，墩子记在哪一格，见 pier-plan.ts */
  readonly lane?: number
  /** 哪里不另立墩：旁边那股道的墩已经托着。不给就处处立 */
  hasPier?(m: number): boolean
  /** 这一次已经画过的几排柱子。本线、对向、站里其余的股道会找到同一排，只画头一回 */
  readonly drawn?: Set<object>
  readonly part: Range
  readonly view: RailView | undefined
  /** 桥面离地多高 */
  footAt(m: number): number
  /** 哪一段的哪一侧立栏板 */
  wallsOf(side: -1 | 1): readonly Wall[]
  /** 这一处挨着站台没有 */
  isByPlatform(m: number): boolean
}

export function drawViaduct(pen: Pen, path: ExteriorPath, own: BridgePart): void {
  const pieces = partsOf(path.frame.at, own.part)
  if (pieces) { for (const { range, kind } of pieces) drawOwnBridge(pen, path, range, kind, own); return }
  const { frame, mouths } = path, { part, view, mate } = own, wide = banded(part, view, ...WIDE)
  // 坐在车里看不见梁底
  const isAbove = view?.isCab === true
  const outM = (m: number, atM: number, side: -1 | 1) => mouths?.deckM(m, atM + (path.offAt?.(m) ?? 0), side, HALF_M) ?? HALF_M
  const edgesAt = (m: number): Edges => { const by = mate?.offsetAt(m) ?? 0; const l = Math.min(0, by), r = Math.max(0, by); return [l - outM(m, l, -1), r + outM(m, r, 1)] }
  const outline = (isFar: boolean): Shape | ((m: number) => Shape) => { const cut = (own: Shape) => (isAbove ? own.slice(0, 3) : own), whole = isFar ? GIRDER_FAR : GIRDER; return mate ? (m) => cut(girderOf(edgesAt(m), isFar)) : mouths ? (m) => { const [l, r] = edgesAt(m); return cut(whole.map(([x, h, across = 0]) => [Math.max(l, Math.min(r, x)), h, across] as const)) } : cut(whole) }
  if (wide.near) lay(pen, frame, wide.near, [], { stepM: 6, tileM: 1, outline: outline(false), finishes: [LOOK.deck, LOOK.parapet, LOOK.soffit] })
  for (const range of wide.far) lay(pen, frame, range, [], { stepM: 12, tileM: 1, outline: outline(true), finishes: [LOOK.deck, LOOK.parapet, LOOK.soffit] })
  // 桥面变宽变窄的地方，梁端封上
  if (mate) for (const m of [part.fromM, part.toM]) { const [l, r] = edgesAt(m); drawCap(pen, frame, m, [[l + 2.9, -2.1], [r - 2.9, -2.1]], [[l, -0.424], [r, -0.424]], LOOK.parapet, { isAway: m === part.toM }) }
  const mateSide = mate ? Math.sign(mate.offsetAt((part.fromM + part.toM) / 2)) : 0
  for (const side of [-1, 1] as const) for (const wall of own.wallsOf(side)) drawParapet(pen, mate && side === mateSide ? mate.path : path, wall, side, own)
  if (mate && wide.near) lay(pen, frame, wide.near, [], { stepM: 6, outline: (m) => { const c = mate.offsetAt(m) / 2; return [[c - 0.12, DECK_M + 0.008], [c + 0.12, DECK_M + 0.008]] }, finishes: [LOOK.gutter] })
  for (const m of ticks(part, PIER_EVERY_M)) {
    if (m - 1 < part.fromM || m + 1 > part.toM || (view?.isCab && m < view.atM + 90) || own.hasPier?.(m) === false) continue
    // 坐在车里看不见自己这座桥的桥墩，远处弯道上看得见的也只是个大样子
    const isNear = view === undefined || (!view.isCab && m > view.atM - 95 && m < view.atM + 65)
    const by = mate?.offsetAt(m) ?? 0
    const stand = (on: TrackFrame, lane: number, moreM: number): void => {
      const spot = path.piers?.get(pierKey(Math.round(m / PIER_EVERY_M), lane)), at = m + (spot?.alongM ?? 0)
      if (spot !== null) drawPier(pen, on, at, own.footAt(at), isNear, moreM, spot)
    }
    if (Math.abs(by) > TWIN_M && mate) { stand(frame, LANE.own, 0); stand(mate.path.frame, LANE.mate, 0) }
    else if (mate) stand(betweenTracks(frame, () => by / 2), LANE.between, Math.abs(by) / 2)
    else stand(frame, own.lane ?? LANE.own, 0)
  }
}

function drawParapet(pen: Pen, path: ExteriorPath, whole: Wall, side: -1 | 1, own: BridgePart): void {
  const { frame } = path, { innerM: a, outerM: b, topM } = WALL, [isFrom, isTo] = whole.noses ?? [false, false], rampM = Math.min(NOSE_M, (whole.toM - whole.fromM) / (isFrom && isTo ? 2 : 1)), wall = { fromM: whole.fromM + (isFrom ? rampM : 0), toM: whole.toM - (isTo ? rampM : 0) }, turned = (points: readonly (readonly [number, number, number])[]): Shape => (side > 0 ? points.map(([x, h, across]) => [x, h, across] as const) : points.map(([x, h, across]) => [-x, h, across] as const).reverse())
  for (const [isNose, tipM, fullM] of [[isFrom, whole.fromM, wall.fromM], [isTo, whole.toM, wall.toM]] as const) {
    if (isNose) lay(pen, frame, { fromM: Math.min(tipM, fullM), toM: Math.max(tipM, fullM) }, [], { stepM: 3, tileM: 1, outline: (m) => { const high = DECK_M + (topM - DECK_M) * Math.abs(m - tipM) / rampM; return turned([[a, DECK_M, 0], [a, high, 1.1], [b, high, 1.4], [b, -0.66, 2.9]]) }, finishes: [LOOK.parapet, LOOK.coping, LOOK.parapet] })
    // 别的头上封口，从断面看进去不是空的
    else drawCap(pen, frame, tipM, [[Math.min(side * a, side * b), DECK_M], [Math.max(side * a, side * b), DECK_M]], [[Math.min(side * a, side * b), topM], [Math.max(side * a, side * b), topM]], LOOK.parapet, { isAway: tipM === whole.toM })
  }
  if (wall.toM - wall.fromM < 0.5) return
  const { near, far } = banded(wall, own.view, ...WIDE)
  if (near) {
    const faces = [LOOK.parapet, LOOK.coping, LOOK.coping, LOOK.coping, LOOK.coping, LOOK.coping, LOOK.parapet]
    lay(pen, frame, near, [], { stepM: 6, tileM: 1, outline: turned([[a, -0.42, 0], [a, topM - 0.1, 1.1], [a - 0.05, topM - 0.1, 1.1], [a - 0.05, topM, 1.2], [b + 0.05, topM, 1.4], [b + 0.05, topM - 0.1, 1.5], [b, topM - 0.1, 1.5], [b, -0.66, 2.9]]), finishes: side > 0 ? faces : [...faces].reverse() })
  }
  for (const range of far) lay(pen, frame, range, [], { stepM: 12, tileM: 1, outline: turned([[a, -0.42, 0], [a, topM, 1.1], [b, topM, 1.4], [b, -0.66, 2.9]]), finishes: [LOOK.parapet, LOOK.coping, LOOK.parapet] })
  const fine = banded(wall, own.view, ...FINE).near
  if (!fine) return
  // 栏板脚下：电缆槽（盖板一块块的）兼检修步道
  lay(pen, frame, fine, [], { stepM: 6, tileM: 1, outline: turned([[a - 0.72, -0.42, -0.24], [a - 0.72, -0.16, 0], [a, -0.16, 0.72]]), finishes: [LOOK.lid] })
  // 盖板和步道板在栏板起头的地方也封上口
  for (const [isNose, m] of [[isFrom, wall.fromM], [isTo, wall.toM]] as const) if (isNose && (m === fine.fromM || m === fine.toM)) for (const [from, to, high] of [[a - 0.72, a, -0.16], ...(side < 0 ? [[WALK.fromM, WALK.toM, WALK.topM] as const] : [])] as const) {
    const l = Math.min(side * from, side * to), r = Math.max(side * from, side * to)
    drawCap(pen, frame, m, [[l, DECK_M], [r, DECK_M]], [[l, high], [r, high]], LOOK.side, { isAway: m === fine.toM })
  }
  drawTrackside(pen, path, fine, side, own)
  drawDeckFittings(pen, path, fine, side, own)
  if (side < 0) drawBarrier(pen, path, wall, own)
}

/** 桥面上的零碎。位置和尺寸都是示意：疏散步道画在左侧，泄水口每 10 m，接地扁铁沿栏板走、每 30 m 引下一次 */
const WALK = { fromM: 2.42, toM: 3.42, topM: -0.2 } as const, DRAIN = { everyM: 10, atM: 3.58, halfM: 0.13 } as const
function drawDeckFittings(pen: Pen, path: ExteriorPath, range: Range, side: -1 | 1, own: BridgePart): void {
  const { frame } = path, { fromM: a, toM: b, topM } = WALK, across = (from: number, to: number): readonly [number, number] => (side > 0 ? [from, to] : [-to, -from]), flat = (from: number, to: number, h: number): Shape => { const [l, r] = across(from, to); return [[l, h], [r, h]] }
  if (side < 0) {
    // 步道板架高一点，靠轨道一边包一条角钢，下面留着过水的缝
    lay(pen, frame, range, [], { stepM: 6, tileM: 1, outline: [[-b, DECK_M, 0], [-b, topM, 0.22], [-a, topM, 1.22], [-a, DECK_M + 0.07, 1.4]], finishes: [LOOK.side, LOOK.walk, LOOK.side] })
    lay(pen, frame, range, [], { stepM: 6, outline: flat(a, a + 0.06, topM + 0.012), finishes: [LOOK.edge] })
  }
  // 汇水的浅槽和泄水口
  lay(pen, frame, range, [], { stepM: 6, outline: flat(3.48, 3.68, DECK_M + 0.008), finishes: [LOOK.gutter] })
  for (const m of ticks(range, DRAIN.everyM)) {
    if (m + 0.4 > range.toM) continue
    lay(pen, frame, { fromM: m, toM: m + 0.36 }, [], { stepM: 6, outline: flat(DRAIN.atM - DRAIN.halfM, DRAIN.atM + DRAIN.halfM, DECK_M + 0.02), finishes: [LOOK.grate] })
    for (const by of [0.08, 0.2]) lay(pen, frame, { fromM: m + by, toM: m + by + 0.05 }, [], { stepM: 6, outline: flat(DRAIN.atM - DRAIN.halfM, DRAIN.atM + DRAIN.halfM, DECK_M + 0.028), finishes: [LOOK.comb] })
  }
  // 接地扁铁：贴着栏板内侧
  const strapM = side * (WALL.innerM - 0.012), upright = (low: number, high: number): Shape => (side > 0 ? [[strapM, low], [strapM, high]] : [[strapM, high], [strapM, low]])
  lay(pen, frame, range, [], { stepM: 6, outline: upright(0.2, 0.25), finishes: [LOOK.strap] })
  for (const m of ticks(range, PIER_EVERY_M)) {
    if (m + 0.3 > range.toM) continue
    lay(pen, frame, { fromM: m + 0.6, toM: m + 0.66 }, [], { stepM: 6, outline: upright(-0.16, 0.2), finishes: [LOOK.strap] })
    // 桥面伸缩缝：两条钢边夹一条胶条，每跨一道；让开中间的道床
    for (const [from, to, face] of [[0, 0.09, LOOK.comb], [0.09, 0.19, LOOK.rubber], [0.19, 0.28, LOOK.comb]] as const) lay(pen, frame, { fromM: m + from, toM: m + to }, [], { stepM: 6, outline: side < 0 ? flat(1.45, a, DECK_M + 0.014) : flat(1.45, 3.7, DECK_M + 0.014), finishes: [face] })
    lay(pen, frame, { fromM: m + 0.09, toM: m + 0.19 }, [], { stepM: 6, outline: upright(-0.42, WALL.topM - 0.1), finishes: [LOOK.rubber] })
  }
  // 栏板顶上预留的立柱座，和声屏障的立柱同一个间距
  for (const m of ticks(range, BARRIER.postM * 2)) if (m + 0.2 < range.toM && !own.isByPlatform(m)) brick(pen, frame, { fromM: m, toM: m + 0.2 }, across(WALL.innerM + 0.02, WALL.outerM - 0.02), [WALL.topM, WALL.topM + 0.05], LOOK.comb)
}

/** 轨旁：箱子每 150 m 一只，里程牌每 100 m 一块。里程从这条交路的起点算，不是真实的线路里程 */
const BOX_M = 150, POST_M = 100
function drawTrackside(pen: Pen, path: ExteriorPath, range: Range, side: -1 | 1, own: BridgePart): void {
  const { frame, lapM } = path, at = (from: number, to: number): readonly [number, number] => (side > 0 ? [from, to] : [-to, -from])
  if (side > 0) {
    for (const m of ticks(range, BOX_M)) {
      const from = m + 12
      if (from + 1 > range.toM || own.isByPlatform(from)) continue
      brick(pen, frame, { fromM: from, toM: from + 0.8 }, at(4.02, 4.36), [-0.06, 0.92], LOOK.box)
      brick(pen, frame, { fromM: from - 0.04, toM: from + 0.84 }, at(3.98, 4.4), [0.92, 0.97], LOOK.door)
      for (const by of [0.04, 0.42]) lay(pen, frame, { fromM: from + by, toM: from + by + 0.34 }, [], { stepM: 6, outline: [[4.012, 0], [4.012, 0.86]], finishes: [LOOK.door] })
      for (const by of [0.08, 0.62]) brick(pen, frame, { fromM: from + by, toM: from + by + 0.1 }, at(4.08, 4.3), [-0.16, -0.06], LOOK.shoe)
    }
    return
  }
  for (const m of ticks(range, POST_M)) {
    if (m < 0 || m + 0.1 > range.toM || own.isByPlatform(m)) continue
    // 立在步道上，朝来车
    const left = -4.36, right = -3.86, lap = lapM ? m - Math.floor(m / lapM) * lapM : m, words = [String(Math.floor(lap / 1000)), String(Math.floor(lap / 100) % 10)]
    brick(pen, frame, { fromM: m, toM: m + 0.03 }, [left, right], [0.86, 1.36], LOOK.sign, false)
    brick(pen, frame, { fromM: m + 0.03, toM: m + 0.07 }, [-4.14, -4.08], [-0.16, 1.2], LOOK.post)
    words.forEach((word, row) => drawDigits(pen, path, m - 0.004, word, (left + right) / 2, row === 0 ? 1.14 : 0.91, row === 0 ? 0.17 : 0.15))
  }
}
/** 声屏障：每 360 m 里放 120 m，立柱夹着透明屏，顶上往里弯。只在左侧 */
const BARRIER = { everyM: 360, longM: 120, postM: 3, clearM: 30 } as const
function drawBarrier(pen: Pen, path: ExteriorPath, wall: Range, own: BridgePart): void {
  const { frame } = path, x = -4.55, base = WALL.topM
  for (let k = Math.floor(wall.fromM / BARRIER.everyM); k * BARRIER.everyM < wall.toM; k++) {
    const range = { fromM: Math.max(wall.fromM, k * BARRIER.everyM + 150), toM: Math.min(wall.toM, k * BARRIER.everyM + 150 + BARRIER.longM) }
    if (range.toM - range.fromM < 12 || own.isByPlatform(range.fromM - BARRIER.clearM) || own.isByPlatform(range.toM + BARRIER.clearM) || own.isByPlatform((range.fromM + range.toM) / 2)) continue
    for (const [low, high, from, to, face] of [[base, base + 0.55, x, x, LOOK.solid], [base + 0.55, base + 1.75, x, x, LOOK.panel], [base + 1.75, base + 2.3, x, x + 0.42, LOOK.solid]] as const)
      lay(pen, frame, range, [], { stepM: 6, outline: [[from, low], [to, high]], finishes: [face] })
    const { near } = banded(range, own.view, ...FINE)
    if (near) for (const m of ticks(near, BARRIER.postM)) {
      if (m + 0.12 > near.toM) continue
      for (const isAway of [false, true]) drawCap(pen, frame, isAway ? m + 0.1 : m, [[x - 0.08, base], [x + 0.08, base]], [[x - 0.08, base + 1.75], [x + 0.08, base + 1.75]], LOOK.post, { isAway })
      lay(pen, frame, { fromM: m, toM: m + 0.1 }, [], { stepM: 6, outline: [[x + 0.08, base], [x + 0.08, base + 1.75], [x + 0.5, base + 2.32]], finishes: [LOOK.post] })
    }
    lay(pen, frame, range, [], { stepM: 6, outline: [[x - 0.05, base + 0.52], [x + 0.05, base + 0.52], [x + 0.05, base + 0.6]], finishes: [LOOK.post] })
  }
}

/** 桥墩：削角的立柱、往两边张开的墩帽、垫石和支座，旁边一根落水管。底下是车道的改成两边立柱、上面一道横梁。footM 是地面，负的 */
function drawPier(pen: Pen, frame: TrackFrame, m: number, footM: number, isNear: boolean, moreM: number, spot?: PierSpot): void {
  const legs = spot?.legs ?? [], capTop = -2.32, tallM = capTop - footM, neck = legs.length ? capTop - 1.2 : Math.max(footM + tallM * 0.45, capTop - 1.5 - moreM * 0.25), halfM = 0.9, w = spot?.isSlim ? SLIM_M / 2 : pierHalfM(moreM), whole = { fromM: m - halfM, toM: m + halfM }
  const column = (at: number, half: number): void => {
    lay(pen, frame, whole, [], { stepM: 6, tileM: 1, outline: [[at - half, footM], [at - half, neck]], finishes: [LOOK.pier] })
    lay(pen, frame, whole, [], { stepM: 6, tileM: 1, outline: [[at + half, neck], [at + half, footM]], finishes: [LOOK.pier] })
    for (const isAway of [false, true]) drawCap(pen, frame, isAway ? whole.toM : whole.fromM, [[at - half, footM], [at + half, footM]], [[at - half, neck], [at + half, neck]], LOOK.pier, { isAway })
    if (isNear) brick(pen, frame, { fromM: m - halfM - 0.3, toM: m + halfM + 0.3 }, [at - half - 0.3, at + half + 0.3], [footM, footM + 0.25], LOOK.cap)
  }
  // 墩帽两面是梯形，两侧斜上去；有两边柱子的是一道直的横梁
  const wideM = 2.35 + moreM * 0.8, bearingM = 1.7 + moreM * 0.75, half = LEG.wideM / 2, reachL = Math.min(-wideM, ...legs.map((at) => at - half)), reachR = Math.max(wideM, ...legs.map((at) => at + half)), [footL, footR] = legs.length ? [reachL, reachR] : [-w, w]
  if (legs.length) for (const at of legs) column(at, half)
  else column(0, w)
  for (const isAway of [false, true]) drawCap(pen, frame, isAway ? whole.toM : whole.fromM, [[footL, neck], [footR, neck]], [[reachL, capTop], [reachR, capTop]], LOOK.cap, { isAway })
  lay(pen, frame, whole, [], { stepM: 6, outline: legs.length ? [[reachL, neck], [reachL, capTop], [reachR, capTop], [reachR, neck], [reachL, neck]] : [[-w, neck], [reachL, capTop - 0.35], [reachL, capTop], [reachR, capTop], [reachR, capTop - 0.35], [w, neck]], finishes: [LOOK.cap] })
  if (!isNear) return
  if (!legs.length) for (const isAway of [false, true]) for (const side of [-1, 1]) drawCap(pen, frame, isAway ? whole.toM : whole.fromM, side < 0 ? [[-w, neck], [-w, neck]] : [[w, neck], [w, neck]], side < 0 ? [[-wideM, capTop - 0.35], [-wideM, capTop]] : [[wideM, capTop], [wideM, capTop - 0.35]], LOOK.cap, { isAway })
  for (const by of [-0.5, 0.5]) for (const x of [-bearingM, bearingM]) {
    brick(pen, frame, { fromM: m + by - 0.24, toM: m + by + 0.24 }, [x - 0.3, x + 0.3], [capTop, capTop + 0.1], LOOK.cap)
    brick(pen, frame, { fromM: m + by - 0.18, toM: m + by + 0.18 }, [x - 0.22, x + 0.22], [capTop + 0.1, -2.1], LOOK.shoe)
  }
  if (legs.length) return
  // 落水管：从翼缘下面斜到墩边，再贴着墩身下去
  const spotAt = (x: number, h: number) => frame.at(m).place(x, h), pipe = [spotAt(3.6 + moreM, -0.88), spotAt(3.6 + moreM, -1.5), spotAt(wideM + 0.12, capTop - 0.3), spotAt(w + 0.12, neck - 0.1), spotAt(w + 0.12, footM + 0.3)] as const
  pipe.slice(1).forEach((to, i) => tube(pen, pipe[i] ?? to, to, 0.075, LOOK.pipe, [m, m], 5))
}
