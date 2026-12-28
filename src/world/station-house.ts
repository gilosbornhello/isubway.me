import { isShanghai } from '../line/city-facts.ts'
import { HEIGHT_M } from './city-heights.ts'
import type { Hall } from './station-hall.ts'
import { shade, type Kit, type Spot } from './station-pen.ts'
import { bays, type Paint } from './station-walls.ts'

// 露天站的站楼：高架站的站厅吊在桥面下，两头有盖着顶的楼梯落地；地面站的站楼在站台旁边，一座天桥跨过轨道。
// 位置、层数、大小都是示意，不代表真实的出入口。

const HOUSE = { topM: -2.15, storeyM: 4.4, halfM: 26, halfShare: 0.2, towerM: 13, towerWideM: 2.8 } as const

/** 一面带窗的墙，沿着线路。into 是朝外的方向 */
function windowWall(kit: Kit, hall: Hall, from: number, to: number, at: number, into: number, [low, high]: readonly [number, number], paint: Paint): void {
  const range = { fromM: from, toM: to }, out = (by: number) => at + into * by, tall = high - low
  kit.sheet(range, [[at, low], [at, high]], [paint.wall])
  for (const { fromM, toM, k } of bays(range, hall.middleM, 4.8)) {
    kit.sheet({ fromM: fromM + 0.45, toM: toM - 0.15 }, [[out(0.03), low + tall * 0.24], [out(0.03), low + tall * 0.78]], [k % 3 === 1 ? paint.lit : paint.glass])
    kit.box({ fromM, toM: fromM + 0.3 }, into > 0 ? [at, out(0.22)] : [out(0.22), at], [low, high], paint.post)
  }
  const band = into > 0 ? [at, out(0.14)] as const : [out(0.14), at] as const
  kit.box(range, band, [high - 0.42, high - 0.08], paint.line)
  kit.box(range, band, [low, low + 0.18], paint.accent)
}

export function drawHouse(kit: Kit, hall: Hall, paint: Paint): void {
  const footM = hall.footAt(hall.middleM)
  if (footM > -2.3) drawGroundHouse(kit, hall, paint, footM)
  else drawHangingHouse(kit, hall, paint, footM)
}

/** 站台和轨道一共占多宽 */
function widthOf(hall: Hall): readonly [number, number] {
  const edges = [-4.5, 4.5, ...hall.sides.map(({ side, farM }) => side * farM), ...(hall.across ? [hall.across.side * hall.across.farM] : []), ...(hall.trackM === null ? [] : [hall.trackM + Math.sign(hall.trackM) * 2.6]), ...hall.idleM.map((m) => m + Math.sign(m) * 2.6), ...(hall.bypassM === null ? [] : [hall.bypassM + 1.8])]
  return [Math.min(...edges), Math.max(...edges)]
}
/** 站台离地比这还高，底下还有一条线的站台，两条线合用吊在底下那座桥下面的站厅。上海只有罗山路 16 号线这样。推定 */
const UPPER_M = 17
function drawHangingHouse(kit: Kit, hall: Hall, paint: Paint, footM: number): void {
  const { middleM, design: { style } } = hall, [left, right] = widthOf(hall), halfM = Math.min(HOUSE.halfM, (hall.toM - hall.fromM) * HOUSE.halfShare), range = { fromM: middleM - halfM, toM: middleM + halfM }
  const storeys = style.sights.includes('tall') ? 2 : 1, hangM = HOUSE.topM - (isShanghai() && -footM > UPPER_M ? -footM - HEIGHT_M.elevated : 0), wanted = hangM - HOUSE.storeyM * storeys, floorM = wanted - footM < 1.8 ? footM : wanted
  for (let i = 0; i < storeys; i++) {
    const high = hangM + (floorM - hangM) * i / storeys, low = hangM + (floorM - hangM) * (i + 1) / storeys
    for (const [at, into] of [[left, -1], [right, 1]] as const) windowWall(kit, hall, range.fromM, range.toM, at, into, [low, high], paint)
    for (const m of [range.fromM, range.toM]) {
      kit.face([m, left, low], [m, right, low], [m, right, high], [m, left, high], shade(paint.wall, 0.84))
      const by = m === range.fromM ? -0.03 : 0.03
      kit.face([m + by, left + 1, low + 1], [m + by, right - 1, low + 1], [m + by, right - 1, high - 0.9], [m + by, left + 1, high - 0.9], paint.glass)
    }
  }
  kit.sheet(range, [[left, floorM], [right, floorM]], [shade(paint.stone, 0.62)])
  if (style.sights.includes('glasshouse')) drawFoldedGlass(kit, hall, range.fromM, range.toM, [left, right], floorM, paint)
  // 桥面下的站厅外沿探出一圈檐
  for (const [a, b] of [[left - 0.9, left], [right, right + 0.9]] as const) kit.box({ fromM: range.fromM - 1, toM: range.toM + 1 }, [a, b], [hangM - 0.05, hangM + 0.2], paint.roof)
  if (floorM > footM + 0.5) for (const sign of [-1, 1]) for (const [at, into] of [[left, -1], [right, 1]] as const) drawStairTower(kit, sign, middleM + sign * (halfM - 3), at, into, floorM, (m) => hall.footAt(m), paint)
}
/** 出入口的楼梯：先从站厅探出来，再顺着街斜下去，盖着顶 */
function drawStairTower(kit: Kit, sign: number, fromM: number, at: number, into: number, topM: number, footAt: (m: number) => number, paint: Paint): void {
  const inner = at + into * 0.25, outer = inner + into * HOUSE.towerWideM, endM = fromM + sign * HOUSE.towerM, lowM = footAt(endM), lat = into > 0 ? [inner, outer] as const : [outer, inner] as const
  kit.box({ fromM: Math.min(fromM, fromM - sign * 3), toM: Math.max(fromM, fromM - sign * 3) }, lat, [topM, topM + 3], paint.wall)
  const slope = (l: number, up: number): readonly [Spot, Spot] => [[fromM, l, topM + up], [endM, l, lowM + up]]
  for (const l of lat) { const [a, b] = slope(l, 0), [c, d] = slope(l, 1.05), [e, f] = slope(l, 2.3); kit.face(a, b, d, c, shade(paint.wall, 0.94)); kit.face(c, d, f, e, paint.glass) }
  const plate = (up: number, own: Paint['wall'], by = 0) => { const [a, b] = slope(lat[0] - by, up), [c, d] = slope(lat[1] + by, up); kit.face(a, b, d, c, own) }
  plate(0, shade(paint.stone, 0.7))
  plate(2.32, paint.accent, 0.12)
  plate(2.5, paint.roof, 0.12)
  for (const l of [lat[0] - 0.12, lat[1] + 0.12]) { const [a, b] = slope(l, 2.32), [c, d] = slope(l, 2.5); kit.face(a, b, d, c, paint.line) }
  // 门厅：落地那一头一个小门廊
  const porch = { fromM: Math.min(endM, endM + sign * 2.4), toM: Math.max(endM, endM + sign * 2.4) }
  kit.box(porch, [lat[0] - 0.3, lat[1] + 0.3], [lowM + 2.5, lowM + 2.8], paint.line)
  for (const l of [lat[0], lat[1] - 0.18]) kit.box({ fromM: endM + sign * 2.1 - 0.09, toM: endM + sign * 2.1 + 0.09 }, [l, l + 0.18], [lowM, lowM + 2.5], paint.post)
}
/** 西岑：银灰骨架撑起一折一折的玻璃，外面一排 V 形柱 */
function drawFoldedGlass(kit: Kit, hall: Hall, fromM: number, toM: number, [left, right]: readonly [number, number], lowM: number, paint: Paint): void {
  for (const [at, into] of [[left, -1], [right, 1]] as const) for (const bay of bays({ fromM: fromM - 6, toM: toM + 6 }, hall.middleM, 6)) {
    const m = (bay.fromM + bay.toM) / 2, near = at + into * 0.4, far = at + into * 1.7, top = 0.1, foot = hall.footAt(m)
    kit.face([bay.fromM, near, lowM], [m, far, lowM], [m, far, top], [bay.fromM, near, top], paint.glass)
    kit.face([bay.toM, near, lowM], [m, far, lowM], [m, far, top], [bay.toM, near, top], shade(paint.glass, 0.82))
    kit.rod([m, far, lowM], [m, far, top], 0.08, paint.metal)
    for (const h of [lowM, top]) { kit.rod([bay.fromM, near, h], [m, far, h], 0.09, paint.metal); kit.rod([m, far, h], [bay.toM, near, h], 0.09, paint.metal) }
    if (bay.k % 2 === 0) for (const s of [-1, 1]) kit.rod([m, far, foot], [m + s * 2.6, far, lowM], 0.16, paint.post)
  }
}

