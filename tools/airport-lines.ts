// 由事实子集建出市域机场线：站、两个方向的交路、轨道和同名站。对不上就抛错，不补线、不猜站。
// 轨道的下标从 0 数起，载入时接在线网包后面，见 src/line/added-lines.ts。
import { createProjection, packLine, unpackLine, type Geo, type Pair } from '../src/line/shanghai-geo.ts'
import type { Sources } from '../src/line/schema.ts'
import type { MetroRoute, MetroStation, NameGroup, RouteStop, ShanghaiNetwork, Track } from '../src/line/shanghai-schema.ts'
import { structureOf } from './shanghai-network.ts'
import { decodeGeo, type SourceElement, type SourceFile } from './shanghai-source.ts'

export const AIRPORT_LINE = 'airport', AIRPORT_OSM = 'osm-airport'
/** 终点站前方的尾轨，逐段接着中线的末一个节点走。只用来停车头，不开过去 */
export const AIRPORT_TAILS: Readonly<Record<string, readonly number[]>> = {
  'airport-hongqiao-airport-terminal-2-to-pudong-airport-terminal-1-and-2': [1346522336],
  'airport-pudong-airport-terminal-1-and-2-to-hongqiao-airport-terminal-2': [1328514543],
}
/** 名称相同且站位中心相距不超过此值，算作可换线；和 shanghai-network.ts 一样，推定 */
const NEAR_GROUP_M = 500
/** 折角、长直段超过这么多就是坏点或缺了一段。洞里有一段 5.2 km 只有两头的点，两个方向一样 */
const OUTLIER_TURN_DEG = 30, JUMP_M = 6000
const round = (value: number, digits: number): number => Number(value.toFixed(digits))
const slug = (text: string): string => text.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const gapM = (a: Readonly<Pair>, b: Readonly<Pair>): number => Math.hypot(a[0] - b[0], a[1] - b[1]) / 100
function must<T>(value: T | null | undefined, message: string): T { if (value === null || value === undefined) throw new Error(message); return value }

export interface AirportNetwork { readonly stations: MetroStation[]; readonly routes: MetroRoute[]; readonly tracks: Track[]; readonly nameGroups: NameGroup[]; readonly sources: Sources }

