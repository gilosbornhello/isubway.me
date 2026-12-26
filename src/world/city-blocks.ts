import { cityCentre } from '../line/city-facts.ts'
import { buildingAt, buildingCount } from '../line/shanghai-city.ts'
import type { CityMask } from '../line/shanghai-mask.ts'
import type { ShanghaiCorridor } from '../line/shanghai-schema.ts'
import { chance, createDirections, createDistricts, type Plot } from './city-districts.ts'
import { SLAB_RISE, useIn, type AreaMap } from './city-districts-areas.ts'
import type { Flat } from './city-geometry.ts'
import { LAYOUTS, roughOf, type BlockKind, type Local, type ParcelUse, type Pick } from './city-layouts.ts'

// 示意街区。三站以外没有建筑资料，这里按固定种子生成：一片一个朝向，一格一种用途，楼、绿地和树只放在空地上。
// 不代表任何真实楼房，界面上写明「示意」。

export type { BlockKind, ParcelUse } from './city-layouts.ts'
export interface Block {
  readonly x: number; readonly z: number
  /** 转之前的东西、南北边长 */
  readonly eastWestM: number; readonly northSouthM: number
  readonly heightM: number
  /** 从多高开始，裙房上的塔楼大于 0 */
  readonly baseM: number
  /** 桥墩托着的桥面有多高。桥面揭开时墩子跟着它一起收，不另看墩顶。不给就看墩顶 */
  readonly deckM?: number
  /** 桥墩的腿离它托着的那股轨道的中线多远，沿南北边量。近景画了这股轨道的墩，远处的就按轨道的位置让开 */
  readonly asideM?: number
  readonly turnRad: number
  readonly kind: BlockKind
  /** 0 至 1，用来给颜色一点差别 */
  readonly tone: number
  /** 同一个小区共用的编号，里面的楼彼此相近。不给就按位置分 */
  readonly estate?: number
}
/** 四周街道围起来的一块地，画铺装和草地 */
export interface Parcel extends Flat { readonly eastWestM: number; readonly northSouthM: number; readonly turnRad: number; readonly use: ParcelUse; readonly tone: number }
export interface Cell { readonly key: number; readonly x: number; readonly z: number; readonly blocks: readonly Block[]; readonly parcel: Parcel | null }
export interface Blocks {
  /** 远处用的粗体块，一片一片取，可以分几帧做完 */
  readonly rowCount: number
  farRow(index: number): Block[]
  parcelRow(index: number): Parcel[]
  /** 中心附近各格的细楼 */
  nearCells(x: number, z: number, radiusM: number): Cell[]
  nearTrees(x: number, z: number, radiusM: number): Block[]
}
export interface BlocksOptions {
  readonly mask: CityMask
  readonly stops: readonly Flat[]
  /** 街区顺着走的线：大江、高架 */
  readonly guides?: readonly (readonly Flat[])[]
  /** 摩天楼所在的地方，周围是写字楼和绿地 */
  readonly cores?: readonly Flat[]
  /** 登记过样子的片区。不在里面的照离市中心和车站的远近来 */
  readonly areas?: AreaMap
}

