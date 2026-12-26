import type { Rgb } from './city-geometry.ts'
import type { Outline } from './city-landmarks-pen.ts'
import type { Parts, PartStyle } from './sight-parts.ts'

// 其余地标近处的构件：龙之梦、龙华塔、马戏城、天主堂、港汇和美罗城。大形体不动，只添柱、檐、栏杆、台阶和灯。
// 除了 data/shanghai/city-sights.json 里写明公开的高度，件数、间距和截面都是推定。

const METAL: Rgb = [0.74, 0.77, 0.8], PALE: Rgb = [0.9, 0.9, 0.88], STEP: Rgb = [0.74, 0.71, 0.66], DARK: Rgb = [0.3, 0.33, 0.36], GILT: Rgb = [0.8, 0.62, 0.28], TIMBER: Rgb = [0.52, 0.25, 0.17], TILE: Rgb = [0.27, 0.29, 0.31], BRICKS: Rgb = [0.6, 0.33, 0.27], WARM_LAMP: Rgb = [1, 0.8, 0.5], RED_LAMP: Rgb = [0.95, 0.2, 0.14]
interface Body { readonly outline: Outline; readonly w: number; readonly topM: number }
const spin = (r: number, a: number): readonly [number, number] => [r * Math.cos(a), r * Math.sin(a)]

/** 沿外框每隔 stepM 走一步；k 是整圈里的第几步 */
function along(outline: Outline, stepM: number, visit: (x: number, z: number, turn: number, next: readonly [number, number], k: number) => void): void {
  let k = 0
  outline.forEach(([x, z], i) => {
    const [p, q] = outline[(i + 1) % outline.length] ?? [x, z], long = Math.hypot(p - x, q - z), count = Math.max(1, Math.round(long / stepM)), turn = Math.atan2(q - z, p - x), at = (t: number) => [x + (p - x) * t / count, z + (q - z) * t / count] as const
    for (let j = 0; j < count; j++) visit(...at(j), turn, at(j + 1), k++)
  })
}
const loop = (parts: Parts, outline: Outline, y: number, thickM: number, color: Rgb, style: PartStyle): void => { along(outline, 1e6, (x, z, _, [p, q]) => { parts.rod([x, y, z], [p, y, q], thickM, color, thickM, style) }) }
const grown = (outline: Outline, byM: number): Outline => outline.map(([x, z]) => { const r = Math.hypot(x, z) || 1; return [x * (1 + byM / r), z * (1 + byM / r)] as const })
/** 一段台阶，朝 +z 往下走 */
const steps = (parts: Parts, x: number, z: number, wideM: number, count: number): void => { for (let i = 0; i < count; i++) parts.box(x, z + (count - i) * 0.17, wideM, (count - i) * 0.34, i * 0.16, (i + 1) * 0.16, STEP, { seenM: 260 }) }

/** 商场：竖向遮阳片、层间线脚、底层雨棚和女儿墙；高塔：通高的竖梃、设备层和航空障碍灯 */
export function longemontParts(parts: Parts, { outline, topM }: Body, index: number): void {
  if (index === 0) {
    const roofM = topM - 8
    for (const y of [5.2, 14.6, 24, roofM]) loop(parts, grown(outline, 0.3), y, y === roofM ? 1 : 0.5, PALE, { seenM: 700 })
    along(outline, 4.2, (x, z, turn, [p, q], k) => {
      parts.box(x, z, 0.3, 0.9, 5.6, roofM - 0.6, METAL, { turn, seenM: 420 })
      parts.rod([x, roofM + 1.6, z], [p, roofM + 1.6, q], 0.12, METAL, 0.12, { seenM: 200 }); parts.post(x, z, 0.06, roofM, roofM + 1.6, METAL, { seenM: 150 })
      if (k % 2 === 0) parts.box((x + p) / 2, (z + q) / 2, 2.4, 0.5, 4.5, 4.75, WARM_LAMP, { turn, seenM: 380, lamp: 0.9 })
    })
    along(grown(outline, 1.6), 5, (x, z, turn, [p, q]) => { parts.rod([x, 5, z], [p, 5, q], 3.2, DARK, 0.3, { seenM: 520 }); parts.post(x, z, 0.16, 0, 5, METAL, { seenM: 260, turn }) })
    // 屋面上的冷却塔和风机
    for (let i = 0; i < 14; i++) { const x = -34 + i % 7 * 10, z = i < 7 ? -8 : 6; parts.box(x, z, 6, 5, topM, topM + 3.2, METAL, { seenM: 700 }); parts.post(x, z, 1.7, topM + 3.2, topM + 3.8, DARK, { seenM: 360 }) }
    return
  }
  along(outline, 3, (x, z, turn) => { parts.box(x, z, 0.35, 0.8, 42, topM * 0.88, METAL, { turn, seenM: 900 }) })
  for (const share of [0.3, 0.5, 0.7, 0.88]) loop(parts, grown(outline, 0.35), topM * share, 1.6, DARK, { seenM: 1500 })
  for (const [x, z] of outline.filter((_, i) => i % 4 === 0)) parts.box(x * 0.5, z * 0.5, 0.9, 0.9, topM, topM + 0.9, RED_LAMP, { seenM: 1500, lamp: 1 })
}

