import { balconyAt, dice, isStair, shopFront, storeysOf, type Body, type Wall } from './building-body.ts'
import type { Look } from './building-styles.ts'
import { BUILT, HERE, inkOf } from './city-style.ts'
import type { Span } from '../line/street-style.ts'
import type { Flat } from './city-geometry.ts'
import { isWithin, spotIn, toEdgeM } from './building-shape.ts'

// 走近了才有的真东西：阳台、空调外机、防盗窗、雨水管、店招、雨篷、门头，和屋顶上的机房、水箱、太阳能、冷却塔。
// 墙上的位置和着色器画的窗格是同一套算法，所以凸出来的东西收回墙里时，正好和画的那一份重合。全是示意。

/** box 五个面，tray 是敞口的阳台，drum 是圆桶 */
export const SHAPES = ['box', 'tray', 'drum'] as const
export type Shape = typeof SHAPES[number]
export const TRIANGLES: Readonly<Record<Shape, number>> = { box: 10, tray: 16, drum: 22 }
/** 着色器按编号画表面 */
export const KIND = { plain: 0, cooler: 1, closed: 2, tray: 3, grille: 4, sign: 5, awning: 6, solar: 7, door: 8, cloth: 9, fan: 10, vent: 11, glass: 12, green: 13, dormer: 14, billboard: 15, water: 16, /** 透空的铁栏杆、铁楼梯，只有自己写了资料的城用 */ iron: 17 } as const
/** 每件 16 个数：x、z、y、朝向；宽、高、伸出多远、多远以内看得见；楼号、种类、骰子、前沿降多少（圆桶是 -1）；颜色和离墙多远。立在屋面上的种类加 100 */
export const PART_FLOATS = 16
export interface Group {
  readonly shape: Shape; readonly count: number; readonly data: Float32Array
  /** 这一组的中心和半径，算远近用 */ readonly x: number; readonly y: number; readonly z: number; readonly radiusM: number; readonly seenM: number
  /** 贴着哪面墙：朝外的方向和墙上一点。屋顶上的没有，四面都看得见 */ readonly outX: number; readonly outZ: number; readonly onWall: boolean
}

type Rgb = readonly [number, number, number]
interface Part { readonly shape?: Shape; readonly kind?: number; readonly right: number; readonly y: number; readonly w: number; readonly h: number; readonly d: number; readonly seenM: number; readonly seed?: number; readonly tilt?: number; readonly offM?: number; readonly color: Rgb }
const WHITE: Rgb = [0.88, 0.88, 0.86], STEEL: Rgb = [0.66, 0.68, 0.69], DARK: Rgb = [0.34, 0.36, 0.38], STONE: Rgb = [0.78, 0.76, 0.71]
const dim = ([r, g, b]: Rgb, by: number): Rgb => [r * by, g * by, b * by]
const SIGNS: readonly Rgb[] = [[0.68, 0.27, 0.22], [0.2, 0.42, 0.46], [0.83, 0.6, 0.26], [0.25, 0.42, 0.31], [0.24, 0.32, 0.46], [0.86, 0.83, 0.75], [0.42, 0.28, 0.23], [0.55, 0.24, 0.32], [0.3, 0.33, 0.35]]
const AWNINGS: readonly Rgb[] = [[0.72, 0.36, 0.28], [0.3, 0.5, 0.42], [0.36, 0.46, 0.6], [0.82, 0.74, 0.58]]
const inkAt = (own: string): Rgb => { const v = inkOf(own); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255] }
const kindOf = (name = 'plain'): number => KIND[name as keyof typeof KIND] // 名字由 street-style-check.ts 查
const pickOne = <T>(list: readonly T[], share: number): T => list[Math.min(list.length - 1, Math.floor(share * list.length))] as T // 上面几张表都不空
/** 一间铺面多宽 */
export const SHOP_M = 4.8
/** 没有铺面的底层，一樘落地窗多宽 */
export const HALL_M = 3.2
/** 行人从中线往外散开多少，连身子，见 street-people.ts；门前的台阶最深多少 */
const ASIDE_M = 1.05, STEPS_M = 1.7
/** 这一栋挂哪几套附件：自己这一类的，加上所在地方的，如时报广场的广告牌 */
function kitOf({ look, x, z }: Body): readonly string[] {
  if (!BUILT || !look.own) return []
  return [...look.own.kit, ...(BUILT.places ?? []).flatMap(({ from: [ax, az], to: [bx, bz], reachM, kit }) => { const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(ax + dx * t - x, az + dz * t - z) < reachM ? kit : [] })]
}
/** 几层并成一组：高楼上半截离得远，不跟着下半截一起画 */
const BAND = 5

