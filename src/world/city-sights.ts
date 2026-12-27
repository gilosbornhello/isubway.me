import { Vector3 } from 'three'
import { pathPoints } from '../line/shanghai-city.ts'
import type { Rgb } from './city-geometry.ts'
import type { LandmarkPlace } from './city-landmarks.ts'
import { BRICK, GLASS, GOLD, polygon, rectangle, SLATE, STEEL, steps, STONE, WHITE, WARM, type Outline, type Pen } from './city-landmarks-pen.ts'
import { drawHarbor, drawHarborTower } from './sight-harbor.ts'
import { drawBowl, hongkou } from './sight-hongkou.ts'
import { sized, windows } from './sight-skin.ts'
import { pagodaStoreys } from './sight-street.ts'
import { SIGHT_DATA, radOf, sightShapes, spotOf, type Hill, type Sight, type SightPart } from './city-sights-data.ts'
import { layItems } from './sight-kit.ts'

// 沿途地标的外形。位置和外框来自 OpenStreetMap，高度分公开和推定；楼形、屋顶和颜色都是抓轮廓的示意，不描摹图片。

const RED: Rgb = [0.71, 0.24, 0.2], COPPER: Rgb = [0.4, 0.62, 0.53], GRASS: Rgb = [0.5, 0.63, 0.4], PALE: Rgb = [0.88, 0.89, 0.87], ASPHALT: Rgb = [0.42, 0.44, 0.45], LANTERN: Rgb = [0.93, 0.93, 0.84], CLOCK: Rgb = [0.95, 0.94, 0.88]

/** 一块外框：坐标已经转到它自己的朝向，中心是原点。w、d 是外接矩形的宽和深 */
export interface Plot { readonly outline: Outline; readonly w: number; readonly d: number; readonly topM: number }
type Shape = (pen: Pen, plots: readonly Plot[], on: (index: number, draw: (plot: Plot) => void) => void) => void

export const plotOf = ({ outline, at, turnDeg, wideM, deepM, topM }: SightPart): Plot => {
  const own = spotOf(at), c = Math.cos(radOf(turnDeg)), s = Math.sin(radOf(turnDeg))
  return { w: wideM, d: deepM, topM: topM.value, outline: pathPoints([...outline]).map(({ x, z }) => { const dx = x - own.x, dz = z - own.z; return [dx * c + dz * s, dz * c - dx * s] as const }) }
}
const scaled = (outline: Outline, k: number, j = k): Outline => outline.map(([x, z]) => [x * k, z * j] as const)
const oval = (a: number, b: number, count = 32): Outline => polygon(count, 1).map(([x, z]) => [x * a, z * b] as const)
const raised = (outline: Outline, y: number | ((x: number, z: number) => number)) => outline.map(([x, z]) => new Vector3(x, typeof y === 'number' ? y : y(x, z), z))
/** 同一个外框一层层放大缩小，拼成弧面 */
const shell = (pen: Pen, outline: Outline, levels: readonly (readonly [k: number, y: number])[], color: Rgb) => pen.loft(levels.map(([k, y]) => ({ y, outline: scaled(outline, k) })), color)
const pyramid = (pen: Pen, wideM: number, deepM: number, fromM: number, toM: number, color: Rgb) => pen.loft([{ y: fromM, outline: rectangle(wideM, deepM) }, { y: toM, outline: rectangle(0.4, 0.4) }], color)

