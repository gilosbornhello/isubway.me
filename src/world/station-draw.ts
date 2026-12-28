import { overlap, type Range } from './frame.ts'
import { RAIL_AT_M } from './rail-gauge.ts'
import { drawProps } from './rail-platform.ts'
import { mateEdgeM } from './rail-mate.ts'
import { isSlimIsland, TAIL_M, type Block, type Hall, type HallSide } from './station-hall.ts'
import { drawHouse } from './station-house.ts'
import { shade, type Kit } from './station-pen.ts'
import { drawRoof } from './station-roofs.ts'
import { drawSights } from './station-sights.ts'
import { bays, drawWall, type Paint } from './station-walls.ts'

// 把一座站画出来：地下是岛或侧式站厅，露天是桥上或地面的站台。站名牌仍由 exterior-boards.ts 画。

/** 地下站厅的盒子。轨道上方的平顶和原来的站厅一样高 */
const ROOM = { floorM: -0.5, soffitM: 4.6, topM: 5.95, blindM: 2.78, farTrackM: 2.8 } as const
/** 站台板原来只画到这里，再往外由这里接 */
const SLAB_M = 5.6
export interface Paints { /** 站厅里的物件 */ readonly own: Paint; /** 站厅的墙 */ readonly wall: Paint; /** 露天、站外 */ readonly open: Paint }

/** mateKit 照对向轨道的中线摆东西，hall.mate 有才用得上 */
export function drawHall(kit: Kit, hall: Hall, paints: Paints, mateKit?: Kit): void {
  if (hall.isNarrow) { for (const side of hall.sides) drawFurniture(kit, hall, side, paints.open, ROOM.soffitM); return }
  if (hall.isUnder) drawUnder(kit, hall, paints)
  else drawOpen(kit, hall, paints.open, hall.mate && mateKit ? mateKit : null)
  drawSights(kit, hall, paints.open)
}

/** 正负号排好的一对 */
const across = (side: number, a: number, b: number): readonly [number, number] => (side * a < side * b ? [side * a, side * b] : [side * b, side * a])

function drawTrack(kit: Kit, range: Range, at: number, paint: Paint, { isGuideway, railAtM }: Hall): void {
  if (isGuideway) { for (const s of [-1, 1]) kit.box(range, across(1, at + s * 1.12 - 0.3, at + s * 1.12 + 0.3), [-0.42, 0], paint.stone); kit.box(range, [at - 0.14, at + 0.14], [-0.3, 0.1], paint.metal); return }
  const halfM = 1.3 - RAIL_AT_M + railAtM
  kit.sheet(range, [[at - halfM, -0.18], [at + halfM, -0.18]], [paint.bed])
  for (const rail of [-railAtM, railAtM]) kit.sheet(range, [[at + rail - 0.035, -0.18], [at + rail - 0.035, 0], [at + rail + 0.035, 0], [at + rail + 0.035, -0.18]], [paint.metal, paint.rail, paint.metal])
}

