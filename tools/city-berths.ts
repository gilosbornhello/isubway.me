// 外城的换股道登记。小交路从全程的中线上截，全程走正线，折返的车却停在中间股道：登记写在 data/<城市>/berths.json，构建时先换股道再截。
// 换法和上海同一套（shanghai-berths.ts），接不上、折回头、登记没用上都抛错，不补线、不猜股道。没有来源说停哪一股的不登记。
import { existsSync, readFileSync } from 'node:fs'
import { readSides, type CityNetwork } from '../src/line/city-pack.ts'
import type { Pair } from '../src/line/shanghai-geo.ts'
import type { Berth, MetroRoute, RouteStop, StationTrack } from '../src/line/shanghai-schema.ts'
import { cityUrl, type CitySourceFile } from './city-network.ts'
import { routeLinks, usersOf } from './city-yard.ts'
import { unpackLine } from '../src/line/shanghai-geo.ts'
import type { BerthNode, OvertureNote } from './city-berths-overture.ts'
import { createBerths, OSM_BERTHS, type BerthContext, type BerthRecord } from './shanghai-berths.ts'

export const BERTH_NAME = 'source/berths'
export interface CityBerthRecord extends Omit<BerthRecord, 'relation' | 'only' | 'also'> {
  /** 哪条交路、哪个方向，写线网里的编号 */
  readonly route: string
  /** 停哪一股，照资料的说法写 */
  readonly track: string
  /** 停哪一股的等级。条目写明是公开；侧向过岔的位置和限速一律推定，另写在 turnout */
  readonly level: 'public' | 'inferred'
  /** 在这一股开哪侧门，要和 metro-doors.json 一样 */
  readonly side: 'left' | 'right' | 'both'
  /** 同一段股道上接着还停哪几站，各开哪侧门。中间没有渡线、只能整段换的才写 */
  readonly also?: readonly { readonly station: string; readonly side: 'left' | 'right' | 'both' }[]
}
export interface CityBerthFile { readonly schema: 'itrain.city-berths/1'; readonly note: string; readonly sources: CityNetwork['sources']; readonly records: readonly CityBerthRecord[]; /** 公开库没给编号的接点 */ readonly nodes?: readonly BerthNode[] }
export interface BerthEvidence extends Omit<CitySourceFile, 'schema' | 'name'> { readonly schema: 'itrain.city-berth-tracks/1'; readonly name: 'berths'; readonly note: string; /** 提取包没收、从 Overture 补的几条 */ readonly overture?: OvertureNote }
export interface CityBerths { readonly file: CityBerthFile; readonly evidence: BerthEvidence }

export const readCityBerthFile = (city: string): CityBerthFile | null => { const url = cityUrl(city, 'berths.json'); return existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) as CityBerthFile : null }
export function readCityBerths(city: string): CityBerths | null {
  const file = readCityBerthFile(city)
  return file && { file, evidence: JSON.parse(readFileSync(cityUrl(city, `${BERTH_NAME}.json`), 'utf8')) as BerthEvidence }
}
function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

/** 折角比这还大就是接反了股道，车开不过去 */
const SHARPEST_DEG = 30
function checkTurns(points: readonly Pair[], id: string): void {
  for (let i = 2; i < points.length; i++) {
    const [a, b, c] = [must(points[i - 2], id), must(points[i - 1], id), must(points[i], id)], turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]), deg = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI
    if (deg > SHARPEST_DEG) throw new Error(`${id}：换过的股道有 ${deg.toFixed(0)}° 的急折，在第 ${i} 个折点`)
  }
}

