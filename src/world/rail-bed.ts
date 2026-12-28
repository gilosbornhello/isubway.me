import { partsOf } from './bridge-style.ts'
import type { ExteriorPath } from './exterior-path.ts'
import { ticks, type Range } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { drawnIn, drawnInOf, railAtOf } from './rail-gauge.ts'
import { banded, brick, railFinish, SLEEPER_M, type RailView, lay } from './rail-view.ts'
import { type Pen, type Shape } from './track-mesh.ts'

// 钢轮线路的道床、轨枕、钢轨、扣件，以及两根钢轨之间的应答器。
// 推定：高架和地下是整体道床，地面是碎石道床，照城轨常见做法；逐段用哪一种没有资料。钢轨照 60 kg/m 轨的大致轮廓。
// 应答器、绝缘接头只是示意，位置不是真位置。道岔、信号机在哪里没有资料，不画。

const LOOK = {
  ballast: 0x8a857c, slab: 0x838883, sleeper: 0xd6d5cc, head: 0xf4f8fa, dull: 0x8d8f8d, side: 0x8f7d6c, rust: 0x6d5444, foot: 0x54453b, weld: 0x7f8c96, plate: 0x77706a, clip: 0x4a4541, drain: 0x7a7d74, balise: 0xc79a2c, baliseCap: 0x33383a, bolt: 0x8d9294,
} as const
const paletteOf = (base: number) => ({
  ballast: railFinish(LOOK.ballast, 0.95, 'ballast', base), slab: railFinish(LOOK.slab, 0.85, 'slab', base), sleeper: finish(LOOK.sleeper, 0.85, base), head: finish(LOOK.head, 0.2, base), side: finish(LOOK.side, 0.45, base), rust: finish(LOOK.rust, 0.85, base),
  plate: finish(LOOK.plate, 0.7, base), clip: finish(LOOK.clip, 0.6, base), drain: railFinish(LOOK.drain, 0.9, 'drain', base), dull: finish(LOOK.dull, 0.4, base), foot: finish(LOOK.foot, 0.85, base), weld: finish(LOOK.weld, 0.45, base), balise: finish(LOOK.balise, 0.6, base), baliseCap: finish(LOOK.baliseCap, 0.7, base), bolt: finish(LOOK.bolt, 0.5, base),
})
type Palette = ReturnType<typeof paletteOf>
/** 露天、区间一套，站厅里一套：着色器靠它分开打光 */
const PALETTES = { plain: paletteOf(0), room: paletteOf(2) } as const

/** 轨底高度。钢轨高 176 mm，见国标 60 kg/m 轨 */
const FOOT_M = -0.176
const TIE_TOP_M = FOOT_M - 0.012
/** 画细到多远：扣件弹条、扣件底板和轨枕、钢轨断面 */
const FINE = [{ behindM: 6, aheadM: 48 }, { behindM: 4, aheadM: 40 }] as const, MIDDLE = [{ behindM: 14, aheadM: 60 }, { behindM: 6, aheadM: 58 }] as const, WIDE = [{ behindM: 30, aheadM: 90 }, { behindM: 0, aheadM: 70 }] as const

/** 轨枕、扣件画这么多根停一下 */
const REST_EVERY = 12
export interface BedPart { readonly part: Range; readonly zone: 'cut' | 'trough' | 'bridge' | 'level'; readonly isRoom: boolean; readonly view: RailView | undefined }

