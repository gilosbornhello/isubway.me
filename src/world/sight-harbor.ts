import type { Rgb } from './city-geometry.ts'
import { STONE, type Outline, type Pen } from './city-landmarks-pen.ts'
import type { Parts } from './sight-parts.ts'
import { arcade, blocks, curtain, lantern, sized, tiles, windows } from './sight-skin.ts'

// 环球港：四层的新古典商场，底下一圈拱廊，上面壁柱和檐口，屋顶有花园、玻璃采光顶和三个圆顶；北半边立着一对 245 m 的塔。
// 公开：裙房四层、塔高、58 层、新古典外观、三个中庭、玻璃屋顶、三万平方米屋顶花园。推定：分段标高、柱距、圆顶位置和大小。

const WALL: Rgb = [0.83, 0.76, 0.65], TRIM: Rgb = [0.91, 0.87, 0.79], PATINA: Rgb = [0.42, 0.6, 0.53], LIGHT: Rgb = [0.9, 0.9, 0.82], GREEN: Rgb = [0.42, 0.55, 0.32], SHRUB: Rgb = [0.34, 0.48, 0.27]
const LOW_M = 7.4, HIGH_M = 20.4
const DOMES = [[36, -200, 17], [4, 10, 22], [4, 220, 19]] as const
/** 有门廊的几处：哪一侧、沿长边多少米 */
const PORCHES = [-235, -60, 100, 235] as const
/** 屋顶花园：中心和大小 */
const GARDENS = [[48, -110, 20, 130], [34, 90, 26, 120], [-34, 130, 26, 150], [-30, 262, 40, 40], [38, 235, 26, 60]] as const, PATH: Rgb = [0.78, 0.74, 0.66]
interface Size { readonly outline: Outline; readonly topM: number }
/** 外框紧贴着高架路，西边收进来多一点，东边挨着轨道的一侧收得少 */
export const harborPlan = (outline: Outline): Outline => { const own = outline.map(([x, z]) => [x * (x > 0 ? 0.88 : 0.8), z * 0.93] as const), [a] = own, b = own.at(-1); return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.1 ? own.slice(0, -1) : own }
const grown = (plan: Outline, byM: number): Outline => plan.map(([x, z]) => { const r = Math.hypot(x, z) || 1; return [x + x / r * byM, z + z / r * byM] as const })
/** 东侧外墙在 z 处的 x */
function eastAt(plan: Outline, z: number): number {
  return Math.max(...plan.map(([x, a], i) => { const [p, b] = plan[(i + 1) % plan.length] ?? [x, a]; return (a - z) * (b - z) <= 0 && a !== b ? x + (p - x) * (z - a) / (b - a) : -Infinity }))
}

