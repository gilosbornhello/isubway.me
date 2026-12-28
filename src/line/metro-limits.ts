import type { SpeedLimit } from '../core/metro-atc.ts'
import config from '../../data/shanghai/metro-limits.json'
import { isFormat, perCity } from './city-facts.ts'
import { isFormer } from './former-rules.ts'
import type { TripPlan } from './metro-drive.ts'

// 全网分段限速：离线推好的，这里只取用和核对。推法见 tools/metro-limits.ts 和 data/shanghai/metro-limits.md。

/** 到哪里为止 m；限速；这一段最小半径，null 是没有弯道限制；公开资料才有的来源编号 */
export type LimitRow = readonly [toM: number, kmh: number, radiusM: number | null, source?: string]
export interface PathLimits { readonly lengthM: number; readonly rows: readonly LimitRow[]; /** 停车点往前挪以前的一份，和现在不同才有。旧录带照它放 */ readonly drawnRows?: readonly LimitRow[] }
/** through 是大站车、直达车自己的中线，里程和限速都另算 */
export interface RouteLimits extends PathLimits { readonly topKmh: number; readonly through?: PathLimits; /** 套上公开限速以前的，只给那时的录像用 */ readonly former?: PathLimits }
export interface LimitSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly accessed: string; readonly scope: string; /** 不写就是公开一手 */ readonly level?: 'secondary'; /** 为什么慢。写了的，开进这一段时说一句 */ readonly why?: string }
export interface LimitPack {
  readonly schema: 'itrain.shanghai-limits/1' | 'itrain.city-limits/1'; readonly version: string; readonly note: string
  readonly sources: Readonly<Record<string, LimitSource>>
  readonly method: Readonly<Record<string, number | string>>
  /** 推的时候线网包的哈希 */
  readonly network: string
  readonly routes: Readonly<Record<string, RouteLimits>>
}
/** 公开限速，逐段盖过推定值。里程与 network.json 这条交路相同 */
export interface CitedLimit { readonly route: string; readonly fromM: number; readonly toM: number; readonly kmh: number; readonly source: string }
export interface CitedFile { readonly schema: 'itrain.shanghai-speed-limits/1'; readonly sources: Readonly<Record<string, LimitSource>>; readonly limits: readonly CitedLimit[] }

// JSON 里的元组推不出长度。内容由 limitProblems 逐项核对，见 metro-limits.test.ts
export const limitPack = perCity('metro-limits', config, (raw) => raw as LimitPack)

/** 逐段盖上去，两头剩下的推定值留着。盖过的段不超过代表列车的车速上限，否则开不到 */
export function applyCited(rows: readonly LimitRow[], cited: readonly CitedLimit[], topKmh: number): LimitRow[] {
  const lengthM = rows.at(-1)?.[0] ?? 0
  return cited.reduce<LimitRow[]>((now, { route, fromM, toM, kmh, source }) => {
    if (!(fromM >= 0) || !(toM > fromM) || !(toM <= lengthM) || !(kmh > 0)) throw new RangeError(`${route} 的公开限速 ${fromM}–${toM} 不对`)
    const cut = ([end, limitKmh, radiusM, from]: LimitRow): LimitRow => (from === undefined ? [Math.min(end, fromM), limitKmh, radiusM] : [Math.min(end, fromM), limitKmh, radiusM, from])
    const before = now.flatMap((row, i) => ((now[i - 1]?.[0] ?? 0) < fromM ? [cut(row)] : []))
    return [...before, [toM, Math.min(kmh, topKmh), null, source], ...now.filter((row) => row[0] > toM)]
  }, [...rows])
}