/** 站台面：接宽、铺装、线路色带，远的一边也是轨道时再画一条黄线 */
function drawFloor(kit: Kit, hall: Hall, { side, nearM, farM, isIsland }: Pick<HallSide, 'side' | 'nearM' | 'farM' | 'isIsland'>, paint: Paint, lowM: number, mateKit: Kit | null = null): void {
  const { topM } = hall, line = (a: number, b: number, own: Paint['line']) => { const [l, r] = across(side, a, b); kit.sheet(hall, [[l, topM + 0.012], [r, topM + 0.012]], [own]) }
  if (farM > SLAB_M) kit.box(hall, across(side, SLAB_M, farM), [topM - 0.5, topM], paint.floor)
  // 站台下面的挡墙缩进去一点
  kit.box(hall, across(side, nearM + 0.3, nearM + 0.4), [lowM, topM - 0.5], shade(paint.stone, 0.7))
  line(nearM + 0.75, nearM + 0.95, paint.line)
  if (isIsland) {
    const far = hall.look.form === 'same-level' ? paint.mate : paint.line, { mate } = hall
    if (mate && mateKit) {
      // 站台的远边跟着对向轨道弯：先铺一块宽窄不一的，黄线和挡墙照对向中线摆
      const farAt = (m: number) => side * Math.max(farM, Math.abs(mate.offsetAt(m) ?? farM + nearM) - edgeM), edgeM = mateEdgeM(nearM), other = (a: number, b: number, own: Paint['line']) => { const [l, r] = across(-side, a, b); mateKit.sheet(hall, [[l, topM + 0.012], [r, topM + 0.012]], [own]) }
      kit.sheet(hall, (m) => [[side * farM, topM], [farAt(m), topM], [farAt(m), topM - 0.5], [side * farM, topM - 0.5]], [paint.floor, shade(paint.floor, 0.93), shade(paint.floor, 0.74)])
      mateKit.box(hall, across(-side, edgeM + 0.3, edgeM + 0.4), [lowM, topM - 0.5], shade(paint.stone, 0.7))
      other(edgeM + 0.35, edgeM + 0.5, paint.edge)
      other(edgeM + 0.75, edgeM + 0.95, far)
    } else {
      kit.box(hall, across(side, farM - 0.4, farM - 0.3), [lowM, topM - 0.5], shade(paint.stone, 0.7))
      line(farM - 0.5, farM - 0.35, paint.edge)
      line(farM - 0.95, farM - 0.75, far)
    }
  }
  for (const { fromM } of bays(hall, hall.middleM, 4.8)) { const [l, r] = across(side, nearM + 1, isIsland ? farM - 1 : farM); kit.sheet({ fromM, toM: fromM + 0.18 }, [[l, topM + 0.008], [r, topM + 0.008]], [paint.band]) }
}

// ---- 站台上的东西 ----