/** 没另外指定的面都画成石块：夜里从下往上有光 */
export function drawHarbor(pen: Pen, size: Size): void { pen.clad(sized(blocks(), 1.8, 0.9), () => { pen.twice(() => { drawMall(pen, size) }, () => { drawHighMall(pen, size) }) }) }
export function drawHarborTower(pen: Pen, topM: number): void { pen.clad(sized(blocks(), 1.8, 0.9), () => { pen.twice(() => { drawTower(pen, topM) }, () => { drawTower(pen, topM, true) }) }) }
function drawMall(pen: Pen, { outline, topM }: Size): void {
  const plan = harborPlan(outline), roofM = topM - 6
  pen.clad(sized(arcade(), 6, LOW_M), () => { pen.prism(plan, 0, LOW_M, WALL) })
  pen.prism(grown(plan, 0.9), LOW_M, LOW_M + 0.8, TRIM)
  pen.clad(sized(windows(), 6, (HIGH_M - LOW_M - 0.8) / 3, LOW_M + 0.8), () => { pen.prism(plan, LOW_M + 0.8, HIGH_M, WALL) })
  pen.prism(grown(plan, 1.5), HIGH_M, HIGH_M + 1.3, TRIM)
  pen.prism(plan, HIGH_M + 1.3, roofM, WALL, STONE)
  for (const z of PORCHES) {
    const x = eastAt(plan, z)
    pen.within(x, z, 0, () => {
      pen.box(0.6, 0, 3.4, 26, 0, HIGH_M, WALL)
      pen.box(1.6, 0, 7, 28, HIGH_M - 1.6, HIGH_M + 1.4, TRIM)
      // 三角山花
      pen.loft([{ y: HIGH_M + 1.4, outline: [[-1.8, -14], [5, -14], [5, 14], [-1.8, 14]] }, { y: HIGH_M + 6.4, outline: [[-1.8, -0.2], [5, -0.2], [5, 0.2], [-1.8, 0.2]] }], TRIM)
    })
  }
  // 圆顶之间一条玻璃采光顶，两边是屋顶花园
  const ridge = (x: number, z: number, wide: number, long: number) => { pen.within(x, z, 0, () => { pen.clad(lantern(), () => { pen.loft([[wide, 0], [wide, 1.6], [0.5, 6]].map(([w = 0, y = 0]) => ({ y: roofM + y, outline: [[-w / 2, -long / 2], [w / 2, -long / 2], [w / 2, long / 2], [-w / 2, long / 2]] as const })), LIGHT) }) }) }
  ridge(24, -100, 13, 150); ridge(4, 114, 15, 160)
  for (const [x, z, w, d] of GARDENS) pen.box(x, z, w, d, roofM, roofM + 0.7, GREEN)
  for (const [x, z, r] of DOMES) {
    const isGlass = z === 10
    pen.turn([[r + 1.6, roofM], [r + 1.6, roofM + 1.2], [r, roofM + 1.2]], TRIM, 18, x, z)
    pen.clad(sized(arcade(), 4, 7), () => { pen.turn([[r - 0.6, roofM + 1.2], [r - 0.6, roofM + 7]], WALL, 18, x, z) })
    pen.turn([[r + 1, roofM + 7], [r + 1, roofM + 8.2], [r - 0.4, roofM + 8.2]], TRIM, 18, x, z)
    const cap = [0, 0.2, 0.4, 0.6, 0.8, 0.93].map((t) => { const a = t * Math.PI / 2; return [(r - 0.6) * Math.cos(a), roofM + 8.2 + r * 0.72 * Math.sin(a)] as const })
    pen.clad(isGlass ? lantern() : sized(tiles(), 2.2, 1.2), () => { pen.turn(cap, isGlass ? LIGHT : PATINA, 18, x, z) })
    pen.clad(lantern(), () => { pen.turn([[2.4, roofM + 8 + r * 0.7], [2.4, roofM + 11 + r * 0.72], [0.1, roofM + 14 + r * 0.72]], LIGHT, 10, x, z) })
  }
}
/** 几公里高处看：檐口、门廊、圆顶下的线脚都不到一个像素，只留大块的形和颜色 */
function drawHighMall(pen: Pen, { outline, topM }: Size): void {
  const roofM = topM - 6
  pen.clad(sized(windows(), 6, (HIGH_M - LOW_M - 0.8) / 3, LOW_M + 0.8), () => { pen.prism(harborPlan(outline), 0, roofM, WALL, STONE) })
  pen.clad(lantern(), () => { pen.box(24, -100, 13, 150, roofM, roofM + 3, LIGHT); pen.box(4, 114, 15, 160, roofM, roofM + 3, LIGHT) })
  for (const [x, z, w, d] of GARDENS) pen.box(x, z, w, d, roofM, roofM + 0.7, GREEN)
  for (const [x, z, r] of DOMES) {
    pen.turn([[r - 0.6, roofM], [r - 0.6, roofM + 8.2]], WALL, 10, x, z)
    const isGlass = z === 10
    pen.clad(isGlass ? lantern() : sized(tiles(), 2.2, 1.2), () => { pen.turn([0, 0.35, 0.7, 1].map((t) => { const a = t * Math.PI / 2; return [(r - 0.6) * Math.cos(a), roofM + 8.2 + r * 0.72 * Math.sin(a)] as const }), isGlass ? LIGHT : PATINA, 10, x, z) })
  }
}
/** 一对塔：三段往里收，四角起角楼，顶上铜绿的尖顶 */
function drawTower(pen: Pen, topM: number, isHigh = false): void {
  const storeyM = topM * 0.86 / 58, tier = (w: number, from: number, to: number) => {
    pen.clad(sized(windows(), 3.1, storeyM), () => { pen.box(0, 0, w, w, from, to, WALL) })
    if (!isHigh || w > 25) pen.clad(sized(curtain(), 1.55, storeyM), () => { for (const turn of [0, 1, 2, 3]) pen.within(0, 0, turn * Math.PI / 2, () => { pen.box(w / 2, 0, 0.9, w * 0.46, from + 2, to - 3, [0.5, 0.58, 0.62]) }) })
    if (!isHigh) pen.box(0, 0, w + 2, w + 2, to - 0.6, to + 1, TRIM)
  }
  tier(34, 0, topM * 0.62); tier(30, topM * 0.62, topM * 0.76); tier(25, topM * 0.76, topM * 0.86)
  if (!isHigh) for (const x of [-1, 1]) for (const z of [-1, 1]) pen.within(x * 14.4, z * 14.4, 0, () => { pen.box(0, 0, 4, 4, topM * 0.62, topM * 0.66, TRIM); pen.loft([{ y: topM * 0.66, outline: [[-2.2, -2.2], [2.2, -2.2], [2.2, 2.2], [-2.2, 2.2]] }, { y: topM * 0.69, outline: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]] }], PATINA) })
  pen.clad(sized(tiles(), 1.4, 1.2), () => { pen.loft([[12.5, 0.864], [10.4, 0.9], [7, 0.93], [5, 0.945]].map(([r = 0, t = 0]) => ({ y: topM * t, outline: [[-r, -r], [r, -r], [r, r], [-r, r]] as const })), PATINA) })
  pen.clad(sized(lantern(), 1.4, 3), () => { pen.box(0, 0, 8, 8, topM * 0.945, topM * 0.965, LIGHT) })
  pen.loft([{ y: topM * 0.965, outline: [[-4.6, -4.6], [4.6, -4.6], [4.6, 4.6], [-4.6, 4.6]] }, { y: topM, outline: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]] }], PATINA)
}