const SHAPES: Readonly<Record<string, Shape>> = {
  'customs-house'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 30, STONE); pen.box(0, 0, 20, 24, 30, 36.2, STONE)
      pen.box(0, 0, 11, 11, 36, 66, STONE)
      for (const turn of [0, 1, 2, 3]) pen.within(0, 0, turn * Math.PI / 2, () => pen.loft([{ y: 56, outline: rectangle(6, 0.5).map(([x, z]) => [x, z + 5.7] as const) }, { y: 62, outline: rectangle(6, 0.5).map(([x, z]) => [x, z + 5.7] as const) }], CLOCK))
      pen.box(0, 0, 8, 8, 66, 71, STONE); pyramid(pen, 8, 8, 71, topM, SLATE)
    })
  },
  'bund-12'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 25, STONE); pen.box(14, 0, 30, 52, 25, 32, STONE)
      pen.turn([[10, 32], [10, 37], [9, 41], [6, 44.6], [1.4, 46]], STONE, 24, 14); pen.turn([[1.4, 46], [0.2, topM]], SLATE, 8, 14)
    })
  },
  'peace-hotel'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 38, STONE); pen.box(52, 21, 26, 26, 38, 58, STONE)
      pen.within(52, 21, 0, () => pyramid(pen, 22, 22, 58, topM, COPPER))
    })
  },
  'convention-center'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 18, STONE); pen.box(-10, 16, 120, 34, 18, 40, PALE); pen.box(-10, 16, 90, 24, 40, 45, STONE)
      pen.ball(topM / 2, topM / 2, GLASS, 52, -13); pen.ball(18, 20, GLASS, -66, 26)
    })
  },
  ifc(pen, plots, on) {
    plots.forEach((_, i) => on(i, ({ outline, topM }) => {
      pen.loft([{ y: 0, outline }, { y: topM * 0.86, outline: scaled(outline, 0.93) }], GLASS)
      // 顶上斜着切一刀
      pen.prism(scaled(outline, 0.9), topM * 0.86, (x) => topM - 9 + 9 * Math.max(-1, Math.min(1, x / 22)), STEEL, WHITE)
    }))
  },
  'magnolia-plaza'(pen, _, on) {
    on(0, ({ topM }) => {
      const plan: Outline = [[-22, -30], [0, -33], [22, -30], [21, 0], [22, 30], [0, 33], [-22, 30], [-21, 0]]
      pen.loft([{ y: 0, outline: plan }, { y: topM * 0.55, outline: plan }, { y: topM * 0.9, outline: scaled(plan, 0.88) }], GLASS)
      // 四角往上张开，像花瓣
      pen.prism(scaled(plan, 0.9), topM * 0.9, (x, z) => (Math.abs(x) > 15 && Math.abs(z) > 15 ? topM : topM * 0.925), WHITE, PALE)
    })
    on(1, ({ outline, topM }) => { pen.prism(outline, 0, topM - 6, GLASS); pen.prism(scaled(outline, 0.8), topM - 6, topM, WHITE) })
  },
  'tomorrow-square'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 22, STONE); pen.loft([{ y: 22, outline: rectangle(40, 40) }, { y: topM * 0.54, outline: rectangle(40, 40) }], STEEL)
      pen.within(0, 0, Math.PI / 4, () => {
        pen.loft([{ y: topM * 0.54, outline: rectangle(40, 40) }, { y: topM * 0.8, outline: rectangle(38, 38) }], STEEL)
        for (const [x, z] of rectangle(34, 34)) pen.loft([{ y: topM * 0.8, outline: rectangle(12, 12).map(([a, b]) => [a + x, b + z] as const) }, { y: topM, outline: rectangle(1.2, 1.2).map(([a, b]) => [a + x * 0.12, b + z * 0.12] as const) }], WHITE)
      })
      pen.ball(5, topM - 24, GLASS)
    })
  },
  'shimao-plaza'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 46, STONE)
      const plan = (k: number): Outline => [[-24 * k - 10, 20 * k], [-10 - 6 * k, -24 * k], [-10 + 6 * k, -24 * k], [-10 + 24 * k, 20 * k]]
      pen.loft([{ y: 46, outline: plan(1) }, { y: 190, outline: plan(0.96) }, { y: 246, outline: plan(0.6) }], GLASS)
      for (const x of [-15, -5]) { pen.strut([x, 236, 2], [x, 290, 2], 1.8, WHITE); pen.strut([x, 290, 2], [x, topM, 2], 0.9, WHITE) }
    })
  },
  'plaza-66'(pen, _, on) {
    on(0, ({ outline, topM }) => { pen.prism(outline, 0, topM * 0.84, STEEL); pen.box(0, 0, 24, 44, topM * 0.84, topM * 0.88, STONE); pen.turn([[13, topM * 0.86], [14, topM * 0.97], [12, topM]], LANTERN, 24); pen.turn([[12, topM], [0.1, topM]], WHITE, 24) })
    on(1, ({ outline, topM }) => { pen.prism(outline, 0, topM * 0.92, STEEL); pen.prism(scaled(outline, 0.72), topM * 0.92, topM, LANTERN) })
  },
  longemont(pen, _, on) {
    on(0, ({ outline, topM }) => { pen.prism(outline, 0, topM - 8, STONE); pen.prism(scaled(outline, 0.86), topM - 8, topM, GLASS, STONE) })
    on(1, ({ outline, topM }) => { pen.prism(outline, 0, topM * 0.88, GLASS); pen.prism(scaled(outline, 0.8), topM * 0.88, topM * 0.95, STEEL); pen.prism(scaled(outline, 0.5), topM * 0.95, topM, WHITE) })
  },
  'global-harbor'(pen, _, on) { on(0, (plot) => { drawHarbor(pen, plot) }) },
  'hongkou-stadium'(pen, _, on) { on(0, (plot) => { drawBowl(pen, hongkou(plot)) }) },
  'circus-world'(pen, _, on) {
    on(0, ({ w, topM }) => {
      const r = w / 2 - 1
      pen.turn([[r, 0], [r, 5]], STONE, 32)
      pen.turn(steps(8).map((t) => { const a = t * Math.PI / 2; return [Math.max(0.1, r * Math.cos(a)), 5 + (topM - 5) * Math.sin(a)] as const }), GOLD, 32)
      for (const turn of [0, 1, 2, 3, 4, 5, 6, 7]) for (const t of [0, 1, 2]) { const at = (k: number): Rgb => { const a = k / 3 * Math.PI / 2 * 0.96, c = turn * Math.PI / 4; return [(r + 0.5) * Math.cos(a) * Math.cos(c), 5.4 + (topM - 5) * Math.sin(a), (r + 0.5) * Math.cos(a) * Math.sin(c)] }; pen.bar(at(t), at(t + 1), 1, WHITE, 1, false) }
    })
  },
  necc(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.clad(sized(windows(), 9, 5.4), () => { pen.prism(outline, 0, topM * 0.62, PALE, STEEL) }); pen.prism(scaled(outline, 0.9), topM * 0.62, topM * 0.84, STEEL, PALE)
      pen.turn([[96, 0], [96, topM * 0.9], [80, topM], [0.1, topM]], WHITE, 40)
    })
  },
  'china-palace'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 13, STONE)
      for (const [x, z] of rectangle(54, 54)) pen.box(x, z, 18, 18, 13, 34, RED)
      const tiers = 6, tierM = (topM - 33) / tiers
      for (let i = 0; i < tiers; i++) {
        const wideM = 74 + i * 12.4, y = 33 + i * tierM
        // 每层下面缩进去一道，斗拱才一层层分得开
        pen.loft([{ y, outline: rectangle(wideM - 11, wideM - 11) }, { y: y + 1.6, outline: rectangle(wideM - 9, wideM - 9) }, { y: y + 1.6, outline: rectangle(wideM, wideM) }, { y: y + tierM, outline: rectangle(wideM, wideM) }], RED)
        for (const side of [-1, 1]) for (const k of [-0.36, -0.12, 0.12, 0.36]) { pen.box(k * wideM, side * (wideM / 2 - 1), 3, 2.6, y - 1, y + 1.6, BRICK); pen.box(side * (wideM / 2 - 1), k * wideM, 2.6, 3, y - 1, y + 1.6, BRICK) }
      }
    })
  },
  'expo-arena'(pen, _, on) { on(0, ({ outline, topM }) => { shell(pen, outline, [[0.62, 0], [0.7, 8]], GLASS); shell(pen, outline, [[0.7, 8], [0.93, 15], [1, 20], [0.99, 24]], PALE); shell(pen, outline, [[0.99, 24], [0.82, 33], [0.5, topM - 1.5], [0.1, topM]], STEEL) }) },
  'oriental-sports'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      shell(pen, outline, [[0.86, 0], [0.98, 12], [0.99, 20]], WHITE); shell(pen, outline, [[0.99, 20], [0.86, 29], [0.55, topM - 1], [0.1, topM]], PALE)
      outline.slice(0, -1).forEach(([x, z]) => { const at = ([k, y]: readonly [number, number]): Rgb => [x * k, y, z * k]; pen.bar(at([0.99, 0.4]), at([1, 20]), 3, WHITE, 3, false); pen.bar(at([1, 20]), at([0.6, topM - 1.6]), 3, WHITE, 3, false) })
    })
    // 十三道拱肋一字排开
    on(1, ({ w, d, topM }) => { for (let i = 0; i < 13; i++) { const x = ((i + 0.5) / 13 - 0.5) * w; pen.within(x, 0, 0, () => pen.loft([[1, 0], [0.97, 9], [0.84, 17], [0.55, topM - 1], [0.2, topM]].map(([k = 0, y = 0]) => ({ y: y * (i % 2 ? 0.9 : 1), outline: rectangle(w / 13 - 0.2, d * k) })), i % 2 ? GLASS : WHITE)) } })
    on(2, ({ outline, topM }) => { pen.prism(outline, 0, (x) => topM * (0.62 + 0.38 * Math.max(0, x / 48)), WHITE, PALE); pen.box(-24, 0, 26, 44, 0, 1.2, STEEL) })
  },
  'racing-circuit'(pen, _, on) {
    on(0, ({ topM }) => {
      // 主看台一级级抬高，两头各一座塔，塔上托着叶子形的飞桥
      pen.prism([[-163, -44], [163, -44], [163, 16], [-163, 16]], 0, (_x, z) => 6 + 15 * (16 - z) / 60, STONE, STEEL)
      pen.prism([[-163, -46], [163, -46], [163, 8], [-163, 8]], 25, (_x, z) => 27 + 3 * (8 - z) / 54, WHITE)
      for (const side of [-1, 1]) {
        pen.box(side * 180, 0, 22, 34, 0, topM - 7, GLASS)
        pen.within(side * 180, 0, 0, () => pen.loft([[0.55, 7], [1, 4], [1, 2.6], [0.7, 0]].map(([k = 0, down = 0]) => ({ y: topM - down, outline: oval(15.5 * k, 69 * k) })), RED))
      }
    })
    on(1, ({ w, d, topM }) => pen.prism(rectangle(w * 0.98, d * 0.96), 0, (_x, z) => topM * (0.6 + 0.4 * z / d * 2) * 0.62 + topM * 0.38, STONE, RED))
  },
  'oriental-arts'(pen, _, on) {
    on(0, ({ topM }) => {
      pen.turn([[30, 0], [30, 21]], GLASS, 24); pen.turn([[30, 21], [0.1, 23]], STONE, 24)
      const petals = [[-90, 40, 26, 36], [-18, 40, 24, 32], [54, 42, 27, 33], [126, 42, 27, 34], [198, 40, 24, 32]] as const
      for (const [deg, r, a, b] of petals) pen.within(Math.cos(radOf(deg)) * r * 0.95, Math.sin(radOf(deg)) * r * 0.95, radOf(deg), () => {
        // 花瓣往外越来越高
        const petal = oval(b * 0.86, a, 20)
        pen.loft([{ y: 0, outline: scaled(petal, 0.84) }, { y: 22, outline: petal }], GLASS)
        pen.prism(petal, 22, (x) => 25 + (topM - 25) * (0.5 + x / (b * 1.72)), GLASS, PALE)
      })
    })
  },
  'longhua-pagoda'(pen, _, on) {
    on(0, ({ topM }) => {
      const eight = (r: number) => polygon(8, r, Math.PI / 8), y = topM * 0.795 * 1.001
      pen.loft([{ y: 0, outline: eight(9.4) }, { y: 0.9, outline: eight(9.4) }], STONE)
      pagodaStoreys(topM).forEach(({ y: from, highM, r, eaveM }, i) => {
        const to = from + highM
        pen.loft([{ y: from, outline: eight(r) }, { y: to, outline: eight(r) }], i % 2 ? WARM : [0.78, 0.66, 0.5])
        // 檐角往外挑、往上翘
        pen.loft([{ y: to - 0.9, outline: eight(eaveM) }, { y: to - 0.5, outline: eight(eaveM - 0.3) }, { y: to + 0.7, outline: eight(r * 0.95) }], SLATE)
      })
      pen.loft([{ y, outline: eight(3.6) }, { y: y + 2.2, outline: eight(0.8) }], SLATE)
      pen.turn([[0.7, y + 2], [0.9, y + 4], [0.5, y + 6], [0.05, topM]], GOLD, 8)
    })
  },
  'maritime-museum'(pen, _, on) {
    on(0, ({ outline, topM }) => {
      pen.prism(outline, 0, 14, PALE, STONE)
      // 两片帆背靠背，底下分得开，往上靠拢，顶上错开一点
      for (const side of [-1, 1]) {
        const at = (t: number) => steps(8).map((u) => { const wide = 54 * (1 - t) ** 0.62, bend = 1 - (2 * u - 1) ** 2; return new Vector3((2 * u - 1) * wide + side * 16 * t, 12 + (topM - 12) * t, side * (6 + 36 * (1 - t) ** 1.7 + bend * 9 * (1 - t))) })
        const rows = steps(9).map(at)
        rows.slice(1).forEach((row, i) => pen.band(rows[i] ?? row, row, WHITE, false, undefined, new Vector3(0, 0, 0)))
      }
    })
  },
}
/** 教堂站在西佘山顶上，y 是山顶的高度 */
function drawBasilica(pen: Pen, y: number, topM: number): void {
  const box = (x: number, z: number, w: number, d: number, from: number, to: number, color: Rgb) => pen.box(x, z, w, d, y + from, y + to, color)
  box(0, 0, 54, 15, -8, 17, BRICK); box(6, 0, 13, 22, -8, 17, BRICK)
  const ridge = (x: number, w: number, d: number, from: number, to: number, isAcross = false) => pen.within(x, 0, 0, () => pen.loft([{ y: y + from, outline: rectangle(w, d) }, { y: y + to, outline: isAcross ? rectangle(0.4, d) : rectangle(w, 0.4) }], SLATE))
  ridge(0, 55, 16, 17, 23); ridge(6, 14, 22, 17, 23, true)
  box(-22, 4, 9, 9, -8, 28, BRICK)
  pen.turn([[4.4, y + 28], [4.6, y + 31], [3.6, y + 35], [1.2, y + 38]], COPPER, 16, -22, 4); pen.turn([[0.8, y + 38], [0.7, y + 41], [0.1, y + topM]], GOLD, 8, -22, 4)
}

