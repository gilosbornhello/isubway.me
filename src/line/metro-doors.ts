import config from '../../data/shanghai/metro-doors.json'
import { isFormat, perCity } from './city-facts.ts'
import { servicesOf, type FleetSource, type ServiceId } from './metro-fleet.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

// 每条交路、每座站开哪一侧的门，和几座站的样子。资料在 metro-doors.json，规则、界面、画面都从这里取。
// 左右按行车方向。没有登记的一律未知，不拿「其余都在左边」去补。

export const DOOR_CONFIG: unknown = config

/** both 是两侧都开，不是「左或右」 */
export type DoorSide = 'left' | 'right' | 'both'
/** 说不准的原因：看停哪个站台，站表没写，几份资料对不上，根本没登记 */
export type DoorDoubt = 'variable' | 'unstated' | 'conflict' | 'absent'
export interface DoorFact {
  readonly side: DoorSide | null
  /** side 为 null 时才有 */
  readonly why: DoorDoubt | null
  readonly level: 'public' | 'inferred' | 'unknown'
  readonly source: string | null
  readonly note: string | null
  /** 只有一份二手资料这样写，没有别的能对 */
  readonly single?: true
  /** 别的资料也这样写，列出是哪几份 */
  readonly also?: readonly string[]
  /** 几份资料写的不一样，side 是暂时按着开的那一侧 */
  readonly claims?: readonly DoorClaim[]
}
/** page 是出自哪一页，带修订号 */
export interface DoorCite { readonly source: string; readonly page?: string }
export interface DoorClaim extends DoorCite { readonly side: DoorSide }
export interface StationForm { readonly station: string; readonly form: 'same-level' | 'fan-roof'; /** 同层换乘的另一条线 */ readonly with?: string; readonly level: string; readonly source: string; readonly note?: string }
export interface PlatformFact { readonly station: string; readonly route: string; readonly value: string; readonly level: string; readonly source: string; readonly note?: string }

interface DoorRule { readonly side: DoorSide | null; readonly why?: DoorDoubt; readonly level: DoorFact['level']; readonly source: string; readonly routes: readonly string[]; readonly stations: readonly string[]; /** 只对这几种开法成立 */ readonly services?: readonly ServiceId[]; /** 一趟车在这座站停不止一次时，只说第几次停，从 1 数。不写就是每次都一样 */ readonly call?: number; /** 只有一份二手资料，没有别的能对 */ readonly single?: true; readonly also?: readonly DoorCite[]; readonly claims?: readonly DoorClaim[]; readonly note?: string }
interface RawConfig { readonly sources: Readonly<Record<string, FleetSource>>; readonly lines: Readonly<Record<string, readonly DoorRule[]>>; readonly platforms: readonly PlatformFact[]; readonly forms: readonly StationForm[] }
// JSON 里的字符串推不出字面量类型。内容由 doorProblems 逐项核对，见 metro-doors.test.ts
const doors = perCity('metro-doors', config, (raw) => createDoors(raw as RawConfig))

// ---- 核对 ----

const SIDES: readonly unknown[] = ['left', 'right', 'both'], DOUBTS: readonly unknown[] = ['variable', 'unstated', 'conflict'], FORMS: readonly unknown[] = ['same-level', 'fan-roof']
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : [])
const recordsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])
type Pack = Pick<ShanghaiNetwork, 'lines' | 'routes' | 'stations'>