export function harborParts(parts: Parts, { outline, topM }: Size): void {
  const plan = harborPlan(outline), roofM = topM - 6
  // 沿外墙一根根壁柱，顶上一排栏杆
  plan.forEach(([x, z], i) => {
    const [p, q] = plan[(i + 1) % plan.length] ?? [x, z], long = Math.hypot(p - x, q - z), count = Math.round(long / 6), turn = Math.atan2(q - z, p - x)
    for (let k = 0; k <= count; k++) {
      const t = k / count, ax = x + (p - x) * t, az = z + (q - z) * t
      parts.box(ax, az, 0.9, 1.1, LOW_M + 0.8, HIGH_M - 1, TRIM, { turn, seenM: 460, lamp: 0.2 }); parts.box(ax, az, 1.4, 1.6, HIGH_M - 1, HIGH_M, TRIM, { turn, seenM: 340, lamp: 0.2 })
      parts.box(ax, az, 1.2, 1.3, 0, LOW_M, WALL, { turn, seenM: 400, lamp: 0.24 }); parts.box(ax, az, 0.8, 0.8, roofM, roofM + 1.5, TRIM, { turn, seenM: 300 })
      if (k === count) continue
      const bx = x + (p - x) * (k + 1) / count, bz = z + (q - z) * (k + 1) / count
      parts.rod([ax, roofM + 1.15, az], [bx, roofM + 1.15, bz], 0.32, TRIM, 0.18, { seenM: 300 })
      for (let j = 1; j < 6; j++) parts.box(ax + (bx - ax) * j / 6, az + (bz - az) * j / 6, 0.2, 0.2, roofM, roofM + 1.1, TRIM, { turn, seenM: 110 })
      parts.box(ax, az, 0.2, 1.7, 3.6, 4.05, [0.33, 0.28, 0.22], { turn, seenM: 130, lamp: 1 })
    }
  })
  for (const z of PORCHES) parts.within(eastAt(plan, z), z, 0, () => {
    for (let k = 0; k < 6; k++) { const at = (k / 5 - 0.5) * 24; parts.post(4, at, 0.75, 1, HIGH_M - 2.6, TRIM, { seenM: 700, taper: 0.86, lamp: 0.42 }); parts.box(4, at, 2, 2, 0, 1, TRIM, { seenM: 420 }); parts.box(4, at, 2.1, 2.1, HIGH_M - 2.6, HIGH_M - 1.6, TRIM, { seenM: 420 }) }
    for (let i = 0; i < 5; i++) parts.box(6.2 - i * 0.2, 0, 3 - i * 0.4, 28, i * 0.16, (i + 1) * 0.16, STONE, { seenM: 260 })
  })
  for (const [x, z, r] of DOMES) for (let k = 0; k < 14; k++) { const a = k / 14 * 2 * Math.PI; parts.post(x + (r + 0.5) * Math.cos(a), z + (r + 0.5) * Math.sin(a), 0.42, roofM + 1.2, roofM + 7, TRIM, { seenM: 620 }) }
  // 屋顶的机组、风管和花园里的小路
  for (let i = 0; i < 46; i++) {
    const z = -285 + i * 13.2, x = eastAt(plan, z) - 9 - i % 3 * 2.4, high = 1.5 + i % 4 * 0.4
    if (DOMES.some(([a, b, r]) => Math.hypot(a - x, b - z) < r + 6)) continue
    parts.box(x, z, 3.4, 5.2, roofM + 0.4, roofM + 0.4 + high, [0.72, 0.74, 0.74], { seenM: 900 }); parts.box(x, z, 2.2, 2.2, roofM + 0.4 + high, roofM + 0.8 + high, [0.4, 0.43, 0.45], { seenM: 420 })
    parts.rod([x, roofM + 0.7, z + 2.6], [x, roofM + 0.7, z + 10.6], 0.9, [0.8, 0.81, 0.8], 0.6, { seenM: 560 })
  }
  for (const [x, z, w, d] of GARDENS) {
    parts.box(x, z, 1.8, d, roofM + 0.7, roofM + 0.8, PATH, { seenM: 1100 })
    for (let k = 0; k < d / 24; k++) parts.box(x, z - d / 2 + 12 + k * 24, w, 1.6, roofM + 0.7, roofM + 0.81, PATH, { seenM: 900 })
  }
  // 屋顶花园的灌木和小树，一丛丛的，位置排定不变
  for (let i = 0; i < 150; i++) {
    const [x, z, w, d] = GARDENS[i % GARDENS.length] ?? [0, 0, 0, 0], u = i * 0.618 % 1 - 0.5, v = i * 0.381 % 1 - 0.5, high = 1.4 + i * 0.27 % 1 * 2.6
    parts.post(x + u * (w - 4), z + v * (d - 4), high * 0.55, roofM + 0.6, roofM + 0.6 + high, i % 4 ? SHRUB : GREEN, { taper: 0.45, seenM: 1000 })
  }
}
