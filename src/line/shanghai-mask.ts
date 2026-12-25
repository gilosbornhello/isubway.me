// 地理遮罩：某一点是海、江、公园、道路、轨道、地标，还是可以放示意街区的空地。坐标与画面一致：x 东、z 南（m）。
import { pathPoints } from './shanghai-city.ts'
import type { Landmark, ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from './shanghai-schema.ts'

/** mapped：有真实建筑外框的范围，不再放示意楼 */
export type Cover = 'sea' | 'river' | 'water' | 'landmark' | 'track' | 'road' | 'park' | 'mapped' | 'open'
export interface CityMask {
  isSea(x: number, z: number): boolean
  /** 这条东西向的线上，哪些段是海。由西向东 */
  seaSpans(z: number, fromX: number, toX: number): [fromX: number, toX: number][]
  /** marginM 是要放的东西的半径：这么大范围内碰到什么就算什么 */
  coverAt(x: number, z: number, marginM?: number): Cover
}

interface Point { readonly x: number; readonly z: number }
type Lines = Pick<ShanghaiNetwork, 'tracks'>

const CELL_M = 400
/** 快照没有路宽。按双向八车道加两侧留白取整，推定 */
const EXPRESSWAY_HALF_M = 18
const STREET_HALF_M: Readonly<Record<string, number>> = { motorway: 14, trunk: 14, primary: 13, secondary: 10, tertiary: 8 }
const LANE_HALF_M = 5
/** 双线高架或地面轨道，含两侧防护 */
const TRACK_HALF_M = 12
/** 地标占地的半径，推定。机场只让开航站楼一带 */
const LANDMARK_RADIUS_M: Readonly<Record<string, number>> = { tower: 75, mall: 70, stadium: 170, railway: 190, airport: 420, museum: 90, hall: 100 }
const LANDMARK_DEFAULT_M = 55

/** 折线按格子存，查附近的一段不必看全部 */
function createSegmentIndex() {
  const cells = new Map<number, number[]>(), data: number[] = []
  const key = (i: number, j: number) => (i + 4096) * 8192 + j + 4096
  const range = (a: number, b: number, reachM: number) => [Math.floor((Math.min(a, b) - reachM) / CELL_M), Math.floor((Math.max(a, b) + reachM) / CELL_M)] as const
  return {
    add(line: readonly Point[], halfM: number): void {
      line.forEach((b, k) => {
        const a = line[k - 1]
        if (!a) return
        const at = data.push(a.x, a.z, b.x, b.z, halfM) - 5, [i0, i1] = range(a.x, b.x, halfM), [j0, j1] = range(a.z, b.z, halfM)
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
          const list = cells.get(key(i, j))
          if (list) list.push(at)
          else cells.set(key(i, j), [at])
        }
      })
    },
    touches(x: number, z: number, marginM: number): boolean {
      const [i0, i1] = range(x, x, marginM), [j0, j1] = range(z, z, marginM)
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const at of cells.get(key(i, j)) ?? []) {
        const [ax = 0, az = 0, bx = 0, bz = 0, halfM = 0] = [data[at], data[at + 1], data[at + 2], data[at + 3], data[at + 4]]
        const dx = bx - ax, dz = bz - az, square = dx * dx + dz * dz
        const t = square > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / square)) : 0
        const px = x - ax - dx * t, pz = z - az - dz * t, reachM = halfM + marginM
        if (px * px + pz * pz <= reachM * reachM) return true
      }
      return false
    },
  }
}

export interface Ring { readonly points: readonly Point[]; readonly west: number; readonly east: number; readonly north: number; readonly south: number }
export function ringOf(packed: readonly number[]): Ring {
  const points = pathPoints(packed), xs = points.map((p) => p.x), zs = points.map((p) => p.z)
  return { points, west: Math.min(...xs), east: Math.max(...xs), north: Math.min(...zs), south: Math.max(...zs) }
}
export function isInside({ points, west, east, north, south }: Ring, x: number, z: number): boolean {
  if (x < west || x > east || z < north || z > south) return false
  let inside = false
  points.forEach((b, i) => {
    const a = points.at(i - 1) ?? b
    if (a.z > z !== b.z > z && x < a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x)) inside = !inside
  })
  return inside
}