function drawFurniture(kit: Kit, hall: Hall, side: HallSide, paint: Paint, ceilingM: number): void {
  for (const block of side.blocks) FURNITURE[block.kind](kit, hall, side, block, paint, ceilingM)
  if (isSlimIsland(side)) return
  if (!hall.isNarrow) drawProps(kit, hall, side, paint)
  // 吊着的指引牌：深色底、线路色条和一个箭头。不写字，真正的站名在站牌上
  if (!hall.isNarrow) for (const at of [-0.36, -0.12, 0.12, 0.36]) {
    const m = hall.middleM + at * (hall.toM - hall.fromM), c = side.side * (side.isIsland ? (side.nearM + side.farM) / 2 : side.farM - 1.1)
    if (m > side.roof.toM - 1 || m < side.roof.fromM + 1) continue
    kit.box({ fromM: m, toM: m + 0.14 }, [c - 1, c + 1], [3.72, 4.14], paint.dark)
    for (const [face, by] of [[m - 0.01, 1], [m + 0.15, -1]] as const) {
      kit.face([face, c - 1, 3.72], [face, c + 1, 3.72], [face, c + 1, 3.79], [face, c - 1, 3.79], paint.line)
      kit.face([face, c + by * 0.8, 3.95], [face, c + by * 0.55, 4.08], [face, c + by * 0.55, 3.84], [face, c + by * 0.55, 3.84], paint.light)
      kit.face([face, c + by * 0.55, 3.98], [face, c - by * 0.2, 3.98], [face, c - by * 0.2, 3.92], [face, c + by * 0.55, 3.92], paint.light)
    }
    for (const s of [-0.8, 0.8]) kit.rod([m + 0.07, c + s, 4.14], [m + 0.07, c + s, 4.62], 0.02, paint.metal)
  }
}
type Furniture = (kit: Kit, hall: Hall, side: HallSide, block: Block, paint: Paint, ceilingM: number) => void
const FURNITURE: Readonly<Record<Block['kind'], Furniture>> = {
  /** 灯箱、线路图、消防柜由 rail-platform.ts 成排地画 */
  stand() {},
  stair(kit, hall, { side }, block, paint, ceilingM) {
    if (hall.isUnder) drawStairUp(kit, hall.topM, side, block, paint, ceilingM)
    else drawStairDown(kit, hall.topM, side, block, paint)
  },
  lift(kit, { topM, isUnder }, { side }, { fromM, toM, nearM, farM }, paint, ceilingM) {
    const lat = across(side, nearM, farM), high = isUnder ? ceilingM : 4.45
    kit.box({ fromM, toM }, lat, [topM, high], paint.glass)
    for (const m of [fromM - 0.03, toM - 0.09]) for (const l of lat) kit.box({ fromM: m, toM: m + 0.12 }, l === lat[0] ? [l - 0.03, l + 0.1] : [l - 0.1, l + 0.03], [topM, high], paint.metal)
    kit.box({ fromM: fromM - 0.06, toM: toM + 0.06 }, [lat[0] - 0.06, lat[1] + 0.06], [topM + 2.3, topM + 2.6], paint.accent)
    // 两扇门，朝着站台中间
    for (const [a, b] of [[0.5, 0.98], [1.02, 1.5]] as const) kit.face([toM + 0.04, lat[0] + a, topM], [toM + 0.04, lat[0] + b, topM], [toM + 0.04, lat[0] + b, topM + 2.1], [toM + 0.04, lat[0] + a, topM + 2.1], paint.metal)
  },
  /** 候车室：矮墙、玻璃、平顶，里面亮着 */
  room(kit, { topM }, { side }, { fromM, toM, nearM, farM }, paint) {
    const lat = across(side, nearM, farM), whole = { fromM, toM }
    kit.box(whole, lat, [topM, topM + 0.7], paint.wall)
    kit.box({ fromM: fromM + 0.08, toM: toM - 0.08 }, [lat[0] + 0.08, lat[1] - 0.08], [topM + 0.7, topM + 2.5], paint.glass)
    kit.box({ fromM: fromM - 0.25, toM: toM + 0.25 }, [lat[0] - 0.2, lat[1] + 0.2], [topM + 2.5, topM + 2.72], paint.accent)
    for (let i = 0; i <= 6; i++) for (const l of lat) { const m = fromM + (toM - fromM - 0.12) * i / 6; kit.box({ fromM: m, toM: m + 0.12 }, [l - 0.05, l + 0.05], [topM + 0.7, topM + 2.5], paint.post) }
    for (const l of [lat[0] + 0.07, lat[1] - 0.07]) kit.sheet({ fromM: fromM + 0.5, toM: toM - 0.5 }, [[l, topM + 2.1], [l, topM + 2.3]], [paint.light])
  },
  bench(kit, { topM }, { side }, { fromM, toM, nearM, farM }, paint) {
    const lat = across(side, nearM + 0.2, farM - 0.2), c = (lat[0] + lat[1]) / 2
    kit.box({ fromM, toM }, lat, [topM + 0.4, topM + 0.48], paint.wood)
    kit.box({ fromM, toM }, [c - 0.03, c + 0.03], [topM + 0.55, topM + 0.85], paint.wood)
    for (const m of [fromM + 0.25, toM - 0.35]) kit.box({ fromM: m, toM: m + 0.1 }, [c - 0.16, c + 0.16], [topM, topM + 0.55], paint.dark)
  },
  post(kit, hall, side, { fromM, toM, nearM, farM }, paint, ceilingM) {
    const { topM, design: { style: { post } } } = hall, m = (fromM + toM) / 2, l = side.side * (nearM + farM) / 2, r = (toM - fromM) / 2, high = hall.isUnder ? ceilingM : 4.95
    if (post === 'round') {
      kit.post(m, l, [topM, high], r, paint.post, 10)
      kit.post(m, l, [topM + 1.75, topM + 1.95], r + 0.02, paint.line, 10)
    } else if (post === 'vee') {
      for (const s of [-1, 1]) kit.rod([m, l, topM], [m + s * 1.5, l, high], 0.11, paint.post)
      kit.box({ fromM: m - 0.22, toM: m + 0.22 }, [l - 0.22, l + 0.22], [topM, topM + 0.35], paint.accent)
    } else {
      kit.box({ fromM, toM }, across(side.side, nearM, farM), [topM, high], paint.post)
      kit.box({ fromM: fromM - 0.02, toM: toM + 0.02 }, across(side.side, nearM - 0.02, farM + 0.02), [topM + 1.75, topM + 1.95], paint.line)
      if (post === 'twin') kit.box({ fromM: m - 1.6, toM: m + 1.6 }, [l - 0.14, l + 0.14], [high - 0.55, high - 0.25], paint.post)
    }
  },
}

