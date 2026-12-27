// 地理遮罩：某一点是海、江、公园、道路、轨道、地标，还是可以放示意街区的空地。坐标与画面一致：x 东、z 南（m）。
import { laidTracks, type Rails } from './round-tracks.ts'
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
  /** 只问轨道和快速路。地标那一圈里 coverAt 只答地标，底下有没有轨道要另问 */
  isOnLine(x: number, z: number, marginM: number): boolean
}

interface Point { readonly x: number; readonly z: number }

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
    // 搭一座城要问几十万次，所以不在这里拆数组、不临时造对象
    touches(x: number, z: number, marginM: number): boolean {
      const i1 = Math.floor((x + marginM) / CELL_M), j0 = Math.floor((z - marginM) / CELL_M), j1 = Math.floor((z + marginM) / CELL_M)
      for (let i = Math.floor((x - marginM) / CELL_M); i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const list = cells.get(key(i, j))
        if (list) for (const at of list) if (isNearSegment(x, z, data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, data[at + 3] ?? 0, (data[at + 4] ?? 0) + marginM)) return true
      }
      return false
    },
  }
}
/** 离线段 a 到 b 不超过 reachM */
export function isNearSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number, reachM: number): boolean {
  const dx = bx - ax, dz = bz - az, square = dx * dx + dz * dz
  const t = square > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / square)) : 0
  const px = x - ax - dx * t, pz = z - az - dz * t
  return px * px + pz * pz <= reachM * reachM
}

export interface Ring { readonly points: readonly Point[]; readonly west: number; readonly east: number; readonly north: number; readonly south: number }
export function ringOf(packed: readonly number[]): Ring {
  const points = pathPoints(packed), xs = points.map((p) => p.x), zs = points.map((p) => p.z)
  return { points, west: Math.min(...xs), east: Math.max(...xs), north: Math.min(...zs), south: Math.max(...zs) }
}
export function isInside({ points, west, east, north, south }: Ring, x: number, z: number): boolean {
  if (x < west || x > east || z < north || z > south) return false
  let inside = false, a = points.at(-1)
  for (const b of points) {
    if (a && a.z > z !== b.z > z && x < a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x)) inside = !inside
    a = b
  }
  return inside
}

/** 点多的环把边按南北分成一条一条存。整片海湾、整座山有上万个点，每问一处都从头扫一遍，进一座城要多等十几秒 */
interface RowedRing extends Ring { /** 每条边 a.x、a.z、b.x、b.z、是不是首尾之间补的一条 */ readonly rows: ReadonlyMap<number, readonly number[]> }
const ROW_M = 50
export function rowedRing(ring: Ring): RowedRing {
  const rows = new Map<number, number[]>()
  ring.points.forEach((b, i, all) => {
    const a = all[i - 1] ?? all.at(-1) ?? b
    for (let row = Math.floor(Math.min(a.z, b.z) / ROW_M); row <= Math.floor(Math.max(a.z, b.z) / ROW_M); row++) {
      const own = rows.get(row)
      if (own) own.push(a.x, a.z, b.x, b.z, i === 0 ? 1 : 0)
      else rows.set(row, [a.x, a.z, b.x, b.z, i === 0 ? 1 : 0])
    }
  })
  return { ...ring, rows }
}
/** 和 isInside 同一算法 */
export function isInRows({ rows, west, east, north, south }: RowedRing, x: number, z: number): boolean {
  if (x < west || x > east || z < north || z > south) return false
  let inside = false
  const own = rows.get(Math.floor(z / ROW_M)) ?? []
  for (let i = 0; i < own.length; i += 5) {
    const ax = own[i] ?? 0, az = own[i + 1] ?? 0, bx = own[i + 2] ?? 0, bz = own[i + 3] ?? 0
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside
  }
  return inside
}
/** 碰没碰到环的边，或就在环里面。首尾之间补的那条不算边 */
export function isNearRing(ring: RowedRing, x: number, z: number, marginM: number): boolean {
  if (x < ring.west - marginM || x > ring.east + marginM || z < ring.north - marginM || z > ring.south + marginM) return false
  return isInRows(ring, x, z) || isByEdge(ring, x, z, marginM)
}
/** 离外圈的边不到 marginM，里外都算 */
function isByEdge(ring: RowedRing, x: number, z: number, marginM: number): boolean {
  if (!(marginM > 0)) return false
  for (let row = Math.floor((z - marginM) / ROW_M); row <= Math.floor((z + marginM) / ROW_M); row++) {
    const own = ring.rows.get(row) ?? []
    for (let i = 0; i < own.length; i += 5) {
      if (own[i + 4] === 1) continue
      const ax = own[i] ?? 0, az = own[i + 1] ?? 0, dx = (own[i + 2] ?? 0) - ax, dz = (own[i + 3] ?? 0) - az, square = dx * dx + dz * dz
      const t = square > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / square)) : 0
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) <= marginM) return true
    }
  }
  return false
}

