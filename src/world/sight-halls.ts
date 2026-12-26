import type { Rgb } from './city-geometry.ts'
import { polygon, rectangle, STONE, WHITE, type Pen } from './city-landmarks-pen.ts'
import type { Parts } from './sight-parts.ts'
import { arcade, blocks, curtain, film, lantern, sized, tiles, windows } from './sight-skin.ts'

// 上海南站、上海站、上海体育馆。位置来自 OpenStreetMap。
// 公开：南站屋盖直径 255 m、高 47 m、18 根分叉大梁、每根三根柱子、聚碳酸酯加铝遮阳板。其余标高和分段都是推定，见 data/shanghai/city-sights.md。

const GLAZE: Rgb = [0.55, 0.66, 0.71], PALE: Rgb = [0.92, 0.93, 0.93], METAL: Rgb = [0.78, 0.8, 0.82], DARK: Rgb = [0.4, 0.43, 0.46], GRAVEL: Rgb = [0.55, 0.53, 0.5]
const spin = (r: number, a: number): readonly [number, number] => [r * Math.cos(a), r * Math.sin(a)]
const RIBS = 18, DECK = { y: 8.2, r: 134 } as const, ROOF_M = 127.5
/** 1、3 号线从屋盖东南角下面穿过，这两条线两边不立柱子 */
const RAILS = [[255, -100, -38, 136], [223, -57, -66, 164]] as const
const isClear = (x: number, z: number): boolean => RAILS.every(([ax, az, bx, bz]) => Math.abs((bx - ax) * (z - az) - (bz - az) * (x - ax)) / Math.hypot(bx - ax, bz - az) > 9)
/** 屋面在半径 r 处多高：外沿平，往中间慢慢拱起 */
const southRoofM = (topM: number, r: number): number => 19 + (topM - 23) * Math.cos(Math.min(1, r / ROOF_M) * Math.PI / 2)

