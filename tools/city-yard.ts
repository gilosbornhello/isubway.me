// 外城地面和高架站里，本线、对向以外的股道。选哪几股由 city-yard-extract 照提取包写进 data/<城市>/source/station-tracks.json，这里只把它换成线网的写法。
import { existsSync, readFileSync } from 'node:fs'
import { cityProjection, packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import type { StationTrack, Structure } from '../src/line/shanghai-schema.ts'
import type { CityNetwork, CityPack } from '../src/line/city-pack.ts'
import { cityUrl, type CitySourceFile } from './city-network.ts'
import { decodeGeo } from './shanghai-source.ts'

export const YARD_SOURCE = 'osm-station-tracks', YARD_NAME = 'source/station-tracks'
/** 一股里的一段：哪座站、哪条地图轨道、从第几个折点到第几个（照地图方向）、站台那一段的结构 */
export interface YardPiece { readonly station: string; readonly way: number; readonly part: readonly [from: number, to: number]; readonly beside: Structure }
export interface YardFile extends Omit<CitySourceFile, 'schema' | 'name'> { readonly schema: 'itrain.city-station-tracks/1'; readonly name: 'station-tracks'; readonly note: string; readonly pieces: readonly YardPiece[] }

export function readYard(city: string): YardFile | null {
  const url = cityUrl(city, `${YARD_NAME}.json`)
  return existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) as YardFile : null
}
function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

type Drawn = Pick<CityNetwork, 'routes' | 'tracks'>
/** 每条交路走过的每一小段。两股可能在道岔处共用一个点，只看点会认错 */
export const linksOf = (points: readonly Readonly<Pair>[]): string[] => points.slice(1).map((p, i) => [String(p), String(points[i])].sort().join('|'))
export function routeLinks({ routes, tracks }: Drawn): Map<string, Set<string>> {
  return new Map(routes.map(({ id, tracks: own }) => [id, new Set(own.flatMap((index) => linksOf(unpackLine(must(tracks[index], id).points))))]))
}
/** 哪些交路走这一股。线网里拉直过小台阶、环线和小交路在折点上剪过，所以一多半对得上就算走 */
export function usersOf(points: readonly Readonly<Pair>[], links: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const own = linksOf(points)
  return [...links].filter(([, walked]) => own.filter((link) => walked.has(link)).length * 2 > own.length).map(([id]) => id)
}
/** 站里每一对交路都走的那几股，开哪条都已经画了，不用再列 */
export function isAlwaysDrawn(station: string, users: readonly string[], routes: CityNetwork['routes']): boolean {
  return routes.filter(({ stops }) => stops.some((stop) => stop.station === station)).every(({ id, opposite }) => users.includes(id) || users.includes(opposite))
}

const hasTag = (value: string | undefined): boolean => value !== undefined && value !== 'no'
const NOTE = { tagged: '中线和桥隧标签取自公开地图；算不算本站的股道是按离停靠股道的远近推的', bare: '中线取自公开地图，没有桥隧标签，结构照旁边的停靠股道算；算不算本站的股道是按离停靠股道的远近推的' }

export function stationTracksOf({ elements, pieces }: YardFile, network: Drawn, origin: CityPack['origin']): StationTrack[] {
  const { toLocal } = cityProjection(origin), links = routeLinks(network), ways = new Map(elements.map((own) => [own.id, own]))
  return pieces.map(({ station, way, part: [from, to], beside }): StationTrack => {
    const { tags, line, marks } = must(ways.get(way), `站内股道的事实子集里没有 way/${way}`), nodeAt = (index: number) => must(marks?.find(([at]) => at === index)?.[1], `way/${way} 第 ${index} 点没有节点编号`)
    const points = unpackLine(must(line, `way/${way} 没有坐标`)).slice(from, to + 1).map((at): Pair => { const { x, y } = toLocal(decodeGeo(at)); return [Math.round(x * 100), Math.round(y * 100)] })
    if (from >= to || points.length !== to - from + 1) throw new Error(`way/${way} 的第 ${from} 到 ${to} 点不对`)
    if (!network.routes.some(({ stops }) => stops.some((stop) => stop.station === station))) throw new Error(`站内股道写的 ${station} 不在线网里`)
    const isTagged = hasTag(tags['bridge'])
    return { station, way, nodes: [nodeAt(from), nodeAt(to)], part: [from, to], structure: isTagged ? 'elevated' : beside, level: 'inferred', source: YARD_SOURCE, note: isTagged ? NOTE.tagged : NOTE.bare, points: packLine(points), usedBy: usersOf(points, links).map((route) => ({ route, path: 'main' })) }
  })
}

/** 有事实子集的城市才加，没有的一个字节都不变 */
export function withYard<T extends Omit<CityNetwork, 'hash'>>(network: T, yard: YardFile | null, { origin }: Pick<CityPack, 'origin'>): T {
  if (!yard) return network
  const { snapshot } = yard
  return {
    ...network, stationTracks: [...network.stationTracks ?? [], ...stationTracksOf(yard, network, origin)],
    sources: { ...network.sources, [YARD_SOURCE]: { title: `${snapshot.title}：站内其余股道`, url: snapshot.url, licence: snapshot.licence, level: 'inferred', caveat: `中线照抄地图，数据截至 ${snapshot.dataUntil}；算不算本站的股道是推定，地图没画的不补；SHA-256 ${snapshot.sha256}`, accessed: snapshot.accessed } },
  }
}
