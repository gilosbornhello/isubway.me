// 一格街道的二进制读法。坐标是 0.25 m 的整数，先差分再变长编码；属性在前、坐标在后分开放，最后整个用 deflate 压。写法在 tools/street-encode.ts，改这里要一起改。
import type { AreaKind, BuildingUse, Flat, RailPlatform, RailPoint, RealArea, RealBuilding, RealJunction, RealRoad, RealSpot, RealTrack, RoadClass, SpotKind, StreetTile, TileRail } from './street-tiles.ts'

export const TILE_FORMAT = 3
/** 后面多一段国铁。没有国铁的格子仍写成上面那种 */
export const TILE_FORMAT_RAIL = 4
/** 楼里有坐标粗一倍的：先几栋照旧的，再几栋粗的，轮着来，每一截前面写有几栋。后一种带国铁。没有粗楼的格子仍写成上面两种 */
export const TILE_FORMAT_COARSE = 5, TILE_FORMAT_COARSE_RAIL = 6
/** 粗的那种，一步等于几个 0.25 m */
export const COARSE = 2
export const TILE_M = 1000
export const STEP_M = 0.25
/** 覆盖标记一格的边长；一格街道有 8 × 8 个 */
export const COVER_M = 125
export const STEPS = TILE_M / STEP_M

// 次序就是文件里的编号，只能往后加
export const USES: readonly BuildingUse[] = ['house', 'lane', 'slab', 'tower', 'office', 'shop', 'mall', 'school', 'hospital', 'works', 'station', 'public', 'shed', 'other']
export const CLASSES: readonly RoadClass[] = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'pedestrian', 'footway', 'cycleway']
export const SPOTS: readonly SpotKind[] = ['crossing', 'signal', 'busStop', 'tree', 'subwayEntrance', 'pole', 'gate']
export const AREAS: readonly AreaKind[] = ['park', 'grass', 'wood', 'garden', 'farmland', 'water', 'pitch', 'parking', 'plaza', 'construction', 'railway', 'residential', 'industrial', 'commercial', 'school']
/** 后来加的种类。接在两倍 AREAS 的后面编号，旧文件里的号不变 */
const LATER_AREAS: readonly AreaKind[] = ['wetland']
/** 种类和是不是推的合成一个数 */
export function areaCode(kind: AreaKind, isSeen: boolean): number {
  const at = AREAS.indexOf(kind)
  return at >= 0 ? at + (isSeen ? AREAS.length : 0) : (AREAS.length + LATER_AREAS.indexOf(kind)) * 2 + (isSeen ? 1 : 0)
}
export const USAGES: readonly RealTrack['usage'][] = ['unknown', 'main', 'branch', 'industrial']
export const ROLES: readonly RealTrack['role'][] = ['unknown', 'through', 'siding', 'yard', 'spur', 'crossover']
export const POWERS: readonly RealTrack['power'][] = ['unknown', 'overhead', 'none']
/** 0 是没写。以前的格子这几位都是 0，读出来不变 */
export const OWNERS: readonly (RealTrack['owner'] | null)[] = [null, 'national', 'private', 'regional', 'metro']
export const RAIL_POINTS: readonly RailPoint['kind'][] = ['switch', 'crossing', 'buffer', 'door']
export const TURN_STEPS = 256
/** 路口表之前的两个特别编号：断头；接在一个普通的点上 */
export const END_NONE = 0, END_POINT = 1, END_TABLE = 2
export const LAYER_ZERO = 8

const HALF = 2 ** 19, SPAN = 2 ** 20, TILE_HALF = 512, TILE_SPAN = 1024, OWN_SPAN = 2 ** 16
export const tileKey = (i: number, j: number): string => `t${i}_${j}`
/** 由全网的量化坐标得到编号，所以相邻两格不用互相查就对得上 */
export const pointId = (stepX: number, stepZ: number): number => (stepX + HALF) * SPAN + stepZ + HALF
const ownId = (i: number, j: number, n: number): number => ((i + TILE_HALF) * TILE_SPAN + j + TILE_HALF) * OWN_SPAN + n

/** 每解这么多件让一次，外面据此看时间 */
const PAUSE_EVERY = 16