export function drawSouth(pen: Pen, topM: number): void {
  // 高架的一圈落客平台，中间是候车大厅，下面是站台，从旁边看得穿
  pen.clad(sized(blocks(), 3, 1.2), () => { pen.turn([[70, DECK.y], [DECK.r, DECK.y], [DECK.r, DECK.y + 1.2], [70, DECK.y + 1.2]], STONE, 54) })
  pen.clad(sized(curtain(), 2.2, 4.6), () => { pen.turn([[104, DECK.y + 1.2], [104, southRoofM(topM, 104) - 0.6]], GLAZE, 54) })
  pen.clad(sized(film(), 3.7, 3), () => {
    pen.turn([[ROOF_M - 3, 18], [ROOF_M, 19], ...[0.86, 0.7, 0.54, 0.38, 0.24, 0.15].map((t) => [ROOF_M * t, southRoofM(topM, ROOF_M * t)] as const)], PALE, 54)
  })
  pen.clad(sized(lantern(), 3, 3), () => { pen.turn([[19, topM - 5], [19, topM - 1.6], [0.1, topM]], WHITE, 24) })
}
/** 平台下三圈柱子，照角度排会压着国铁股道的：挪到最近的真站台中线上，十五米内没有站台的不立。键是半径和第几根，由街道格子里的股道、站台量出来 */
const SOUTH_POSTS: Readonly<Record<string, readonly [number, number] | null>> = {
  '131/35': [124.9, -27.9], '92/35': [86.8, -20.9], '92/11': [-36.5, 81.1], '92/12': [-41.1, 84.9], '131/11': [-49.8, 117.1], '131/12': [-69.6, 108.5],
  '131/13': [-90.4, 92.1], '112/13': [-76.5, 80.6], '131/14': [-105.5, 78.4], '112/14': [-90.8, 66.3], '92/14': [-75.4, 53.5], '131/15': [-116.3, 60.6],
  '112/15': [-102.4, 49.1], '92/15': [-70.8, 49.7], '112/16': [-97.8, 45.3], '131/16': null, '112/30': [58.7, -104.9], '92/30': [48.4, -76],
  '112/31': [66.9, -91.4], '92/31': [65.7, -63], '112/32': [81.9, -76.4], '92/32': [70.3, -66.9], '92/34': [91.5, -24.8], '131/32': [96.6, -88.5],
  '131/33': [107.9, -71.5], '112/33': [94, -60], '131/34': [120, -48.4],
}
export function southParts(parts: Parts, topM: number): void {
  for (let k = 0; k < RIBS * 2; k++) {
    const a = k / RIBS * Math.PI
    // 一圈栏杆和平台上的灯
    const [x, z] = spin(DECK.r - 0.4, a), [p, q] = spin(DECK.r - 0.4, a + Math.PI / RIBS)
    parts.rod([x, DECK.y + 2.3, z], [p, DECK.y + 2.3, q], 0.14, METAL, 0.14, { seenM: 420 }); parts.rod([x, DECK.y + 1.75, z], [p, DECK.y + 1.75, q], 0.08, METAL, 0.08, { seenM: 200 })
    for (const r of [131, 112, 92]) { const moved = SOUTH_POSTS[`${r}/${k}`], [u, v] = moved ?? spin(r, a); if (moved !== null && isClear(u, v)) parts.post(u, v, 0.7, 0, DECK.y, STONE, { seenM: 700 }) }
    parts.box(...spin(130, a + 0.08), 0.3, 0.3, DECK.y + 1.2, DECK.y + 5.4, DARK, { seenM: 420 }); parts.box(...spin(129.4, a + 0.08), 1.4, 0.5, DECK.y + 5.4, DECK.y + 5.6, WHITE, { seenM: 520, lamp: 1, turn: a })
  }
  for (let k = 0; k < RIBS; k++) {
    // 一根大梁：外头分成两叉，三根柱子托着，梁背露在屋面上
    const a = k / RIBS * 2 * Math.PI, at = (r: number, by: number, lift: number): Rgb => { const [x, z] = spin(r, a + by); return [x, southRoofM(topM, r) + lift, z] }
    const joint = at(100, 0, 0.5)
    for (const by of [-0.09, 0.09]) {
      parts.rod(joint, at(ROOF_M - 1, by, 0.5), 0.9, METAL, 0.9, { seenM: 1300, taper: 0.6 }); parts.rod(at(110, 0, -1.4), at(ROOF_M - 2, by, -1), 0.8, METAL, 0.8, { seenM: 900 })
      const [x, z] = spin(116, a + by * 0.6); parts.rod([x, DECK.y + 1.2, z], at(116, by * 0.6, -0.8), 0.9, METAL, 0.9, { seenM: 1000, isRound: true, taper: 0.7 })
    }
    for (const [from, to] of [[100, 70], [70, 45], [45, 20]] as const) parts.rod(at(from, 0, 0.5), at(to, 0, 0.5), 0.9, METAL, 0.9, { seenM: 1300 })
  }
}

