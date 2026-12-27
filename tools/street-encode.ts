// 一格街道的写法，和 src/line/street-tiles-codec.ts 的读法对应。坐标已经是全网的 0.25 m 整数。
import { constants, deflateRawSync } from 'node:zlib'
import { areaCode, CLASSES, COARSE, END_NONE, END_POINT, END_TABLE, LAYER_ZERO, OWNERS, POWERS, RAIL_POINTS, ROLES, SPOTS, STEP_M, STEPS, TILE_FORMAT, TILE_FORMAT_COARSE, TILE_FORMAT_COARSE_RAIL, TILE_FORMAT_RAIL, TURN_STEPS, USAGES, USES } from '../src/line/street-tiles-codec.ts'
import type { AreaKind, BuildingUse, Level, RailPoint, RealTrack, RoadClass, SpotKind } from '../src/line/street-tiles.ts'

/** 全网量化坐标：东、南，0.25 m 一步 */
export type Step = readonly [x: number, z: number]
export interface DraftBuilding { ring: Step[]; /** 外框已经落在粗格子上，见 street-coarse.ts */ isCoarse?: true; /** 收粗以前的外框。归哪一格、排第几仍按它算 */ was?: Step[]; outlineLevel?: 'inferred' | undefined; heightM: number; heightLevel: Level; use: BuildingUse; useLevel: Level; name?: string | undefined }
export interface DraftJunction { at: Step; signals: boolean; crossings: number }
/** end：接到哪个路口、接在自己那一点上、断头 */
export type DraftEnd = DraftJunction | 'point' | null
export interface DraftRoad {
  points: Step[]; class: RoadClass; lanes: number; lanesLevel: Level; widthM: number
  oneway: boolean; bridge: boolean; tunnel: boolean; layer: number; name?: string | undefined; ends: [DraftEnd, DraftEnd]
}
export interface DraftSpot { kind: SpotKind; at: Step; headingRad: number; name?: string | undefined }
export interface DraftArea { kind: AreaKind; ring: Step[]; outlineLevel?: 'inferred' | undefined; name?: string | undefined }
export interface DraftTrack extends Pick<RealTrack, 'usage' | 'role' | 'power' | 'direction' | 'bridge' | 'tunnel' | 'layer'> { points: Step[]; name?: string | undefined; ref?: string | undefined; owner?: RealTrack['owner'] | undefined; /** 两头有没有接着别的股道 */ ends: [boolean, boolean] }
export interface DraftRailPoint { kind: RailPoint['kind']; level: Level; at: Step }
export interface DraftPlatform { isArea: boolean; points: Step[]; layer: number; ref?: string | undefined }
export interface DraftRail { tracks: DraftTrack[]; points: DraftRailPoint[]; platforms: DraftPlatform[] }
export interface DraftTile { i: number; j: number; buildings: DraftBuilding[]; roads: DraftRoad[]; junctions: DraftJunction[]; spots: DraftSpot[]; areas: DraftArea[]; rail?: DraftRail }

/** 让相近的挨着，差分才小。交错 x、z 的二进制位 */
const morton = ([x, z]: Step, west: number, north: number): number => {
  let out = 0
  const a = Math.max(0, x - west) >> 4, b = Math.max(0, z - north) >> 4
  for (let bit = 15; bit >= 0; bit--) out = out * 4 + (a >> bit & 1) * 2 + (b >> bit & 1)
  return out
}
const compareSteps = (a: Step, b: Step) => a[0] - b[0] || a[1] - b[1]