/** 逐条核对，返回问题。没有问题是空表。routes 是要能开的全部交路和它们的全长 */
export function limitProblems(pack: LimitPack, routes: readonly { readonly id: string; readonly lengthM: number; readonly topKmh: number; readonly throughM?: number }[]): string[] {
  const problems: string[] = []
  if (!isFormat(pack.schema, 'limits')) return ['格式不对']
  for (const { id: route, lengthM: mainM, topKmh, throughM } of routes) for (const [id, lengthM, own] of [[route, mainM, pack.routes[route]], ...(throughM === undefined ? [] : [[`${route} 大站车`, throughM, pack.routes[route]?.through] as const]), ...(pack.routes[route]?.former ? [[`${route} 以前`, mainM, pack.routes[route]?.former] as const] : [])] as const) {
    if (!own || own.rows.length === 0) { problems.push(`${id} 没有限速`); continue }
    if (pack.routes[route]?.topKmh !== topKmh) problems.push(`${id} 的车速上限和配车不同`)
    let fromM = 0
    for (const [toM, kmh, radiusM, source] of own.rows) {
      if (!(toM > fromM)) problems.push(`${id} 在 ${fromM} 处没有往前`)
      if (!Number.isInteger(kmh / 5) || kmh <= 0 || kmh > topKmh) problems.push(`${id} 在 ${fromM} 处限速 ${kmh} 不对`)
      if (source === undefined ? (radiusM === null) !== (kmh === topKmh) : !Object.hasOwn(pack.sources, source)) problems.push(`${id} 在 ${fromM} 处没写依据`)
      fromM = toM
    }
    if (Math.abs(fromM - lengthM) > 0.01) problems.push(`${id} 只盖到 ${fromM}，全长 ${lengthM}`)
  }
  for (const id of Object.keys(pack.routes)) if (!routes.some((route) => route.id === id)) problems.push(`没有交路 ${id}`)
  return problems
}

export const rowsOf = ({ rows, drawnRows }: PathLimits, isDrawn = false): readonly LimitRow[] => (isDrawn ? drawnRows ?? rows : rows)

/** 站停在线路尽头时，车头会冲过去一点，两头接着用最边上的限速 */
const BEYOND_M = 200
/** 一趟车用的限速，里程与 TripPlan 相同。环线过了接头接着往上加 */
export function tripLimits(limits: RouteLimits, { stopsM, isThrough, isDrawn }: Pick<TripPlan, 'stopsM' | 'isThrough' | 'isDrawn'>, loop: boolean): SpeedLimit[] {
  const own = isThrough && limits.through ? limits.through : limits, { lengthM } = own, rows = rowsOf(own, isDrawn)
  const lap = (from: number): SpeedLimit[] => rows.map(([toM, kmh], i) => ({ fromM: from + (rows[i - 1]?.[0] ?? 0), toM: from + toM, kmh }))
  if (loop) {
    const laps = Math.floor((stopsM.at(-1) ?? 0) / lengthM) + 1
    // 从接头后一点发车，车尾还在上一圈
    return Array.from({ length: laps + 2 }, (_, i) => lap((i - 1) * lengthM)).flat()
  }
  return lap(0).map((limit, i, all) => ({ ...limit, fromM: i === 0 ? -BEYOND_M : limit.fromM, toM: i === all.length - 1 ? limit.toM + BEYOND_M : limit.toM }))
}

export function limitsOf(route: string): RouteLimits {
  const own = limitPack().routes[route]
  if (!own) throw new Error(`${route} 没有限速`)
  return isFormer() && own.former ? { topKmh: own.topKmh, ...own.former } : own
}
/** 城市包里推定的上限用这个来源编号，不算公开 */
export const INFERRED_CAP = 'inferred-cap'
/** 地图轨道上写的上限用这个来源编号。地图是大家画的，也不算公开条目写明 */
export const MAP_CAP = 'map-cap'
const citedOf = ([, , , source]: LimitRow): string | undefined => (source === INFERRED_CAP || source === MAP_CAP ? undefined : source)
/** 这条交路的限速是不是推定的。partly 是有的段写着公开来源 */
export const inferredOf = ({ rows }: Pick<PathLimits, 'rows'>): boolean | 'partly' => { const cited = rows.filter((row) => citedOf(row) !== undefined).length; return cited === 0 || (cited < rows.length && 'partly') }
/** 这一处的限速写着哪个公开来源的编号。没有就是推定 */
function citedIdAt({ rows, lengthM }: RouteLimits, m: number): string | undefined {
  const local = m - (m > lengthM ? Math.floor(m / lengthM) * lengthM : 0), row = rows.find(([toM]) => local < toM)
  return row && citedOf(row)
}
/** 前方这一段的限速有没有公开资料。没有就是推定 */
export const isCitedAt = (limits: RouteLimits, m: number): boolean => citedIdAt(limits, m) !== undefined
export const limitSourceAt = (limits: RouteLimits, m: number): LimitSource | null => limitPack().sources[citedIdAt(limits, m) ?? ''] ?? null
