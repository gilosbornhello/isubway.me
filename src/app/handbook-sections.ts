import { servicesOf } from '../line/metro-fleet.ts'
import type { ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { MetroNetwork, MetroRoute } from '../line/shanghai-schema.ts'
import { litKey, sectionKey, sectionsOf, sharedSections, UNSURE, type Shared } from './journal.ts'
import type { MetroOpening } from './metro-entry.ts'

// 手册那张图的区间：每段在哪、走什么形状、点了以后开哪条交路。只算，不碰页面。

/** 图上每隔这么远取一点。线网图只有几百像素宽 */
const EVERY_M = 220

export interface OwnedSection { /** 见 litKey */ readonly id: string; /** 共用的区间：旧记录认不出线路时在这个键上 */ readonly unsureId: string | null; readonly line: string; readonly a: string; readonly b: string; readonly route: MetroRoute }
export interface Section extends Omit<OwnedSection, 'route'> { readonly path: readonly (readonly [number, number])[] }
/** 全网的区间各归哪条线，两个方向、两条支线重复的只留一份。两条线共用的，各留一份 */
export function ownedSections(routes: readonly MetroRoute[], shared: Shared = sharedSections(routes)): OwnedSection[] {
  const found = new Map<string, OwnedSection>(), own = new Set(routes.map(({ line }) => line))
  /** 贯通到没有自己的车的线上，那几段记在那条线名下 */
  const lineAt = (station: string, line: string): string => { const at = station.split('/')[0] ?? line; return own.has(at) ? line : at }
  for (const route of routes) for (const [a, b] of sectionsOf(route)) {
    const key = sectionKey(a, b), id = litKey(shared, route.line, key)
    if (!found.has(id)) found.set(id, { id, unsureId: shared.has(key) ? litKey(shared, UNSURE, key) : null, line: lineAt(b, route.line), a, b, route })
  }
  return [...found.values()]
}
/** 每段走什么形状 */
export function sectionsIn(routes: readonly MetroRoute[], geometry: ShanghaiRoutes): Section[] {
  return ownedSections(routes).map(({ route: { id: routeId, stops, lengthM }, ...own }) => {
    const route = geometry.route(routeId), stopM = new Map(stops.map(({ station, m }) => [station, m]))
    const fromM = stopM.get(own.a) ?? 0, endM = stopM.get(own.b) ?? fromM, toM = endM <= fromM ? endM + lengthM : endM, steps = Math.max(1, Math.round((toM - fromM) / EVERY_M))
    return { ...own, path: Array.from({ length: steps + 1 }, (_, i) => { const { x, z } = route.poseAt(fromM + (toM - fromM) * i / steps); return [x, z] as const }) }
  })
}
/** 从 a 开到相邻的 b 走哪条交路、哪种开法。中间站停不停都要是能停的两站。有 line 的交路就开它的 */
export function wayThrough(routes: readonly MetroRoute[], a: string, b: string, line?: string): Extract<MetroOpening, { kind: 'trip' }> | null {
  for (const route of line === undefined ? routes : [...routes].sort((one, two) => Number(two.line === line) - Number(one.line === line))) {
    if (!sectionsOf(route).some(([from, to]) => from === a && to === b)) continue
    const services = servicesOf(route.id), service = services.find(({ stops }) => stops.includes(a) && stops.includes(b))
    if (services.length === 0 || service) return { kind: 'trip', route: route.id, service: service?.id ?? null, from: a, to: b }
  }
  return null
}
/** 存的是分线的编号，数的是几座站：同名连通的只算一座，站名不同的各算各的。线网里已经没有的编号不数 */
export function placesIn({ stations, nameGroups }: Pick<MetroNetwork, 'stations' | 'nameGroups'>, ids: readonly string[]): number {
  const known = new Set(stations.map(({ id }) => id)), first = new Map(nameGroups.filter(({ near }) => near).flatMap((group) => group.stations.map((id) => [id, group.stations[0] ?? id] as const)))
  return new Set(ids.filter((id) => known.has(id)).map((id) => first.get(id) ?? id)).size
}
