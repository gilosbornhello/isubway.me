import type { StationStyle } from '../line/station-styles.ts'
import type { Range } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { RAIL_KIND } from './rail-view.ts'
import { inkOf, mixInk, shade, type Kit } from './station-pen.ts'

// 车站的墙和漆色。墙按一格一格画出凹凸：壁柱、门框、灯带、砖、岩层、屏风……图案全是几何，不临摹任何作品。

export interface Paint {
  readonly wall: Finish; readonly accent: Finish; readonly roof: Finish; readonly post: Finish
  /** 墙色和点缀色之间的几档 */
  readonly tones: readonly Finish[]
  /** 本线颜色和对面那条线的颜色 */
  readonly line: Finish; readonly mate: Finish
  readonly light: Finish; readonly dark: Finish; readonly glass: Finish; readonly metal: Finish
  readonly floor: Finish; readonly band: Finish; readonly edge: Finish; readonly bed: Finish; readonly rail: Finish; readonly stone: Finish; readonly wood: Finish; readonly lit: Finish
}
const FALLBACK = 0x59666c
export function paintOf({ ink }: Pick<StationStyle, 'ink'>, kind: number, colour: number = FALLBACK, mateColour: number = colour): Paint {
  const [wall, accent, roof, post] = ink, own = (hex: number, rough = 0.7, glow = 0) => finish(hex, rough, kind, glow)
  return {
    wall: inkOf(wall, kind), accent: inkOf(accent, kind), roof: inkOf(roof, kind, 0.75), post: inkOf(post, kind, 0.5),
    tones: [0, 0.2, 0.4, 0.65, 0.9].map((t) => own(mixInk(wall, accent, t))), line: own(colour, 0.6), mate: own(mateColour, 0.6),
    light: own(0xfffaf0, 0.5, 1), lit: own(0xf3e6c4, 0.5, 0.75), dark: own(0x2c3437), glass: own(0x9dbac2, 0.25), metal: own(0x8d9699, 0.5),
    floor: finish(0xc6ccca, 0.55, kind + RAIL_KIND.tile), band: own(0xaab2b1, 0.6), edge: own(0xe8b83c, 0.6), bed: own(0x858a88, 0.95), rail: own(0xe9eef0, 0.3), stone: own(0xb9bfbe, 0.8), wood: own(0x8a6f4d),
  }
}

/** 以站台中点对称地分格，两头的零头并进去画短一点 */
export function bays({ fromM, toM }: Range, middleM: number, stepM: number): (Range & { readonly k: number })[] {
  const out: (Range & { k: number })[] = []
  for (let k = Math.floor((fromM - middleM) / stepM); middleM + k * stepM < toM; k++) {
    const from = Math.max(fromM, middleM + k * stepM), to = Math.min(toM, middleM + (k + 1) * stepM)
    if (to - from > stepM * 0.15) out.push({ fromM: from, toM: to, k: k < 0 ? -k - 1 : k })
  }
  return out
}
/** 固定的零碎变化，同一格永远一样 */
export const speckle = (a: number, b: number): number => { const s = Math.sin(a * 12.99 + b * 78.23) * 43758.5; return s - Math.floor(s) }

export interface WallSpot {
  readonly range: Range; readonly middleM: number
  /** 墙面在哪，里面朝哪边（1 是往右） */
  readonly lateral: number; readonly into: -1 | 1
  readonly lowM: number; readonly highM: number
  /** 凹凸打几折。贴着车的一面墙要浅 */
  readonly relief: number
}
/** 墙上几样基本动作，沿墙、离墙多少、多高 */
function tools(kit: Kit, { lateral, into, relief }: WallSpot) {
  const off = (byM: number) => lateral + into * (0.01 + byM * relief)
  return {
    off,
    /** 贴在墙上的一块平板 */
    tile: ({ fromM, toM }: Range, low: number, high: number, byM: number, own: Finish) => kit.sheet({ fromM, toM }, [[off(byM), low], [off(byM), high]], [own]),
    /** 凸出来的一块，看得到三个侧面 */
    rib({ fromM, toM }: Range, low: number, high: number, byM: number, own: Finish) {
      const at = off(byM), side = shade(own, 0.82)
      kit.sheet({ fromM, toM }, [[lateral, low], [at, low], [at, high], [lateral, high]], [shade(own, 0.7), own, shade(own, 0.95)])
      for (const m of [fromM, toM]) kit.face([m, lateral, low], [m, at, low], [m, at, high], [m, lateral, high], side)
    },
  }
}

