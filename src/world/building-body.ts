import type { Block, BlockKind } from './city-blocks.ts'
import type { Flat } from './city-geometry.ts'
import { areaM2, frameOf, planOf, roofOf, spotIn, tidied, type Frame, type Outline, type Patch, type Ring } from './building-shape.ts'
import { farMostM, lookHere, lookOf, styleFor, type Look } from './building-styles.ts'
import { BUILT, HERE } from './city-style.ts'

// 一栋楼：外圈、高度、样子，再拆成墙和屋面。有资料的照资料的外圈，没有的在给定的长方形里挑一种轮廓，后面同一套画法。

export type BuildingUse = 'house' | 'lane' | 'slab' | 'tower' | 'office' | 'shop' | 'mall' | 'school' | 'hospital' | 'works' | 'station' | 'public' | 'shed' | 'other' | 'crown'
/** 有资料的楼。形状与 src/line/street-tiles.ts 的 RealBuilding 相同，多出来的字段不看 */
export interface RealShape { readonly id: number; readonly ring: Ring; readonly heightM: number; readonly use: BuildingUse; /** 'inferred' 是机器从影像认的，边角不准 */ readonly outlineLevel?: string }

/** 0 正面，1 背面，2 山墙，3 太窄或朝院子的，不开窗 */
export type WallRole = 0 | 1 | 2 | 3
export interface FrontWall { readonly a: Flat; readonly b: Flat; /** 朝外的方向 */ readonly outX: number; readonly outZ: number }
export interface Wall extends FrontWall { readonly lengthM: number; readonly role: WallRole; readonly index: number; /** 这面墙分几间 */ readonly bays: number; /** 底下一排铺面 */ readonly hasShops: boolean; /** 墙脚离车行道边多远。只有自己写了资料的城才量 */ readonly gapM?: number }
export interface Body {
  readonly outer: Ring; readonly holes: readonly Ring[]; readonly frame: Frame; readonly baseM: number; /** 檐口或屋面多高，不算女儿墙和坡顶 */ readonly topM: number; /** 最高处 */ readonly peakM: number
  readonly radiusM: number; readonly x: number; readonly z: number
  /** 0 至 65535，着色器和这里用同一个 */
  readonly seed: number
  readonly look: Look; readonly walls: readonly Wall[]; readonly roof: readonly Patch[]
}

/** 和着色器里的 dice 一字不差：同一扇窗，近处的部件和远处画的才对得上 */
export function dice(a: number, b: number, c: number): number {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c + 1, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 16) / 65536
}
const seedOf = (a: number, b: number, c: number): number => Math.floor(dice(a, b, c) * 65536)
const pickOf = (seed: number) => (use: number): number => dice(seed, use, 77)

/** 短到这样的墙不分间 */
const LEAST_WALL_M = 2.1
/** 短到这样的墙放不下一间铺面；矮到这样的楼没有铺面 */
const LEAST_SHOP_M = 3.4
/** 有资料的楼里，这几类底下可能开店 */
const SHOP_STYLES: ReadonlySet<string> = new Set(['lane', 'slab', 'house', 'shop'])
/** 没给小区编号时，这么大一格里的楼算一个小区 */
const ESTATE_M = 130

/** 这面墙底下开不开店；isAny 时只问朝不朝街 */
export type FacesStreet = ((wall: FrontWall, isAny?: boolean) => boolean) & { /** 墙脚离车行道边多远，附近没有街是无穷大 */ readonly gapM?: (wall: FrontWall) => number }