/** 逐步解开一格。每次 yield 都可以停下，下一帧接着来 */
export function* decodeTile(bytes: Uint8Array, i: number, j: number): Generator<void, StreetTile> {
  let at = 0, metaEnd = bytes.length, placeAt = 0
  const uint = (): number => { const value = read(at, metaEnd); at = next; return value }
  let next = 0
  const read = (from: number, end: number): number => {
    let value = 0, scale = 1
    next = from
    for (;;) {
      const own = next < end ? bytes[next++] : undefined
      if (own === undefined || scale > 2 ** 35) throw new Error('街道数据在半截断了')
      value += (own & 127) * scale
      if (own < 128) return value
      scale *= 128
    }
  }
  const int = (): number => { const value = read(placeAt, bytes.length); placeAt = next; return value % 2 === 0 ? value / 2 : -(value + 1) / 2 }
  const pick = <T>(list: readonly T[], n: number): T => {
    const own = list[n]
    if (own === undefined) throw new Error('街道数据的编号越界')
    return own
  }
  const format = uint()
  const hasCoarse = format === TILE_FORMAT_COARSE || format === TILE_FORMAT_COARSE_RAIL, hasRail = format === TILE_FORMAT_RAIL || format === TILE_FORMAT_COARSE_RAIL
  if (format !== TILE_FORMAT && !hasRail && !hasCoarse) throw new Error('街道数据的格式版本不对')
  const metaBytes = uint()
  metaEnd = placeAt = at + metaBytes
  if (metaEnd > bytes.length) throw new Error('街道数据在半截断了')
  const west = i * STEPS, north = j * STEPS
  let x = 0, z = 0, unit = 1
  const flat = (): Flat => ({ x: (west + x * unit) * STEP_M, z: (north + z * unit) * STEP_M })
  const step = (): Flat => { x += int(); z += int(); return flat() }
  const restart = (): void => { x = 0; z = 0 }
  /** 一条线：每条的头一点接着上一条的头一点差分。四个角的楼多半是平行四边形，第三条边只存它和第一条边差多少 */
  const path = (count: number, isBuilding = false): Flat[] => {
    const points = [step()], headX = x, headZ = z, isBox = isBuilding && count === 4
    let sideX = 0, sideZ = 0
    for (let n = 1; n < count; n++) {
      if (isBox && n === 3) { x -= sideX; z -= sideZ }
      points.push(step())
      if (n === 1) { sideX = x - headX; sideZ = z - headZ }
    }
    lastX = x; lastZ = z
    x = headX; z = headZ
    return points
  }
  let lastX = 0, lastZ = 0

  const text = new TextDecoder(), names: string[] = [], nameCount = uint()
  for (let n = 0; n < nameCount; n++) {
    const length = uint()
    names.push(text.decode(bytes.subarray(at, at += length)))
  }
  const named = (n: number): { name?: string } => (n === 0 ? {} : { name: pick(names, n - 1) })
  yield

  const buildings: RealBuilding[] = [], buildingCount = uint()
  for (let otherX = 0, otherZ = 0; buildings.length < buildingCount; unit = unit === 1 ? COARSE : 1, [x, z, otherX, otherZ] = [otherX, otherZ, x, z]) for (let left = hasCoarse ? uint() : buildingCount; left > 0; left--) {
    const n = buildings.length, head = uint(), heightM = uint() * STEP_M, name = named(uint()), ring = path(uint(), true)
    buildings.push({ id: ownId(i, j, n), ring, heightM, heightLevel: head & 1 ? 'public' : 'inferred', use: pick(USES, head >> 3), useLevel: head & 2 ? 'public' : 'inferred', ...(head & 4 ? { outlineLevel: 'inferred' as const } : {}), ...name })
    if (n % PAUSE_EVERY === 0) yield
  }
  yield

  restart()
  unit = 1
  const table: number[] = [], junctions: RealJunction[] = [], junctionCount = uint()
  for (let n = 0; n < junctionCount; n++) {
    const head = uint(), own = step(), id = pointId(west + x, north + z)
    table.push(id)
    if (head & 1) junctions.push({ id, at: own, signals: (head & 2) !== 0, crossings: head >> 2 })
    if (n % (PAUSE_EVERY * 4) === 0) yield
  }
  restart()
  const roads: RealRoad[] = [], roadCount = uint()
  for (let n = 0; n < roadCount; n++) {
    const head = uint(), kind = pick(CLASSES, head >> 4), lanes = uint(), widthM = uint() * STEP_M, layer = uint() - LAYER_ZERO, name = named(uint()), from = uint(), to = uint(), points = path(uint())
    const end = (code: number, stepX: number, stepZ: number) => (code === END_NONE ? -1 : code === END_POINT ? pointId(west + stepX, north + stepZ) : pick(table, code - END_TABLE))
    roads.push({
      id: ownId(i, j, n), points, class: kind, lanes, lanesLevel: head & 1 ? 'public' : 'inferred', widthM,
      oneway: (head & 2) !== 0, bridge: (head & 4) !== 0, tunnel: (head & 8) !== 0, layer, ...name, ends: [end(from, x, z), end(to, lastX, lastZ)],
    })
    if (n % PAUSE_EVERY === 0) yield
  }
  yield

  restart()
  const spots: RealSpot[] = [], spotCount = uint()
  for (let n = 0; n < spotCount; n++) {
    const kind = pick(SPOTS, uint()), headingRad = uint() * 2 * Math.PI / TURN_STEPS, name = named(uint())
    spots.push({ kind, at: step(), headingRad, ...name })
    if (n % (PAUSE_EVERY * 4) === 0) yield
  }
  restart()
  const areas: RealArea[] = [], areaCount = uint()
  for (let n = 0; n < areaCount; n++) {
    const head = uint(), later = head - AREAS.length * 2, isSeen = later >= 0 ? later % 2 === 1 : head >= AREAS.length, kind = later >= 0 ? pick(LATER_AREAS, later >> 1) : pick(AREAS, isSeen ? head - AREAS.length : head), name = named(uint())
    areas.push({ id: ownId(i, j, n), kind, ring: path(uint()), ...(isSeen ? { outlineLevel: 'inferred' as const, outlineReason: kind === 'railway' ? 'tracks' as const : kind === 'garden' ? 'belt' as const : 'imagery' as const } : {}), ...name })
    if (n % PAUSE_EVERY === 0) yield
  }
  yield

  const rail = (): TileRail => {
    const tracks: RealTrack[] = [], points: RailPoint[] = [], platforms: RailPlatform[] = []
    const ref = (n: number): { ref?: string } => (n === 0 ? {} : { ref: pick(names, n - 1) })
    restart()
    for (let n = 0, count = uint(); n < count; n++) {
      const kind = uint(), head = uint(), layer = uint() - LAYER_ZERO, name = named(uint()), own = ref(uint()), line = path(uint()), owner = pick(OWNERS, head >> 7)
      tracks.push({
        id: ownId(i, j, n), points: line, usage: pick(USAGES, kind % 8), role: pick(ROLES, kind >> 3), power: pick(POWERS, head >> 5 & 3), direction: head & 1 ? 'forward' : 'unknown', bridge: (head & 2) !== 0, tunnel: (head & 4) !== 0, layer, ...name, ...own, ...(owner ? { owner } : {}),
        ends: [head & 8 ? pointId(west + x, north + z) : -1, head & 16 ? pointId(west + lastX, north + lastZ) : -1],
      })
    }
    restart()
    for (let n = 0, count = uint(); n < count; n++) { const head = uint(), own = step(); points.push({ id: pointId(west + x, north + z), kind: pick(RAIL_POINTS, head >> 1), at: own, level: head & 1 ? 'public' : 'inferred' }) }
    restart()
    for (let n = 0, count = uint(); n < count; n++) { const head = uint(), own = ref(uint()), line = path(uint()); platforms.push({ id: ownId(i, j, n), shape: head & 1 ? 'area' : 'line', points: line, layer: (head >> 1) - LAYER_ZERO, ...own }) }
    return { tracks, points, platforms }
  }
  const own = hasRail ? { rail: rail() } : {}
  if (at !== metaEnd || placeAt !== bytes.length) throw new Error('街道数据多出一截')
  return { key: tileKey(i, j), box: [i * TILE_M, j * TILE_M, (i + 1) * TILE_M, (j + 1) * TILE_M], buildings, roads, junctions, spots, areas, ...own }
}