/** 上海站：外框朝东偏南 24 度。北面压着 3、4 号线，所以只画南站房、高架候车厅和雨棚 */
const CENTRAL_TURN = 0.426
/** 七座真站台的中线和棚宽，照街道格子里的站台外框量的。近处的站台、柱子和雨棚在 main-rail.ts，这里只留一层薄的给高处和远处看，藏在近处那层里面。有没有雨棚、多高是示意 */
const CANOPIES = [[-90.5, 9], [-70.4, 8.4], [-45.6, 7.2], [-24.4, 8.6], [-4.5, 9.6], [21.6, 9.4], [41, 4]] as const
export function drawCentral(pen: Pen, topM: number): void {
  pen.within(0, 0, CENTRAL_TURN, () => {
    // 站场：道砟和一股股钢轨
    pen.clad(sized(tiles(), 400, 1.55), () => { pen.box(6, -13, 236, 168, 0, 0.25, GRAVEL) })
    pen.clad(sized(curtain(), 2.4, 4.4), () => { pen.box(7, 97, 150, 34, 5.4, topM - 6, GLAZE); pen.box(7, -8, 58, 176, 9, 18.4, GLAZE) })
    pen.clad(sized(arcade(), 6, 5.4), () => { pen.box(7, 97, 154, 36, 0, 5.4, STONE) })
    pen.clad(sized(windows(), 3.6, 4.4), () => { for (const side of [-1, 1]) pen.box(7 + side * 72, 97, 26, 38, 0, topM - 4, STONE) })
    pen.clad(sized(blocks(), 3, 1.2), () => { pen.box(7, 97, 170, 42, topM - 6, topM - 3.4, PALE); pen.box(7, 97, 60, 26, topM - 3.4, topM, STONE); pen.box(7, -8, 62, 178, 7.8, 9, STONE) })
    pen.clad(sized(film(), 4, 4), () => {
      pen.loft([[64, 18.4], [64, 19.2], [30, 22]].map(([w = 0, y = 0]) => ({ y, outline: rectangle(w, 180).map(([x, z]) => [x + 7, z - 8] as const) })), PALE)
      for (const [z, wideM] of CANOPIES) pen.box(0, z, 488, wideM, 6.6, 6.95, PALE)
    })
  })
}
export function centralParts(parts: Parts, topM: number): void {
  parts.within(0, 0, CENTRAL_TURN, () => {
    // 正门：雨棚、柱子、台阶和正中的圆钟
    parts.box(7, 118, 74, 8, 5, 5.7, PALE, { seenM: 900 })
    for (let i = 0; i < 9; i++) { parts.post(7 + (i - 4) * 8.6, 121, 0.45, 0.4, 5, STONE, { seenM: 520 }); parts.box(7 + (i - 4) * 8.6, 117, 3, 0.5, 4.8, 5, WHITE, { seenM: 420, lamp: 1 }) }
    for (let i = 0; i < 3; i++) parts.box(7, 119 - i * 0.5, 80, 10 - i, i * 0.15, (i + 1) * 0.15, STONE, { seenM: 300 })
    parts.rod([7, topM - 1.8, 109.6], [7, topM - 1.8, 110.6], 3.4, WHITE, 3.4, { isRound: true, seenM: 700, lamp: 0.9 })
    for (let i = 0; i < 21; i++) parts.box(7 + (i - 10) * 7.2, 114.4, 0.5, 0.9, 5.4, topM - 6, PALE, { seenM: 620 })
    for (let i = 0; i < 14; i++) parts.box(7 + (i % 2 ? 9 : -9), -86 + i * 12, 5, 3, 21, 22.6, METAL, { seenM: 700 })
  })
}

export function drawIndoor(pen: Pen, topM: number): void {
  pen.clad(sized(arcade(), 7, 4.6), () => { pen.turn([[62, 0], [61, 4.6]], STONE, 48) })
  pen.clad(sized(blocks(), 2.4, 1.2), () => { pen.turn([[61, 4.6], [48, 4.6]], STONE, 48) })
  pen.clad(sized(curtain(), 1.8, 4.2), () => { pen.turn([[49, 4.6], [49, topM * 0.62]], GLAZE, 48) })
  // 三圈挑檐，顶上一只浅浅的圆盖
  pen.clad(sized(film(), 3.6, 3.2), () => { pen.turn([[49, topM * 0.6], [58, topM * 0.68], [59, topM * 0.78], [44, topM * 0.88], [24, topM * 0.96], [8, topM * 0.99]], PALE, 48) })
  pen.loft([{ y: topM * 0.98, outline: polygon(12, 8) }, { y: topM, outline: polygon(12, 6) }], METAL)
}
export function indoorParts(parts: Parts, topM: number): void {
  for (let k = 0; k < 36; k++) {
    const a = k / 36 * 2 * Math.PI, [x, z] = spin(55, a), [p, q] = spin(59, a), [u, v] = spin(24, a), [ex, ez] = spin(60.5, a), [fx, fz] = spin(60.5, a + Math.PI / 18)
    parts.rod([x, 4.6, z], [p, topM * 0.69, q], 0.9, PALE, 0.9, { seenM: 900, taper: 0.7, isRound: true })
    parts.rod([p, topM * 0.785, q], [u, topM * 0.97, v], 0.4, METAL, 0.3, { seenM: 700 })
    parts.rod([ex, 5.7, ez], [fx, 5.7, fz], 0.12, METAL, 0.12, { seenM: 300 }); parts.box(ex, ez, 0.12, 0.12, 4.6, 5.7, METAL, { seenM: 180 })
  }
  // 四面大台阶
  for (let turn = 0; turn < 4; turn++) parts.within(0, 0, turn * Math.PI / 2, () => { for (let i = 0; i < 14; i++) parts.box(62 + (13 - i) * 0.5, 0, 0.52, 26, 0, 4.6 * (i + 1) / 14, STONE, { seenM: 420 }) })
}