/** 地面站：站楼放在站台旁边靠后的位置，天桥从车尾上方跨过去，跟车镜头前面不挡 */
function drawGroundHouse(kit: Kit, hall: Hall, paint: Paint, footM: number): void {
  const [left, right] = widthOf(hall), lengthM = hall.toM - hall.fromM, side = hall.sides[0]?.side ?? -1, near = side < 0 ? left - 3 : right + 1.4, far = near + side * 9, lat = side < 0 ? [far, near] as const : [near, far] as const
  const range = { fromM: hall.fromM + 6, toM: hall.fromM + 6 + Math.min(44, lengthM * 0.3) }, high = footM + 7.6
  for (const [at, into] of [[lat[0], -1], [lat[1], 1]] as const) for (const [low, top] of [[footM, footM + 3.8], [footM + 3.8, high]] as const) windowWall(kit, hall, range.fromM, range.toM, at, into, [low, top], paint)
  for (const m of [range.fromM, range.toM]) kit.face([m, lat[0], footM], [m, lat[1], footM], [m, lat[1], high], [m, lat[0], high], shade(paint.wall, 0.84))
  kit.box({ fromM: range.fromM - 1, toM: range.toM + 1 }, [lat[0] - 0.8, lat[1] + 0.8], [high, high + 0.35], paint.roof)
  const bridge = { fromM: range.fromM + 3, toM: range.fromM + 7 }, from = Math.min(near, side < 0 ? near : left), to = Math.max(near, side < 0 ? right : near)
  kit.box(bridge, [from, to], [5.7, 6], paint.stone)
  kit.box({ fromM: bridge.fromM - 0.3, toM: bridge.toM + 0.3 }, [from, to], [8.5, 8.75], paint.roof)
  for (const m of [bridge.fromM, bridge.toM]) {
    kit.face([m, from, 6], [m, to, 6], [m, to, 7], [m, from, 7], paint.wall)
    kit.face([m, from, 7], [m, to, 7], [m, to, 8.5], [m, from, 8.5], paint.glass)
    kit.face([m + (m === bridge.fromM ? -0.03 : 0.03), from, 6.8], [m + (m === bridge.fromM ? -0.03 : 0.03), to, 6.8], [m + (m === bridge.fromM ? -0.03 : 0.03), to, 7.02], [m + (m === bridge.fromM ? -0.03 : 0.03), from, 7.02], paint.line)
  }
}