/** 离山顶中心这么近（占坡脚半径的几成）是平的，教堂才站得稳 */
const FLAT_SHARE = 0.24
export const hillTopM = ({ topM, riseM }: Hill): number => riseM ?? topM.value
export function hillHeightM(hill: Hill, awayM: number): number {
  const { radiusM } = hill
  const t = Math.max(0, Math.min(1, (awayM / radiusM.value - FLAT_SHARE) / (1 - FLAT_SHARE)))
  return hillTopM(hill) * (1 - t * t * (3 - 2 * t))
}
/** 山沟最多比山脊低几成。沟的位置没有资料，是推定，只为不像一个光滑的馒头 */
const GULLY_SHARE = 0.42
export const WOODS: readonly Rgb[] = [[0.31, 0.39, 0.26], [0.32, 0.4, 0.265], [0.3, 0.38, 0.255]]
/** 别的城的山高得多、又贴着线路，光滑的圆丘看着假：加山脊和山沟，树色深浅不一 */
function drawWoodedHill(pen: Pen, hill: Hill): void {
  const { x, z } = spotOf(hill.at), count = 36, radiusM = hill.radiusM.value, seed = seedOf(hill.id) * 40
  const shares = [1, 0.9, 0.79, 0.68, 0.57, 0.46, 0.35, FLAT_SHARE, 0.001]
  const rows = shares.map((share) => Array.from({ length: count }, (_, k) => {
    const a = k / count * 2 * Math.PI, u = Math.max(0, (share - FLAT_SHARE) / (1 - FLAT_SHARE)), r = radiusM * share
    const gully = 0.5 + 0.3 * Math.sin(a * 5 + seed + u * 1.6) + 0.2 * Math.sin(a * 11 - seed * 2 + u * 3)
    return new Vector3(r * Math.cos(a), hillHeightM(hill, r) * (1 - GULLY_SHARE * gully * Math.min(1, 4 * u * (1 - u) + u)), r * Math.sin(a))
  }))
  pen.within(x, z, 0, () => {
    rows.slice(1).forEach((row, i) => { row.forEach((inner, k) => {
      const n = (k + 1) % count, outer = rows[i] ?? row
      pen.band([outer[k], outer[n]].flatMap((v) => v ?? []), [inner, row[n]].flatMap((v) => v ?? []), WOODS[(k * 7 + i * 5 + (k * i) % 3) % WOODS.length] ?? BRICK, false, 1)
    }) })
  })
}
function drawHill(pen: Pen, hill: Hill): void {
  const { x, z } = spotOf(hill.at), count = 28, radiusM = hill.radiusM.value
  pen.within(x, z, 0, () => {
    const ring = (share: number) => Array.from({ length: count }, (_, k) => { const a = k / count * 2 * Math.PI, r = radiusM * share * (share > FLAT_SHARE && share < 1 ? 0.95 + 0.05 * Math.sin(a * 5 + share * 9) : 1); return new Vector3(r * Math.cos(a), hillHeightM(hill, r), r * Math.sin(a)) })
    const shares = [1, 0.86, 0.72, 0.58, 0.44, 0.33, FLAT_SHARE, 0.001], rows = shares.map(ring)
    rows.slice(1).forEach((row, i) => pen.band(rows[i] ?? row, row, [0.43 + 0.02 * (i % 3), 0.55 + 0.025 * (i % 2), 0.36], true, 1))
  })
}

