import { servicesOf } from '../line/metro-fleet.ts'
import type { ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { MetroRoute } from '../line/shanghai-schema.ts'
import { litKey, sectionKey, sectionsOf, sharedSections, UNSURE } from './journal.ts'
import type { MetroOpening } from './metro-entry.ts'

// 手册那张图的区间：每段在哪、走什么形状、点了以后开哪条交路。只算，不碰页面。

/** 图上每隔这么远取一点。线网图只有几百像素宽 */
const EVERY_M = 220

export interface Section { /** 见 litKey */ readonly id: string; /** 共用的区间：旧记录认不出线路时在这个键上 */ readonly unsureId: string | null; readonly line: string; readonly a: string; readonly b: string; readonly path: readonly (readonly [number, number])[] }
/** 全网的区间和走向，两个方向、两条支线重复的只留一份。两条线共用的，各留一份 */
export function sectionsIn(routes: readonly MetroRoute[], geometry: ShanghaiRoutes): Section[] {
  const found = new Map<string, Section>(), own = new Set(routes.map(({ line }) => line)), shared = sharedSections(routes)
  /** 贯通到没有自己的车的线上，那几段记在那条线名下 */
  const lineAt = (station: string, line: string): string => { const at = station.split('/')[0] ?? line; return own.has(at) ? line : at }
  for (const each of routes) {
    const route = geometry.route(each.id), stopM = new Map(each.stops.map(({ station, m }) => [station, m]))
    for (const [a, b] of sectionsOf(each)) {
      const key = sectionKey(a, b), id = litKey(shared, each.line, key)
      if (found.has(id)) continue
      const fromM = stopM.get(a) ?? 0, endM = stopM.get(b) ?? fromM, toM = endM <= fromM ? endM + route.lengthM : endM, steps = Math.max(1, Math.round((toM - fromM) / EVERY_M))
      found.set(id, { id, unsureId: shared.has(key) ? litKey(shared, UNSURE, key) : null, line: lineAt(b, each.line), a, b, path: Array.from({ length: steps + 1 }, (_, i) => { const { x, z } = route.poseAt(fromM + (toM - fromM) * i / steps); return [x, z] as const }) })
    }
  }
  return [...found.values()]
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