type Painter = (kit: Kit, spot: WallSpot, paint: Paint) => void
const BAY_M = 4.8
const PAINTERS: Partial<Record<StationStyle['wall'], Painter>> = {
  /** 大面板：每格一根壁柱，隔一格一个灯箱 */
  panel(kit, spot, paint) {
    const { rib, tile } = tools(kit, spot), { lowM, highM } = spot
    for (const { fromM, toM, k } of bays(spot.range, spot.middleM, BAY_M)) {
      rib({ fromM, toM: fromM + 0.4 }, lowM, highM, 0.28, paint.tones[0] ?? paint.wall)
      if (k % 2 === 0 && toM - fromM > 4) { rib({ fromM: fromM + 0.9, toM: toM - 0.5 }, lowM + 0.8, lowM + 2.4, 0.12, paint.metal); tile({ fromM: fromM + 1.02, toM: toM - 0.62 }, lowM + 0.9, lowM + 2.3, 0.14, paint.lit) } else tile({ fromM: fromM + 0.6, toM: toM - 0.2 }, lowM + 0.3, lowM + 2.5, 0.05, paint.tones[1] ?? paint.wall)
    }
  },
  /** 一道道门框 */
  portal(kit, spot, paint) {
    const { rib, tile } = tools(kit, spot), { lowM, highM } = spot, topM = Math.min(highM - 0.3, lowM + 2.9)
    for (const { fromM, toM } of bays(spot.range, spot.middleM, BAY_M)) {
      tile({ fromM: fromM + 0.4, toM: toM - 0.4 }, lowM, topM - 0.3, 0.02, paint.tones[2] ?? paint.wall)
      rib({ fromM, toM: fromM + 0.45 }, lowM, topM, 0.34, paint.accent)
      rib({ fromM: toM - 0.45, toM }, lowM, topM, 0.34, paint.accent)
      rib({ fromM, toM }, topM - 0.35, topM, 0.4, paint.accent)
      rib({ fromM: fromM + 1.1, toM: toM - 1.1 }, lowM + 1.5, lowM + 1.62, 0.1, paint.light)
    }
  },
  /** 两条长灯带夹着一条深色 */
  lightband(kit, spot, paint) {
    const { rib, tile } = tools(kit, spot), { lowM, highM } = spot
    rib(spot.range, lowM + 0.9, lowM + 2.2, 0.16, paint.accent)
    for (const at of [lowM + 0.75, lowM + 2.25]) tile(spot.range, at, at + 0.1, 0.18, paint.light)
    for (const { fromM } of bays(spot.range, spot.middleM, BAY_M * 2)) rib({ fromM, toM: fromM + 0.5 }, lowM, highM, 0.3, paint.wall)
  },
  /** 一格一格深浅不同的釉面 */
  tile(kit, spot, paint) {
    const { tile, rib } = tools(kit, spot), isFine = spot.relief > 0.6, wide = isFine ? 1.2 : 2.4, tall = 0.55
    for (const { fromM, toM, k } of bays(spot.range, spot.middleM, wide)) for (let row = 0; row < 4; row++) {
      const own = paint.tones[Math.floor(speckle(k + 3, row + Math.floor(k / 5)) * 5)] ?? paint.wall
      tile({ fromM: fromM + 0.03, toM: toM - 0.03 }, spot.lowM + 0.5 + row * tall, spot.lowM + 0.5 + (row + 1) * tall - 0.04, 0.04 + 0.12 * speckle(row, k), own)
    }
    rib(spot.range, spot.lowM + 2.75, spot.lowM + 2.9, 0.2, paint.metal)
  },
  /** 桅杆和斜索，背后是玻璃 */
  mast(kit, spot, paint) {
    const { rib, tile, off } = tools(kit, spot), { lowM, highM } = spot, topM = Math.min(highM - 0.1, lowM + 3.3)
    for (const { fromM, toM } of bays(spot.range, spot.middleM, BAY_M * 2)) {
      const at = (fromM + toM) / 2, reach = (toM - fromM) / 2 - 0.5
      tile({ fromM: fromM + 0.3, toM: toM - 0.3 }, lowM + 0.5, lowM + 2.5, 0.05, paint.glass)
      rib({ fromM: fromM + 0.3, toM: toM - 0.3 }, lowM + 0.36, lowM + 0.5, 0.3, paint.accent)
      rib({ fromM: at - 0.09, toM: at + 0.09 }, lowM, topM, 0.4, paint.accent)
      for (const [share, high] of [[1, 0.95], [0.66, 0.8], [0.33, 0.62]] as const) for (const sign of [-1, 1]) kit.rod([at + sign * reach * share, off(0.3), lowM + 0.5], [at, off(0.36), lowM + (topM - lowM) * high], 0.025, paint.post)
      rib({ fromM: at - 1.3, toM: at + 1.3 }, lowM + 2.55, lowM + 2.63, 0.38, paint.post)
    }
  },
  /** 几层抽象的檐口，越往上探出越多，每格两头翘起 */
  eaves(kit, spot, paint) {
    const { off, rib, tile } = tools(kit, spot), { lowM } = spot
    for (const { fromM, toM, k } of bays(spot.range, spot.middleM, BAY_M * 1.5)) {
      const middle = (fromM + toM) / 2, half = (toM - fromM) / 2, lift = (m: number) => 0.32 * ((m - middle) / half) ** 4
      for (const [level, by] of [[1.35, 0.2], [2.05, 0.34], [2.75, 0.5]] as const) kit.sheet({ fromM, toM }, (m) => { const h = lowM + level + lift(m); return [[off(0), h + 0.3], [off(by), h], [off(by), h - 0.12], [off(0), h - 0.12]] }, [paint.accent, paint.lit, paint.accent], (toM - fromM) / 6)
      rib({ fromM, toM: fromM + 0.3 }, lowM, lowM + 3, 0.16, paint.post)
      if (k % 2 === 0) tile({ fromM: middle - 1.4, toM: middle + 1.4 }, lowM + 0.35, lowM + 1.1, 0.05, paint.lit)
    }
  },
  /** 起伏的水波 */
  ripple(kit, spot, paint) {
    const { off } = tools(kit, spot), rows = [0.25, 0.8, 1.35, 1.9, 2.45, 3]
    kit.sheet(spot.range, (m) => rows.map((row, i) => [off(0.2 + 0.18 * Math.sin((m - spot.middleM) * 0.62 + i * 1.15)), spot.lowM + row + 0.09 * Math.sin((m - spot.middleM) * 0.9 + i)] as const), [1, 3, 0, 4, 2].map((i) => paint.tones[i] ?? paint.wall), 1.6)
  },
  /** 横着的岩层，层层厚薄不一 */
  strata(kit, spot, paint) {
    const { off } = tools(kit, spot), tall = Math.min(3.5, spot.highM - spot.lowM), count = 7
    const at = (i: number, m: number) => spot.lowM + tall * i / count + (i === 0 || i === count ? 0 : 0.13 * Math.sin((m - spot.middleM) * 0.21 + i * 1.7) + 0.06 * Math.sin((m - spot.middleM) * 0.57 + i))
    for (let i = 0; i < count; i++) {
      const by = 0.1 + 0.34 * speckle(i, 2), own = paint.tones[[0, 3, 1, 4, 2, 0, 3][i] ?? 0] ?? paint.wall
      kit.sheet(spot.range, (m) => [[off(0), at(i, m)], [off(by), at(i, m)], [off(by), at(i + 1, m)], [off(0), at(i + 1, m)]], [shade(own, 0.7), own, shade(own, 0.95)], 2.4)
    }
  },
  /** 下面错缝砌的红砖，上面大块灰砖 */
  brick(kit, spot, paint) {
    const { tile, rib } = tools(kit, spot), isFine = spot.relief > 0.6, long = isFine ? 1.2 : 2.4
    for (let row = 0; row < 5; row++) for (const { fromM, toM, k } of bays({ fromM: spot.range.fromM + (row % 2) * long / 2, toM: spot.range.toM }, spot.middleM + (row % 2) * long / 2, long)) tile({ fromM: fromM + 0.03, toM: toM - 0.03 }, spot.lowM + 0.15 + row * 0.36, spot.lowM + 0.47 + row * 0.36, 0.05 + 0.05 * speckle(k, row), shade(paint.wall, 0.82 + 0.26 * Math.round(speckle(k, row) * 4) / 4))
    for (const { fromM, toM, k } of bays(spot.range, spot.middleM, 2.4)) tile({ fromM: fromM + 0.04, toM: toM - 0.04 }, spot.lowM + 2.12, spot.lowM + 3.1, 0.12, shade(paint.accent, k % 2 ? 1.06 : 0.92))
    rib(spot.range, spot.lowM + 1.97, spot.lowM + 2.1, 0.22, paint.accent)
  },
  /** 一扇一扇的格子屏风 */
  lattice(kit, spot, paint) {
    const { tile, rib } = tools(kit, spot), { lowM } = spot, topM = lowM + 2.8
    for (const { fromM, toM } of bays(spot.range, spot.middleM, BAY_M * 0.75)) {
      const long = toM - fromM, bar = (from: number, to: number, low: number, high: number) => tile({ fromM: fromM + from * long, toM: fromM + to * long }, low, high, 0.2, paint.accent)
      tile({ fromM: fromM + 0.1, toM: toM - 0.1 }, lowM + 0.3, topM, 0.04, paint.lit)
      rib({ fromM, toM: fromM + 0.16 }, lowM, topM + 0.12, 0.3, paint.accent)
      rib({ fromM, toM }, topM, topM + 0.14, 0.34, paint.post)
      bar(0, 1, lowM + 0.2, lowM + 0.85)
      for (const x of [0.2, 0.4, 0.6, 0.8]) bar(x - 0.012, x + 0.012, lowM + 0.85, topM)
      for (const h of [1.2, 2.45]) bar(0.04, 1, lowM + h, lowM + h + 0.05)
      for (const [from, to, low, high] of [[0.3, 0.7, 1.5, 1.57], [0.3, 0.7, 2.12, 2.19], [0.3, 0.32, 1.5, 2.19], [0.68, 0.7, 1.5, 2.19]] as const) bar(from, to, lowM + low, lowM + high)
    }
  },
}
/** 露天才有的墙画到地下时，用大面板代替 */
export function drawWall(kit: Kit, spot: WallSpot, wall: StationStyle['wall'], paint: Paint): void {
  kit.sheet(spot.range, [[spot.lateral, spot.lowM], [spot.lateral, spot.highM]], [paint.wall])
  ;(PAINTERS[wall] ?? PAINTERS.panel)?.(kit, spot, paint)
}
