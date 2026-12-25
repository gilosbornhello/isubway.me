import type { Flat } from './city-geometry.ts'
import type { ParcelUse, Pick } from './city-layouts.ts'
import { chance } from './city-districts.ts'
import { SIGHT_DATA } from './city-sights-data.ts'

// 哪一片是什么样的街区：里弄、老公房、高层小区、商务区、工业区、郊区农田。
// 只以地铁站定位，范围和比例都是示意，不代表那里每一栋楼。登记在 city-sights.json 的 areas。

export type AreaUse = 'lane' | 'estate' | 'highrise' | 'business' | 'works' | 'field'
export interface Quarter extends Flat { readonly use: AreaUse; readonly radiusM: number }
export interface StationSpots { readonly name: string; readonly x: number; readonly z: number }
export interface AreaMap { at(x: number, z: number): AreaUse | null }

/** 片区边缘参差多少，免得切成一个个圆 */
const EDGE_M = 260, NOISE_M = 420, INDEX_M = 2000
const USES: readonly string[] = ['lane', 'estate', 'highrise', 'business', 'works', 'field'] satisfies AreaUse[]
const isUse = (use: string): use is AreaUse => USES.includes(use)

export function quartersAt(stations: readonly StationSpots[]): Quarter[] {
  return SIGHT_DATA.areas.flatMap(({ use, radiusM, stations: names }) => {
    if (!isUse(use)) throw new Error(`没有这种街区：${use}`)
    return names.flatMap((name): Quarter[] => {
      const spot = stations.find((station) => station.name === name)
      return spot ? [{ use, radiusM, x: spot.x, z: spot.z }] : []
    })
  })
}

/** 平滑的起伏，-1 至 1 */
function wave(x: number, z: number): number {
  const u = x / NOISE_M, v = z / NOISE_M, i = Math.floor(u), j = Math.floor(v), ease = (t: number) => t * t * (3 - 2 * t), a = ease(u - i), b = ease(v - j)
  const mix = (p: number, q: number, t: number) => p + (q - p) * t
  return mix(mix(chance(i, j, 41), chance(i + 1, j, 41), a), mix(chance(i, j + 1, 41), chance(i + 1, j + 1, 41), a), b) * 2 - 1
}

/** 只看坐标，从哪边来、先看过哪里都一样。几片重叠时取离自己中心相对更近的 */
export function createAreas(quarters: readonly Quarter[]): AreaMap {
  const cells = new Map<string, Quarter[]>()
  for (const quarter of quarters) {
    const reachM = quarter.radiusM + EDGE_M, [i0, i1, j0, j1] = [quarter.x - reachM, quarter.x + reachM, quarter.z - reachM, quarter.z + reachM].map((v) => Math.floor(v / INDEX_M)) as [number, number, number, number] // 四个数进，四个数出
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells.set(`${i},${j}`, [...(cells.get(`${i},${j}`) ?? []), quarter])
  }
  return {
    at(x, z) {
      let best = 1, use: AreaUse | null = null
      for (const quarter of cells.get(`${Math.floor(x / INDEX_M)},${Math.floor(z / INDEX_M)}`) ?? []) {
        const share = Math.hypot(x - quarter.x, z - quarter.z) / (quarter.radiusM + EDGE_M * wave(x, z))
        if (share < best) { best = share; use = quarter.use }
      }
      return use
    },
  }
}

/** 每种街区里各种地块占几成，加起来不到 1 的部分是空地 */
const MIX: Readonly<Record<AreaUse, readonly (readonly [use: ParcelUse, share: number])[]>> = {
  lane: [['lane', 0.8], ['slab', 0.1], ['green', 0.08]],
  estate: [['slab', 0.84], ['tower', 0.04], ['green', 0.1]],
  highrise: [['tower', 0.74], ['slab', 0.09], ['office', 0.03], ['green', 0.12]],
  business: [['office', 0.64], ['tower', 0.14], ['green', 0.2]],
  works: [['shed', 0.8], ['office', 0.03], ['green', 0.1]],
  field: [['village', 0.17], ['green', 0.03]],
}
/** 行列式住宅几层：老公房一律六层上下，高层小区里一律高板楼 */
export const SLAB_RISE: Readonly<Record<AreaUse, 'low' | 'high'>> = { lane: 'low', estate: 'low', highrise: 'high', business: 'high', works: 'low', field: 'low' }

/** 这一格建什么。null 是空地 */
export function useIn(area: AreaUse, pick: Pick): ParcelUse | null {
  let left = pick(90)
  for (const [use, share] of MIX[area]) { if (left < share) return use; left -= share }
  return null
}
