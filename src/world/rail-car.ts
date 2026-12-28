import type { Vec3 } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { RAIL_AT_M } from './rail-gauge.ts'

// 车身上走近才看得清的东西：转向架、车钩、风挡、车下箱体、空调机组、门槛门罩、侧面的显示屏。
// 都是地铁车常见的样子，尺寸和个数是示意，不照任何一种真车；侧屏里不写字，真实显示内容没有资料。
// 坐标和车体相同：x 向右，y 离轨面，z 往后，原点在车中。

type Span = readonly [number, number]
type Quad = readonly [Vec3, Vec3, Vec3, Vec3]
/** 四个点从正面看逆时针 */
export type Panel = (corners: Quad, face: Finish) => void
type Side = 'top' | 'bottom' | 'front' | 'back' | 'right' | 'left'

const LOOK = {
  frame: finish(0x4c5356, 0.8), wheel: finish(0x7a7f81, 0.5), tread: finish(0x8f9596, 0.35), axle: finish(0x50575a, 0.7), spring: finish(0x1b1e1f, 0.9), box: finish(0x5a6365, 0.8), lid: finish(0x808a8c, 0.65), seam: finish(0x14181a, 0.85), trim: finish(0x828e91, 0.4), lens: finish(0xc98a34, 0.35),
  slot: finish(0x181b1c, 0.9), unit: finish(0x596163, 0.7), fan: finish(0x1f2324, 0.9), bellows: finish(0x202425, 0.95), rib: finish(0x32383a, 0.9), coupler: finish(0x5d6466, 0.5), sill: finish(0x9aa1a2, 0.4), screen: finish(0x120f0a, 0.3), amber: finish(0xd08a2a, 0.6, 0, 0.55),
} as const

/** 长方体里指定的几面。看不见的面不画，省下来给别处 */
export function crate(panel: Panel, [x0, x1]: Span, [y0, y1]: Span, [z0, z1]: Span, face: Finish, sides: readonly Side[]): void {
  const faces: Readonly<Record<Side, Quad>> = {
    top: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], bottom: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    back: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], front: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
    right: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], left: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
  }
  for (const side of sides) panel(faces[side], face)
}
const out = (side: number, from: number, to: number): Span => (side < 0 ? [-to, -from] : [from, to])
const outer = (side: number): Side => (side < 0 ? 'left' : 'right')

const WHEEL = { radiusM: 0.42, halfM: 0.065, wheelbaseM: 2.5, count: 10 } as const
/** 踏面磨得亮，朝外的轮面暗一些。朝里的一面和车底挡住的顶上几块不画 */
function drawWheel(panel: Panel, side: number, z: number): void {
  const { radiusM: r, halfM, count } = WHEEL, x = side * RAIL_AT_M
  const at = (k: number, across: number): Vec3 => { const a = (k / count + 0.05) * 2 * Math.PI; return [x + across * halfM, r + r * Math.sin(a), z + r * Math.cos(a)] }
  for (let k = 0; k < count; k++) if (k < 1 || k > 3) panel([at(k, -1), at(k, 1), at(k + 1, 1), at(k + 1, -1)], LOOK.tread)
  for (let k = 0; k < count / 2 - 1; k++) {
    const a = at(k, side), b = at(k + 1, side), c = at(count - 2 - k, side), d = at(count - 1 - k, side)
    panel(side > 0 ? [d, c, b, a] : [a, b, c, d], LOOK.wheel)
  }
}