interface Bounds { readonly west: number; readonly east: number; readonly north: number; readonly south: number }
/** 有外框的东西按格子存，只挨个问附近的几样。大的一样占很多格，会被问到两遍，不影响答案 */
function createBoundsIndex<T extends Bounds>(items: readonly T[]) {
  const cells = new Map<number, T[]>(), key = (i: number, j: number) => (i + 4096) * 8192 + j + 4096
  for (const item of items) for (let i = Math.floor(item.west / CELL_M); i <= Math.floor(item.east / CELL_M); i++) for (let j = Math.floor(item.north / CELL_M); j <= Math.floor(item.south / CELL_M); j++) {
    const list = cells.get(key(i, j))
    if (list) list.push(item)
    else cells.set(key(i, j), [item])
  }
  return (x: number, z: number, marginM: number, use: (item: T, x: number, z: number, marginM: number) => boolean): boolean => {
    const i1 = Math.floor((x + marginM) / CELL_M), j0 = Math.floor((z - marginM) / CELL_M), j1 = Math.floor((z + marginM) / CELL_M)
    for (let i = Math.floor((x - marginM) / CELL_M); i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const list = cells.get(key(i, j))
      if (list) for (const item of list) if (use(item, x, z, marginM)) return true
    }
    return false
  }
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
  /** 一行里从西到东有很多段岸线，多数永远轮不到：按 400 m 一格，只留可能是西边最近的几段 */
  const nearby = new Map<number, readonly (readonly [ax: number, az: number, bx: number, bz: number])[]>()
  function candidates(i: number, j: number): readonly (readonly [ax: number, az: number, bx: number, bz: number])[] {
    const east = (i + 1) * CELL_M, west = i * CELL_M, north = j * CELL_M, south = north + CELL_M, all = (rows.get(j) ?? []).filter(([ax, , bx]) => Math.min(ax, bx) <= east)
    // 整行都有、又更靠东的一段在前面挡着，再往西的就用不上了
    const wall = all.reduce((most, [ax, az, bx, bz]) => (Math.min(az, bz) <= north && Math.max(az, bz) > south && Math.max(ax, bx) < west ? Math.max(most, Math.min(ax, bx)) : most), -Infinity)
    return all.filter(([ax, , bx]) => Math.max(ax, bx) >= wall)
  }
  /** 由西向东的岸线交点；isSea 为交点东侧是不是水 */
  const crossingsAt = (z: number) => (rows.get(Math.floor(z / CELL_M)) ?? []).flatMap(([ax, az, bx, bz]) =>
    (az > z !== bz > z ? [{ x: ax + ((z - az) / (bz - az)) * (bx - ax), isSea: bz < az }] : [])).sort((p, q) => p.x - q.x)
  return {
    /** 与 crossingsAt 同一算法，只留西边最近的一处，不排整行 */
    isSea(x: number, z: number): boolean {
      const i = Math.floor(x / CELL_M), j = Math.floor(z / CELL_M), key = (i + 4096) * 8192 + j + 4096
      let row = nearby.get(key)
      if (!row) nearby.set(key, row = candidates(i, j))
      let nearest = -Infinity, isSea = false
      for (const own of row) {
        const ax = own[0], az = own[1], bx = own[2], bz = own[3]
        if (az > z === bz > z) continue
        const at = ax + ((z - az) / (bz - az)) * (bx - ax)
        if (at <= x && at >= nearest) { nearest = at; isSea = bz < az }
      }
      return isSea
    },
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

interface Disc extends Bounds { readonly x: number; readonly z: number; readonly radiusM: number }
const spotOf = (x: number, z: number, radiusM: number): Disc => ({ x, z, radiusM, west: x - radiusM, east: x + radiusM, north: z - radiusM, south: z + radiusM })
const isBeside = (l: Disc, x: number, z: number, marginM: number): boolean => Math.hypot(x - l.x, z - l.z) <= l.radiusM + marginM

export function createCityMask(city: ShanghaiCity, corridor: ShanghaiCorridor, network: Rails): CityMask {
  const rivers = createSegmentIndex(), roads = createSegmentIndex(), tracks = createSegmentIndex(), sea = createSea(city)
  for (const { points, widthM } of city.rivers) rivers.add(pathPoints(points), (widthM.value ?? 0) / 2)
  // 地下道路上面可以有楼
  for (const { points, structure } of city.expressways) if (structure !== 'underground') roads.add(pathPoints(points), EXPRESSWAY_HALF_M)
  for (const { points, structure, roadClass } of corridor.roads) if (structure !== 'underground') roads.add(pathPoints(points), streetHalfM(roadClass))
  const laid = laidTracks(network, 'far')
  network.tracks.forEach(({ structure }, i) => { if (structure !== 'underground') tracks.add(laid(i).points, TRACK_HALF_M) })
  const parks = [...city.parks, ...corridor.parks].map(({ points, holes = [] }) => ({ ...rowedRing(ringOf(points)), holes: holes.map((hole) => rowedRing(ringOf(hole))) }))
  const water = corridor.water.map(({ points, holes = [] }) => ({ ...rowedRing(ringOf(points)), holes: holes.map((hole) => rowedRing(ringOf(hole))) }))
  const landmarks = city.landmarks.flatMap((l) => (l.at ? [spotOf(l.at[0] / 100, -l.at[1] / 100, landmarkRadiusM(l))] : []))
  const isAtLandmark = createBoundsIndex(landmarks), isAtWater = createBoundsIndex(water), isAtPark = createBoundsIndex(parks)
  const { westM, eastM, northM, southM } = corridor.buildingBounds

  const inPark = (park: (typeof parks)[number], x: number, z: number, marginM: number): boolean => isNearRing(park, x, z, marginM) && !park.holes.some((hole) => isInRows(hole, x, z))
  // 水里的岛不算水，岛边 marginM 以内还算。岛上的湖自己另有一圈
  const inWater = (own: (typeof water)[number], x: number, z: number, marginM: number): boolean => isNearRing(own, x, z, marginM) && !own.holes.some((hole) => isInRows(hole, x, z) && !isByEdge(hole, x, z, marginM))

  return {
    ...sea,
    isOnLine: (x, z, marginM) => tracks.touches(x, z, marginM) || roads.touches(x, z, marginM),
    coverAt(x, z, marginM = 0) {
      if (sea.isSea(x, z) || (marginM > 0 && (sea.isSea(x - marginM, z) || sea.isSea(x + marginM, z)))) return 'sea'
      if (isAtLandmark(x, z, marginM, isBeside)) return 'landmark'
      if (rivers.touches(x, z, marginM)) return 'river'
      if (isAtWater(x, z, marginM, inWater)) return 'water'
      if (tracks.touches(x, z, marginM)) return 'track'
      if (roads.touches(x, z, marginM)) return 'road'
      if (isAtPark(x, z, marginM, inPark)) return 'park'
      if (x > westM - marginM && x < eastM + marginM && z > -northM - marginM && z < -southM + marginM) return 'mapped'
      return 'open'
    },
  }
}