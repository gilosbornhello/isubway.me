// 全网交路的位置查询。纯函数，只依赖已载入的数据包；没有高度，因为资料里没有埋深和桥高。
import type { Provenance } from './schema.ts'
import { laidTail, laidTracks } from './round-tracks.ts'
import type { MetroRoute, RouteStop, ShanghaiNetwork, Structure } from './shanghai-schema.ts'
import { pathKey, stopMarks, type Marks } from './stop-marks.ts'

/** 与驾驶画面同一坐标系：x 东、z 南（m）。朝向从正北顺时针，连续展开；环线每多走一圈差 2π */
export interface RoutePose { m: number; x: number; z: number; headingRad: number; structure: Structure }
export interface StructureSpan { fromM: number; toM: number; structure: Structure; level: Provenance['level'] }
/** m 是车头停的地方；aheadM 是它在地图停靠点前方多远，没有挪的是 0 */
export interface StopRef extends RouteStop { index: number; aheadM: number }
/** distanceM 沿线量，站在前方为正 */
export interface StopDistance extends StopRef { distanceM: number }
/** 怎么走过去：站内连通、要出站，null 是资料没有写 */
export type Walk = 'inside' | 'outside' | null
export interface Transfer { line: string; station: string; route: string; m: number; sameStation: boolean; /** 站名不同的换乘才有 */ walk?: Walk }
/** 站名不同、资料写明能换的一组站，几座之间都能互相换 */
export interface Interchange { readonly stations: readonly string[]; readonly walk: Walk }

export interface RouteGeometry {
  /** info.stops 的里程已经是停车点。原来的停靠点从 routes.drawn 取 */
  id: string; info: MetroRoute; lengthM: number; loop: boolean
  /** 中线走到哪里为止。终点站前面照地图接了尾轨的比 lengthM 长，车头可以停在 lengthM 以外 */
  endM: number
  /** 停车点照地图上的停靠点，没有往前挪 */
  isDrawn: boolean
  /** 大站车、直达车另有一条中线时，这就是那一条 */
  isThrough: boolean
  structures: readonly StructureSpan[]
  /** 开放线路只收 0 至 endM；环线可用任意里程，返回的 m 归到一圈内 */
  poseAt(m: number): RoutePose
  /** 开放线路到头停住；环线不截断，也不归零，朝向才能连续 */
  advance(m: number, deltaM: number): { m: number; ended: 'start' | 'end' | null }
  /** 当前点前后的等距点，含端点；开放线路到头为止 */
  around(m: number, behindM: number, aheadM: number, stepM: number): RoutePose[]
  stop(station: string): StopRef
  nearestStop(m: number): StopDistance
  /** 正停在站上时返回再下一站 */
  nextStop(m: number): StopDistance | null
  project(x: number, z: number): { m: number; offsetM: number }
}

export interface ShanghaiRoutes {
  /** service 是开法。不给就是站站停的车；大站车、直达车在几座站走的股道不同，里程也就不同 */
  route(id: string, service?: string): RouteGeometry
  /** 同一张线网，停车点照地图上的停靠点。只给停车点还没往前挪时的旧录带，和按位置算的工具用 */
  readonly drawn: ShanghaiRoutes
  /** 在这座站能换到的全部交路，含本线其他方向和分支。同名的在前，站名不同的在后，要出站的最后 */
  transfersAt(station: string): Transfer[]
}

/** 朝向取前后各 10 m 的连线，折点处才不会突然转向 */
const HEADING_REACH_M = 10
const AT_STOP_M = 0.5
const ROUNDING_M = 0.005

function get<T>(list: readonly T[], i: number): T {
  const item = list[i]
  if (item === undefined) throw new RangeError(`下标 ${i} 超出 ${list.length}`)
  return item
}
const wrapAngle = (rad: number) => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI))

interface Vertex { x: number; z: number; m: number }
type RouteData = Pick<ShanghaiNetwork, 'routes' | 'stations' | 'tracks' | 'nameGroups'> & { readonly hash?: string | undefined }