/** 一截一停，下一格要分到几十帧里先填 */
export function* drawRailBed(pen: Pen, path: ExteriorPath, own: BedPart): Generator<void> {
  const pieces = own.zone === 'bridge' ? partsOf(path.frame.at, own.part) : null
  if (pieces) for (const { range, kind } of pieces) yield* drawBed(pen, path, { ...own, part: range }, kind.deck)
  else yield* drawBed(pen, path, own, own.zone === 'level' ? 'ballast' : 'slab')
}
function* drawBed(pen: Pen, path: ExteriorPath, { part, zone, isRoom, view }: BedPart, deck: 'ties' | 'ballast' | 'slab'): Generator<void> {
  const { frame } = path, railAtM = railAtOf(path), { loose, ties, raised: slab, sunken, raisedFar, sunkenFar } = shapesOf(drawnInOf(path)), look = isRoom ? PALETTES.room : PALETTES.plain, isTies = deck === 'ties', isLoose = deck === 'ballast'
  const wide = banded(part, view, ...WIDE), pull = (range: Range, stepM: number, outline: Shape, finishes: readonly Finish[]): void => lay(pen, frame, range, [], { outline, finishes, stepM, tileM: 1 })
  if (isTies) for (const range of banded(part, view, ...MIDDLE).far) pull(range, 12, ties, [TIMBER])
  else if (wide.near) pull(wide.near, 6, isLoose ? loose : zone === 'cut' && !isRoom ? sunken : slab, isLoose ? [look.ballast] : slabFaces(look, zone === 'cut' && !isRoom))
  if (!isTies) for (const range of wide.far) pull(range, 12, isLoose ? loose : zone === 'cut' && !isRoom ? sunkenFar : raisedFar, [isLoose ? look.ballast : look.slab])
  yield
  const middle = banded(part, view, ...MIDDLE)
  for (const side of [-1, 1]) {
    const c = side * railAtM
    if (middle.near) pull(middle.near, 6, railOf(c), [look.foot, look.foot, look.rust, look.side, look.side, look.dull, look.head, look.dull, look.side, look.side, look.rust, look.foot, look.foot])
    yield
    // 远处：两个侧面和轨顶。轨顶略宽一点，看着才不断
    for (const range of middle.far) for (const own of banded(range, view, ...WIDE).far) pull(own, 12, [[c - 0.045, FOOT_M], [c - 0.045, 0], [c + 0.045, 0], [c + 0.045, FOOT_M]], [look.rust, look.head, look.rust])
    for (const range of middle.far) { const own = banded(range, view, ...WIDE).near; if (own) pull(own, 6, [[c - 0.05, FOOT_M], [c - 0.036, -0.035], [c - 0.036, 0], [c + 0.036, 0], [c + 0.036, -0.035], [c + 0.05, FOOT_M]], [look.rust, look.side, look.head, look.side, look.rust]) }
    yield
  }
  const fine = banded(part, view, ...FINE).near
  // 整体道床的支承块只高出一两厘米，远一点就交给着色器；木枕、混凝土枕要露出道砟，多画一段
  const raised = isLoose || isTies ? middle.near : fine
  if (raised) yield* drawSleepers(pen, path, raised, look, isLoose, isTies)
  if (fine) yield* drawFasteners(pen, path, fine, look)
  if (middle.near) { drawJoints(pen, path, middle.near, look); drawWelds(pen, path, middle.near, look); drawBalises(pen, path, middle.near, look) }
}