/** 逐项检查资料，返回问题。每条交路的每座站、每种开法都要恰好一条记录 */
export function doorProblems(data: unknown, { lines, routes, stations }: Pack): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'doors')) return ['格式不对']
  const { sources, lines: rules, platforms, forms, play } = data, problems: string[] = []
  if (!isRecord(sources) || !isRecord(rules) || !isRecord(play)) return ['缺少 sources、lines 或 play']
  const isCited = ({ level, source }: Record<string, unknown>, levels: readonly string[]): boolean => isText(level) && levels.includes(level) && isText(source) && Object.hasOwn(sources, source) && (level === 'inferred') === (source === 'design')
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const [name, item] of Object.entries(play)) if (!isRecord(item) || !isCited(item, ['inferred'])) problems.push(`规则 ${name} 没有标推定或来源`)
  for (const id of Object.keys(rules)) if (!lines.some((line) => line.id === id)) problems.push(`没有线路 ${id}`)

  const known = new Set(stations.map(({ id }) => id))
  for (const { id: line } of lines) {
    const own = new Map(routes.filter((route) => route.line === line).map((route) => [route.id, route.stops.map(({ station }) => station)])), written = new Map<string, number>()
    recordsOf(rules[line]).forEach((rule, i) => {
      const name = `${line} 的第 ${i + 1} 条`
      problems.push(...shapeProblems(rule, name), ...citeProblems(rule, name, sources))
      // 推出来的侧也要有真来源，并写明怎么推
      if (rule.level === 'inferred' ? rule.source === 'design' || !isText(rule.note) || !isCited({ ...rule, level: 'public' }, ['public']) : !isCited(rule, ['public', 'unknown'])) problems.push(`${name}没有等级或来源`)
      for (const id of textsOf(rule.routes)) if (!own.has(id)) problems.push(`${name}：${id} 不是这条线的交路`)
      for (const station of textsOf(rule.stations)) if (!known.has(station)) problems.push(`${name}：没有车站 ${station}`)
      for (const [route, stops] of own) if (textsOf(rule.routes).includes(route)) for (const station of textsOf(rule.stations)) {
        if (known.has(station) && !stops.includes(station)) problems.push(`${name}：${route} 不停 ${station}`)
        const times = stops.filter((stop) => stop === station).length, { call } = rule
        if (call !== undefined && (times < 2 || !Number.isInteger(call) || Number(call) < 1 || Number(call) > times)) { if (times > 0) problems.push(`${name}：${route} 在 ${station} 停 ${times} 次，没有第 ${String(call)} 次`); continue }
        for (const service of rule.services === undefined ? servicesFor(route) : textsOf(rule.services)) for (let i = 1; i <= Math.max(1, times); i++) if (call === undefined || call === i) { const key = keyOf(route, station, service, i); written.set(key, (written.get(key) ?? 0) + 1) }
      }
    })
    for (const [route, stops] of own) for (const [at, call] of callsOf(stops).entries()) for (const service of servicesFor(route)) {
      const station = stops[at] ?? '', count = written.get(keyOf(route, station, service, call)) ?? 0
      if (count !== 1) problems.push(`${route} 的 ${station}（${service}）${call > 1 ? `第 ${call} 次停` : ''}${count === 0 ? '没有写' : '写了两次'}`)
    }
  }
  for (const item of recordsOf(platforms)) if (!isCited(item, ['public']) || !isText(item.value) || !routes.some(({ id, stops }) => id === item.route && stops.some(({ station }) => station === item.station))) problems.push(`站台号 ${String(item.station)} 的来源、交路或编号不对`)
  for (const item of recordsOf(forms)) if (!isCited(item, ['public']) || !FORMS.includes(item.form) || !known.has(String(item.station)) || (item.form === 'same-level') !== lines.some(({ id }) => id === item.with)) problems.push(`站型 ${String(item.station)} 的来源、样式或车站不对`)
  return problems
}
function shapeProblems({ side, why, level, routes, stations, services, single, hand }: Record<string, unknown>, name: string): string[] {
  const problems: string[] = []
  if (side !== null && !SIDES.includes(side)) problems.push(`${name}的侧不对`)
  if ((side === null) !== (level === 'unknown') || (side === null) !== DOUBTS.includes(why)) problems.push(`${name}：未知的要写 unknown 和原因，知道的不能写`)
  if (single !== undefined && (single !== true || !(level === 'inferred' || (level === 'public' && hand === 'second')))) problems.push(`${name}：只有二手的公开资料才能写 single`)
  if (textsOf(routes).length === 0 || textsOf(stations).length === 0 || (services !== undefined && textsOf(services).length === 0)) problems.push(`${name}没有写交路或车站`)
  return problems
}
/** 另外的来源要真有、不重样；说法不一的，至少两种，现在按着开的那种也在里面，只能算推定 */
function citeProblems({ side, level, source, single, also, claims }: Record<string, unknown>, name: string, sources: Record<string, unknown>): string[] {
  const problems: string[] = [], isReal = (item: Record<string, unknown>) => Object.hasOwn(sources, String(item.source)) && (item.page === undefined || /^https:\/\/\S+$/.test(String(item.page)))
  if (also !== undefined && (recordsOf(also).length === 0 || single !== undefined || !recordsOf(also).every((item) => isReal(item) && item.source !== source))) problems.push(`${name}：另外的来源不对`)
  if (claims !== undefined) {
    const said = recordsOf(claims), sides = new Set(said.map((item) => item.side))
    if (level !== 'inferred' || single !== undefined || also !== undefined || sides.size < 2 || !sides.has(side) || !said.every((item) => isReal(item) && SIDES.includes(item.side)) || new Set(said.map((item) => item.source)).size !== said.length) problems.push(`${name}：几种说法没有写全`)
  }
  return problems
}

