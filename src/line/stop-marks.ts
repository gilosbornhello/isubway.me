import config from '../../data/shanghai/stop-marks.json'
import { cityHas, isFormat, perCity } from './city-facts.ts'
import type { Provenance, Sources } from './schema.ts'
import type { MetroRoute, Structure } from './shanghai-schema.ts'

// 地图上的停靠点常常画在站台正中，拿来当车头停的地方，半列车就停到站台外面去了。
// 这里每个停车处另记往前挪多少米：停车点 = 原停靠点里程 + aheadM。里程表的原点、线形和 network.json 都不动，按位置写的资料因此不用改。
// 数由 tools/stop-marks.ts 算，办法和来源见 data/shanghai/stop-marks.md。

export interface StopMark {
  /** 整数米，只往前。不挪的写 0 */
  readonly aheadM: number
  readonly level: Provenance['level']; readonly source: string; readonly note?: string
  /** 站台外形在 OpenStreetMap 的编号，和它的后端、前端离原停靠点多远，前为正 */
  readonly way?: number; readonly platformM?: readonly [backM: number, frontM: number]
}
/** 终点站往前挪出了中线的尽头，照地图上的尾轨接着走。接在 lengthM 以后，points 与 network.json 的 tracks 同一种压缩 */
export interface StopTail { readonly ways: readonly number[]; readonly lengthM: number; readonly structure: Structure; readonly level: Provenance['level']; readonly source: string; readonly note?: string; readonly points: readonly number[] }
export interface MarkPack {
  readonly schema: string; readonly version: string; readonly note: string
  /** 算的时候线网包的哈希 */
  readonly network: string
  readonly sources: Sources
  /** 键是交路编号，大站车、直达车自己的中线另加“ through” */
  readonly routes: Readonly<Record<string, Readonly<Record<string, StopMark>>>>
  readonly tails: Readonly<Record<string, StopTail>>
}
/** 运行时只用得到这几样。正式构建只带挪了的，见 vite.config.ts */
export interface Marks { readonly routes: Readonly<Record<string, Readonly<Record<string, Pick<StopMark, 'aheadM'>>>>>; readonly tails: Readonly<Record<string, Pick<StopTail, 'points' | 'structure'>>> }

const pack = perCity('stop-marks', config, (raw) => raw as Marks)
const NONE: Marks = { routes: {}, tails: {} }
/** 没有这份资料的城市，停车点就是地图上的停靠点 */
export const stopMarks = (): Marks => (cityHas('stop-marks') ? pack() : NONE)
/** 网页带的一份：只留挪了的站和尾轨的走向 */
export const slimMarks = ({ schema, version, routes, tails }: MarkPack): Marks & { readonly schema: string; readonly version: string } => ({
  schema, version,
  routes: Object.fromEntries(Object.entries(routes).flatMap(([id, own]) => { const moved = Object.entries(own).filter(([, { aheadM }]) => aheadM !== 0); return moved.length > 0 ? [[id, Object.fromEntries(moved.map(([station, { aheadM }]) => [station, { aheadM }]))]] : [] })),
  tails: Object.fromEntries(Object.entries(tails).map(([id, { points, structure }]) => [id, { points, structure }])),
})
export const pathKey = (id: string, isThrough: boolean): string => (isThrough ? `${id} through` : id)
/** 这条交路或它的对向挪过停车点。录带和成绩照这个分新旧 */
export const isMoved = ({ id, opposite }: Pick<MetroRoute, 'id' | 'opposite'>, { routes } = stopMarks()): boolean =>
  [id, opposite].some((own) => [false, true].some((isThrough) => Object.values(routes[pathKey(own, isThrough)] ?? {}).some(({ aheadM }) => aheadM !== 0)))

/** 直接读线网包、不经过 RouteGeometry 的地方用：站台占的一段。旧录带仍照原来的停靠点画，所以两处都要算进去 */
export const berthsOf = ({ id, stops }: Pick<MetroRoute, 'id' | 'stops'>, behindM: number, aheadM: number, { routes } = stopMarks()): { readonly station: string; readonly stopM: number; readonly fromM: number; readonly toM: number }[] =>
  stops.map(({ station, m }) => { const stopM = m + (routes[id]?.[station]?.aheadM ?? 0); return { station, stopM, fromM: m - behindM, toM: stopM + aheadM } })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const LEVELS: readonly unknown[] = ['public', 'inferred', 'unknown'], MOST_M = 140
/** 逐项检查，返回问题。给出的交路每座站都要有一行；新加的交路没有重算过，这里就会报出来 */
export function markProblems(data: unknown, routes: readonly Pick<MetroRoute, 'id' | 'stops' | 'lengthM' | 'loop' | 'through'>[]): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'stop-marks') || !isRecord(data.sources) || !isRecord(data.routes) || !isRecord(data.tails)) return ['格式不对']
  const { sources, tails } = data, problems: string[] = [], wanted = new Map<string, Pick<MetroRoute, 'id' | 'stops' | 'lengthM' | 'loop'>>()
  for (const route of routes) { wanted.set(route.id, route); if (route.through) wanted.set(pathKey(route.id, true), { ...route, ...route.through }) }
  const isCited = (item: Record<string, unknown>): boolean => LEVELS.includes(item.level) && isText(item.source) && Object.hasOwn(sources, item.source)
  for (const [key, { stops, lengthM, loop, id }] of wanted) {
    const own = data.routes[key], tail = tails[id], reachM = lengthM + (isRecord(tail) ? Number(tail.lengthM) : 0)
    if (!isRecord(own)) { problems.push(`${key} 没有停车点资料`); continue }
    for (const station of Object.keys(own)) if (!stops.some((stop) => stop.station === station)) problems.push(`${key} 不停 ${station}`)
    let beforeM = -Infinity
    for (const { station, m } of stops) {
      const mark = own[station]
      if (!isRecord(mark) || !isCited(mark)) { problems.push(`${key} ${station} 没有写全`); continue }
      const aheadM = Number(mark.aheadM)
      if (!Number.isInteger(aheadM) || aheadM < 0 || aheadM > MOST_M) problems.push(`${key} ${station} 往前 ${String(mark.aheadM)} 米不对`)
      if (aheadM !== 0 && mark.level === 'unknown') problems.push(`${key} ${station} 是未知的，不能挪`)
      if (loop === null && m + aheadM > reachM + 0.01) problems.push(`${key} ${station} 挪出了轨道`)
      if (m + aheadM <= beforeM) problems.push(`${key} ${station} 挪到了前一站后面`)
      beforeM = m + aheadM
    }
  }
  for (const key of Object.keys(data.routes)) if (!wanted.has(key)) problems.push(`没有交路 ${key}`)
  for (const [id, tail] of Object.entries(tails)) if (!wanted.has(id) || !isRecord(tail) || !isCited(tail) || !(Number(tail.lengthM) > 0) || !Array.isArray(tail.points) || tail.points.length < 4) problems.push(`${id} 的尾轨没有写全`)
  return problems
}