/** 地下往上走的楼梯，一半是台阶一半是自动扶梯。底下封起来，顶上开一个亮口 */
function drawStairUp(kit: Kit, topM: number, side: number, { fromM, toM, nearM, farM, mouthM = fromM }: Block, paint: Paint, ceilingM: number): void {
  const lat = across(side, nearM, farM), middle = lat[0] + (lat[1] - lat[0]) * 0.52, up = mouthM === fromM ? 1 : -1, run = toM - fromM - 0.4, steps = 14, rise = ceilingM - topM
  const at = (t: number) => mouthM + up * (0.4 + run * t)
  for (let i = 0; i < steps; i++) {
    const m = at(i / steps), n = at((i + 1) / steps), low = topM + rise * i / steps, high = topM + rise * (i + 1) / steps
    kit.face([m, lat[0], low], [m, middle, low], [m, middle, high], [m, lat[0], high], shade(paint.stone, 0.7))
    kit.face([m, lat[0], high], [m, middle, high], [n, middle, high], [n, lat[0], high], paint.stone)
  }
  // 自动扶梯：一级一级的深色踏板，前沿一道黄线，上下口各一块梳齿板
  for (let i = 0; i < steps; i++) {
    const m = at(i / steps), n = at((i + 1) / steps), low = topM + 0.03 + rise * i / steps, high = topM + 0.03 + rise * (i + 1) / steps, l = middle + 0.14, r = lat[1] - 0.14
    kit.face([m, l, low], [m, r, low], [m, r, high], [m, l, high], shade(paint.dark, 1.35))
    kit.face([m, l, high], [m, r, high], [n, r, high], [n, l, high], paint.dark)
    if (i < steps / 2) kit.face([m - up * 0.004, l, high - 0.025], [m - up * 0.004, r, high - 0.025], [m - up * 0.004, r, high], [m - up * 0.004, l, high], paint.edge)
  }
  for (const [a, b] of [[middle, middle + 0.14], [lat[1] - 0.14, lat[1]]] as const) kit.face([at(0), a, topM + 0.35], [at(0), b, topM + 0.35], [at(1), b, ceilingM], [at(1), a, ceilingM], paint.metal)
  kit.face([mouthM, middle, topM + 0.012], [at(0), middle, topM + 0.012], [at(0), lat[1], topM + 0.012], [mouthM, lat[1], topM + 0.012], paint.metal)
  for (const l of [lat[0], middle, lat[1]]) { // 栏板跟着坡走，扶手是线路色旁边的一道亮边
    kit.face([at(0), l, topM], [at(1), l, ceilingM - 0.02], [at(1), l, ceilingM], [at(0), l, topM + 0.95], paint.glass)
    kit.rod([at(0), l, topM + 0.98], [at(0.78), l, topM + 0.98 + rise * 0.78], 0.045, l === middle ? paint.dark : paint.accent)
  }
  for (const l of lat) kit.face([at(0), l, topM], [at(1), l, ceilingM], [at(1), l, topM], [at(1), l, topM], shade(paint.wall, 0.85))
  kit.face([at(1), lat[0], topM], [at(1), lat[1], topM], [at(1), lat[1], ceilingM], [at(1), lat[0], ceilingM], shade(paint.wall, 0.78))
  // 上面的洞口：一圈深色边，里面透着光
  kit.face([at(0.5), lat[0], ceilingM - 0.03], [at(0.5), lat[1], ceilingM - 0.03], [at(1), lat[1], ceilingM - 0.03], [at(1), lat[0], ceilingM - 0.03], paint.lit)
  kit.box({ fromM: Math.min(mouthM, mouthM + up * 0.16), toM: Math.max(mouthM, mouthM + up * 0.16) }, lat, [topM + 2.35, topM + 2.75], paint.line)
  for (const l of lat) kit.box({ fromM: Math.min(mouthM, mouthM + up * 0.16), toM: Math.max(mouthM, mouthM + up * 0.16) }, [l - 0.06, l + 0.06], [topM, topM + 2.35], paint.metal)
}
/** 露天往下走的楼梯：站台上只看得见洞口、栏板、头几级台阶和一道门架 */
function drawStairDown(kit: Kit, topM: number, side: number, { fromM, toM, nearM, farM, mouthM = fromM }: Block, paint: Paint): void {
  const lat = across(side, nearM, farM), up = mouthM === fromM ? 1 : -1, low = topM + 0.015, end = up > 0 ? toM : fromM, middle = (lat[0] + lat[1]) / 2
  kit.face([mouthM, lat[0], low], [mouthM, lat[1], low], [end, lat[1], low], [end, lat[0], low], shade(paint.dark, 0.7))
  for (let i = 0; i < 7; i++) { const m = mouthM + up * (0.2 + i * 0.36); kit.face([m, lat[0] + 0.1, low + 0.006], [m, middle - 0.08, low + 0.006], [m + up * 0.2, middle - 0.08, low + 0.006], [m + up * 0.2, lat[0] + 0.1, low + 0.006], shade(paint.stone, 0.95 - i * 0.11)) }
  const rails = { fromM: Math.min(mouthM, end), toM: Math.max(mouthM, end) }
  for (const l of [lat[0], lat[1]]) {
    kit.sheet(rails, [[l, topM], [l, topM + 0.95]], [paint.glass])
    kit.box(rails, [l - 0.04, l + 0.04], [topM + 0.95, topM + 1.03], paint.accent)
  }
  kit.box({ fromM: end - 0.05, toM: end + 0.05 }, lat, [topM, topM + 1.03], paint.wall)
  const gate = { fromM: mouthM - 0.08, toM: mouthM + 0.08 }
  for (const l of lat) kit.box(gate, [l - 0.06, l + 0.06], [topM, topM + 2.4], paint.metal)
  kit.box(gate, [lat[0] - 0.06, lat[1] + 0.06], [topM + 2.3, topM + 2.62], paint.line)
}