/** 画示意街区的范围，够到远郊各站 */
const AREA = { westM: -42_000, eastM: 42_000, northM: -34_000, southM: 34_000 } as const
const CORE_M = 8200, SKYLINE_M = 1100, STOP_REACH_M = 1500
/** 街道占去的宽度 */
const STREET_M = 24
/** 江边让出的滨水带 */
const BANK_M = 40
/** 树冠离墙 */
const TREE_CLEAR_M = 3.5
/** 每种地块里散种多少棵 */
const TREES: Readonly<Record<ParcelUse, number>> = { lane: 8, slab: 22, tower: 26, office: 12, shed: 4, green: 70, village: 16 }
/** 片区之间空当里的树：每隔多远试一棵、种几成 */
const GAP = { everyM: 21, share: 0.5, indexM: 330 } as const
/** 格子记住这么多，来回看同一处不用重算 */
const MOST_KEPT = 6000

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
export function createBlocks({ mask, stops, guides = [], cores = [], areas }: BlocksOptions): Blocks {
  const CENTRE = cityCentre(), districts = createDistricts(AREA, createDirections(guides)), near = new Map<string, Flat[]>()
  for (const stop of stops) {
    const key = `${Math.floor(stop.x / STOP_REACH_M)},${Math.floor(stop.z / STOP_REACH_M)}`
    near.set(key, [...(near.get(key) ?? []), stop])
  }
  /** 离最近的车站多近，1 就在站上，0 够不着 */
  const stopPull = (x: number, z: number): number => {
    const i = Math.floor(x / STOP_REACH_M), j = Math.floor(z / STOP_REACH_M)
    let best = STOP_REACH_M
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const stop of near.get(`${a},${b}`) ?? []) best = Math.min(best, Math.hypot(x - stop.x, z - stop.z))
    return 1 - best / STOP_REACH_M
  }

  /** 这一格建不建、建什么。null 是空地 */
  function planOf(plot: Plot) {
    const { x, z, key, turnRad, eastM, southM } = plot, awayM = Math.hypot(x - CENTRE.x, z - CENTRE.z), city = Math.exp(-((awayM / CORE_M) ** 2)), pull = stopPull(x, z)
    const share = Math.min(0.97, city * 1.35 + pull * 0.8 + (awayM < 26_000 ? 0.05 : 0.015)), kind = chance(key, 1, 1), own = areas?.at(x, z) ?? null
    // 高楼区的圈子会跨过江，登记成里弄的一边不跟着长高
    const isSkyline = own !== 'lane' && cores.some((c) => Math.hypot(c.x - x, c.z - z) < SKYLINE_M)
    const pick: Pick = (seed) => chance(key, 2, seed), area = isSkyline ? null : own
    if (!isSkyline && !area && chance(key, 1, 0) > share) return null
    const use: ParcelUse | null = area ? useIn(area, pick) : isSkyline ? (kind < 0.62 ? 'office' : kind < 0.78 ? 'tower' : 'green')
      : chance(key, 1, 2) < 0.08 ? 'green'
        : city > 0.72 && kind < 0.32 ? 'lane' : kind < 0.16 + city * 0.2 + (pull > 0.72 ? 0.22 : 0) ? 'office' : kind < 0.5 ? 'tower' : kind > 0.9 - (1 - city) * 0.12 && pull < 0.5 ? 'shed' : 'slab'
    if (!use) return null
    return { x, z, key, turnRad, use, ground: { wideM: eastM - STREET_M, deepM: southM - STREET_M, pick, city: isSkyline ? 1 : area === 'business' ? Math.max(city, 0.75) : city, ...(area && { rise: SLAB_RISE[area] }) } } as const
  }
  type Plan = NonNullable<ReturnType<typeof planOf>>

  const place = ({ x, z, turnRad, key }: Plan, { east, south, eastWestM, northSouthM, heightM, baseM = 0, kind }: Local, tone: number): Block =>
    ({ x: x + east * Math.cos(turnRad) - south * Math.sin(turnRad), z: z + east * Math.sin(turnRad) + south * Math.cos(turnRad), eastWestM, northSouthM, heightM, baseM, turnRad, kind, tone, estate: Math.floor(chance(key, 9, 9) * 65536) })
  /** 江边让出一条。附近有地标时遮罩先报地标，会把江挡住，所以四角再各查一次 */
  const isOffBank = ({ x, z, eastWestM, northSouthM, turnRad }: Block, reachM: number) => mask.coverAt(x, z, reachM + BANK_M) === 'open' || CORNERS.every(([p, q]) => {
    const right = p * eastWestM / 2, down = q * northSouthM / 2, c = Math.cos(turnRad), s = Math.sin(turnRad)
    return mask.coverAt(x + right * c - down * s, z + right * s + down * c, BANK_M) !== 'river'
  })
  /** 整栋都在空地上才放：按外接圆查 */
  const isFree = (block: Block) => {
    const { x, z, eastWestM, northSouthM } = block, reachM = Math.hypot(eastWestM, northSouthM) / 2
    // 遮罩的余量在海边只往东西看，南北两头另查
    return mask.coverAt(x, z, reachM) === 'open' && isOffBank(block, reachM) && [-reachM, reachM].every((d) => !mask.isSea(x, z + d) && !mask.isSea(x + d * 0.7, z + d * 0.7) && !mask.isSea(x - d * 0.7, z + d * 0.7))
  }

  function parcelOf({ x, z, turnRad, use, ground: { wideM, deepM }, key }: Plan): Parcel | null {
    const c = Math.cos(turnRad), s = Math.sin(turnRad), at = (p: number, q: number) => [x + p * wideM * c - q * deepM * s, z + p * wideM * s + q * deepM * c] as const
    // 江河、道路画在地块上面，会盖掉多余的；海和有真实资料的一片不会，只能不画
    const isClear = [[0, 0], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].every(([p = 0, q = 0]) => { const [px, pz] = at(p, q); return !['sea', 'mapped'].includes(mask.coverAt(px, pz)) })
    return isClear ? { x, z, eastWestM: wideM, northSouthM: deepM, turnRad, use, tone: chance(key, 1, 3) } : null
  }

  function detail(plan: Plan): Cell {
    let isHostKept = false
    // 下面的一段放不下，叠在上面的也不放
    const blocks = LAYOUTS[plan.use](plan.ground).map((local, k) => place(plan, local, chance(plan.key, 3, k))).filter((block) => (isHostKept = isFree(block) && (block.baseM === 0 || isHostKept)))
    // 楼都被道路、江岸挤掉的地块当作绿地，不留一片空铺装
    return { key: plan.key, x: plan.x, z: plan.z, blocks, parcel: parcelOf(blocks.length > 0 ? plan : { ...plan, use: 'green' }) }
  }
  /** 只要地块、不要楼：有一栋落地的放得下，就不是绿地，不必把每一栋都查完 */
  const parcelOnly = (plan: Plan): Parcel | null => parcelOf(LAYOUTS[plan.use](plan.ground).some((local, k) => (local.baseM ?? 0) === 0 && isFree(place(plan, local, chance(plan.key, 3, k)))) ? plan : { ...plan, use: 'green' })
  const known = new Map<number, Cell | null>()
  function cellOf(plot: Plot): Cell | null {
    const kept = known.get(plot.key)
    if (kept !== undefined) return kept
    const plan = planOf(plot), cell = plan && detail(plan)
    if (known.size > MOST_KEPT) known.clear()
    known.set(plot.key, cell)
    return cell
  }

  /** 沿街一圈行道树，院子里散种 */
  function treesOf({ key, blocks, parcel }: Cell): Block[] {
    if (!parcel) return []
    const { x, z, eastWestM: wideM, northSouthM: deepM, turnRad, use } = parcel, c = Math.cos(turnRad), s = Math.sin(turnRad), spots: [number, number][] = []
    for (let east = -wideM / 2 + 6; east < wideM / 2 - 4; east += 19) spots.push([east, -deepM / 2 + 2], [east + 7, deepM / 2 - 2])
    for (let south = -deepM / 2 + 14; south < deepM / 2 - 8; south += 19) spots.push([-wideM / 2 + 2, south], [wideM / 2 - 2, south + 6])
    for (let i = 0; i < TREES[use]; i++) spots.push([(chance(key, 4, i) - 0.5) * (wideM - 12), (chance(key, 5, i) - 0.5) * (deepM - 12)])
    return spots.flatMap(([east, south], i): Block[] => {
      if (chance(key, 6, i) < 0.14) return []
      const at = { x: x + east * c - south * s, z: z + east * s + south * c }, sizeM = 5 + 4 * chance(key, 7, i)
      const isClear = blocks.every((b) => Math.abs((at.x - b.x) * c + (at.z - b.z) * s) > b.eastWestM / 2 + TREE_CLEAR_M || Math.abs((at.z - b.z) * c - (at.x - b.x) * s) > b.northSouthM / 2 + TREE_CLEAR_M)
      if (!isClear || !['open', 'park'].includes(mask.coverAt(at.x, at.z, 1))) return []
      return [{ ...at, eastWestM: sizeM, northSouthM: sizeM, heightM: sizeM * 1.25, baseM: 0, turnRad: i, kind: 'mass', tone: chance(key, 8, i) }]
    })
  }

  /** 片区之间的空当也种上树，免得市里露出一块光地 */
  function treesBetween(x: number, z: number, radiusM: number): Block[] {
    const parcels = new Map<string, Parcel[]>(), keyOf = (px: number, pz: number) => `${Math.floor(px / GAP.indexM)},${Math.floor(pz / GAP.indexM)}`, out: Block[] = []
    for (const { parcel } of cellsNear(x, z, radiusM + GAP.indexM)) {
      if (!parcel) continue
      for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const key = keyOf(parcel.x + a * GAP.indexM, parcel.z + b * GAP.indexM); parcels.set(key, [...(parcels.get(key) ?? []), parcel]) }
    }
    for (let i = Math.floor((x - radiusM) / GAP.everyM); i <= (x + radiusM) / GAP.everyM; i++) for (let j = Math.floor((z - radiusM) / GAP.everyM); j <= (z + radiusM) / GAP.everyM; j++) {
      const at = { x: (i + chance(i, j, 11)) * GAP.everyM, z: (j + chance(i, j, 12)) * GAP.everyM }
      if (chance(i, j, 13) > GAP.share || Math.hypot(at.x - x, at.z - z) > radiusM || Math.hypot(at.x - CENTRE.x, at.z - CENTRE.z) > CORE_M * 1.2) continue
      const isGap = (parcels.get(keyOf(at.x, at.z)) ?? []).every((p) => {
        const c = Math.cos(p.turnRad), s = Math.sin(p.turnRad), dx = at.x - p.x, dz = at.z - p.z
        return Math.abs(dx * c + dz * s) > p.eastWestM / 2 + STREET_M / 2 + 2 || Math.abs(dz * c - dx * s) > p.northSouthM / 2 + STREET_M / 2 + 2
      })
      if (!isGap || mask.coverAt(at.x, at.z, 2) !== 'open') continue
      const sizeM = 5 + 4 * chance(i, j, 14)
      out.push({ ...at, eastWestM: sizeM, northSouthM: sizeM, heightM: sizeM * 1.25, baseM: 0, turnRad: i, kind: 'mass', tone: chance(i, j, 15) })
    }
    return out
  }

  // 同一行先问远处的楼、再问地块，两回用同一份
  let row: { readonly index: number; readonly plans: readonly Plan[] } | null = null
  const plansOf = (index: number): readonly Plan[] => {
    if (row?.index !== index) row = { index, plans: districts.plots(index).flatMap((plot) => { const plan = planOf(plot); return plan ? [plan] : [] }) }
    return row.plans
  }
  const cellsNear = (x: number, z: number, radiusM: number) => districts.around(x, z, radiusM).flatMap((plot) => { const cell = cellOf(plot); return cell ? [cell] : [] })
  return {
    rowCount: districts.count,
    farRow: (index) => plansOf(index).flatMap((plan) => roughOf(plan.use, plan.ground).map((local, k) => place(plan, local, chance(plan.key, 3, k))).filter(isFree)),
    parcelRow: (index) => plansOf(index).flatMap((plan) => { const parcel = parcelOnly(plan); return parcel ? [parcel] : [] }),
    nearCells: cellsNear,
    nearTrees: (x, z, radiusM) => [...cellsNear(x, z, radiusM).flatMap(treesOf), ...treesBetween(x, z, radiusM)],
  }
}