export interface Storey { readonly y: number; readonly highM: number; readonly r: number; readonly eaveM: number }
/** 塔身七层，一层比一层矮、比一层窄 */
export const pagodaStoreys = (topM: number): readonly Storey[] => {
  let y = 0
  return Array.from({ length: 7 }, (_, i) => { const highM = topM * 0.795 / 7 * (1.16 - i * 0.053), r = 6 - i * 0.42, own = { y, highM, r, eaveM: i === 0 ? 9.9 : r + 2.4 }; y += highM; return own })
}
/** 每层一圈平座栏杆、檐角的起翘和铃，塔刹拉到檐角的链子，底下的台基和踏步 */
export function pagodaParts(parts: Parts, { topM }: Body): void {
  const corner = (r: number, i: number) => spin(r, (i + 0.5) / 8 * 2 * Math.PI), storeys = pagodaStoreys(topM)
  storeys.forEach(({ y, highM, r, eaveM }, level) => {
    const edge = y + highM, railR = r + 1.35
    for (let i = 0; i < 8; i++) {
      const [ex, ez] = corner(eaveM, i), [ix, iz] = corner(r, i), [cx, cz] = corner(eaveM + 0.7, i)
      parts.rod([ix, edge + 0.5, iz], [ex, edge - 0.6, ez], 0.3, TILE, 0.3, { seenM: 420 }); parts.rod([ex, edge - 0.6, ez], [cx, edge + 0.35, cz], 0.28, TILE, 0.28, { seenM: 420, taper: 0.4 })
      parts.post(cx, cz, 0.13, edge - 0.45, edge - 0.05, GILT, { seenM: 150 })
      parts.post(...corner(r + 0.06, i), 0.2, y, edge - 0.7, TIMBER, { seenM: 420 })
      if (level === 0) { parts.post(...corner(8.6, i), 0.24, 0.9, edge - 1, TIMBER, { seenM: 420 }); continue }
      const a = corner(railR, i), b = corner(railR, i + 1)
      for (const up of [0.55, 1.1]) parts.rod([a[0], y + 0.5 + up, a[1]], [b[0], y + 0.5 + up, b[1]], 0.12, TIMBER, 0.12, { seenM: 260 })
      for (let j = 0; j < 4; j++) parts.post(a[0] + (b[0] - a[0]) * j / 4, a[1] + (b[1] - a[1]) * j / 4, 0.07, y + 0.5, y + 1.7, TIMBER, { seenM: 200 })
      if (i % 2 === level % 2) { const [lx, lz] = spin(r + 0.5, i / 8 * 2 * Math.PI); parts.post(lx, lz, 0.22, edge - 1.9, edge - 1.35, WARM_LAMP, { seenM: 420, lamp: 0.9 }) }
    }
  })
  const top = storeys[6]
  if (top) for (let i = 0; i < 8; i++) { const [x, z] = corner(top.eaveM + 0.5, i); parts.rod([0, topM - 2.4, 0], [x, top.y + top.highM + 0.2, z], 0.07, TILE, 0.07, { seenM: 200, isRound: true }) }
  for (let i = 0; i < 7; i++) parts.post(0, 0, 0.95 - i * 0.08, topM * 0.845 + i * 0.72, topM * 0.845 + i * 0.72 + 0.26, GILT, { seenM: 520 })
}

/** 底下一圈柱子和雨棚，顶上一圈圈的箍，正门的台阶 */
export function circusParts(parts: Parts, { w, topM }: Body): void {
  const r = w / 2 - 1, count = 32
  for (let i = 0; i < count; i++) {
    const a = i / count * 2 * Math.PI, b = (i + 1) / count * 2 * Math.PI, [x, z] = spin(r + 1.8, a), [p, q] = spin(r + 1.8, b)
    parts.post(x, z, 0.3, 0, 4.8, PALE, { seenM: 520 }); parts.rod([x, 4.95, z], [p, 4.95, q], 2.6, PALE, 0.4, { seenM: 800 }); parts.box(...spin(r + 0.4, a + 0.1), 1.2, 0.3, 4.3, 4.6, WARM_LAMP, { turn: a + Math.PI / 2, seenM: 420, lamp: 0.9 })
    for (const t of [0.22, 0.45, 0.68]) { const up = t * Math.PI / 2, R = (r + 0.25) * Math.cos(up), y = 5.2 + (topM - 5) * Math.sin(up), [e, f] = spin(R, a), [g, h] = spin(R, b); parts.rod([e, y, f], [g, y, h], 0.4, GILT, 0.4, { seenM: 900 }) }
  }
  parts.post(0, 0, 2.6, topM - 0.4, topM + 0.9, PALE, { seenM: 1000 }); parts.post(0, 0, 0.16, topM + 0.9, topM + 5, METAL, { seenM: 700 })
  steps(parts, 0, r + 2.6, 16, 5)
}