// ---- 地下 ----

function drawUnder(kit: Kit, hall: Hall, { own, wall }: Paints): void {
  const { style } = hall.design, ends = [hall.fromM, hall.toM], { floorM, soffitM, topM: capM } = ROOM, { trackRoofM } = hall, isTall = trackRoofM > soffitM + 0.01
  for (const side of hall.sides) {
    const { side: s, nearM, farM, isIsland } = side, wallM = isIsland ? farM + nearM + ROOM.farTrackM : farM, innerM = nearM + 0.6, outerM = isIsland ? farM - 0.6 : farM
    drawFloor(kit, hall, side, own, floorM)
    const lat = across(s, innerM, outerM)
    drawRoof(kit, { range: hall, middleM: hall.middleM, left: lat[0], right: lat[1], isUnder: true }, style.roof, own)
    // 轨道上方是平顶，站台上方抬高，两者之间一道垂板，灯带藏在垂板里
    kit.sheet(hall, across(s, -ROOM.blindM, innerM).map((l) => [l, trackRoofM] as const), [shade(own.roof, 0.78)])
    for (const at of isIsland ? [innerM, outerM] : [innerM]) {
      kit.box(hall, across(s, at - 0.08, at + 0.08), [soffitM - 0.12, capM], shade(own.roof, 0.92))
      kit.sheet(hall, across(s, at - 0.05, at + 0.05).map((l) => [l, soffitM - 0.135] as const), [own.light])
    }
    if (isIsland) {
      kit.sheet(hall, across(s, outerM, wallM).map((l) => [l, trackRoofM] as const), [shade(own.roof, 0.78)])
      kit.sheet(hall, across(s, SLAB_M, wallM).map((l) => [l, floorM] as const), [shade(own.bed, 0.7)])
      drawTrack(kit, hall, s * (farM + nearM), own, hall)
    }
    drawWall(kit, { range: hall, middleM: hall.middleM, lateral: s * wallM, into: s > 0 ? -1 : 1, lowM: isIsland ? 0.6 : hall.topM, highM: isIsland ? trackRoofM : capM, relief: 1 }, style.wall, wall)
    if (isIsland) kit.sheet(hall, [[s * wallM, floorM], [s * wallM, 0.6]], [shade(wall.wall, 0.6)])
    // 两头的端墙，另一条轨道的洞口涂黑
    for (const m of ends) {
      const inward = m === hall.fromM ? 0.02 : -0.02, [l, r] = across(s, SLAB_M, wallM)
      kit.face([m, l, floorM], [m, r, floorM], [m, r, soffitM], [m, l, soffitM], shade(wall.wall, 0.86))
      // 轨道上方抬高的线，自己这一格留给洞口去封，见 exterior-way.ts 的 drawRoomEnd
      const [from, to] = isTall ? [innerM, outerM] : [-ROOM.blindM, wallM]
      kit.face([m, from * s, soffitM], [m, to * s, soffitM], [m, to * s, capM], [m, from * s, capM], shade(wall.wall, 0.8))
      if (isTall && isIsland) kit.face([m, outerM * s, soffitM], [m, wallM * s, soffitM], [m, wallM * s, trackRoofM], [m, outerM * s, trackRoofM], shade(wall.wall, 0.86))
      if (isIsland) {
        const c = s * (farM + nearM), arc = Array.from({ length: 9 }, (_, i) => { const a = Math.PI * i / 8; return [c - Math.cos(a) * 2.35, 1.7 + Math.sin(a) * 2.35] as const })
        for (let i = 1; i < arc.length; i++) { const p = arc[i - 1], q = arc[i]; if (p && q) kit.face([m + inward, p[0], floorM], [m + inward, q[0], floorM], [m + inward, q[0], q[1]], [m + inward, p[0], p[1]], shade(own.dark, 0.35)) }
      }
    }
    drawFurniture(kit, hall, side, own, 5.35)
  }
  // 没有站台的一侧，墙贴着车，凹凸要浅
  for (const s of [-1, 1] as const) if (!hall.sides.some(({ side }) => side === s)) drawWall(kit, { range: hall, middleM: hall.middleM, lateral: s * ROOM.blindM, into: s > 0 ? -1 : 1, lowM: 0.9, highM: trackRoofM, relief: 0.3 }, style.wall, wall)
}