// ---- 取用 ----

const keyOf = (route: string, station: string, service: string, call = 1): string => `${route} ${station} ${service}${call > 1 ? ` ${call}` : ''}`
/** 依次各站是这趟车第几次停在那里，从 1 数。passed 是上车以前这趟车已经停过的站 */
export function callsOf(stations: readonly string[], passed: readonly string[] = []): number[] {
  const seen = new Map<string, number>(), count = (station: string): number => { const next = (seen.get(station) ?? 0) + 1; seen.set(station, next); return next }
  passed.forEach(count)
  return stations.map(count)
}
/** 只有一种开法的线都算普通车 */
function servicesFor(route: string): readonly ServiceId[] {
  const all = servicesOf(route).map(({ id }) => id)
  return all.length > 0 ? all : ['all']
}
const ABSENT: DoorFact = { side: null, why: 'absent', level: 'unknown', source: null, note: null }
const createDoors = (raw: RawConfig) => ({ raw, facts: new Map<string, DoorFact>(Object.values(raw.lines).flat().flatMap(({ side, why = null, level, source, routes, stations, services, note = null, call, single, also, claims }) => {
  const fact: DoorFact = { side, why, level, source, note, ...(single && { single }), ...(also && { also: also.map((item) => item.source) }), ...(claims && { claims }) }
  return routes.flatMap((route) => stations.flatMap((station) => (services ?? servicesFor(route)).map((service) => [call === undefined ? `${keyOf(route, station, service)} *` : keyOf(route, station, service, call), fact] as const)))
})) })

/** 这条交路在这座站开哪一侧。不停的站也查得到，画站台要用。停不止一次的站，call 说是第几次 */
export const doorOf = (route: string, station: string, service: ServiceId = 'all', call = 1): DoorFact => { const { facts } = doors(), key = keyOf(route, station, service); return facts.get(`${key} *`) ?? facts.get(keyOf(route, station, service, call)) ?? ABSENT }
/** 一趟车依次各站的开门侧，与 stations 一一对应。半路上车的，passed 写这趟车前面停过的站，才数得出第几次停 */
export function sidesOf(route: string, stations: readonly string[], service?: ServiceId, passed: readonly string[] = []): (DoorSide | null)[] {
  const calls = callsOf(stations, passed)
  return stations.map((station, i) => doorOf(route, station, service, calls[i]).side)
}
export function doorSourceOf(id: string): FleetSource {
  const source = doors().raw.sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}
/** 公布过的站台号。只用来写在站牌上，不说明开哪一侧 */
export const platformOf = (route: string, station: string): PlatformFact | null => doors().raw.platforms.find((item) => item.route === route && item.station === station) ?? null
export const stationFormOf = (station: string): StationForm | null => doors().raw.forms.find((item) => item.station === station) ?? null