/** 航站楼：外墙前一排斜柱、屋面上的天窗、靠陆侧的高架车道和灯 */
export function airportParts(parts: Parts, topM: number): void {
  for (const side of [-1, 1]) {
    for (let i = 0; i < 27; i++) {
      const z = (i - 13) * 14.4, x = side * 210
      for (const [edge, lean] of [[-1, 5], [1, 5]] as const) parts.rod([x + edge * 46, 0, z], [x + edge * (46 + lean), topM * 0.53, z], 0.9, METAL, 0.9, { seenM: 1300, isRound: true, taper: 0.7 })
      parts.rod([x - side * 44, topM * 0.63 + 1.4, z], [x - side * 20, topM * 0.92, z], 2.2, GLAZE, 0.5, { seenM: 1400, lamp: 0.45 })
      const road = side * 142
      parts.post(road, z, 0.9, 0, 8, STONE, { seenM: 700 }); parts.box(road, z + 7.2, 15, 14.4, 8, 9, [0.52, 0.53, 0.54], { seenM: 1400 }); parts.box(road, z + 7.2, 0.25, 14.4, 9, 9.9, PALE, { seenM: 420 })
      if (i % 2 === 0) { parts.post(road + side * 6.6, z, 0.12, 9, 17, METAL, { seenM: 420 }); parts.box(road + side * 5.4, z, 2.4, 0.4, 16.9, 17.1, WHITE, { seenM: 620, lamp: 1 }) }
    }
  }
}
/** 虹桥枢纽的两座大厅：门廊柱、檐口和一道道天窗 */
const hubParts = (wideM: number, longM: number, wallM: number, deckM: number) => (parts: Parts, topM: number): void => {
  const low = topM * wallM, count = Math.round(longM / 15)
  for (let i = 0; i <= count; i++) {
    const z = (i / count - 0.5) * longM
    for (const side of [-1, 1]) { parts.box(side * (wideM / 2 + 5), z, 1.6, 1.6, 0, low - 1, STONE, { seenM: 900 }); parts.box(side * (wideM / 2 + 1), z, 0.8, 1.2, 1, low - 1, PALE, { seenM: 620 }) }
    if (i < count) { for (const side of [-1, 1]) parts.box(side * (wideM / 2 + 3), z + longM / count / 2, 9, longM / count, low - 1, low + 0.6, PALE, { seenM: 1400 }); parts.box(0, z * 0.7, wideM * 0.5, 3, topM, topM + 1.2, GLAZE, { seenM: 1400, lamp: 0.4 }) }
  }
  for (const side of [-1, 1]) for (let i = -4; i < 5; i++) { parts.box(i * wideM / 10, side * (longM / 2 + 6), 1.8, 1.8, 0, low - 1, STONE, { seenM: 900 }); parts.box(i * wideM / 10, side * (longM / 2 + 4), wideM / 10, 11, deckM, deckM + 0.8, PALE, { seenM: 1000 }) }
}
export const hubStationParts = hubParts(190, 330, 0.6, 9), hubAirParts = hubParts(90, 320, 0.7, 8)