/** 两根中间下凹的侧梁，四个轴箱，中央一对空气弹簧，横梁和牵引电机只露个底 */
export function drawBogie(put: Panel, z: number, drawnInM = 0): void {
  // 轨距窄的车，轮子连着侧梁一起往里收，照 1435 mm 的画完再挪
  const inward = ([x, y, own]: Vec3): Vec3 => [x - Math.sign(x) * drawnInM, y, own], panel: Panel = drawnInM === 0 ? put : ([a, b, c, d], face) => put([inward(a), inward(b), inward(c), inward(d)], face)
  const half = WHEEL.wheelbaseM / 2
  for (const side of [-1, 1]) {
    const x = out(side, 0.93, 1.1), seen = [outer(side), 'top', 'front', 'back'] as const
    crate(panel, x, [0.3, 0.52], [z - 0.62, z + 0.62], LOOK.frame, [outer(side), 'bottom', 'top'])
    for (const end of [-1, 1]) {
      const near = z + end * 0.62, far = z + end * 1.02, xo = side * 1.1, slope: Quad = side * end > 0 ? [[xo, 0.48, far], [xo, 0.3, near], [xo, 0.52, near], [xo, 0.7, far]] : [[xo, 0.3, near], [xo, 0.48, far], [xo, 0.7, far], [xo, 0.52, near]]
      panel(slope, LOOK.frame)
      crate(panel, x, [0.5, 0.7], end < 0 ? [z - 1.72, z - 1.02] : [z + 1.02, z + 1.72], LOOK.frame, [outer(side), 'top', end < 0 ? 'front' : 'back'])
      const axle = z + end * half
      crate(panel, out(side, 0.96, 1.18), [0.28, 0.5], [axle - 0.15, axle + 0.15], LOOK.axle, [outer(side), 'front', 'back', 'bottom'])
      drawWheel(panel, side, axle)
    }
    crate(panel, out(side, 0.72, 1.16), [0.54, 0.9], [z - 0.26, z + 0.26], LOOK.spring, seen.slice(0, 1).concat('front', 'back'))
  }
  crate(panel, [-0.93, 0.93], [0.34, 0.52], [z - 0.3, z + 0.3], LOOK.frame, ['bottom', 'front', 'back'])
}

/** 两个转向架之间挂着的箱子：长短高低不一，朝外的一面有盖板和百叶。逆变器、制动、蓄电池各是哪一个没有资料，不标 */
const CRATES = [{ at: -0.36, longM: 0.26, lowM: 0.42, slots: 3 }, { at: -0.06, longM: 0.2, lowM: 0.36, slots: 0 }, { at: 0.2, longM: 0.17, lowM: 0.5, slots: 2 }, { at: 0.42, longM: 0.12, lowM: 0.44, slots: 0 }] as const
export function drawUnderfloor(panel: Panel, roomM: number, halfM: number, skirtM: number): void {
  for (const { at, longM, lowM, slots } of CRATES) {
    const z = at * roomM, half = longM * roomM / 2, x = halfM - 0.16
    crate(panel, [-x, x], [lowM, skirtM + 0.02], [z - half, z + half], LOOK.box, ['left', 'right', 'front', 'back'])
    for (const side of [-1, 1]) {
      const face = out(side, x, x + 0.012)
      crate(panel, face, [lowM + 0.06, skirtM - 0.05], [z - half * 0.8, z + half * 0.8], LOOK.lid, [outer(side)])
      for (let i = 0; i < slots; i++) crate(panel, out(side, x, x + 0.02), [lowM + 0.12, skirtM - 0.12], [z + (i - slots / 2 + 0.2) * half * 0.5, z + (i - slots / 2 + 0.7) * half * 0.5], LOOK.slot, [outer(side)])
    }
  }
}

/** 两节之间：折棚风挡上的一道棱，底下半截车钩。相邻两节各出一半。车厢不贯通的只有车钩 */
export function drawCoupling(panel: Panel, end: -1 | 1, lengthM: number, halfM: number, isSplit = false): void {
  const edge = end * lengthM / 2, back = edge - end * 0.13, x = halfM - 0.29, z: Span = end < 0 ? [edge, back] : [back, edge], away = end < 0 ? 'back' : 'front'
  if (!isSplit) crate(panel, [-x, x], [0.86, 3.27], [z[0] + 0.03, z[1] - 0.03], LOOK.rib, ['left', 'right', 'top', away])
  crate(panel, [-0.13, 0.13], [0.56, 0.8], end < 0 ? [edge, edge + 0.95] : [edge - 0.95, edge], LOOK.coupler, ['left', 'right', 'bottom'])
}

