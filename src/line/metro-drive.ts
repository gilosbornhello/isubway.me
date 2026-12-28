import type { MetroRules } from '../core/metro.ts'
import config from '../../data/shanghai/metro-drive.json'
import { cityHas, isFormat, perCity } from './city-facts.ts'
import type { RouteGeometry, ShanghaiRoutes } from './shanghai-route.ts'

// 全网驾驶：把交路变成一趟车要停的站，把游戏配置变成仿真用的数。

export const METRO_CONFIG: unknown = config

const PARAMS = [
  'topSpeedKmh', 'startAccelMs2', 'fullForceToKmh', 'serviceBrakeMs2', 'emergencyBrakeMs2', 'jerkMs3', 'rollingMs2', 'dragAtTopMs2',
  'alignM', 'recoverM', 'creepKmh', 'doorOpenS', 'doorCloseS', 'boardS', 'assistMs2', 'adviseMs2', 'endMarginM',
] as const
/** 推定值只能写 inferred；有公开来源的写 public。这里没有实测 */
const LEVELS = new Set(['public', 'inferred'])
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 逐项检查配置，返回问题。没有问题是空表 */
export function configProblems(raw: unknown): string[] {
  if (!isRecord(raw) || !isFormat(raw.schema, 'drive')) return ['格式不对']
  const { version, sources, params, lineNotes } = raw, problems: string[] = []
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) problems.push('没有版本号')
  if (!isRecord(sources) || !isRecord(params) || !isRecord(lineNotes)) return [...problems, '缺少 sources、params 或 lineNotes']
  const check = (name: string, item: unknown, isValue: (value: unknown) => boolean): void => {
    if (!isRecord(item)) { problems.push(`${name} 没有写`); return }
    if (!isValue(item.value)) problems.push(`${name} 的值不对`)
    if (typeof item.level !== 'string' || !LEVELS.has(item.level)) problems.push(`${name} 没有等级`)
    if (typeof item.source !== 'string' || !Object.hasOwn(sources, item.source)) problems.push(`${name} 没有来源`)
  }
  for (const name of PARAMS) check(name, params[name], (value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
  for (const name of Object.keys(params)) if (!PARAMS.some((known) => known === name)) problems.push(`${name} 不认识`)
  for (const [name, item] of Object.entries(lineNotes)) check(name, item, (value) => typeof value === 'string' && value !== '')
  return problems
}

function rulesFrom({ params: p }: typeof config): MetroRules {
  return {
    topSpeedMs: p.topSpeedKmh.value / 3.6, startAccelMs2: p.startAccelMs2.value, fullForceToMs: p.fullForceToKmh.value / 3.6,
    serviceBrakeMs2: p.serviceBrakeMs2.value, emergencyBrakeMs2: p.emergencyBrakeMs2.value, jerkMs3: p.jerkMs3.value,
    rollingMs2: p.rollingMs2.value, dragAtTopMs2: p.dragAtTopMs2.value, alignM: p.alignM.value, recoverM: p.recoverM.value,
    creepMs: p.creepKmh.value / 3.6, doorOpenS: p.doorOpenS.value, doorCloseS: p.doorCloseS.value, boardS: p.boardS.value,
    assistMs2: p.assistMs2.value, adviseMs2: p.adviseMs2.value, endMarginM: p.endMarginM.value,
  }
}
// 停准、开关门这些是游戏规则，各城共用一份；按城市分的只有每条线的说明
export const METRO_RULES: MetroRules = rulesFrom(config)
export const TOP_SPEED_KMH = config.params.topSpeedKmh.value

const lineNotes = perCity('metro-drive', config, (raw) => (raw as { readonly lineNotes: Readonly<Record<string, { readonly value: string }>> }).lineNotes)
/** 这条线要另外说明的话。没有为 null */
export function lineNote(line: string): string | null {
  if (!cityHas('metro-drive')) return null
  const notes = lineNotes()
  return Object.hasOwn(notes, line) ? notes[line]?.value ?? null : null
}

export interface TripPlan {
  /** 依次停的站。环线首尾是同一站 */
  readonly stations: readonly string[]
  /** 与 stations 对应，递增。环线过了接头接着往上加，与 RouteGeometry.poseAt 相同 */
  readonly stopsM: readonly number[]
  /** 起讫之间开过去不停的站，由近到远。站站停时是空的 */
  readonly passes: readonly { readonly station: string; readonly m: number }[]
  /** 里程照大站车、直达车自己的中线算。取限速时要用同一条 */
  readonly isThrough?: true
  /** 停车点照地图上的停靠点，没有往前挪。只有旧录带这样 */
  readonly isDrawn?: true
  /** 见 TripSetup */
  readonly eased?: boolean | undefined
}

type Stops = Pick<RouteGeometry, 'info' | 'loop'>
/** only 是大站车、直达车要停的站；不给就站站停 */
const calledAt = ({ info }: Stops, only?: readonly string[]): string[] => info.stops.map(({ station }) => station).filter((station) => !only || only.includes(station))

/** 能当起点的站：开放线路的末站前面没有路了，不算 */
export function startsOf(route: Stops, only?: readonly string[]): string[] {
  const all = calledAt(route, only)
  return route.loop ? all : all.slice(0, -1)
}

/** 从这一站出发能开到的站，由近到远。环线最后一个是绕一圈回到原处 */
export function endsOf(route: Stops, from: string, only?: readonly string[]): string[] {
  const all = calledAt(route, only), at = all.indexOf(from)
  if (at < 0) throw new Error(`${route.info.id} 不停 ${from}`)
  return route.loop ? [...all.slice(at + 1), ...all.slice(0, at + 1)] : all.slice(at + 1)
}

/** 不给起点就从头开，不给终点就开到底；环线绕一圈。有不停的站的只有开放线路 */
export function planTrip(route: RouteGeometry, from?: string, to?: string, only?: readonly string[]): TripPlan {
  const start = from ?? calledAt(route, only)[0]
  if (start === undefined) throw new Error(`${route.id} 没有站`)
  const ends = endsOf(route, start, only), last = to === undefined ? ends.length - 1 : ends.indexOf(to)
  if (last < 0) throw new Error(`${route.id} 从 ${start} 开不到 ${to ?? '下一站'}`)
  // 按第几站取里程，不按站名找：同一站走两次的线（大江户线的都厅前）两次里程不同
  const called = route.info.stops.filter(({ station }) => !only || only.includes(station)), at = called.findIndex(({ station }) => station === start)
  const run = [...called.slice(at), ...(route.loop ? called.slice(0, at + 1).map(({ station, m }) => ({ station, m: m + route.lengthM })) : [])].slice(0, last + 2)
  const stations = run.map(({ station }) => station), stopsM = run.map(({ m }) => m), startM = stopsM[0] ?? 0, endM = stopsM.at(-1) ?? startM
  const passes = only ? route.info.stops.filter(({ station, m }) => !only.includes(station) && m > startM && m < endM).map(({ station, m }) => ({ station, m })) : []
  return { stations, stopsM, passes, ...(route.isThrough && { isThrough: true }), ...(route.isDrawn && { isDrawn: true }) }
}

/** 掉头：换到反方向的交路，仍在这一站。反方向从这里开不了时，退到能开的最近一站。only 是反方向要停的站 */
export function opposite(routes: ShanghaiRoutes, id: string, station: string, only?: readonly string[]): { readonly route: RouteGeometry; readonly from: string } {
  const now = routes.route(id), route = routes.route(now.info.opposite), starts = startsOf(route, only)
  if (starts.includes(station)) return { route, from: station }
  return { route, from: starts.at(-1) ?? station }
}