/** 扶壁、檐口的小尖塔、塔角的小尖顶和十字架，西面大门的台阶 */
export function cathedralParts(parts: Parts, topM: number): void {
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const x = -18 + i * 7
      if (Math.abs(x - 18) < 8) continue
      parts.box(x, side * 9.3, 1.1, 1.8, 0, 13, BRICKS, { seenM: 620 }); parts.box(x, side * 9.1, 0.9, 1.1, 13, 18.6, BRICKS, { seenM: 620 }); parts.rod([x, 18.6, side * 9.1], [x, 21.4, side * 9.1], 0.9, PALE, 0.9, { seenM: 520, taper: 0.1 })
    }
    for (const y of [0.29, 0.42, 0.55]) loop(parts, ([[-29.6, -14.1], [-20.4, -14.1], [-20.4, -4.9], [-29.6, -4.9]] as const).map(([x, z]) => [x, z + (side + 1) * 9.5] as const), topM * y, 0.5, PALE, { seenM: 900 })
    for (const [dx, dz] of [[-4, -4], [4, -4], [4, 4], [-4, 4]] as const) parts.rod([-25 + dx, topM * 0.55, side * 9.5 + dz], [-25 + dx, topM * 0.55 + 6, side * 9.5 + dz], 1.2, PALE, 1.2, { seenM: 900, taper: 0.08 })
    parts.box(-25, side * 9.5, 0.24, 0.24, topM - 0.6, topM + 3.2, GILT, { seenM: 900 }); parts.box(-25, side * 9.5, 0.24, 1.7, topM + 1.7, topM + 1.94, GILT, { seenM: 900 })
  }
  // 两塔之间的玫瑰窗和三道门
  for (let i = 0; i < 12; i++) { const [y, z] = spin(2.7, i / 12 * 2 * Math.PI), [v, u] = spin(2.7, (i + 1) / 12 * 2 * Math.PI); parts.rod([-21.6, 17 + y, z], [-21.6, 17 + v, u], 0.35, PALE, 0.35, { seenM: 620 }); parts.rod([-21.5, 17, 0], [-21.5, 17 + y, z], 0.16, PALE, 0.16, { seenM: 420, lamp: 0.4 }) }
  parts.within(-29.6, 0, Math.PI / 2, () => { steps(parts, 0, 0, 24, 6) })
}

/** 双塔的竖梃和顶上的尖冠，裙房一圈雨棚和灯 */
export function gatewayParts(parts: Parts, topM: number): void {
  for (const x of [-34, 34]) parts.within(x, 0, 0, () => {
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * 2 * Math.PI, [p, q] = spin(20.2, a), [u, v] = spin(19.2, a), [m, n] = spin(9.2, a)
      parts.rod([p, 32, q], [u, topM * 0.9, v], 0.6, METAL, 0.6, { seenM: 1300 })
      if (i % 3 === 0) parts.rod([u, topM * 0.9, v], [m, topM + 1, n], 0.8, PALE, 0.8, { seenM: 1500, taper: 0.5 })
    }
    parts.post(0, 0, 0.7, topM, topM + 1.5, RED_LAMP, { seenM: 1500, lamp: 1 })
  })
  along([[-75, -30], [75, -30], [75, 66], [-75, 66]], 7.5, (x, z, turn, [p, q]) => {
    parts.rod([x, 5.4, z], [p, 5.4, q], 3, DARK, 0.35, { seenM: 520 }); parts.box(x, z, 0.9, 1, 5.6, 31, PALE, { turn, seenM: 520 }); parts.box((x + p) / 2, (z + q) / 2, 3, 1.4, 5, 5.2, WARM_LAMP, { turn, seenM: 380, lamp: 0.9 })
  })
}