/** 海岸线走向的左手是陆地。往西看遇到的第一条岸线：朝北走的，东侧是水；朝南走的，东侧是陆地；没有岸线就是陆地 */
function createSea(city: Pick<ShanghaiCity, 'coast'>) {
  const rows = new Map<number, [ax: number, az: number, bx: number, bz: number][]>()
  for (const { points } of city.coast) {
    pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1]
      if (!a || a.z === b.z) return
      for (let row = Math.floor(Math.min(a.z, b.z) / CELL_M); row <= Math.floor(Math.max(a.z, b.z) / CELL_M); row++) {
        const list = rows.get(row) ?? []
        list.push([a.x, a.z, b.x, b.z])
        rows.set(row, list)
      }
    })
  }
  /** 由西向东的岸线交点；isSea 为交点东侧是不是水 */
  const crossingsAt = (z: number) => (rows.get(Math.floor(z / CELL_M)) ?? []).flatMap(([ax, az, bx, bz]) =>
    (az > z !== bz > z ? [{ x: ax + ((z - az) / (bz - az)) * (bx - ax), isSea: bz < az }] : [])).sort((p, q) => p.x - q.x)
  return {
    isSea: (x: number, z: number) => crossingsAt(z).filter((c) => c.x <= x).at(-1)?.isSea ?? false,
    seaSpans(z: number, fromX: number, toX: number): [number, number][] {
      const spans: [number, number][] = [], crossings = crossingsAt(z)
      crossings.forEach(({ x, isSea }, i) => {
        const from = Math.max(fromX, x), to = Math.min(toX, crossings[i + 1]?.x ?? toX)
        if (!isSea || from >= to) return
        const last = spans.at(-1)
        if (last && last[1] === from) last[1] = to
        else spans.push([from, to])
      })
      return spans
    },
  }
}

export const landmarkRadiusM = ({ kind }: Pick<Landmark, 'kind'>): number => LANDMARK_RADIUS_M[kind] ?? LANDMARK_DEFAULT_M
export const streetHalfM = (roadClass: string): number => STREET_HALF_M[roadClass.replace(/_link$/, '')] ?? LANE_HALF_M

export function createCityMask(city: ShanghaiCity, corridor: ShanghaiCorridor, network: Lines): CityMask {
  const rivers = createSegmentIndex(), roads = createSegmentIndex(), tracks = createSegmentIndex(), sea = createSea(city)
  for (const { points, widthM } of city.rivers) rivers.add(pathPoints(points), (widthM.value ?? 0) / 2)
  // 地下道路上面可以有楼
  for (const { points, structure } of city.expressways) if (structure !== 'underground') roads.add(pathPoints(points), EXPRESSWAY_HALF_M)
  for (const { points, structure, roadClass } of corridor.roads) if (structure !== 'underground') roads.add(pathPoints(points), streetHalfM(roadClass))
  for (const { points, structure } of network.tracks) if (structure !== 'underground') tracks.add(pathPoints(points), TRACK_HALF_M)
  const parks = [...city.parks, ...corridor.parks].map(({ points, holes = [] }) => ({ outer: ringOf(points), holes: holes.map(ringOf) }))
  const water = corridor.water.map(({ points }) => ringOf(points))
  const landmarks = city.landmarks.flatMap((l) => (l.at ? [{ x: l.at[0] / 100, z: -l.at[1] / 100, radiusM: landmarkRadiusM(l) }] : []))
  const { westM, eastM, northM, southM } = corridor.buildingBounds

  /** 碰没碰到环的边，或就在环里面 */
  const near = ({ west, east, north, south, points }: Ring, x: number, z: number, marginM: number) => {
    if (x < west - marginM || x > east + marginM || z < north - marginM || z > south + marginM) return false
    if (isInside({ west, east, north, south, points }, x, z)) return true
    return marginM > 0 && points.some((b, i) => {
      const a = points[i - 1]
      if (!a) return false
      const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
      return Math.hypot(x - a.x - dx * t, z - a.z - dz * t) <= marginM
    })
  }

  return {
    ...sea,
    coverAt(x, z, marginM = 0) {
      if (sea.isSea(x, z) || (marginM > 0 && (sea.isSea(x - marginM, z) || sea.isSea(x + marginM, z)))) return 'sea'
      if (landmarks.some((l) => Math.hypot(x - l.x, z - l.z) <= l.radiusM + marginM)) return 'landmark'
      if (rivers.touches(x, z, marginM)) return 'river'
      if (water.some((ring) => near(ring, x, z, marginM))) return 'water'
      if (tracks.touches(x, z, marginM)) return 'track'
      if (roads.touches(x, z, marginM)) return 'road'
      if (parks.some(({ outer, holes }) => near(outer, x, z, marginM) && !holes.some((hole) => isInside(hole, x, z)))) return 'park'
      if (x > westM - marginM && x < eastM + marginM && z > -northM - marginM && z < -southM + marginM) return 'mapped'
      return 'open'
    },
  }
}