/** 还压着路的，照这几档收小 */
const SHRINK = [1, 0.86, 0.72, 0.58, 0.44] as const
const STREET_REACH_M = 160
/** 挨着的楼高度相同时，屋顶错开几厘米，画面才不闪。只影响画法，不改资料 */
const ROOF_STEP_M = 0.012

/** 三站沿线有资料的楼：位置照外框中心，高度用公开值或推定值。资料只有外接矩形，朝向按最近的街道推定 */
export function mappedBlocks(corridor: ShanghaiCorridor, mask: CityMask, streets: readonly (readonly Flat[])[] = []): Block[] {
  const directions = createDirections(streets), isBad = (x: number, z: number, reachM: number) => ['road', 'river', 'track'].includes(mask.coverAt(x, z, reachM))
  return Array.from({ length: buildingCount(corridor) }, (_, i) => ({ i, ...buildingAt(corridor, i) })).flatMap(({ i, way, x, z, eastWestM, northSouthM, height }): Block[] => {
    const turnRad = directions.near(x, z, STREET_REACH_M) ?? 0, body = turned(eastWestM, northSouthM, turnRad), scale = SHRINK.find((s) => !isBad(x, z, Math.min(body.eastWestM, body.northSouthM) * s / 2))
    if (scale === undefined && isBad(x, z, 0)) return []
    const used = scale ?? SHRINK[SHRINK.length - 1] ?? 1
    return [{ x, z, eastWestM: Math.max(3, body.eastWestM * used), northSouthM: Math.max(3, body.northSouthM * used), heightM: height.value + (i % 97) * ROOF_STEP_M / 10, baseM: 0, turnRad, kind: 'mapped', tone: chance(way, 7, 3) }]
  })
}

/** 斜放的长方形，外接矩形正好是给的大小。解不出合理边长时，按比例缩到放得进去 */
function turned(wideM: number, deepM: number, turnRad: number): { readonly eastWestM: number; readonly northSouthM: number } {
  const c = Math.cos(turnRad), s = Math.abs(Math.sin(turnRad)), spin = c * c - s * s
  const a = (wideM * c - deepM * s) / spin, b = (deepM * c - wideM * s) / spin, least = Math.max(4, Math.min(wideM, deepM) * 0.35)
  if (spin > 0.2 && a >= least && b >= least) return { eastWestM: a, northSouthM: b }
  const fit = Math.min(wideM / (wideM * c + deepM * s), deepM / (wideM * s + deepM * c))
  return { eastWestM: wideM * fit, northSouthM: deepM * fit }
}