/** 赛道一圈贴地的带子，略高一点免得和地面抢 */
function drawTrack(pen: Pen): void {
  const { points, halfM } = SIGHT_DATA.track, line = pathPoints([...points])
  const edge = (side: number) => line.map((p, i) => {
    const a = line[i - 1] ?? p, b = line[i + 1] ?? p, length = Math.hypot(b.x - a.x, b.z - a.z) || 1
    return new Vector3(p.x - (b.z - a.z) / length * halfM.value * side, 0.8, p.z + (b.x - a.x) / length * halfM.value * side)
  })
  pen.band(edge(-1), edge(1), ASPHALT, false, 1)
}

/** 每处一个数，亮灯的样子各不相同 */
const seedOf = (id: string): number => [...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 997, 7) / 997
/** 画一处，返回名字该标在哪里 */
export function drawSight(pen: Pen, { id, name, parts, towers, baseRiseM }: Sight): LandmarkPlace {
  const plots = parts.map(plotOf), [first] = parts
  const { colors, sights } = sightShapes()
  pen.seed = seedOf(id)
  if (!first) throw new Error(`${id} 没有外框`)
  const place = spotOf(first.at), base = baseRiseM ?? SIGHT_DATA.hills.reduce((top, hill) => { const at = spotOf(hill.at); return Math.max(top, hillHeightM(hill, Math.hypot(place.x - at.x, place.z - at.z))) }, 0)
  pen.baseM = baseRiseM ?? 0
  const on = (index: number, draw: (plot: Plot) => void) => {
    const part = parts[index], plot = plots[index]
    if (!part || !plot) throw new Error(`${id} 没有第 ${index} 块外框`)
    const { x, z } = spotOf(part.at)
    pen.within(x, z, radOf(part.turnDeg), () => draw(plot))
  }
  if (id === 'sheshan-basilica') on(0, ({ topM }) => drawBasilica(pen, base, topM))
  else if (sights[id]) sights[id].parts.forEach((items, index) => { on(index, ({ outline }) => { pen.twice(() => { layItems({ pen }, items, colors, outline) }, () => { layItems({ pen }, items, colors, outline, true) }) }) })
  else SHAPES[id]?.(pen, plots, on)
  for (const at of towers?.at ?? []) { const { x, z } = spotOf(at); pen.within(x, z, radOf(first.turnDeg), () => drawHarborTower(pen, towers?.topM.value ?? 0)) }
  pen.baseM = 0
  const highest = [...parts.map((part) => part.topM), ...(towers ? [towers.topM] : [])].reduce((a, b) => (b.value > a.value ? b : a))
  return { id, name, ...place, topM: base + highest.value, isHeightKnown: highest.level === 'public' }
}
/** 山、赛道和全部地标 */
export function drawSights(pen: Pen): LandmarkPlace[] {
  pen.isCasting = false
  for (const hill of SIGHT_DATA.hills) (hill.riseM === undefined ? drawHill : drawWoodedHill)(pen, hill)
  drawTrack(pen)
  pen.isCasting = true
  const natural = [...SIGHT_DATA.hills.map((hill) => ({ id: hill.id, name: hill.name, ...spotOf(hill.at), topM: hillTopM(hill), isHeightKnown: true })), ...SIGHT_DATA.lakes.map(({ id, name, at }) => ({ id, name, ...spotOf(at), topM: 0, isHeightKnown: false }))]
  return [...SIGHT_DATA.sights.map((sight) => drawSight(pen, sight)), ...natural]
}
