// 地图没写高度也没写层数的楼，推一个高度。先看附近的同类，再看所在片区，最后用通用的层数表。
import type { BuildingUse, Level } from '../src/line/street-tiles.ts'
import type { Geo } from '../src/line/shanghai-geo.ts'
import type { Step } from './street-encode.ts'
import { boxOf, centreOf, createGrid, isInRing, sidesOf, type Box, type Ring } from './street-shape.ts'
import { metres, steps } from './street-source.ts'

/** 一条推定：哪几类、占地多大以内，按几层。先写的先用 */
export interface HeightRule {
  readonly uses: readonly BuildingUse[]; readonly underM2?: number; readonly storeys: number
  /** 顺带改成哪一类。平房判成了板楼的，画面要跟着改。用途是地图写明的不改，这条也不用 */
  readonly as?: BuildingUse
  /** 不看附近的同类，一律照这条。附近写明的多半是大楼，拿来推小房子会推高 */
  readonly isFirm?: true
}
/** 查得到公开高度、地图上却没写或只写了层数的大楼。at 落在哪个外框里就是哪栋；name 只给看配置的人对照，不进成品 */
export interface KnownHeight { readonly name: string; readonly at: readonly [lat: number, lon: number]; readonly heightM: number; readonly source: string; readonly note?: string
  /** 画成哪一类，不写就当公共建筑 */
  readonly use?: BuildingUse
  /** 地图只有连裙房在内的一个外框时，塔楼占多少平方米，推定。写了就照外框的样子缩小、放在正中，其余当裙房 */
  readonly towerM2?: number
  /** 塔楼不在正中，在 at 那里 */
  readonly isTowerAt?: true
  /** 查到的是层数，米数是换算的。成品里标推定 */
  readonly isReckoned?: true }
/** 一个片区。ring 是经纬度围成的圈，不写就是全城。先写的先用 */
export interface HeightArea { readonly name: string; readonly basis: string; readonly ring?: readonly (readonly [lat: number, lon: number])[]; readonly rules: readonly HeightRule[] }

/** 每层高，米，推定 */
const STOREY_M: Readonly<Record<BuildingUse, number>> = { house: 3.2, lane: 3.2, slab: 2.9, tower: 3, office: 3.9, shop: 4.2, mall: 5, school: 3.8, hospital: 3.9, works: 5, station: 6, public: 4.2, shed: 3.5, other: 3.3 }
/** 附近和片区都说不上来时用的层数，推定 */
const LEVELS: Readonly<Record<BuildingUse, number>> = { house: 2, lane: 3, slab: 6, tower: 18, office: 8, shop: 2, mall: 5, school: 4, hospital: 6, works: 2, station: 2, public: 3, shed: 1, other: 4 }
const NEIGHBOUR = steps(400), LEAST_NEIGHBOURS = 3
/** 和只写了层数的楼同一个换算，矮房子才不会一栋一个样 */
export const heightOfStoreys = (storeys: number): number => storeys * 3.2 + 0.6

export interface Known { readonly use: BuildingUse; /** public 是地图写明的用途 */ readonly useLevel: Level; readonly ring: Ring; readonly box: Box; readonly m2: number; readonly heightM: number | null }
export interface Guess { readonly heightM: number; readonly use: BuildingUse }

export function createHeights(works: readonly Known[], areas: readonly HeightArea[], place: (geo: Geo) => Step): (own: Known) => Guess {
  const known = new Map<BuildingUse, ReturnType<typeof createGrid<Known>>>()
  for (const own of works) if (own.heightM !== null) { const list = known.get(own.use) ?? createGrid<Known>(NEIGHBOUR); known.set(own.use, list); list.add(own, own.box) }
  const laid = areas.map(({ ring, rules }) => { const own = ring?.map(([lat, lon]) => place({ lat, lon })); return { ring: own, box: own && boxOf(own), rules } })
  const ruleFor = ({ ring, use, useLevel, m2 }: Known): HeightRule | undefined => {
    const [x, z] = centreOf(ring)
    for (const area of laid) {
      if (area.ring && !isInRing(area.ring, x, z)) continue
      const rule = area.rules.find(({ uses, underM2 = Infinity, as }) => uses.includes(use) && m2 < underM2 && !(as && useLevel === 'public'))
      if (rule) return rule
    }
    return undefined
  }
  return (own) => {
    const around = (known.get(own.use)?.near(own.box, NEIGHBOUR) ?? []).map(({ heightM }) => heightM ?? 0).sort((a, b) => a - b)
    const rule = ruleFor(own), use = rule?.as ?? own.use
    const typical = !rule?.isFirm && around.length >= LEAST_NEIGHBOURS ? around[Math.floor(around.length / 2)] ?? 0 : rule ? heightOfStoreys(rule.storeys) : LEVELS[own.use] * STOREY_M[own.use]
    // 再按占地收一收，免得小楼像根针
    const [short] = sidesOf(own.ring), slim = Math.max(3.5, metres(short) * (use === 'tower' || use === 'office' ? 5 : 2.2)), flat = own.m2 > 6000 && own.use !== 'mall' ? 24 : Infinity, heightM = Math.min(typical, slim, flat)
    // 邻居说它不矮，就不改类
    return { heightM, use: rule?.as && heightM <= heightOfStoreys(rule.storeys) ? rule.as : own.use }
  }
}