/** 车顶一台机组：盖板、两个风扇口、两侧进风百叶 */
export function drawCooler(panel: Panel, z: number, topM: number): void {
  const highM = topM + 0.1
  crate(panel, [-0.95, 0.95], [topM - 0.12, highM], [z - 1.75, z + 1.75], LOOK.unit, ['top', 'left', 'right', 'front', 'back'])
  for (const by of [-0.75, 0.75]) {
    const spot = (k: number): Vec3 => { const a = (k + 0.5) / 8 * 2 * Math.PI; return [0.46 * Math.cos(a), highM + 0.008, z + by - 0.46 * Math.sin(a)] }
    for (const [a, b, c, d] of [[0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7]] as const) panel([spot(a), spot(b), spot(c), spot(d)], LOOK.fan)
  }
  for (const side of [-1, 1]) crate(panel, out(side, 0.95, 0.957), [topM - 0.03, topM + 0.06], [z - 1.5, z + 1.5], LOOK.fan, [outer(side)])
}

/** 门洞上面的导轨罩、下面的门槛踏板 */
export function drawDoorTrim(panel: Panel, z: number, halfM: number, door: { readonly widthM: number; readonly bottomM: number; readonly topM: number }): void {
  for (const side of [-1, 1]) {
    const half = door.widthM / 2
    crate(panel, out(side, halfM, halfM + 0.055), [door.topM + 0.045, door.topM + 0.1], [z - half - 0.7, z + half + 0.7], LOOK.box, [outer(side), 'top'])
    crate(panel, out(side, halfM, halfM + 0.05), [door.bottomM - 0.1, door.bottomM - 0.045], [z - half, z + half], LOOK.sill, [outer(side), 'top'])
  }
}

/** 侧面一块小显示屏：亮着一行点，不写字 */
export function drawSideDisplay(panel: Panel, z: number, halfM: number): void {
  for (const side of [-1, 1]) {
    crate(panel, out(side, halfM, halfM + 0.018), [2.87, 3.0], [z - 0.42, z + 0.42], LOOK.screen, [outer(side)])
    crate(panel, out(side, halfM, halfM + 0.022), [2.915, 2.955], [z - 0.3, z + 0.3], LOOK.amber, [outer(side)])
  }
}

/**
 * 车身两侧的线条：车窗的压条、窗中间的立柱和上面能开的小窗、门洞四周的黑缝、门上方的指示灯、车体上下两道折边。
 * 压条宽窄是示意。门灯只画灯罩，不亮：真车什么时候亮什么颜色没有资料。
 */
export function drawSideLines(panel: Panel, doors: readonly number[], lengthM: number, halfM: number, door: { readonly widthM: number; readonly bottomM: number; readonly topM: number }): void {
  const lowM = 1.94, highM = 2.83, half = door.widthM / 2
  for (const side of [-1, 1]) {
    const plate = (z: Span, y: Span, face: Finish, proudM = 0.02): void => crate(panel, out(side, halfM, halfM + proudM), y, z, face, [outer(side)])
    doors.forEach((z, i) => {
      for (const by of [-1, 1]) { const a = z + by * (half + 0.02), b = z + by * (half + 0.065); plate([Math.min(a, b), Math.max(a, b)], [door.bottomM - 0.04, door.topM + 0.04], LOOK.seam) }
      plate([z - 0.09, z + 0.09], [door.topM + 0.12, door.topM + 0.18], LOOK.lens, 0.03)
      const next = doors[i + 1]
      if (next === undefined) return
      const from = z + half + 0.62, to = next - half - 0.62
      if (to - from < 0.6) return
      for (const at of [from, to]) plate([at - 0.04, at + 0.04], [lowM - 0.04, highM + 0.04], LOOK.trim)
      for (const y of [lowM, highM]) plate([from, to], [y - 0.036, y + 0.036], LOOK.trim)
      if (to - from > 1.8) plate([(from + to) / 2 - 0.03, (from + to) / 2 + 0.03], [lowM, highM], LOOK.seam)
      plate([from + 0.03, to - 0.03], [2.53, 2.575], LOOK.trim, 0.018)
    })
    const end = lengthM / 2 - 0.27
    plate([-end, end], [3.1, 3.125], LOOK.seam, 0.012)
    plate([-end, end], [0.97, 0.99], LOOK.seam, 0.012)
    for (const at of [-end + 0.35, end - 0.35]) plate([at - 0.01, at + 0.01], [0.9, 3.1], LOOK.seam, 0.012)
  }
}