class Kit {
  readonly made = new Map<string, { shape: Shape; seenM: number; data: number[]; west: number; east: number; north: number; south: number; low: number; high: number }>()
  add(key: string, id: number, at: Flat, turnRad: number, { shape = 'box', kind = 0, y, w, h, d, seenM, seed = 0, tilt = 0, offM = 0, color }: Omit<Part, 'right'>): void {
    const name = `${key}:${shape}:${seenM > 220 ? 2 : seenM > 100 ? 1 : 0}`
    let own = this.made.get(name)
    if (!own) this.made.set(name, own = { shape, seenM: 0, data: [], west: Infinity, east: -Infinity, north: Infinity, south: -Infinity, low: Infinity, high: -Infinity })
    own.data.push(at.x, at.z, y, turnRad, w, h, d, seenM, id, kind, seed, shape === 'drum' ? -1 : tilt, color[0], color[1], color[2], offM)
    own.seenM = Math.max(own.seenM, seenM)
    own.west = Math.min(own.west, at.x); own.east = Math.max(own.east, at.x); own.north = Math.min(own.north, at.z); own.south = Math.max(own.south, at.z)
    own.low = Math.min(own.low, y); own.high = Math.max(own.high, y + h)
  }
  groups(wall: Wall | null): Group[] {
    return [...this.made.values()].map(({ shape, seenM, data, west, east, north, south, low, high }) => ({
      shape, seenM, count: data.length / PART_FLOATS, data: Float32Array.from(data), x: (west + east) / 2, y: (low + high) / 2, z: (north + south) / 2, radiusM: Math.hypot(east - west, high - low, south - north) / 2 + 2.5, outX: wall?.outX ?? 0, outZ: wall?.outZ ?? 0, onWall: wall !== null,
    }))
  }
}