/** 横坐标同时记进贴图，着色器照它补轨枕和石子 */
const measured = (points: readonly (readonly [number, number])[]): Shape => points.map(([x, h]) => [x, h, x] as const)
const LOOSE = measured([[-2.2, -0.42], [-1.75, -0.2], [1.75, -0.2], [2.2, -0.42]])
/** 明桥面：一根根方木枕直接搁在梁上，远处连成一片 */
const TIMBER = finish(0x5f5549, 0.9), TIES: Shape = [[-1.3, -0.42], [-1.3, TIE_TOP_M], [1.3, TIE_TOP_M], [1.3, -0.42]]
/** 整体道床：两条承轨台高起，中间一道水沟，外侧低下去 */
const PLINTH = [[-1.08, -0.31], [-1.04, -0.2], [-0.44, -0.2], [-0.4, -0.31], [-0.17, -0.31], [-0.14, -0.35], [0.14, -0.35], [0.17, -0.31], [0.4, -0.31], [0.44, -0.2], [1.04, -0.2], [1.08, -0.31]] as const
const RAISED = measured([[-1.42, -0.42], [-1.4, -0.31], ...PLINTH, [1.4, -0.31], [1.42, -0.42]])
/** 盾构里道床一直铺到管壁 */
const SUNKEN = measured([[-1.72, -0.31], ...PLINTH, [1.72, -0.31]])
const RAISED_FAR = measured([[-1.42, -0.42], [-1.06, -0.2], [1.06, -0.2], [1.42, -0.42]]), SUNKEN_FAR = measured([[-1.72, -0.31], [-1.06, -0.2], [1.06, -0.2], [1.72, -0.31]])
/** 换了轨距的断面。远处和道砟只有一整面横跨中间，两根钢轨里面各添一个点，着色器的横坐标才对得上 */
const shapes = new Map<number, { readonly loose: Shape; readonly ties: Shape; readonly raised: Shape; readonly sunken: Shape; readonly raisedFar: Shape; readonly sunkenFar: Shape }>([[0, { loose: LOOSE, ties: TIES, raised: RAISED, sunken: SUNKEN, raisedFar: RAISED_FAR, sunkenFar: SUNKEN_FAR }]])
function shapesOf(byM: number): NonNullable<ReturnType<typeof shapes.get>> {
  const known = shapes.get(byM)
  if (known) return known
  const split = (outline: Shape): Shape => { const half = outline.length / 2, h = outline[half]?.[1] ?? 0; return drawnIn([...outline.slice(0, half), [-0.4, h], [0.4, h], ...outline.slice(half)], byM) }
  // 盾构里两边仍铺到管壁
  const toWall = (narrow: Shape, own: Shape): Shape => narrow.map((p, i) => (i === 0 || i === narrow.length - 1 ? own[i === 0 ? 0 : own.length - 1] ?? p : p))
  const made = { loose: split(LOOSE), ties: drawnIn(TIES, byM), raised: drawnIn(RAISED, byM), sunken: toWall(drawnIn(SUNKEN, byM), SUNKEN), raisedFar: split(RAISED_FAR), sunkenFar: toWall(split(SUNKEN_FAR), SUNKEN_FAR) }
  shapes.set(byM, made)
  return made
}
function slabFaces(look: Palette, isSunken: boolean): Finish[] {
  const middle = [look.slab, look.slab, look.slab, look.slab, look.slab, look.drain, look.slab, look.slab, look.slab, look.slab, look.slab]
  return isSunken ? [look.slab, ...middle, look.slab] : [look.slab, look.slab, ...middle, look.slab, look.slab]
}
/** 轨底、轨腰、轨头。从左下绕到右下。轨头顶面只有中间一条被车轮磨亮，两边发暗 */
const railOf = (c: number): Shape => [[c - 0.075, FOOT_M], [c - 0.075, FOOT_M + 0.012], [c - 0.009, FOOT_M + 0.03], [c - 0.009, -0.05], [c - 0.036, -0.04], [c - 0.034, -0.002], [c - 0.022, 0], [c + 0.022, 0], [c + 0.034, -0.002], [c + 0.036, -0.04], [c + 0.009, -0.05], [c + 0.009, FOOT_M + 0.03], [c + 0.075, FOOT_M + 0.012], [c + 0.075, FOOT_M]]

const SLEEPER: Shape = [[-1.25, -0.23], [-1.22, TIE_TOP_M], [1.22, TIE_TOP_M], [1.25, -0.23]]
function* drawSleepers(pen: Pen, path: ExteriorPath, range: Range, look: Palette, isLoose: boolean, isTies: boolean): Generator<void> {
  const { frame } = path, railAtM = railAtOf(path), byM = drawnInOf(path), { ties } = shapesOf(byM), sleeper = drawnIn(SLEEPER, byM)
  for (const [i, m] of ticks({ fromM: range.fromM + 0.12, toM: range.toM - 0.12 }, SLEEPER_M).entries()) {
    if (i % REST_EVERY === 0) yield
    const half = isLoose ? 0.12 : 0.145, own = { fromM: m - half, toM: m + half }
    if (isTies) { lay(pen, frame, own, [], { outline: ties, finishes: [TIMBER], stepM: 6 }); continue }
    if (isLoose) { lay(pen, frame, own, [], { outline: sleeper, finishes: [look.sleeper], stepM: 6 }); continue }
    for (const side of [-1, 1]) lay(pen, frame, own, [], { outline: [[side * railAtM - 0.31, -0.2], [side * railAtM - 0.3, TIE_TOP_M], [side * railAtM + 0.3, TIE_TOP_M], [side * railAtM + 0.31, -0.2]], finishes: [look.sleeper], stepM: 6 })
  }
}

