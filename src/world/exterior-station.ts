import { Vector3 } from 'three'
import type { StopLook } from './exterior-path.ts'
import { ticks, type Range, type TrackFrame } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { lay } from './rail-view.ts'
import { drawCap, rectangle, type Corner, type Pen } from './track-mesh.ts'

// 全网驾驶的车站装饰：线路色带、柱子、长椅、站棚和灯，还有港城路的双线站台、西岑的折扇屋顶。
// 全是自己定的示意做法，尺寸没有出处，不照任何一座真站，也不用运营方的标志。

const STEP_M = 6
/** 柱距、椅距。柱子落在里程整数倍上，折扇屋顶的低谷才正好压着柱子 */
const EVERY = { columnM: 12, benchM: 24 } as const
const COLUMN = { lateral: 4.1, halfM: 0.15, lengthM: 0.3 } as const
const ROOF = { underM: 4.9, topM: 5.05, fasciaLowM: 4.72, fasciaTopM: 5.18 } as const
const BENCH = { lengthM: 1.8, halfM: 0.21, fromEdgeM: 0.95 } as const
/** 同层换乘：站台一直宽到对面轨道边 */
export const WIDE = { farM: 9.6, trackM: 11.3, deckM: 14 } as const
/** 折扇屋顶：靠轨道一边平，越往外折得越深 */
const FAN = { innerM: 3.5, outerM: 8.6, halfFoldM: 3, inner: [5, 5.35], outer: [5.15, 6.8], thickM: 0.16 } as const

export interface StationPart {
  readonly frame: TrackFrame
  readonly part: Range
  readonly side: -1 | 1
  readonly look: StopLook & { readonly colour: number }
  readonly nearM: number
  readonly farM: number
  /** 站台面 */
  readonly topM: number
  /** 站棚盖哪几段，平桥底下的断开。地下没有站棚 */
  readonly roofs: readonly Range[]
  /** 地下时站厅墙在哪里、多高；顶揭开时画到哪里 */
  readonly room: { readonly wallM: number; readonly topM: number; readonly bandM: Range; readonly lidM: number } | null
  /** 站牌立在这些里程，柱子要让开 */
  readonly boardsM: readonly number[]
  /** 长椅另有人画时不画 */
  readonly hasBenches?: boolean
  /** 钢轨中心离轨道中线多远 */
  readonly railAtM: number
  /** 桥面离地多高，只有高架有 */
  readonly bridge: { readonly everyM: number; footAt(m: number): number } | null
  /** 着色器认的种类：露天是平常的面，地下是站厅里的物件 */
  readonly kind: number
}

/** 一段方柱子或方梁，四面加两头。lateral 从左到右 */
function box(pen: Pen, frame: TrackFrame, range: Range, [from, to]: readonly [number, number], [low, high]: readonly [number, number], face: Finish): void {
  const left = Math.min(from, to), right = Math.max(from, to)
  lay(pen, frame, range, [], { outline: rectangle(left, right, low, high), finishes: [face], stepM: STEP_M })
  for (const isAway of [false, true]) drawCap(pen, frame, isAway ? range.toM : range.fromM, [[left, low], [right, low]], [[left, high], [right, high]], face, { isAway })
}

type Spot = readonly [m: number, lateral: number, height: number]
/** 任意四点一块板，法线照实算。折面靠它显出明暗 */
function facet(pen: Pen, frame: TrackFrame, spots: readonly [Spot, Spot, Spot, Spot], face: Finish): void {
  const [a, b, c, d] = spots.map(([m, lateral, height]) => frame.at(m).place(lateral, height))
  if (!a || !b || !c || !d) return
  const { x, y, z } = new Vector3(...c).sub(new Vector3(...a)).cross(new Vector3(...d).sub(new Vector3(...b))).normalize()
  const corner = (at: Corner['at']): Corner => ({ at, normal: [x, y, z], uv: [0, 0], light: [0, 0] })
  pen(corner(a), corner(b), corner(c), corner(d), face)
}

