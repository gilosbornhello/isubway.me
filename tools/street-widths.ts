// 查得到公开路宽的街，按段读路缘到路缘的宽度。现在只有纽约：市政府的街道中心线表逐段写着。
import { readFileSync } from 'node:fs'
import type { Step } from './street-encode.ts'
import type { Geo } from '../src/line/shanghai-geo.ts'
import { steps, type Extract } from './street-source.ts'
import { awayFrom, boxOf, createGrid } from './street-shape.ts'

/** streets：地图上的街名 → 表里的街名，一条街在表里可以有几个名字 */
export interface WidthTable extends Extract { readonly query: string; readonly streets: Readonly<Record<string, readonly string[]>> }
export interface WidthRow { readonly full_street_name: string; readonly streetwidth?: string; /** TW 是双向，别的是单行或者半幅 */ readonly trafdir?: string; readonly the_geom?: { readonly coordinates: readonly (readonly (readonly [lon: number, lat: number])[])[] } }
/** 路缘到路缘的公开宽度，米；对不上就没有 */
export type WidthOf = (name: string | undefined, points: readonly Step[], isOneway: boolean) => number | null
interface Part { readonly a: Step; readonly b: Step; readonly name: string; readonly widthM: number; readonly isBoth: boolean }

const FOOT_M = 0.3048
/** 两份资料的中心线错开不超过这么远算同一段。表里只写半幅、地图上画整条的，要几乎叠着才算 */
const REACH_M = 12, HALF_REACH_M = 3
/** 走向差在 25° 以内 */
const ALONG = Math.cos(25 * Math.PI / 180)
const SAMPLE_M = 4
/** 一段路有这么多对得上才用 */
const LEAST_SHARE = 0.6

const lengthOf = (a: Step, b: Step): number => Math.hypot(b[0] - a[0], b[1] - a[1])
const isAlong = (a: Step, b: Step, own: Part): boolean => {
  const long = lengthOf(a, b) * lengthOf(own.a, own.b)
  return long > 0 && Math.abs((b[0] - a[0]) * (own.b[0] - own.a[0]) + (b[1] - a[1]) * (own.b[1] - own.a[1])) / long >= ALONG
}

export function createWidths(rows: readonly WidthRow[], streets: WidthTable['streets'], place: (geo: Geo) => Step): WidthOf {
  const grid = createGrid<Part>(steps(100))
  for (const { full_street_name: name, streetwidth, trafdir, the_geom: line } of rows) {
    const widthM = Number(streetwidth ?? 0) * FOOT_M
    if (!(widthM > 0)) continue
    for (const points of line?.coordinates ?? []) points.map(([lon, lat]) => place({ lat, lon })).forEach((b, i, all) => { const a = all[i - 1]; if (a) grid.add({ a, b, name, widthM, isBoth: trafdir === 'TW' }, boxOf([a, b])) })
  }
  const at = (names: readonly string[], a: Step, b: Step, t: number, isOneway: boolean): number | null => {
    const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t
    let best: number | null = null, least = Infinity
    for (const own of grid.near({ x0: x, z0: z, x1: x, z1: z }, steps(REACH_M))) {
      if (!names.includes(own.name) || !isAlong(a, b, own)) continue
      const away = awayFrom(x, z, own.a, own.b), isBeside = away > steps(HALF_REACH_M)
      // 表里是整条街，地图上画成一来一去两条：各算一半
      if (away < least && away <= steps(REACH_M) && !(isBeside && !own.isBoth && !isOneway)) { least = away; best = isBeside && own.isBoth && isOneway ? own.widthM / 2 : own.widthM }
    }
    return best
  }
  return (name, points, isOneway) => {
    const names = name === undefined ? undefined : streets[name], seen: number[] = []
    if (!names) return null
    let count = 0
    points.forEach((b, i) => {
      const a = points[i - 1], n = a ? Math.max(1, Math.round(lengthOf(a, b) / steps(SAMPLE_M))) : 0
      for (let k = 0; a && k < n; k++) { count++; const own = at(names, a, b, (k + 0.5) / n, isOneway); if (own !== null) seen.push(own) }
    })
    // 一段里宽窄不一，取中间那个
    return count === 0 || seen.length < count * LEAST_SHARE ? null : seen.sort((a, b) => a - b)[seen.length >> 1] ?? null
  }
}
export const readWidths = (path: string, streets: WidthTable['streets'], place: (geo: Geo) => Step): WidthOf => createWidths(JSON.parse(readFileSync(path, 'utf8')) as WidthRow[], streets, place)