export function encodeTile({ i, j, buildings, roads, junctions, spots, areas, rail }: DraftTile): Buffer {
  const out: number[] = [], places: number[] = [], west = i * STEPS, north = j * STEPS
  let x = west, z = north
  const write = (value: number, to: number[]): void => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`写不进街道文件的数：${value}`)
    for (; value >= 128; value = Math.floor(value / 128)) to.push(value % 128 + 128)
    to.push(value)
  }
  const uint = (value: number): void => write(value, out)
  const step = ([toX, toZ]: Step): void => {
    for (const d of [toX - x, toZ - z]) write(d < 0 ? -d * 2 - 1 : d * 2, places)
    x = toX; z = toZ
  }
  const path = (points: readonly Step[], isBuilding = false): void => {
    const [head, second] = points, isBox = isBuilding && points.length === 4
    if (!head) throw new Error('空的线')
    uint(points.length)
    points.forEach((p, n) => {
      if (isBox && n === 3 && second) { x -= second[0] - head[0]; z -= second[1] - head[1] }
      step(p)
    })
    x = head[0]; z = head[1]
  }
  const restart = (): void => { x = west; z = north }
  const sorted = <T>(items: readonly T[], at: (item: T) => Step | undefined): T[] => items.map((item) => ({ item, at: at(item) ?? [west, north] as Step }))
    .sort((a, b) => morton(a.at, west, north) - morton(b.at, west, north) || compareSteps(a.at, b.at)).map(({ item }) => item)

  const names = [...new Set([...[...buildings, ...roads, ...spots, ...areas, ...rail?.tracks ?? []].map(({ name }) => name), ...[...rail?.tracks ?? [], ...rail?.platforms ?? []].map(({ ref }) => ref)].flatMap((name) => (name ? [name] : [])))].sort()
  const nameAt = new Map(names.map((name, n) => [name, n + 1])), named = (name: string | undefined) => uint(name ? nameAt.get(name) ?? 0 : 0)
  uint(names.length)
  for (const name of names) { const bytes = new TextEncoder().encode(name); uint(bytes.length); out.push(...bytes) }

  const hasCoarse = buildings.some(({ isCoarse }) => isCoarse)
  const building = (b: DraftBuilding, ring: readonly Step[]): void => {
    uint(USES.indexOf(b.use) * 8 + (b.outlineLevel === 'inferred' ? 4 : 0) + (b.useLevel === 'public' ? 2 : 0) + (b.heightLevel === 'public' ? 1 : 0))
    uint(Math.round(b.heightM / STEP_M)); named(b.name); path(ring, true)
  }
  uint(buildings.length)
  // 编号就是次序，楼的样子由编号定，所以粗细混着按原来的次序写：先写几栋细的，再写几栋粗的，轮着来。两种各接各的头一点
  const inOrder = sorted(buildings, ({ ring, was }) => (was ?? ring)[0])
  // STEPS 是双数，格子的西北角也落在粗格子上
  let other: Step = [west / COARSE, north / COARSE]
  for (let from = 0, isCoarse = false; from < inOrder.length; isCoarse = !isCoarse) {
    let to = from
    while (to < inOrder.length && (inOrder[to]?.isCoarse ?? false) === isCoarse) to++
    if (hasCoarse) uint(to - from)
    for (const b of inOrder.slice(from, to)) building(b, isCoarse ? b.ring.map(([toX, toZ]): Step => [toX / COARSE, toZ / COARSE]) : b.ring)
    from = to
    const own: Step = [x, z]
    x = other[0]; z = other[1]; other = own
  }
  restart()
  const own = new Set(junctions), table = sorted([...new Set([...junctions, ...roads.flatMap(({ ends }) => ends.filter((end): end is DraftJunction => typeof end === 'object' && end !== null))])], ({ at }) => at)
  const tableAt = new Map(table.map((junction, n) => [junction, n + END_TABLE]))
  uint(table.length)
  for (const junction of table) { uint(own.has(junction) ? 1 + (junction.signals ? 2 : 0) + junction.crossings * 4 : 0); step(junction.at) }
  restart()
  uint(roads.length)
  for (const r of sorted(roads, ({ points }) => points[0])) {
    uint(CLASSES.indexOf(r.class) * 16 + (r.tunnel ? 8 : 0) + (r.bridge ? 4 : 0) + (r.oneway ? 2 : 0) + (r.lanesLevel === 'public' ? 1 : 0))
    uint(r.lanes); uint(Math.round(r.widthM / STEP_M)); uint(r.layer + LAYER_ZERO); named(r.name)
    for (const end of r.ends) uint(end === null ? END_NONE : end === 'point' ? END_POINT : tableAt.get(end) ?? NaN)
    path(r.points)
  }
  restart()
  uint(spots.length)
  for (const s of [...SPOTS].flatMap((kind) => sorted(spots.filter((spot) => spot.kind === kind), ({ at }) => at))) {
    const turn = Math.round(s.headingRad / (2 * Math.PI) * TURN_STEPS)
    uint(SPOTS.indexOf(s.kind)); uint((turn % TURN_STEPS + TURN_STEPS) % TURN_STEPS); named(s.name); step(s.at)
  }
  restart()
  // 面有上下，保持给来的先后
  uint(areas.length)
  for (const a of areas) { uint(areaCode(a.kind, a.outlineLevel === 'inferred')); named(a.name); path(a.ring) }
  if (rail) {
    restart()
    uint(rail.tracks.length)
    for (const t of sorted(rail.tracks, ({ points }) => points[0])) {
      uint(USAGES.indexOf(t.usage) + ROLES.indexOf(t.role) * 8)
      uint((t.direction === 'forward' ? 1 : 0) + (t.bridge ? 2 : 0) + (t.tunnel ? 4 : 0) + (t.ends[0] ? 8 : 0) + (t.ends[1] ? 16 : 0) + POWERS.indexOf(t.power) * 32 + OWNERS.indexOf(t.owner ?? null) * 128)
      uint(t.layer + LAYER_ZERO); named(t.name); named(t.ref); path(t.points)
    }
    restart()
    uint(rail.points.length)
    for (const p of sorted(rail.points, ({ at }) => at)) { uint(RAIL_POINTS.indexOf(p.kind) * 2 + (p.level === 'public' ? 1 : 0)); step(p.at) }
    restart()
    uint(rail.platforms.length)
    for (const p of sorted(rail.platforms, ({ points }) => points[0])) { uint((p.isArea ? 1 : 0) + (p.layer + LAYER_ZERO) * 2); named(p.ref); path(p.points) }
  }
  const head: number[] = []
  write(hasCoarse ? (rail ? TILE_FORMAT_COARSE_RAIL : TILE_FORMAT_COARSE) : rail ? TILE_FORMAT_RAIL : TILE_FORMAT, head); write(out.length, head)
  return deflateRawSync(Uint8Array.from(head.concat(out, places)), { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY })
}