const looksOf = (kind: number) => ({
  column: finish(0xd5d9d6, 0.6, kind), seat: finish(0x8a6f4d, 0.7, kind), leg: finish(0x4a5356, 0.6, kind), light: finish(0xfffaf0, 0.5, kind, 1), roof: finish(0xc3cbcd, 0.7, kind),
  foldLit: finish(0xf0ebdf, 0.6, kind), foldDim: finish(0xb7b3a8, 0.7, kind), deck: finish(0xccd1d0, 0.7, kind), bed: finish(0x858a88, 0.95, kind), rail: finish(0xe9eef0, 0.3, kind), edge: finish(0xe8b83c, 0.6, kind), pier: finish(0xb9bfbe, 0.8, kind),
})

export function drawStation(pen: Pen, own: StationPart): void {
  const { frame, part, side, look, farM, topM, roofs, room, boardsM, kind } = own, faces = looksOf(kind), ink = finish(look.colour, 0.6, kind), mate = look.mateColour === undefined ? null : finish(look.mateColour, 0.6, kind)
  const isWide = look.form === 'same-level' && farM === WIDE.farM, lines = (from: number, to: number, heightM: number, face: Finish, range = part) => {
    const a = side * from, b = side * to
    lay(pen, frame, range, [], { outline: [[Math.min(a, b), heightM], [Math.max(a, b), heightM]], finishes: [face], stepM: STEP_M })
  }
  // 站台面上一条线路色带。双线站台靠哪条线就是哪条线的颜色
  if (isWide && mate) {
    lines(own.nearM + 0.75, own.nearM + 1.1, topM + 0.012, ink)
    lines(farM - 1.1, farM - 0.75, topM + 0.012, mate)
    lines(farM - 0.5, farM - 0.35, topM + 0.012, faces.edge)
    drawMateTrack(pen, own, faces)
  } else lines(farM - 0.6, farM - 0.25, topM + 0.012, ink)

  const isFree = (m: number, lengthM: number) => boardsM.every((at) => at < m - 0.8 || at > m + lengthM + 0.8), columnTopM = room ? room.topM : ROOF.underM
  const covered = room ? (room.lidM >= room.topM ? [part] : []) : roofs, middleM = isWide ? (own.nearM + farM) / 2 : COLUMN.lateral
  for (const posts of covered) for (const m of ticks(posts, EVERY.columnM)) {
    if (m + COLUMN.lengthM > posts.toM || !isFree(m, COLUMN.lengthM)) continue
    const at = side * middleM, { halfM, lengthM } = COLUMN
    box(pen, frame, { fromM: m, toM: m + lengthM }, [at - halfM, at + halfM], [topM, columnTopM], faces.column)
    box(pen, frame, { fromM: m - 0.02, toM: m + lengthM + 0.02 }, [at - halfM - 0.02, at + halfM + 0.02], [topM + 1.7, topM + 2.1], ink)
  }
  if (own.hasBenches !== false) for (const m of ticks(part, EVERY.benchM).map((at) => at + EVERY.columnM / 2)) {
    if (m + BENCH.lengthM > part.toM || !isFree(m, BENCH.lengthM)) continue
    const at = side * (isWide ? middleM : farM - BENCH.fromEdgeM), range = { fromM: m, toM: m + BENCH.lengthM }
    box(pen, frame, range, [at - BENCH.halfM, at + BENCH.halfM], [topM + 0.4, topM + 0.47], faces.seat)
    for (const legM of [m + 0.25, m + BENCH.lengthM - 0.35]) box(pen, frame, { fromM: legM, toM: legM + 0.1 }, [at - 0.16, at + 0.16], [topM, topM + 0.4], faces.leg)
  }
  if (room && room.lidM >= room.bandM.toM) {
    const at = side * (room.wallM - 0.02)
    lay(pen, frame, part, [], { outline: [[at, room.bandM.fromM], [at, room.bandM.toM]], finishes: [ink], stepM: STEP_M })
  }
  for (const roof of roofs) if (look.form === 'fan-roof') drawFanRoof(pen, own, roof, faces, ink)
  else drawCanopy(pen, own, roof, isWide ? WIDE.farM - (3.6 - own.nearM) : farM - 0.2, faces, ink, isWide && mate ? mate : ink)
}