/** 扣件：一块底板，钢轨两边各一根弹条和一颗螺栓 */
function* drawFasteners(pen: Pen, path: ExteriorPath, range: Range, look: Palette): Generator<void> {
  const { frame } = path, railAtM = railAtOf(path)
  for (const [i, m] of ticks({ fromM: range.fromM + 0.1, toM: range.toM - 0.1 }, SLEEPER_M).entries()) for (const side of [-1, 1]) {
    if (i % REST_EVERY === 0) yield
    const c = side * railAtM
    lay(pen, frame, { fromM: m - 0.08, toM: m + 0.08 }, [], { outline: [[c - 0.18, FOOT_M + 0.004], [c + 0.18, FOOT_M + 0.004]], finishes: [look.plate], stepM: 6 })
    // 弹条压着轨底，往外斜下去
    for (const by of [-1, 1]) lay(pen, frame, { fromM: m - 0.05, toM: m + 0.05 }, [], { outline: [[c + by * 0.05, FOOT_M + 0.045], [c + by * 0.1, FOOT_M + 0.045], [c + by * 0.14, FOOT_M + 0.004]], finishes: [look.clip], stepM: 6 })
  }
}

/** 绝缘接头：钢轨两侧各一块鱼尾板，四颗螺栓。示意，每 300 m 一处 */
const JOINT_M = 300
function drawJoints(pen: Pen, path: ExteriorPath, range: Range, look: Palette): void {
  const { frame } = path, railAtM = railAtOf(path)
  for (const m of ticks(range, JOINT_M)) for (const side of [-1, 1]) {
    if (m + 0.5 > range.toM || m - 0.5 < range.fromM) continue
    const c = side * railAtM
    lay(pen, frame, { fromM: m + 0.296, toM: m + 0.304 }, [], { outline: [[c - 0.036, 0.0015], [c + 0.036, 0.0015]], finishes: [look.clip], stepM: 6 })
    for (const by of [-1, 1]) {
      brick(pen, frame, { fromM: m - 0.16, toM: m + 0.76 }, by < 0 ? [c - 0.028, c - 0.01] : [c + 0.01, c + 0.028], [FOOT_M + 0.03, -0.052], look.plate)
      for (let i = 0; i < 4; i++) brick(pen, frame, { fromM: m - 0.05 + i * 0.22, toM: m - 0.01 + i * 0.22 }, by < 0 ? [c - 0.045, c - 0.028] : [c + 0.028, c + 0.045], [-0.12, -0.08], look.bolt)
    }
  }
}

/** 焊缝：每 25 m 一处，轨顶一道发蓝的印子，轨腰外面一圈没打磨掉的焊瘤。25 m 是常见的标准轨长，真实位置未知 */
const WELD_M = 25
function drawWelds(pen: Pen, path: ExteriorPath, range: Range, look: Palette): void {
  const { frame } = path, railAtM = railAtOf(path)
  for (const own of ticks(range, WELD_M)) for (const side of [-1, 1]) {
    const m = own + 0.3, c = side * railAtM
    if (m + 0.1 > range.toM) continue
    lay(pen, frame, { fromM: m - 0.05, toM: m + 0.05 }, [], { outline: [[c - 0.034, 0.0015], [c + 0.034, 0.0015]], finishes: [look.weld], stepM: 6 })
    for (const by of [-1, 1]) brick(pen, frame, { fromM: m - 0.035, toM: m + 0.035 }, by < 0 ? [c - 0.024, c - 0.008] : [c + 0.008, c + 0.024], [FOOT_M + 0.02, -0.045], look.weld)
  }
}

/** 应答器：两轨之间一块扁盒子。示意，只在停车点前后放几块 */
const BALISES_M = [-160, -60, -21, 7] as const
function drawBalises(pen: Pen, { frame, stopsM, lapM }: ExteriorPath, range: Range, look: Palette): void {
  const middleM = (range.fromM + range.toM) / 2
  for (const own of stopsM) for (const by of BALISES_M) {
    const m = (lapM === undefined ? own : own + Math.round((middleM - own) / lapM) * lapM) + by
    if (m < range.fromM || m + 0.6 > range.toM) continue
    brick(pen, frame, { fromM: m, toM: m + 0.5 }, [-0.21, 0.21], [-0.36, -0.13], look.balise)
    brick(pen, frame, { fromM: m + 0.09, toM: m + 0.41 }, [-0.12, 0.12], [-0.13, -0.115], look.baliseCap)
  }
}