export interface SwappedRoute { readonly tracks: number[]; readonly stops: RouteStop[]; readonly lengthM: number; readonly berths: readonly Berth[] }
export interface CitySwap {
  /** 这条交路登记过就换股道，没有登记返回 null。route 的 tracks 都要是没剪过的整段 */
  apply(route: MetroRoute, originalOf: (stop: RouteStop) => Pair): SwappedRoute | null
  /** 每条登记都用上了没有 */
  finish(): void
  /** 站里换上去的和让出来的每一股。和 city-yard 同一个范围：地下站各股在各自的洞里，不收 */
  tracksOf(network: Pick<CityNetwork, 'routes' | 'tracks' | 'stations'>): StationTrack[]
}

export function createCitySwap({ file: { records }, evidence }: CityBerths, context: BerthContext): CitySwap {
  const seen = new Set<string>(), used = new Set<string>(), stationIds = new Map<string, string>()
  for (const { id } of records) { if (seen.has(id)) throw new Error(`换股道登记 ${id} 写重了`); seen.add(id) }
  // 关系编号外城用不上，小交路和全程是同一个；给一个用不到的数，按交路认
  const routeOf = new Map(records.map(({ id, route }) => [id, route])), own = records.map(({ also, ...record }): BerthRecord => ({ ...record, relation: 0, ...(also && { also: also.map(({ station }) => station) }) }))
  const recordOf = (berth: string) => must(records.find(({ id, also = [] }) => id === berth || also.some((_, k) => `${id}-${k + 2}` === berth)), berth)
  const { apply, yard } = createBerths({ file: { records: own }, evidence }, context, ({ id }, route) => routeOf.get(id) === route.id)
  return {
    apply(route, originalOf) {
      const made = apply(route, originalOf)
      if (!made) return null
      checkTurns(made.path.tracks.flatMap((index, i) => unpackLine(must(context.tracks[index], route.id).points).slice(i === 0 ? 0 : 1)), route.id)
      const berths = made.berths.map((berth): Berth => { used.add(recordOf(berth.id).id); stationIds.set(context.nameOf(berth.station), berth.station); return { ...berth, level: recordOf(berth.id).level } })
      return { ...made.path, berths }
    },
    finish() { const left = records.find(({ id }) => !used.has(id)); if (left) throw new Error(`${left.id}：线网里没有交路 ${left.route}，或它不停${left.station}`) },
    tracksOf(network) {
      const links = routeLinks(network)
      return yard().filter(({ track }) => track.structure !== 'underground').map(({ name, track }): StationTrack => ({ station: must(stationIds.get(name), name), ...track, usedBy: usersOf(unpackLine(track.points), links).map((route) => ({ route, path: 'main' })) }))
    },
  }
}

export const berthSource = ({ snapshot, overture }: BerthEvidence): CityNetwork['sources'][string] => ({ title: `${snapshot.title}：折返用的股道和渡线`, url: snapshot.url, licence: snapshot.licence, level: snapshot.level, caveat: `中线照抄地图，数据截至 ${snapshot.dataUntil}；停哪一股见 berths.json；SHA-256 ${snapshot.sha256}${overture ? `。其中 ${overture.segments.map(({ way }) => `way/${way}`).join('、')} 提取包没收，经 Overture Maps ${overture.release} 取，数据截至 ${overture.dataUntil}` : ''}`, accessed: snapshot.accessed })
export { OSM_BERTHS }

/** 登记的开门侧和 metro-doors.json 写的一样不一样。两份各写各的，车停中间、门却照边上那股开，就在这里拦下 */
export function berthDoorProblems(city: string, doors: unknown, network: Pick<CityNetwork, 'stations'>): string[] {
  const file = readCityBerthFile(city), sideOf = readSides(doors), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  return (file?.records ?? []).flatMap(({ id, route, station: first, side: own, also = [] }) => [{ station: first, side: own }, ...also].flatMap(({ station, side }) => {
    const line = [...names].find(([own, name]) => name === station && route.startsWith(`${own.split('/')[0] ?? ''}-`))?.[0], said = line === undefined ? null : sideOf(route, line)
    return said === side ? [] : [`换股道登记 ${id} 写开门侧 ${side}，metro-doors.json 是 ${said ?? '未知'}`]
  }))
}