/** 平的站棚：两条檐口包线路色，棚下一条灯带 */
function drawCanopy(pen: Pen, { frame, side, nearM }: StationPart, roof: Range, outerM: number, faces: ReturnType<typeof looksOf>, ink: Finish, far: Finish): void {
  const innerM = nearM + 1.95, { underM, topM, fasciaLowM, fasciaTopM } = ROOF
  box(pen, frame, roof, [side * innerM, side * outerM], [underM, topM], faces.roof)
  box(pen, frame, roof, [side * (innerM - 0.05), side * innerM], [fasciaLowM, fasciaTopM], ink)
  box(pen, frame, roof, [side * outerM, side * (outerM + 0.05)], [fasciaLowM, fasciaTopM], far)
  const at = side * (innerM + outerM) / 2
  lay(pen, frame, roof, [], { outline: [[at - 0.09, underM - 0.02], [at + 0.09, underM - 0.02]], finishes: [faces.light], stepM: STEP_M })
}

/** 折扇：扇骨横着跨在站台上，一折高一折低，外沿张得最开 */
function drawFanRoof(pen: Pen, { frame, side }: StationPart, roof: Range, faces: ReturnType<typeof looksOf>, ink: Finish): void {
  const { innerM, outerM, halfFoldM, inner, outer, thickM } = FAN, isRidge = (k: number) => Math.abs(k % 2) === 1
  for (let k = Math.ceil(roof.fromM / halfFoldM); (k + 1) * halfFoldM <= roof.toM; k++) {
    const rib = (at: number) => { const i = isRidge(at) ? 1 : 0, m = at * halfFoldM; return { near: [m, side * innerM, inner[i] ?? 5] as const, far: [m, side * outerM, outer[i] ?? 5] as const } }
    const a = rib(k), b = rib(k + 1), lift = ([m, lateral, height]: Spot): Spot => [m, lateral, height + thickM]
    facet(pen, frame, [a.near, a.far, b.far, b.near], isRidge(k) ? faces.foldDim : faces.foldLit)
    // 外沿和内沿各一条线路色，远看就是一道锯齿
    facet(pen, frame, [a.far, b.far, lift(b.far), lift(a.far)], ink)
    facet(pen, frame, [a.near, b.near, lift(b.near), lift(a.near)], ink)
  }
}

/** 同层换乘的另一条轨道：桥面、道床、两根轨、外侧栏板。只画站台这一段 */
function drawMateTrack(pen: Pen, { frame, part, side, bridge, railAtM }: StationPart, faces: ReturnType<typeof looksOf>): void {
  const { farM, trackM, deckM } = WIDE, at = side * trackM
  box(pen, frame, part, [side * 4.6, side * deckM], [-0.95, -0.42], faces.deck)
  box(pen, frame, part, [side * (deckM - 0.26), side * deckM], [-0.42, 0.75], faces.deck)
  box(pen, frame, part, [side * (farM - 0.3), side * farM], [-0.42, 0.56], faces.deck)
  lay(pen, frame, part, [], { outline: [[at - 1.3, -0.18], [at + 1.3, -0.18]], finishes: [faces.bed], stepM: STEP_M })
  for (const rail of [-railAtM, railAtM]) lay(pen, frame, part, [], { outline: rectangle(at + rail - 0.035, at + rail + 0.035, -0.17, 0).slice(0, 4), finishes: [faces.rail], stepM: STEP_M })
  if (bridge) for (const m of ticks(part, bridge.everyM)) if (m - 0.9 > part.fromM && m + 0.9 < part.toM) box(pen, frame, { fromM: m - 0.9, toM: m + 0.9 }, [at - 1.1, at + 1.1], [bridge.footAt(m), -0.95], faces.pier)
}