function readVertices(network: RouteData, route: MetroRoute): { vertices: Vertex[]; structures: StructureSpan[] } {
  const vertices: Vertex[] = [], structures: StructureSpan[] = []
  for (const index of route.tracks) {
    const track = get(network.tracks, index)
    const fromM = vertices.at(-1)?.m ?? 0, { points, at } = laidTracks(network)(index)
    // 里程是原折线上的，位置是圆顺后的。没有圆顺资料的城市两样本来就是一条线
    points.forEach(({ x, z }, i) => { if (i > 0 || vertices.length === 0) vertices.push({ x, z, m: fromM + (at[i] ?? 0) }) })
    const toM = vertices.at(-1)?.m ?? 0, previous = structures.at(-1)
    if (previous?.structure === track.structure) previous.toM = toM
    else structures.push({ fromM, toM, structure: track.structure, level: track.level })
  }
  return { vertices, structures }
}

/** marks 是 null 时停车点就是地图上的停靠点 */
function createRoute(network: RouteData, given: MetroRoute, isThrough: boolean, marks: Marks | null): RouteGeometry {
  const { vertices, structures } = readVertices(network, given), loop = given.loop !== null
  const lengthM = get(vertices, vertices.length - 1).m, ahead = marks?.routes[pathKey(given.id, isThrough)] ?? {}, tail = marks?.tails[given.id]
  const stops = given.stops.map((stop, index): StopRef => { const aheadM = ahead[stop.station]?.aheadM ?? 0; return { ...stop, m: stop.m + aheadM, index, aheadM } })
  const info: MetroRoute = marks ? { ...given, stops } : given
  if (tail) {
    const { points, at } = laidTail(network, given.id, tail.points)
    points.forEach(({ x, z }, i) => { if (i > 0) vertices.push({ x, z, m: lengthM + (at[i] ?? 0) }) })
    structures.push({ fromM: lengthM, toM: get(vertices, vertices.length - 1).m, structure: tail.structure, level: 'public' })
  }
  const endM = get(vertices, vertices.length - 1).m
  const segments = vertices.slice(1).map((b, i) => {
    const a = get(vertices, i)
    return Math.atan2(b.x - a.x, a.z - b.z)
  })
  // 展开成连续角度；折角都远小于 180°，取最近的一圈即可
  segments.forEach((heading, i) => { if (i > 0) segments[i] = get(segments, i - 1) + wrapAngle(heading - get(segments, i - 1)) })
  const lapTurn = loop ? 2 * Math.PI * Math.round((get(segments, segments.length - 1) - get(segments, 0)) / (2 * Math.PI)) : 0

  const locate = (m: number) => {
    let low = 0, high = vertices.length - 2
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (get(vertices, middle).m <= m) low = middle
      else high = middle - 1
    }
    return low
  }
  const lapOf = (m: number) => (loop ? Math.floor(m / lengthM) : 0)
  const pointAt = (m: number) => {
    const local = m - lapOf(m) * lengthM, i = locate(local), a = get(vertices, i), b = get(vertices, i + 1)
    const t = b.m > a.m ? (local - a.m) / (b.m - a.m) : 0
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, segment: i }
  }
  // 数据里的里程取两位小数，末端允许多出这点舍入
  const check = (m: number) => {
    if (!Number.isFinite(m) || (!loop && (m < 0 || m > endM + ROUNDING_M))) throw new RangeError(`里程 ${m} 不在 ${info.id} 的 0 至 ${endM} 内`)
    return loop ? m : Math.min(m, endM)
  }
  const advance = (m: number, deltaM: number): ReturnType<RouteGeometry['advance']> => {
    const next = check(m) + deltaM
    if (loop) return { m: next, ended: null }
    return next < 0 ? { m: 0, ended: 'start' } : next > endM ? { m: endM, ended: 'end' } : { m: next, ended: null }
  }

  const geometry: RouteGeometry = {
    id: info.id, info, lengthM, endM, loop, isDrawn: marks === null, isThrough, structures, advance,
    poseAt(raw) {
      const m = check(raw), { x, z, segment } = pointAt(m), lap = lapOf(m)
      const [back, front] = [-HEADING_REACH_M, HEADING_REACH_M].map((d) => pointAt(loop ? m + d : Math.min(endM, Math.max(0, m + d))))
      if (!back || !front) throw new Error('缺少朝向取样点')
      const base = get(segments, segment)
      const headingRad = base + wrapAngle(Math.atan2(front.x - back.x, back.z - front.z) - base) + lap * lapTurn
      const local = m - lap * lengthM
      const span = structures.find((s) => local < s.toM) ?? get(structures, structures.length - 1)
      return { m: local, x, z, headingRad, structure: span.structure }
    },
    around(m, behindM, aheadM, stepM) {
      if (!(stepM > 0) || !(behindM >= 0) || !(aheadM >= 0)) throw new RangeError('间距必须为正，前后距离不能为负')
      const from = advance(m, -behindM).m, to = advance(m, aheadM).m, at = new Set([from, m, to])
      for (let d = stepM; m - d > from; d += stepM) at.add(m - d)
      for (let d = stepM; m + d < to; d += stepM) at.add(m + d)
      return [...at].sort((a, b) => a - b).map((p) => geometry.poseAt(p))
    },
    stop(station) {
      const found = stops.find((s) => s.station === station)
      if (!found) throw new Error(`${info.id} 不停 ${station}`)
      return found
    },
    nearestStop(raw) {
      const m = check(raw), local = m - lapOf(m) * lengthM
      const list = stops.map((stop): StopDistance => ({ ...stop, distanceM: loop ? wrapTo(stop.m - local, lengthM) : stop.m - local }))
      return list.reduce((best, s) => (Math.abs(s.distanceM) < Math.abs(best.distanceM) ? s : best))
    },
    nextStop(raw) {
      const m = check(raw), local = m - lapOf(m) * lengthM
      const ahead = stops.find((s) => s.m > local + AT_STOP_M)
      if (ahead) return { ...ahead, distanceM: ahead.m - local }
      const first = loop ? stops.find((s) => s.m + lengthM > local + AT_STOP_M) : undefined
      return first ? { ...first, distanceM: first.m + lengthM - local } : null
    },
    project(x, z) {
      let best = { m: 0, offsetM: Infinity }
      for (let i = 1; i < vertices.length; i++) {
        const a = get(vertices, i - 1), b = get(vertices, i), dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz
        const t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
        const offsetM = Math.hypot(x - a.x - dx * t, z - a.z - dz * t)
        if (offsetM < best.offsetM) best = { m: a.m + (b.m - a.m) * t, offsetM }
      }
      return best
    },
  }
  return geometry
}