export function wallGroups(body: Body, id: number): Group[] { return body.walls.flatMap((wall) => (wall.lengthM < 1.6 ? [] : oneWall(body, id, wall))) }
/** 铺面上头一层的阳台拆了，招牌才有地方 */
const isOverShop = ({ hasShops }: Wall, { groundM }: Look, storey: number): boolean => hasShops && groundM < 0.5 && storey === 1
function oneWall(body: Body, id: number, wall: Wall): Group[] {
  const { look, seed, baseM, topM } = body, { style, storeyM, groundM, wall: skin, trim } = look, { a, b, lengthM, role, index, bays } = wall, kit = new Kit(), turnRad = Math.atan2(b.z - a.z, b.x - a.x), storeys = storeysOf(body), bayM = lengthM / Math.max(1, bays), highM = topM - baseM
  const put = (part: Part, band = 0): void => { if (part.right < 0.05 || part.right > lengthM - 0.05) return; const t = part.right / lengthM; kit.add(`${band}`, id, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, turnRad, { ...part, y: baseM + part.y }) }
  const roll = (i: number, j: number, use: number): number => dice(i + index * 97, j, seed * 16 + use)
  const isHome = style === 'slab' || style === 'tower' || style === 'lane' || style === 'house' || style === 'shop', isOld = !look.own && look.wear > 0.55, dye = (own: string): Rgb => (own === 'wall' ? skin : own === 'trim' ? trim : inkAt(own))

  // 资料里写的附件：一格一格放。人行道窄的地方，门前的台阶和雨棚往回收，行人走的一条让出来
  const shyOf = (y: number, d: number): number => (d > 0.4 && y < 2.4 && wall.gapM !== undefined ? d * Math.max(0.05, Math.min(1, (wall.gapM - (HERE?.roads.walk.lineM ?? 1.4) - ASIDE_M) / STEPS_M)) : d)
  for (const { on, every, floors, share = 1, luck = 0, each, leastM = 3, kind, shape, x = [0, 0], y, w, h, d, off, tilt, pick, seenM, color } of kitOf(body).flatMap((name) => BUILT?.wallKits[name]?.pieces ?? [])) {
    if (!on.includes(`${role}`) || lengthM < leastM || baseM > 0) continue
    const cells = every === 0 ? bays : every ? Math.max(1, Math.round(lengthM / every)) : 1, cellM = lengthM / cells, [from, to] = floors ? [floors[0], storeys - floors[1]] : [0, 1], tallM = floors ? storeyM : highM, sized = ([part, moreM]: Span, all: number): number => part * all + moreM
    for (let i = 0; i < cells; i++) for (let j = from; j < to; j++) if (roll(i, each ? j : 0, 100 + luck) < share && (floors || sized(y, tallM) + sized(h, tallM) < highM + 1.5) && !(wall.hasShops && j === 0 && (floors || luck > 0))) put({ kind: kindOf(kind), right: (i + 0.5) * cellM + sized(x as Span, cellM), y: (floors ? groundM + j * storeyM : 0) + sized(y, tallM), w: sized(w, cellM), h: sized(h, tallM), d: shyOf(y[1], d), seenM, seed: pick ?? roll(i, j, 99), color: color === 'sign' ? pickOne(HERE ? HERE.shops.signs.map(inkAt) : SIGNS, roll(i, j, 98)) : dye(color), ...(shape && { shape }), ...(off && { offM: off }), ...(tilt && { tilt }) }, floors ? Math.floor(j / BAND) : 0)
  }

  // 一扇窗一扇窗来
  if (role !== 3 && style !== 'office' && style !== 'works' && style !== 'crown') for (let j = 0; j < storeys; j++) for (let i = 0; i < bays; i++) {
    if (wall.hasShops && groundM < 0.5 && j === 0) continue // 底层是铺面
    const y = groundM + j * storeyM, middle = (i + 0.5) * bayM, start = isOverShop(wall, look, j) ? null : balconyAt(body, wall, i), band = Math.floor(j / BAND), wide = look.wide * bayM * (role === 2 && isHome ? 0.6 : 1), low = y + look.sill * storeyM, tall = look.tall * storeyM
    if (role === 2 && isHome && roll(i, 0, 1) < 0.5) continue // 山墙上只有几列窗，和着色器一致
    if (start !== null) {
      if (start !== i) continue
      const w = look.span * bayM - 0.24, right = (i + look.span / 2) * bayM, isClosed = roll(i, j, 2) < look.closed
      if (isClosed) put({ kind: KIND.closed, right, y: y - 0.1, w, h: storeyM - 0.02, d: 1.25, seenM: 190, seed: roll(i, j, 3), color: roll(i, j, 4) < 0.3 ? dim(skin, 1.03) : trim }, band)
      else {
        put({ shape: 'tray', kind: KIND.tray, right, y: y - 0.12, w, h: 1.2, d: 1.3, seenM: 190, seed: roll(i, j, 3), color: roll(0, 0, 5) < 0.5 ? trim : dim(skin, 1.05) }, band)
        if (roll(i, j, 6) < 0.42) put({ kind: KIND.cloth, right, y: y + 1.15, w: w * 0.86, h: 0.95, d: 0.03, offM: 1.15, seenM: 90, seed: roll(i, j, 7), color: WHITE }, band)
      }
      continue
    }
    if (isStair(body, wall, i)) {
      if (j === 0 && baseM === 0) {
        put({ kind: KIND.door, right: middle, y: 0, w: 1.7, h: 2.3, d: 0.16, seenM: 150, seed: roll(i, 0, 8), color: isOld ? [0.36, 0.42, 0.4] : DARK })
        put({ right: middle, y: 2.5, w: 2.6, h: 0.16, d: 1.3, seenM: 170, color: trim })
        put({ right: middle, y: 0, w: 2.4, h: 0.16, d: 1.1, seenM: 90, color: STONE })
      }
      continue
    }
    if (y + storeyM > highM + 0.3) continue
    if (isHome || style === 'school' || style === 'public') put({ right: middle, y: low - 0.09, w: wide + 0.22, h: 0.09, d: 0.13, seenM: 75, color: dim(trim, 0.98) }, band)
    if (style === 'tower' && !look.own && role === 0 && dice(seed, 3, 5) < 0.5 && i % 2 === 0) { put({ kind: KIND.closed, right: middle, y: low - 0.2, w: wide + 0.16, h: tall + 0.4, d: 0.55, seenM: 130, seed: roll(i, j, 3), color: trim }, band); continue }
    if (isHome && isOld && j < 6 && roll(i, j, 9) < 0.38) put({ kind: KIND.grille, right: middle, y: low - 0.06, w: wide + 0.12, h: tall + 0.12, d: 0.42, seenM: 105, seed: roll(i, j, 3), color: roll(i, j, 10) < 0.5 ? STEEL : [0.56, 0.5, 0.45] }, band)
    else if (roll(i, j, 11) < look.cooled) {
      put({ kind: KIND.cooler, right: Math.min(lengthM - 0.5, middle + wide * 0.5 - 0.1), y: y + 0.08, w: 0.84, h: 0.58, d: 0.36, seenM: 125, seed: roll(i, j, 12), color: dim(WHITE, 0.9 + 0.1 * roll(i, j, 13)) }, band)
      put({ right: middle + wide * 0.5 + 0.38, y: y + 0.4, w: 0.05, h: storeyM * 0.62, d: 0.06, seenM: 60, color: STONE }, band)
    } else if (isHome && !look.own && role === 0 && !(style === 'tower') && roll(i, j, 14) < 0.3) {
      put({ kind: KIND.cloth, right: middle, y: low - 0.75, w: wide * 1.05, h: 0.9, d: 0.03, offM: 0.95, seenM: 85, seed: roll(i, j, 7), color: WHITE }, band)
      for (const side of [-0.5, 0.5]) put({ right: middle + wide * side, y: low + 0.14, w: 0.04, h: 0.04, d: 1.1, seenM: 60, color: STEEL }, band)
    }
  }

  // 雨水管、腰线、竖线条
  if (!look.own && (isHome || style === 'school' || style === 'works')) for (let k = 0; k * 11.5 < lengthM - 3; k++) put({ right: Math.min(lengthM - 0.2, Math.round((k * 11.5 + 0.1) / bayM) * bayM + 0.16), y: 0, w: 0.12, h: highM, d: 0.13, seenM: 120, color: roll(k, 0, 15) < 0.5 ? dim(skin, 0.9) : STEEL })
  if (role !== 3 && (style === 'slab' || style === 'school' || style === 'hospital' || style === 'public') && baseM === 0) for (let j = style === 'slab' ? 1 : 0; j <= storeys; j += style === 'slab' ? 2 : 1) put({ right: lengthM / 2, y: Math.min(highM - 0.2, groundM + j * storeyM - 0.1), w: lengthM + 0.1, h: 0.16, d: style === 'public' ? 0.35 : 0.1, seenM: 210, color: trim }, Math.floor(j / BAND))
  if (style === 'tower' && role !== 3) for (let i = 0; i <= bays; i += Math.max(2, look.period)) put({ right: Math.min(lengthM - 0.2, Math.max(0.2, i * bayM)), y: groundM, w: 0.32, h: highM - groundM + look.parapetM, d: 0.34, seenM: 360, color: trim })
  if (style === 'public') for (let i = 0; i <= bays; i++) put({ right: Math.min(lengthM - 0.25, Math.max(0.25, i * bayM)), y: 0, w: 0.42, h: highM - 0.2, d: 0.42, seenM: 240, color: dim(skin, 1.05) })
  // 教学楼背面一层一条外廊
  if (style === 'school' && role === 1) for (let j = 1; j < storeys; j++) put({ shape: 'tray', kind: KIND.tray, right: lengthM / 2, y: j * storeyM - 0.15, w: lengthM - 0.4, h: 1.25, d: 1.9, seenM: 240, seed: 0.1, color: trim })

  if (style === 'office' && role !== 3) {
    const every = lengthM > 46 ? 2 : 1
    for (let i = 0; i <= bays; i += every) for (let k = 0; k * 60 < highM - groundM; k++) put({ right: i * bayM, y: groundM + k * 60, w: 0.09, h: Math.min(60, highM - groundM - k * 60) + look.parapetM * 0.5, d: 0.2, seenM: 165, color: trim }, k)
    for (let j = 0; j <= storeys; j += 1) put({ right: lengthM / 2, y: Math.min(highM - 0.1, groundM + j * storeyM - 0.1), w: lengthM, h: 0.14, d: 0.12, seenM: 150, color: trim }, Math.floor(j / BAND))
    // 裙房的石头柱子和一道腰线，把底层和上面的幕墙分开
    if (baseM === 0 && groundM > 0.5) {
      put({ right: lengthM / 2, y: groundM - 0.62, w: lengthM, h: 0.62, d: 0.34, seenM: 300, color: STONE })
      for (let i = 0; i <= Math.floor(lengthM / HALL_M / 2); i++) put({ right: Math.min(lengthM - 0.4, Math.max(0.4, i * HALL_M * 2)), y: 0, w: 0.7, h: groundM - 0.62, d: 0.42, seenM: 260, color: STONE })
    }
    if (baseM === 0 && role < 2) {
      put({ right: lengthM / 2, y: 4.4, w: Math.min(11, lengthM * 0.5), h: 0.4, d: 3.4, seenM: 340, color: trim })
      for (const side of [-0.45, 0.45]) put({ right: lengthM / 2 + Math.min(11, lengthM * 0.5) * side, y: 0, w: 0.4, h: 4.4, d: 0.4, offM: 2.8, seenM: 200, color: STEEL })
      // 雨篷下一排灯带、门斗、两级台阶
      put({ right: lengthM / 2, y: 4.8, w: Math.min(11, lengthM * 0.5) * 0.96, h: 0.16, d: 3.1, seenM: 160, color: STEEL })
      put({ kind: KIND.glass, right: lengthM / 2, y: 0.24, w: Math.min(4.4, lengthM * 0.3), h: 3, d: 1.5, seenM: 220, color: [0.6, 0.71, 0.75] })
      put({ right: lengthM / 2, y: 0, w: Math.min(12, lengthM * 0.55), h: 0.12, d: 4, seenM: 150, color: STONE })
      put({ right: lengthM / 2, y: 0.12, w: Math.min(11, lengthM * 0.5), h: 0.12, d: 3.5, seenM: 120, color: STONE })
    }
  }

  // 沿街铺面：一间一块招牌，雨篷、台阶、隔墙、空调
  const units = wall.hasShops ? Math.max(1, Math.floor(lengthM / SHOP_M + 0.5)) : 0, { openM, signM } = shopFront(look)
  for (let k = 0; k < units; k++) {
    const w = lengthM / units, right = (k + 0.5) * w, color = pickOne(HERE ? HERE.shops.signs.map(inkAt) : SIGNS, roll(k, 0, 20))
    put({ kind: KIND.sign, right, y: openM, w: w - 0.16, h: signM, d: 0.3, seenM: 330, seed: roll(k, 0, 21), color })
    put({ right: k * w + 0.16, y: 0, w: 0.34, h: openM, d: 0.24, seenM: 130, color: dim(skin, 0.92) })
    put({ right, y: 0, w: w - 0.1, h: 0.15, d: 0.7, seenM: 90, color: STONE })
    if (roll(k, 0, 22) < (HERE?.shops.awning ?? 0.36)) put({ kind: KIND.awning, right, y: openM - 0.6, w: w - 0.5, h: 0.62, d: 1.35, tilt: 0.86, seenM: 200, seed: roll(k, 0, 23), color: pickOne(HERE ? HERE.shops.awnings.map(inkAt) : AWNINGS, roll(k, 0, 24)) })
    if (!HERE && roll(k, 0, 25) < 0.6) put({ kind: KIND.cooler, right: right + w * 0.25, y: openM + signM + 0.12, w: 0.9, h: 0.62, d: 0.4, seenM: 130, seed: roll(k, 0, 26), color: WHITE })
    if (roll(k, 0, 29) < 0.24) put({ kind: KIND.sign, right: k * w + w * 0.22, y: 0.04, w: 0.62, h: 1.25, d: 0.3, offM: 1, seenM: 110, seed: roll(k, 0, 36), color: dim(color, 1.08) })
    if (roll(k, 0, 27) < 0.3) put({ kind: KIND.sign, right: k * w + w * 0.9, y: openM - 0.6, w: 0.12, h: 0.7, d: 0.75, seenM: 120, seed: roll(k, 0, 28), color: dim(color, 1.1) })
  }

  if (style === 'mall' && role < 2 && lengthM > 14) {
    put({ right: lengthM / 2, y: 4.5, w: Math.min(16, lengthM * 0.45), h: 0.5, d: 3, seenM: 360, color: trim })
    for (let k = 0; k < Math.floor(lengthM / 9); k++) if (roll(k, 0, 30) < 0.55) put({ kind: KIND.billboard, right: (k + 0.5) * 9, y: 6, w: 5.6, h: Math.max(2, Math.min(5, highM - 7.5)), d: 0.35, seenM: 420, seed: roll(k, 0, 31), color: pickOne(SIGNS, roll(k, 0, 32)) })
    for (let i = 0; i <= bays; i++) put({ right: Math.min(lengthM - 0.4, Math.max(0.4, i * bayM)), y: 0, w: 0.7, h: 4.9, d: 0.5, seenM: 230, color: dim(skin, 0.95) })
  }
  if (style === 'hospital' && role === 0 && lengthM > 16) put({ right: lengthM * 0.5, y: 3.9, w: 12, h: 0.45, d: 5, seenM: 360, color: trim })
  if (style === 'works' && role < 2) for (let k = 0; k * 17 < lengthM - 8; k++) {
    put({ right: k * 17 + 6, y: 4.6, w: 5.6, h: 0.18, d: 1.6, seenM: 230, color: trim })
    if (roll(k, 0, 33) < 0.5) put({ kind: KIND.cooler, right: k * 17 + 12, y: 0.2, w: 1.7, h: 1.3, d: 0.9, seenM: 180, seed: roll(k, 0, 34), color: WHITE })
    if (roll(k, 0, 35) < 0.4) put({ right: k * 17 + 14, y: 1, w: 0.7, h: highM - 0.6, d: 0.7, seenM: 230, color: STEEL })
  }
  if (style === 'lane' && !look.own && role === 0 && baseM === 0) for (let i = 0; i < bays; i += 3) {
    // 石库门：石头门框、黑门，上面一道门楣
    const right = (i + 0.5) * bayM + bayM * 0.5
    if (right > lengthM - 1.2) continue
    put({ kind: KIND.door, right, y: 0, w: 1.5, h: 2.5, d: 0.1, seenM: 140, seed: 0.05, color: [0.2, 0.19, 0.19] })
    for (const side of [-0.92, 0.92]) put({ right: right + side, y: 0, w: 0.32, h: 2.7, d: 0.26, seenM: 160, color: STONE })
    put({ right, y: 2.7, w: 2.4, h: 0.5, d: 0.34, seenM: 170, color: STONE })
    put({ right, y: 3.2, w: 1.7, h: 0.32, d: 0.26, seenM: 170, color: dim(STONE, 0.94) })
  }
  if (style === 'house' && !look.own && role === 0) {
    put({ kind: KIND.door, right: lengthM / 2, y: 0, w: 1.3, h: 2.3, d: 0.12, seenM: 130, seed: 0.3, color: [0.45, 0.31, 0.25] })
    put({ right: lengthM / 2, y: 2.6, w: 2.6, h: 0.14, d: 1.4, seenM: 160, color: trim })
    if (storeysOf(body) > 1) put({ shape: 'tray', kind: KIND.tray, right: lengthM / 2, y: storeyM - 0.1, w: lengthM * 0.55, h: 1.1, d: 1.3, seenM: 200, seed: 0.9, color: trim })
  }
  return kit.groups(wall)
}