function bodyOf(outer: Ring, holes: readonly Ring[], baseM: number, topM: number, use: BuildingUse, seed: number, estateSeed: number, facesStreet?: FacesStreet): Body | null {
  if (outer.length < 3) return null
  const frame = frameOf(outer), planM2 = areaM2(outer), own = pickOf(seed), estate = pickOf(estateSeed), heightM = topM - baseM, style = styleFor(use, heightM, planM2, estate(20)), deepM = holes.length === 0 ? frame.deepM : Infinity, isPitchable = outer.length <= 14 && deepM < (style === 'works' ? 70 : style === 'station' ? 40 : 19)
  const look = (BUILT && lookHere(BUILT, use, heightM, isPitchable, estate, own, { x: frame.x, z: frame.z, planM2, wholeDeepM: frame.deepM, deepM, isWhole: HERE !== null, isAtStreet: () => facesStreet !== undefined && sidesOf(outer).some((wall) => facesStreet(wall)) })) ?? lookOf(style, heightM, isPitchable, estate, own)
  const { patches, riseM } = roofOf(outer, holes, topM, look.roofKind), c = Math.cos(frame.turnRad), s = Math.sin(frame.turnRad), made: Wall[] = []
  // 示意的铺子前后都开；有资料的只开朝街的，本来就是店却没靠着街的开正面
  const canShop = baseM === 0 && heightM >= LEAST_SHOP_M && (facesStreet && !look.own ? look.hasShops || SHOP_STYLES.has(style) : look.hasShops)
  // 有自己资料的城，联排的楼窄边朝街，所以哪面是正面看街在哪边
  const isBy = (wall: FrontWall): boolean => facesStreet?.(wall, true) ?? false, toStreet: FrontWall[] = !look.own ? [] : sidesOf(outer).filter(isBy)
  ;[outer, ...holes].forEach((ring, k) => ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a, lengthM = Math.hypot(b.x - a.x, b.z - a.z), dx = (b.x - a.x) / (lengthM || 1), dz = (b.z - a.z) / (lengthM || 1), front = dx * c + dz * s
    if (lengthM < 0.2) return
    const role: WallRole = lengthM < LEAST_WALL_M ? 3 : k > 0 ? 1 : toStreet.length > 0 ? roleBy(toStreet, -dz, dx) : front > 0.6 ? 0 : front < -0.6 ? 1 : 2
    const gapM = look.own && role === 0 ? facesStreet?.gapM?.({ a, b, outX: -dz, outZ: dx }) : undefined
    made.push({ ...(gapM !== undefined && { gapM }), a, b, lengthM, outX: -dz, outZ: dx, role, index: made.length, hasShops: canShop && k === 0 && role < 2 && lengthM > LEAST_SHOP_M && (facesStreet?.({ a, b, outX: -dz, outZ: dx }) ?? true), bays: role === 3 ? 0 : Math.max(1, Math.floor(lengthM / look.bayM + 0.5)) })
  }))
  const walls = facesStreet && style === 'shop' && canShop && !made.some((wall) => wall.hasShops) ? made.map((wall) => ({ ...wall, hasShops: wall.role === 0 && wall.lengthM > LEAST_SHOP_M })) : made
  return { outer, holes, frame, baseM, topM, peakM: topM + Math.max(riseM, look.parapetM), radiusM: Math.max(...outer.map((p) => Math.hypot(p.x - frame.x, p.z - frame.z))), x: frame.x, z: frame.z, seed, look, walls, roof: patches }
}

const sidesOf = (ring: Ring): FrontWall[] => ring.map((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, m = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { a, b, outX: (a.z - b.z) / m, outZ: (b.x - a.x) / m } })
/** 和临街的墙同向的是正面，背对着的是背面，其余是侧面 */
function roleBy(fronts: readonly FrontWall[], outX: number, outZ: number): WallRole {
  const turns = fronts.map((wall) => wall.outX * outX + wall.outZ * outZ)
  return Math.max(...turns) > 0.8 ? 0 : Math.min(...turns) < -0.8 ? 1 : 2
}