/** 归到 ±半圈内 */
function wrapTo(value: number, lap: number): number {
  return value - lap * Math.round(value / lap)
}

/** interchanges 是站名不同的换乘，不给就只认同名站 */
export function createShanghaiRoutes(network: RouteData, interchanges: readonly Interchange[] = []): ShanghaiRoutes {
  return routesWith(network, interchanges, true)
}
function routesWith(network: RouteData, interchanges: readonly Interchange[], isMarked: boolean): ShanghaiRoutes {
  const infos = new Map(network.routes.map((r) => [r.id, r]))
  const stations = new Map(network.stations.map((s) => [s.id, s]))
  let drawn: ShanghaiRoutes | null = null
  const built = new Map<string, RouteGeometry>(), linked = [...interchanges].sort((a, b) => Number(a.walk === 'outside') - Number(b.walk === 'outside'))
  const routes: ShanghaiRoutes = {
    get drawn() { return isMarked ? drawn ??= routesWith(network, interchanges, false) : routes },
    // 用到哪条才展开哪条，首屏不必算全网
    route(id, service) {
      const info = infos.get(id)
      if (!info) throw new Error(`没有交路 ${id}`)
      const through = info.through?.services.find((own) => own === service) && info.through, key = through ? `${id} through` : id, known = built.get(key)
      if (known) return known
      const geometry = createRoute(network, through ? { ...info, tracks: through.tracks, stops: through.stops, lengthM: through.lengthM } : info, through !== undefined, isMarked ? stopMarks() : null)
      built.set(key, geometry)
      return geometry
    },
    transfersAt(station) {
      if (!stations.has(station)) throw new Error(`没有车站 ${station}`)
      const near = network.nameGroups.find((g) => g.near && g.stations.includes(station))?.stations ?? [station]
      const walks = new Map<string, Walk | undefined>(near.map((id) => [id, undefined]))
      for (const { stations: group, walk } of linked) if (group.includes(station)) for (const id of group) if (!walks.has(id)) walks.set(id, walk)
      return [...walks].flatMap(([id, walk]) => network.routes.flatMap((route): Transfer[] => {
        const stop = route.stops.find((s) => s.station === id)
        return stop ? [{ line: route.line, station: id, route: route.id, m: stop.m + (isMarked ? stopMarks().routes[route.id]?.[id]?.aheadM ?? 0 : 0), sameStation: id === station, ...(walk !== undefined && { walk }) }] : []
      }))
    },
  }
  return routes
}