/** 玻璃球外面的经线和纬线、球座和台阶 */
export function globeParts(parts: Parts, topM: number): void {
  const r = topM / 2 - 1.85, y = topM / 2 + 1
  parts.within(-22, 0, 0, () => {
    for (let i = 0; i < 20; i++) {
      const a = i / 20 * 2 * Math.PI, b = (i + 1) / 20 * 2 * Math.PI
      for (let k = -4; k < 5; k++) {
        const at = (up: number, turn: number): Rgb => { const [p, q] = spin(r * Math.cos(up), turn); return [p, y + r * Math.sin(up), q] }, low = k / 10 * Math.PI, high = (k + 1) / 10 * Math.PI
        if (i % 2 === 0) parts.rod(at(low, a), at(high, a), 0.3, METAL, 0.3, { seenM: 620 })
        parts.rod(at(low, a), at(low, b), 0.26, METAL, 0.26, { seenM: 520 })
      }
    }
    for (let i = 0; i < 12; i++) { const [p, q] = spin(16, i / 12 * 2 * Math.PI); parts.rod([p, 0, q], [p * 0.86, 9, q * 0.86], 0.7, PALE, 0.7, { seenM: 700, isRound: true }) }
  })
}

/** 金顶的正脊、翘角和铜铃，台基栏杆，月台前的一对石柱 */
export function templeParts(parts: Parts, topM: number): void {
  const hall = (x: number, z: number, wideM: number, deepM: number, y: number, highM: number): void => {
    parts.rod([x - wideM * 0.31, y + highM, z], [x + wideM * 0.31, y + highM, z], 0.7, GILT, 0.9, { seenM: 900 })
    for (const sx of [-1, 1]) {
      parts.rod([x + sx * wideM * 0.31, y + highM, z], [x + sx * wideM * 0.33, y + highM + 1.8, z], 0.7, GILT, 0.7, { seenM: 700, taper: 0.3 })
      for (const sz of [-1, 1]) { const ex = x + sx * wideM * 0.625, ez = z + sz * deepM * 0.625; parts.rod([x + sx * wideM * 0.4, y + highM * 0.35 + 0.2, z + sz * deepM * 0.4], [ex, y + 0.2, ez], 0.45, GILT, 0.45, { seenM: 700 }); parts.rod([ex, y + 0.2, ez], [ex + sx * 0.9, y + 1.6, ez + sz * 0.9], 0.45, GILT, 0.45, { seenM: 700, taper: 0.2 }) }
    }
  }
  for (const z of [-22, 8]) {
    hall(0, z, 34, 18, 19, 10)
    for (let i = 0; i < 8; i++) for (const side of [-1, 1]) { const x = (i - 3.5) * 5; parts.post(x, z + side * 10.4, 0.42, 8, 19, TIMBER, { seenM: 620 }); if (i < 7) parts.post(x + 2.5, z + side * 10.4, 0.4, 16.6, 17.6, WARM_LAMP, { seenM: 420, lamp: 0.9 }) }
  }
  hall(-20, 28, 11, 11, topM * 0.72, topM * 0.28)
  along([[-30, -37], [30, -37], [30, 37], [-30, 37]], 3, (x, z, turn, [p, q]) => { parts.box(x, z, 0.3, 0.3, 8, 9.4, STEP, { turn, seenM: 300 }); parts.rod([x, 9.15, z], [p, 9.15, q], 0.2, STEP, 0.2, { seenM: 300 }) })
  steps(parts, 0, 37, 22, 6)
}

/** 门廊的列柱、四角的小金顶、塔身四面的竖线和塔尖的星 */
export function exhibitionParts(parts: Parts, topM: number): void {
  for (let i = 0; i < 25; i++) for (const side of [-1, 1]) { const x = (i - 12) * 6; parts.box(x, side * 17.3, 0.9, 0.8, 1, 18.4, PALE, { seenM: 620 }); parts.box(x, side * 17.2, 0.6, 0.6, 20, 21.6, PALE, { seenM: 360 }) }
  for (const y of [18.6, 20]) loop(parts, [[-75.4, -17.4], [75.4, -17.4], [75.4, 17.4], [-75.4, 17.4]], y, 0.6, PALE, { seenM: 900 })
  for (const [half, from, to] of [[15, 20, 40], [9, 40, 58]] as const) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.box(sx * half, sz * half, 1.6, 1.6, from, to + 1.4, PALE, { seenM: 900 }); parts.rod([sx * half, to + 1.4, sz * half], [sx * half, to + 7, sz * half], 1.6, GILT, 1.6, { seenM: 1000, taper: 0.05 })
    for (const k of [0.33, 0.66]) { parts.box(sx * half * k, sz * (half + 0.2), 0.7, 0.6, from, to, PALE, { seenM: 620 }); parts.box(sx * (half + 0.2), sz * half * k, 0.6, 0.7, from, to, PALE, { seenM: 620 }) }
  }
  for (let i = 0; i < 5; i++) { const [y, x] = spin(2.2, i / 5 * 2 * Math.PI); parts.rod([0, topM + 1.6, 0], [x, topM + 1.6 + y, 0], 1.1, RED_LAMP, 0.6, { seenM: 1200, taper: 0.05, lamp: 0.8 }) }
  parts.within(0, 17.6, 0, () => { steps(parts, 0, 0, 40, 6) })
}