/** 屋顶上的东西。从高架上看，屋顶比墙还显眼，所以远得多就开始画 */
export function roofGroups(body: Body, id: number): Group[] {
  const { look, frame, outer, holes, topM, seed } = body, { style, trim, wall: skin, roof } = look, kit = new Kit(), { wideM, deepM, turnRad } = frame, roll = (use: number, i = 0): number => dice(seed, i + 500, use), taken: (Flat & { readonly reachM: number })[] = []
  const put = (right: number, down: number, part: Omit<Part, 'right' | 'y'> & { readonly up?: number; readonly turn?: number }): void => {
    // 贴着墙的件从背面中点往外长，立着的件也照这个摆，所以往后挪半个进深
    const { up = 0, turn = 0 } = part, isRound = part.shape === 'drum', c = Math.cos(turn), s = Math.sin(turn), back = isRound ? 0 : part.d / 2, at = spotIn(frame, right + s * back, down - c * back)
    kit.add('roof', id, at, turnRad + turn, { ...part, kind: (part.kind ?? 0) + 100, y: topM + up })
  }
  /** 整块都在屋面里、离边够远、不和别的叠 */
  const isFree = (right: number, down: number, w: number, d: number, clearM = 0.9): boolean => {
    const at = spotIn(frame, right, down), reachM = Math.hypot(w, d) / 2
    // 长的隔几米查一点，中间有缺口、有院子也漏不掉
    const n = Math.max(1, Math.ceil(w / 4)), k = Math.max(1, Math.ceil(d / 4))
    for (let i = 0; i <= n; i++) for (let j = 0; j <= k; j++) { const spot = spotIn(frame, right + (i / n - 0.5) * w, down + (j / k - 0.5) * d); if (!isWithin(outer, spot) || toEdgeM(outer, spot) <= clearM || holes.some((hole) => isWithin(hole, spot))) return false }
    if (taken.some((own) => Math.hypot(own.x - at.x, own.z - at.z) < (own.reachM + reachM) * 0.86)) return false
    taken.push({ ...at, reachM })
    return true
  }
  /** 随机试几处，放得下就放 */
  const scatter = (count: number, use: number, w: number, d: number, place: (right: number, down: number, i: number) => void): void => {
    for (let i = 0; i < count; i++) { const right = (roll(use, i * 2) - 0.5) * (wideM - w - 1), down = (roll(use, i * 2 + 1) - 0.5) * (deepM - d - 1); if (isFree(right, down, w, d)) place(right, down, i) }
  }
  const area = wideM * deepM

  if (look.roofKind === 'gable' || look.roofKind === 'hip') {
    const riseM = body.peakM - topM
    if (style === 'lane' && !look.own) for (let k = 0; k < Math.floor(wideM / 4.6); k++) {
      const right = (k + 0.5) * 4.6 - Math.floor(wideM / 4.6) * 2.3
      if (roll(40, k) < 0.62 && Math.abs(right) < wideM / 2 - (look.roofKind === 'hip' ? deepM * 0.5 : 1.2)) put(right, deepM * 0.21, { kind: KIND.dormer, w: 1.7, h: 1.45, d: 2.1, up: riseM * 0.42, tilt: 0.16, seenM: 330, color: roof })
      if (roll(41, k) < 0.4) put(right + 1.7, 0, { w: 0.6, h: 1.3, d: 0.6, up: riseM - 0.4, seenM: 300, color: dim(skin, 0.9) })
    }
    else {
      for (let k = 0; k < Math.floor(wideM / 13); k++) { const right = (k + 0.5) * 13 - Math.floor(wideM / 13) * 6.5; if (Math.abs(right) < wideM / 2 - deepM * 0.5) put(right, -0.4, { w: 1, h: 1.1, d: 0.8, up: riseM - 0.5, seenM: 300, color: dim(skin, 0.95) }) }
      if (style === 'slab') for (let k = 0; k < Math.floor(wideM / 3.4); k++) { const right = (k + 0.5) * 3.4 - wideM / 2; if (roll(42, k) < 0.4 && Math.abs(right) < wideM / 2 - deepM * 0.45) put(right, deepM * 0.2, { kind: KIND.solar, w: 1.7, h: 0.9, d: 1.5, up: riseM * 0.52, tilt: 0.8, seenM: 300, color: [0.2, 0.25, 0.33] }) }
    }
    return kit.groups(null)
  }
  // 边太多、坡不起来的大顶也是平的，照平顶摆设备
  if ((style === 'works' || style === 'station') && look.roofKind !== 'flat' && body.peakM - topM > 0.5) {
    const riseM = body.peakM - topM
    if (look.roofKind === 'metal' && outer.length === 4) {
      if (style === 'works') put(0, 0, { w: wideM * 0.72, h: 0.9, d: 1.5, up: riseM - 0.25, seenM: 700, color: dim(roof, 1.05) })
      for (let k = 0; k < Math.floor(wideM / 8); k++) put((k + 0.5) * 8 - wideM / 2, deepM * 0.25, { shape: 'drum', w: 0.8, h: 0.8, d: 0.8, up: riseM * 0.5 - 0.1, kind: KIND.vent, seenM: 260, color: STEEL })
    }
    // 枢纽站房这样的大屋面不是四边形，上面不能空着：一条条采光带、风机、检修的小屋。摆法是示意
    if (style === 'station' && outer.length !== 4) {
      scatter(Math.min(16, Math.round(area / 260)), 44, 9, 1.8, (right, down) => { put(right, down, { kind: KIND.glass, w: 9, h: 0.7, d: 1.8, seenM: 800, color: trim }) })
      scatter(Math.min(12, Math.round(area / 380)), 45, 2.6, 2, (right, down) => { put(right, down, { kind: KIND.fan, w: 2.6, h: 1.7, d: 2, seenM: 500, color: STEEL }) })
      scatter(Math.min(3, Math.round(area / 1500)), 46, 4.6, 3.4, (right, down) => { put(right, down, { kind: KIND.door, w: 4.6, h: 2.6, d: 3.4, seenM: 800, color: dim(skin, 0.98) }) })
    }
    // 边多的大坡顶：顺着坡摆几个通风器
    else if (outer.length !== 4) scatter(Math.min(12, 2 + Math.floor(area / 260)), 44, 1.4, 1.4, (right, down) => { put(right, down, { shape: 'drum', w: 1, h: 1.1 + riseM, d: 1, kind: KIND.vent, seenM: 420, color: STEEL }) })
    return kit.groups(null)
  }

  // 资料里写的屋顶上的东西：一套一套放
  if (look.own) look.own.roofKit.flatMap((name) => BUILT?.roofKits[name]?.pieces ?? []).forEach(({ leastM2, perM2, most, share, fromM = 0, w, d, parts }, n) => {
    if (area >= leastM2 && topM >= fromM && roll(60 + n) < share) scatter(Math.min(most, Math.ceil(area / perM2)), 70 + n, w, d, (right, down) => { for (const { kind, x = 0, z = 0, color, ...part } of parts) put(right + x, down + z, { ...part, kind: kindOf(kind), color: color === 'wall' ? skin : color === 'trim' ? trim : inkAt(color) }) })
  })

  // 平屋顶
  if (style === 'crown') {
    put(0, 0, { shape: 'drum', w: 0.12, h: 5 + 5 * roll(1), d: 0.12, seenM: 420, color: STEEL })
    // 塔楼顶上的构架：四根柱、一圈梁，罩在机房外面
    if (roll(2) < 0.5 && Math.min(wideM, deepM) > 4) {
      const w = wideM + 2.4, d = deepM + 2.4
      for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) put(p * w / 2, q * d / 2, { w: 0.5, h: 2.6, d: 0.5, up: -1.2, seenM: 800, color: trim })
      for (const q of [-1, 1]) { put(0, q * d / 2, { w: w + 0.5, h: 0.5, d: 0.5, up: 1.4, seenM: 900, color: trim }); put(q * w / 2, 0, { w: 0.5, h: 0.5, d: d + 0.5, up: 1.4, seenM: 900, color: trim }) }
    }
    return kit.groups(null)
  }
  if (look.own && style !== 'office') return kit.groups(null)
  if (style === 'slab' || style === 'shop' || style === 'lane' || style === 'house' || style === 'tower') {
    const cores = style === 'tower' ? 1 : Math.max(1, Math.round(wideM / 19))
    for (let k = 0; k < cores; k++) {
      const right = ((k + 0.5) / cores - 0.5) * wideM, w = style === 'tower' ? 7 : 3.4, d = style === 'tower' ? 5.4 : 4.2
      if (area > 90 && isFree(right, -deepM * 0.12, w, d, 0.5)) {
        put(right, -deepM * 0.12, { kind: KIND.door, w, h: 2.7, d, seenM: 900, seed: 0.6, color: dim(skin, 1.02) })
        put(right, -deepM * 0.12, { w: w + 0.5, h: 0.18, d: d + 0.5, up: 2.7, seenM: 500, color: trim })
        if (roll(3, k) < 0.7) put(right, -deepM * 0.12, { shape: roll(4, k) < 0.5 ? 'drum' : 'box', kind: KIND.water, w: 2.1, h: 1.7, d: 2.1, up: 2.88, seenM: 700, color: roll(5, k) < 0.5 ? STEEL : dim(STONE, 0.95) })
      }
    }
    // 太阳能热水器：一家一台，南边排成两行，有人装有人不装
    if (style === 'slab') for (let row = 0; row < 2; row++) for (let k = 0; k < Math.floor(wideM / 2.6); k++) { const right = (k + 0.5) * 2.6 - wideM / 2, down = deepM * (0.3 - row * 0.52); if (roll(6 + row, k) < 0.18 + 0.5 * dice(Math.floor(look.bayM * 9e3), 5, 5) && isFree(right, down, 1.9, 1.6, 0.4)) put(right, down, { kind: KIND.solar, w: 1.8, h: 1.25, d: 1.5, tilt: 0.84, seenM: 420, color: [0.17, 0.22, 0.31] }) }
    scatter(Math.min(14, 3 + Math.floor(area / 60)), 9, 1.1, 0.9, (right, down, i) => { put(right, down, roll(10, i) < 0.45 ? { kind: KIND.cooler, w: 1, h: 0.8, d: 0.5, seenM: 260, seed: roll(11, i), color: WHITE } : { shape: 'drum', w: 0.42, h: 1.1, d: 0.42, kind: KIND.vent, seenM: 230, color: STEEL }) })
    if (roll(12) < 0.5) scatter(3, 13, 3.4, 2.2, (right, down) => { put(right, down, { kind: KIND.green, w: 3.2, h: 0.45, d: 2, seenM: 380, seed: roll(14), color: [0.42, 0.53, 0.32] }) })
  } else {
    const isBig = area > 1100, isHall = style === 'works' || style === 'station'
    // 上屋面的楼梯间，和一条走管道的低墩
    if (area > 150) for (let k = 0; k < (isBig ? 2 : 1); k++) { const right = (k === 0 ? -0.3 : 0.32) * wideM, down = -deepM * 0.26; if (isFree(right, down, 5, 4.2, 0.7)) { put(right, down, { kind: KIND.door, w: 5, h: 3, d: 4.2, seenM: 1000, seed: 0.6, color: dim(skin, 1.02) }); put(right, down, { w: 5.5, h: 0.2, d: 4.7, up: 3, seenM: 560, color: trim }) } }
    // 大跨度的顶上一排采光带
    if (isHall && isBig) for (let k = 0; k < Math.floor(wideM / 11); k++) { const right = (k + 0.5) * 11 - Math.floor(wideM / 11) * 5.5; if (isFree(right, deepM * 0.06, 2.4, Math.min(16, deepM * 0.3), 1.2)) put(right, deepM * 0.06, { kind: KIND.glass, w: 2.4, h: 0.55, d: Math.min(16, deepM * 0.3), seenM: 900, color: [0.6, 0.71, 0.75] }) }
    if (style === 'office' || style === 'hospital') scatter(style === 'office' ? 4 : 3, 20, 3.4, 3.4, (right, down, i) => { put(right, down, { shape: i % 2 ? 'box' : 'drum', kind: KIND.fan, w: 3, h: 2.8, d: 3, seenM: 900, seed: roll(21, i), color: [0.8, 0.81, 0.79] }) })
    if (isBig && style === 'mall') { if (isFree(0, 0, wideM * 0.3, deepM * 0.26)) put(0, 0, { kind: KIND.glass, w: wideM * 0.3, h: 1.7, d: deepM * 0.26, seenM: 1200, color: [0.6, 0.71, 0.75] }) }
    scatter(Math.min(34, 3 + Math.floor(area / 150)), 22, 4.2, 2.6, (right, down, i) => {
      const way = roll(23, i)
      if (way < 0.55) { put(right, down, { kind: KIND.vent, w: 3.6, h: 1.8, d: 2, seenM: 800, seed: roll(24, i), color: dim(WHITE, 0.94) }); put(right + 1.2, down, { kind: KIND.fan, shape: 'drum', w: 1.2, h: 0.4, d: 1.2, up: 1.8, seenM: 420, color: STEEL }) }
      else if (way < 0.75) put(right, down, { kind: KIND.green, w: 4, h: 0.5, d: 2.4, seenM: 700, seed: roll(25, i), color: [0.43, 0.54, 0.33] })
      else for (let k = -1; k <= 1; k++) put(right + k * 1.35, down, { kind: KIND.solar, w: 1.2, h: 0.75, d: 2, tilt: 0.75, seenM: 420, color: [0.16, 0.21, 0.32] })
    })
    // 一长条风管
    if (area > 260) { const down = deepM * 0.3 * (roll(26) < 0.5 ? -1 : 1); if (isFree(0, down, wideM * 0.44, 0.9)) put(0, down, { w: wideM * 0.44, h: 0.7, d: 0.9, up: 0.35, seenM: 620, color: STEEL }) }
    if (style === 'office' && topM > 40) {
      // 擦窗机：贴边一条轨，上面一台小车，伸出一根臂
      const down = deepM / 2 - 2.6
      if (isWithin(outer, spotIn(frame, wideM * 0.2, down))) { put(0, down, { w: wideM * 0.6, h: 0.14, d: 0.14, up: 0.1, seenM: 420, color: DARK }); put(wideM * 0.15, down, { w: 1.7, h: 1.9, d: 1.5, up: 0.24, seenM: 800, color: [0.78, 0.6, 0.27] }); put(wideM * 0.15, down + 2.2, { w: 0.3, h: 0.3, d: 5, up: 2.1, seenM: 800, color: [0.78, 0.6, 0.27] }) }
    }
  }
  return kit.groups(null)
}