// ---- 露天 ----

function drawOpen(kit: Kit, hall: Hall, paint: Paint, mateKit: Kit | null): void {
  const { trackM, across: far, bypassM, sides } = hall, { style } = hall.design
  const isLow = hall.footAt(hall.middleM) > -2.3, lowM = isLow ? hall.footAt(hall.middleM) - 0.1 : -0.95
  for (const side of sides) {
    const { side: s, nearM, farM, isIsland, roof } = side
    if (hall.tailM > hall.fromM) drawFloor(kit, { ...hall, toM: hall.tailM }, { ...side, farM: farM - TAIL_M, isIsland: false }, paint, -0.42)
    drawFloor(kit, { ...hall, fromM: hall.tailM }, side, paint, -0.42, mateKit)
    const eaveM = isSlimIsland(side) ? 0.9 : 1.95, lat = across(s, nearM + eaveM, isIsland ? farM - eaveM : farM + 0.35)
    drawRoof(kit, { range: roof, middleM: hall.middleM, left: lat[0], right: lat[1], isUnder: false }, style.roof, paint)
    drawFurniture(kit, hall, side, paint, 4.9)
    // 岛的另一边没有轨道可画的，也当外沿收住
    if (!isIsland || trackM === null) { drawDeck(kit, hall, across(s, 4.6, farM + 0.35), lowM, paint); drawOutside(kit, hall, roof, s, farM + 0.15, paint) }
  }
  // 桥面、道床和钢轨由 exterior-way.ts 照对向中线画，这里只接对面的站台
  if (mateKit && trackM !== null && far) drawAcross(mateKit, { ...hall, toM: far.toM }, { ...far, nearM: far.nearM - Math.abs(trackM), farM: far.farM - Math.abs(trackM) }, lowM, paint)
  if (!mateKit && trackM !== null) {
    const s = Math.sign(trackM), at = Math.abs(trackM), nearM = sides[0]?.nearM ?? 1.65, edgeM = far ? far.farM : at + nearM + 1.25
    drawDeck(kit, hall, across(s, 4.6, edgeM + 0.3), lowM, paint)
    if (!far) drawBarrier(kit, hall, s, edgeM, paint)
    if (far) drawAcross(kit, { ...hall, toM: far.toM }, far, null, paint)
    drawTrack(kit, hall, trackM, paint, hall)
  }
  if (bypassM !== null) {
    drawDeck(kit, hall, [4.6, bypassM + 2.2], lowM, paint)
    drawTrack(kit, hall, bypassM, paint, hall)
    drawBarrier(kit, hall, 1, bypassM + 2, paint)
  }
  drawHouse(kit, hall, paint)
}
/** 对面的站台。在左边时离得远，不挡跟车镜头，站棚盖满。deckM 给了就连它底下的桥面一起接出去 */
function drawAcross(kit: Kit, hall: Hall, { side: s, nearM, farM, roof }: NonNullable<Hall['across']>, deckM: number | null, paint: Paint): void {
  if (deckM !== null) drawDeck(kit, hall, across(s, 4.6, farM + 0.3), deckM, paint)
  kit.box(hall, across(s, nearM, farM), [hall.topM - 0.5, hall.topM], paint.floor)
  kit.box(hall, across(s, nearM + 0.3, nearM + 0.4), [-0.42, hall.topM - 0.5], shade(paint.stone, 0.7))
  kit.sheet(hall, across(s, nearM + 0.35, nearM + 0.5).map((l) => [l, hall.topM + 0.012] as const), [paint.edge])
  const lat = across(s, nearM + 1.95, farM + 0.35)
  drawRoof(kit, { range: roof, middleM: hall.middleM, left: lat[0], right: lat[1], isUnder: false }, hall.design.style.roof, paint)
  for (const { fromM } of bays(roof, hall.middleM + 4.8, 9.6)) FURNITURE.post(kit, hall, { side: s, nearM, farM, isIsland: false, blocks: [], roof }, { kind: 'post', fromM: fromM - 0.25, toM: fromM + 0.25, nearM: nearM + 2.55, farM: nearM + 3.05 }, paint, 4.9)
  drawOutside(kit, hall, roof, s, farM + 0.15, paint)
}
/** 接宽的桥面。地面站直接落到地上 */
const drawDeck = (kit: Kit, hall: Hall, lat: readonly [number, number], lowM: number, paint: Paint): void => kit.box(hall, lat, [lowM, -0.42], paint.stone)
function drawBarrier(kit: Kit, range: Range, s: number, at: number, paint: Paint): void {
  kit.box(range, across(s, at, at + 0.26), [-0.42, 0.75], paint.stone)
  kit.box(range, across(s, at - 0.02, at + 0.28), [0.75, 0.86], paint.line)
}
/** 侧式站台的外沿：站棚下面是玻璃屏或整片外墙，露着的一段是栏杆 */
function drawOutside(kit: Kit, hall: Hall, roof: Range, s: -1 | 1, at: number, paint: Paint): void {
  const { topM, design: { style: { wall } } } = hall, bare = { fromM: hall.fromM, toM: hall.toM }, isShell = wall === 'shell', isOpen = wall === 'rail', shut = isOpen ? null : overlap(bare, roof)
  for (const part of shut ? [{ fromM: bare.fromM, toM: shut.fromM }, { fromM: shut.toM, toM: bare.toM }] : [bare]) {
    if (part.toM - part.fromM < 0.5) continue
    for (const h of [0.5, 1.05]) kit.box(part, across(s, at - 0.03, at + 0.03), [topM + h, topM + h + 0.06], paint.accent)
    for (const { fromM } of bays(part, hall.middleM, 2.4)) kit.box({ fromM, toM: fromM + 0.08 }, across(s, at - 0.04, at + 0.04), [topM, topM + 1.05], paint.metal)
  }
  if (!shut) return
  if (isShell) {
    kit.box(shut, across(s, at, at + 0.22), [-1, topM + 0.9], paint.wall)
    kit.box(shut, across(s, at, at + 0.22), [topM + 2.5, 4.9], paint.wall)
    kit.box(shut, across(s, at + 0.05, at + 0.12), [topM + 0.9, topM + 2.5], paint.glass)
    kit.box(shut, across(s, at + 0.2, at + 0.27), [topM + 2.55, topM + 2.8], paint.line)
    for (const { fromM } of bays(shut, hall.middleM, 4.8)) kit.box({ fromM, toM: fromM + 0.5 }, across(s, at - 0.04, at + 0.3), [-1, 4.9], paint.wall)
    return
  }
  kit.box(shut, across(s, at, at + 0.14), [topM, topM + 0.45], paint.wall)
  kit.box(shut, across(s, at + 0.04, at + 0.09), [topM + 0.45, topM + 2.2], paint.glass)
  for (const h of [topM + 1.05, topM + 2.2]) kit.box(shut, across(s, at - 0.02, at + 0.13), [h, h + 0.08], paint.accent)
  for (const { fromM } of bays(shut, hall.middleM, 2.4)) kit.box({ fromM, toM: fromM + 0.09 }, across(s, at - 0.03, at + 0.16), [topM + 0.45, topM + 2.2], paint.metal)
}