export function buildAirport(source: SourceFile, origin: Geo, base: Pick<ShanghaiNetwork, 'stations' | 'routes' | 'tracks'>): AirportNetwork {
  const { toLocal } = createProjection(origin), toCm = (at: Pair): Pair => { const { x, y } = toLocal(decodeGeo(at)); return [Math.round(x * 100), Math.round(y * 100)] }
  const elements = new Map(source.elements.map((own) => [`${own.type}/${own.id}`, own])), find = (type: SourceElement['type'], id: number): SourceElement => must(elements.get(`${type}/${id}`), `事实子集里没有 ${type}/${id}`)
  const tracks: Track[] = [], stations = new Map<string, MetroStation>(), stopAt = new Map<string, Pair>()

  const stationOf = (node: number): MetroStation => {
    const { tags } = find('node', node), zh = must(tags['name'], `停靠点 ${node} 没有名称`), en = must(tags['name:en'], `停靠点 ${node} 没有英文名`), id = `${AIRPORT_LINE}/${slug(en)}`
    const own = stations.get(id) ?? { id, line: AIRPORT_LINE, name: { zh, en }, nameEnLevel: 'public' as const, aliases: [] }
    if (own.name.zh !== zh) throw new Error(`${id} 有两个中文名`)
    stations.set(id, own)
    return own
  }

  const routeOf = ({ id, tags, ways = [], stops = [] }: SourceElement): MetroRoute => {
    const label = must(tags['name'], `关系 ${id} 没有名称`), line: Pair[] = [], nodeM = new Map<number, number>(), own: number[] = []
    /** 每段两头的节点；地图上有的段画反了，要照行车方向倒过来 */
    const endsOf = (way: number): readonly [number, number] => { const marks = must(find('way', way).marks, `轨道 ${way} 没有节点标记`); return [must(marks[0], '')[1], must(marks.at(-1), '')[1]] }
    let end: number | null = null, m = 0
    ways.forEach((way, k) => {
      const [first, last] = endsOf(way), next = ways[k + 1], isBack: boolean = end === null ? next !== undefined && endsOf(next).includes(first) : last === end
      if (end !== null && !isBack && first !== end) throw new Error(`${label} 在 way/${way} 处不连通`)
      const { tags: own_, line: raw, marks = [] } = find('way', way), points = unpackLine(must(raw, `轨道 ${way} 没有坐标`)).map(toCm), nodes = new Map(marks)
      const walk = isBack ? points.map((p, i) => [p, nodes.get(i)] as const).reverse() : points.map((p, i) => [p, nodes.get(i)] as const)
      walk.forEach(([p, node], i) => { const q = line.at(-1); if (i > 0 || !q) { if (q) m += gapM(p, q); line.push(p) } if (node !== undefined && !nodeM.has(node)) nodeM.set(node, m) })
      const known = tracks.findIndex((track) => track.way === way)
      if (known >= 0) throw new Error(`way/${way} 两个方向都走，要当成单线另行处理`)
      own.push(tracks.length)
      tracks.push({ way, ...structureOf(own_), source: AIRPORT_OSM, layerTag: own_['layer'] ?? null, points: packLine(walk.map(([p]) => p)) })
      end = isBack ? first : last
    })
    const halts = stops.map(([node]): RouteStop => { const station = stationOf(node); stopAt.set(`${id}/${station.id}`, toCm(must(find('node', node).at, ''))); return { station: station.id, node, m: round(must(nodeM.get(node), `${label} 的停靠点 ${node} 不在轨道上`), 2) } })
    const gaps = halts.slice(1).map((stop, i) => stop.m - must(halts[i], '').m), sides = line.slice(1).map((p, i) => gapM(p, must(line[i], '')))
    if (gaps.some((gap) => gap <= 0)) throw new Error(`${label} 站序与里程不符`)
    const turnDeg = Math.max(...line.slice(1, -1).map((b, i) => { const a = must(line[i], ''), c = must(line[i + 2], ''), turn = Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1]); return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI }))
    if (turnDeg > OUTLIER_TURN_DEG || Math.max(...sides) > JUMP_M) throw new Error(`${label} 有坏点或缺了一段：折角 ${turnDeg.toFixed(1)}°，最长一段 ${Math.max(...sides).toFixed(0)} m`)
    const [first, last] = [halts[0], halts.at(-1)].map((stop) => must(stations.get(must(stop, label).station), label))
    if (!first || !last || tags['from'] !== first.name.zh || tags['to'] !== last.name.zh) throw new Error(`${label} 的起讫标签与首末站不同`)
    return {
      id: `${slug(first.name.en)}-to-${slug(last.name.en)}`.replace(/^/, `${AIRPORT_LINE}-`), line: AIRPORT_LINE, relation: id, name: { zh: label, en: tags['name:en'] ?? label }, loop: null, opposite: '', tracks: own, stops: halts, passes: [], lengthM: round(m, 2),
      checks: { spacingMinM: round(Math.min(...gaps), 1), spacingMaxM: round(Math.max(...gaps), 1), longestSegmentM: round(Math.max(...sides), 1), sharpestTurnDeg: round(turnDeg, 1), oppositeStopMaxM: 0 },
    }
  }

  const routes = source.elements.filter(({ type }) => type === 'relation').map(routeOf), [out, back] = routes
  if (!out || !back || routes.length !== 2 || out.stops.map(({ station }) => station).join() !== back.stops.map(({ station }) => station).reverse().join()) throw new Error('两个方向的站序对不上')
  out.opposite = back.id; back.opposite = out.id
  const both = (station: string): Pair[] => routes.map(({ relation }) => must(stopAt.get(`${relation}/${station}`), station))
  const mostM = Math.max(...out.stops.map(({ station }) => { const [a, b] = both(station); return a && b ? gapM(a, b) : Infinity }))
  for (const route of routes) route.checks.oppositeStopMaxM = round(mostM, 1)

  // 同名的站：载入时换掉线网包里同名的那一组。推定的停靠点没有节点，照里程在线上取
  const centreOf = (spots: readonly Pair[]): Pair => [spots.reduce((sum, p) => sum + p[0], 0) / spots.length, spots.reduce((sum, p) => sum + p[1], 0) / spots.length]
  const baseSpots = (station: string): Pair[] => base.routes.flatMap((route) => route.stops.filter((stop) => stop.station === station).map(({ m }) => {
    let fromM = 0
    for (const index of route.tracks) {
      const points = unpackLine(must(base.tracks[index], '').points)
      for (let i = 1; i < points.length; i++) { const a = must(points[i - 1], ''), b = must(points[i], ''), longM = gapM(a, b); if (fromM + longM >= m) { const t = (m - fromM) / longM; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as Pair } fromM += longM }
    }
    throw new Error(`${station} 不在线上`)
  }))
  const nameGroups = [...stations.values()].flatMap(({ id, name }): NameGroup[] => {
    const others = base.stations.filter((own) => own.name.zh === name.zh)
    if (others.length === 0) return []
    const spots = [...others.map((own) => centreOf(baseSpots(own.id))), centreOf(both(id))], spreadM = round(Math.max(...spots.flatMap((a) => spots.map((b) => gapM(a, b)))), 1), near = spreadM <= NEAR_GROUP_M
    return [{ name: name.zh, stations: [...others.map((own) => own.id), id], spreadM, near, level: 'inferred', source: AIRPORT_OSM, note: near ? '名称相同且相距近，推定可在此换线；站内能否直接换乘未知' : `名称相同，但站位中心相距 ${spreadM} m，按不同车站处理` }]
  })
  const { osmBase, sha256, query } = source.snapshot
  return {
    stations: [...stations.values()], routes, tracks, nameGroups,
    sources: { [AIRPORT_OSM]: { title: 'OpenStreetMap：市域机场线（Geofabrik 上海提取包）', url: 'https://download.geofabrik.de/asia/china/shanghai.html', caveat: `数据截至 ${osmBase}，不代表实时；${query}；SHA-256 ${sha256.slice(0, 16)}…`, accessed: osmBase } },
  }
}