const OUTLINES: Readonly<Record<BlockKind, Outline>> = { lane: 'lane', slab: 'jogged', tower: 'tower', podium: 'block', office: 'office', shed: 'plain', mass: 'plain', mapped: 'plain', crown: 'plain', shop: 'jogged', house: 'plain' }
const USES: Readonly<Record<BlockKind, BuildingUse>> = { lane: 'lane', slab: 'slab', tower: 'tower', podium: 'mall', office: 'office', shed: 'works', mass: 'other', mapped: 'other', crown: 'crown', shop: 'shop', house: 'house' }
/** 示意街区里的一栋 */
export function schematicBody(block: Block): Body | null {
  const { x, z, eastWestM, northSouthM, baseM, turnRad, tone, kind, estate } = block, mostM = BUILT ? farMostM(BUILT.types, x, z) : Infinity, heightM = Math.min(block.heightM, mostM)
  if (baseM > 0 && mostM < Infinity) return null // 压低以后，叠在上面的不要了
  const seed = seedOf(Math.round(x * 4), Math.round(z * 4), Math.floor(tone * 4096)), own = pickOf(seed)
  const estateSeed = estate ?? seedOf(Math.floor(x / ESTATE_M), Math.floor(z / ESTATE_M), 5), plan = planOf(OUTLINES[kind], eastWestM, northSouthM, (use) => (kind === 'tower' || kind === 'slab' ? dice(estateSeed, use, 9) : own(use + 40)))
  const toCity = (list: readonly (readonly [number, number])[]): Flat[] => list.map(([right, down]) => spotIn(block, right, down))
  // 低矮的大楼不都是商场
  const use: BuildingUse = kind !== 'podium' ? USES[kind] : heightM < 13 && northSouthM < 24 ? (own(60) < 0.6 ? 'school' : 'public') : own(60) < 0.55 ? 'mall' : own(60) < 0.75 ? 'hospital' : 'public'
  return bodyOf(tidied(toCity(plan.outer)), plan.hole ? [tidied(toCity(plan.hole), true)].filter((ring) => ring.length > 2) : [], baseM, baseM + heightM, use, seed, estateSeed)
}
/** 机器认出来的外框，边角毛糙。差不多是长方形的，收成面积一样大的长方形；差得多的照原样 */
function squared(ring: Ring): Ring {
  if (ring.length <= 4 || ring.length > 16) return ring
  const frame = frameOf(ring), own = areaM2(ring), share = own / Math.max(1, frame.wideM * frame.deepM)
  if (share < 0.86 || share > 1) return ring
  const right = frame.wideM / 2 * Math.sqrt(share), down = frame.deepM / 2 * Math.sqrt(share)
  return tidied([[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([p = 0, q = 0]) => spotIn(frame, p * right, q * down)))
}
/** 有资料的一栋。外圈不成形的返回 null。facesStreet 说哪面墙底下开店，不给就都不开 */
export function realBody({ id, ring, heightM, use, outlineLevel }: RealShape, facesStreet: FacesStreet = () => false): Body | null {
  const drawn = tidied(ring), outer = outlineLevel === 'inferred' ? squared(drawn) : drawn, [first] = drawn
  if (!first) return null
  return bodyOf(outer, [], 0, Math.max(2.6, heightM), use, seedOf(id, id >>> 16, 3), seedOf(Math.floor(first.x / ESTATE_M), Math.floor(first.z / ESTATE_M), 5), facesStreet)
}
/** 铺面的门窗多高、招牌多高。底层没有另外加高的，招牌压在二楼窗台下面 */
export const shopFront = ({ groundM, storeyM, sill }: Look): { readonly openM: number; readonly signM: number } => (groundM > 0.5 ? { openM: 2.95, signM: 0.98 } : { openM: 2.62, signM: Math.max(0.5, Math.min(0.98, storeyM * (1 + sill) - 2.72)) })

/** 第 bay 间在不在一组完整的阳台里；在的话给这组从第几间起 */
export function balconyAt({ look: { period, span, phase } }: Body, { role, bays }: Pick<Wall, 'role' | 'bays'>, bay: number): number | null {
  if (period === 0 || role !== 0) return null
  const group = Math.floor((bay + phase) / period), start = group * period - phase
  return bay - start < span && start >= 0 && start + span <= bays ? start : null
}
/** 背面隔几间一个楼梯间，窗错开半层 */
export const isStair = ({ look: { period, phase } }: Body, { role, bays }: Wall, bay: number): boolean => period > 0 && role === 1 && bays > 2 && (bay + phase) % (period + 1) === 1
export const storeysOf = ({ look: { storeyM, groundM }, baseM, topM }: Body): number => Math.max(1, Math.floor((topM - baseM - groundM) / storeyM + 0.5))
