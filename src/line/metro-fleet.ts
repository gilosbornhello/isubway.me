import type { MetroRules } from '../core/metro.ts'
import type { Glide } from '../core/metro-glide.ts'
import config from '../../data/shanghai/metro-fleets.json'
import { laidPlatform } from './added-lines.ts'
import { isFormat, perCity } from './city-facts.ts'
import { METRO_RULES, TOP_SPEED_KMH } from './metro-drive.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

// 全网驾驶：每条交路开哪种代表列车，16 号线有哪几种停法。数和出处都在 metro-fleets.json。

export const FLEET_CONFIG: unknown = config

/** L 是直线电机车，D 是市域快车，LRV 是有轨电车 */
export type FleetType = 'A' | 'B' | 'C' | 'APM' | 'L' | 'D' | 'LRV' | 'maglev' | 'CCD'
export interface Fact<T> { readonly value: T; readonly level: 'public' | 'inferred'; readonly source: string; readonly note?: string }
const NUMBERS = ['cars', 'lengthM', 'widthM', 'heightM', 'doorsPerCar', 'topKmh', 'startAccelMs2', 'fullForceToKmh', 'serviceBrakeMs2', 'emergencyBrakeMs2'] as const
type FleetNumber = (typeof NUMBERS)[number]
/** 查到了才写。没有写的照 A 型车常见布置画 */
const EXTRAS = ['doorWidthM', 'doorGapM', 'carPitchM', 'nowKmh'] as const
export type FleetFacts = Readonly<Record<FleetNumber, Fact<number>>> & { readonly type: Fact<FleetType>; /** GoA4 无人值守，GoA3 全自动但车上有人值守 */ readonly automation?: Fact<'GoA4' | 'GoA3'>; /** 现在运营的最高速，比车的设计最高速低才写 */ readonly nowKmh?: Fact<number>; /** 同一节车两扇客门的中心离多远 */ readonly doorGapM?: Fact<number>; /** 磁浮车才有：阻力表、紧急制动表和起落用时 */ readonly glide?: { readonly [K in keyof Glide]: Fact<Glide[K]> }; readonly doorWidthM?: Fact<number>; /** 前后两节的同一扇门离多远。长短车共用站台的线才写 */ readonly carPitchM?: Fact<number>; /** 车厢之间走不走得通，不写就是走得通 */ readonly hasGangway?: Fact<boolean> }
export interface FleetSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly scope: string; /** 我们查阅的日子 */ readonly accessed?: string }

export interface Fleet extends Readonly<Record<FleetNumber, number>> {
  readonly id: string
  readonly type: FleetType
  /** 如「6 节 A 型车」 */
  readonly name: string
  /** 平时由系统自己开，手动开是游戏设定 */
  readonly isDriverless: boolean
  readonly remark: string | null
  /** 磁浮车才有 */
  readonly glide?: Glide
  /** 见 TrainShape */
  readonly standM?: TrainShape['standM']
  /** 每个数的等级和出处 */
  readonly facts: FleetFacts
}
/** turnback 是只开到半路折返的常态交路 */
export type ServiceId = 'all' | 'express' | 'direct' | 'turnback'
export interface Service { readonly id: ServiceId; readonly name: string; readonly note: string; readonly level: Fact<unknown>['level']; readonly source: string; readonly stops: readonly string[] }

/** 小交路：全程上连着的一段，一站不跳。它不是另一种开法，只是起讫不同，所以存档、录带和点亮的区间都和全程的一样写，认的是两头的站 */
export interface ShortRun extends Omit<Service, 'id'> { /** 平时什么时段开 */ readonly when: string; /** 说法相同的另一个来源 */ readonly also?: string }
type RawRun = Omit<ShortRun, 'stops'> & { readonly ends: readonly [string, string] }

type RawFleet = Partial<FleetFacts> & Pick<FleetFacts, 'type' | 'cars'> & { readonly line: string; readonly remark?: string }
interface RawConfig {
  readonly sources: Readonly<Record<string, FleetSource>>
  readonly classes: Readonly<Record<FleetType, Partial<FleetFacts>>>
  readonly fleets: Readonly<Record<string, RawFleet>>
  readonly routes: Readonly<Record<string, string>>
  readonly services: Readonly<Record<string, readonly (Omit<Service, 'stops'> & { readonly stops: Readonly<Record<string, readonly string[]>> })[]>>
  /** 上海才有 */
  readonly runs?: Readonly<Record<string, readonly RawRun[]>>
}
// JSON 里的字符串推不出字面量类型。内容由 fleetProblems 逐项核对，见 metro-fleet.test.ts
const fleets = perCity('metro-fleets', config, (raw) => createFleets(raw as RawConfig))

// ---- 核对 ----

/** 一条线有哪几种开法，第一种是默认。16 号线每条交路都有三种；半路折返的只对写了的交路成立 */
const SERVICE_SETS: readonly (readonly ServiceId[])[] = [['all', 'express', 'direct'], ['turnback', 'all']]
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** 逐项检查资料，返回问题。没有问题是空表 */
export function fleetProblems(data: unknown, { lines, routes }: Pick<ShanghaiNetwork, 'lines' | 'routes'>): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'fleets')) return ['格式不对']
  const { sources, classes, fleets, routes: assigned, services } = data, problems: string[] = []
  if (!isRecord(sources) || !isRecord(classes) || !isRecord(fleets) || !isRecord(assigned) || !isRecord(services)) return ['缺少 sources、classes、fleets、routes 或 services']
  const isCited = ({ level, source }: Record<string, unknown>): boolean => (level === 'public' || level === 'inferred') && isText(source) && Object.hasOwn(sources, source) && !(level === 'public' && source === 'design')
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const [id, fleet] of Object.entries(fleets)) {
    const type = isRecord(fleet) && isRecord(fleet.type) ? fleet.type.value : null, common = isText(type) ? classes[type] : null
    if (!isRecord(fleet) || !isRecord(common)) { problems.push(`${id} 没有车型`); continue }
    const all: Record<string, unknown> = { ...common, ...fleet }
    for (const key of ['type', ...NUMBERS, ...['automation', 'hasGangway', ...EXTRAS].filter((name) => name in all)]) {
      const fact = all[key]
      if (!isRecord(fact) || !isCited(fact)) problems.push(`${id} 的 ${key} 没有等级或来源`)
      else if (key === 'automation' && fact.value !== 'GoA4' && fact.value !== 'GoA3') problems.push(`${id} 的 automation 值不对`)
      else if (key === 'hasGangway' && typeof fact.value !== 'boolean') problems.push(`${id} 的 hasGangway 值不对`)
      else if ([...NUMBERS, ...EXTRAS].some((known) => known === key) && !(typeof fact.value === 'number' && Number.isFinite(fact.value) && fact.value > 0)) problems.push(`${id} 的 ${key} 值不对`)
    }
  }
  const own = new Set(lines.map(({ id }) => id)), drivable = routes.filter(({ line }) => own.has(line))
  for (const { id, line } of drivable) {
    const fleet = fleets[String(assigned[id])]
    if (!isRecord(fleet) || fleet.line !== line) problems.push(`${id} 没有配这条线的车`)
  }
  for (const id of Object.keys(assigned)) if (!drivable.some((route) => route.id === id)) problems.push(`没有交路 ${id}`)
  for (const [line, list] of Object.entries(services)) problems.push(...serviceProblems(line, list, drivable, isCited))
  for (const [line, list] of Object.entries(isRecord(data.runs) ? data.runs : {})) for (const run of Array.isArray(list) ? list as unknown[] : [null]) {
    const ends: unknown = isRecord(run) ? run.ends : null, on = drivable.filter((route) => route.line === line)
    if (!isRecord(run) || !isCited(run) || !isCited({ ...run, source: run.also ?? run.source }) || !isText(run.name) || !isText(run.note) || !isText(run.when)) problems.push(`${line} 有一种小交路没写全`)
    // 两个方向都要有，还不能就是全程
    if (!Array.isArray(ends) || on.filter(({ loop, stops }) => !loop && segmentOf(stops, ends).length > 1 && segmentOf(stops, ends).length < stops.length).length < 2) problems.push(`${line} 小交路的起讫不对`)
  }
  return problems
}

function serviceProblems(line: string, list: unknown, routes: ShanghaiNetwork['routes'], isCited: (item: Record<string, unknown>) => boolean): string[] {
  const items: readonly unknown[] = Array.isArray(list) ? list : [], problems: string[] = []
  const ids = items.map((item) => (isRecord(item) ? item.id : null)).join(), own = routes.filter((route) => route.line === line)
  if (!SERVICE_SETS.some((set) => set.join() === ids)) problems.push(`${line} 的开法不全`)
  // 半路折返的线，别的交路没有第二种开法。写了的交路要每种都写，来回也都要写
  const written = new Set(items.flatMap((item) => (isRecord(item) && isRecord(item.stops) ? Object.keys(item.stops) : []))), called = ids.startsWith('turnback') ? own.filter(({ id, opposite }) => written.has(id) || written.has(opposite)) : own
  for (const id of written) if (!own.some((route) => route.id === id)) problems.push(`${line} 没有交路 ${id}`)
  for (const item of items) {
    if (!isRecord(item) || !isRecord(item.stops) || !isText(item.name) || !isText(item.note) || !isCited(item)) { problems.push(`${line} 有一种开法没写全`); continue }
    for (const route of called) {
      const all = route.stops.map(({ station }) => station), stops: unknown = item.stops[route.id], name = `${route.id} ${String(item.id)}`
      if (item.id === 'turnback') { // 交路上连着的一段，一站不跳
        const at = Array.isArray(stops) ? all.indexOf(stops[0]) : -1
        if (!Array.isArray(stops) || at < 0 || stops.length < 2 || stops.length >= all.length || all.slice(at, at + stops.length).join() !== stops.join()) problems.push(`${name} 不是交路上连着的一段`)
        continue
      }
      if (!Array.isArray(stops) || stops[0] !== all[0] || stops.at(-1) !== all.at(-1)) { problems.push(`${name} 的起讫不对`); continue }
      // 与全停站的次序相同，只少不多
      if (all.filter((station) => stops.includes(station)).join() !== stops.join()) problems.push(`${name} 的停站不对`)
      if ((item.id === 'all' && stops.length !== all.length) || (item.id === 'direct' && stops.length !== 2)) problems.push(`${name} 的停站数不对`)
    }
  }
  return problems
}

// ---- 取用 ----

/** 东京、纽约的车不分大类，type 写的就是型号 */
const TYPE_NAMES: Readonly<Partial<Record<string, string>>> = { A: ' A 型车', B: ' B 型车', C: ' C 型车', APM: '胶轮小车', L: '直线电机车', D: ' D 型车', LRV: '有轨电车', maglev: '磁浮车', CCD: '市域 C 型车' }

function resolve(raw: RawConfig, id: string): Fleet {
  const own = raw.fleets[id]
  if (!own) throw new Error(`没有这种车：${id}`)
  const { line, remark, ...facts } = own, type = facts.type.value
  const all = { ...raw.classes[type], ...facts } as FleetFacts // fleetProblems 保证每项都有
  const numbers = Object.fromEntries(NUMBERS.map((key) => [key, all[key].value])) as Record<FleetNumber, number> // 键来自同一张表
  const { glide } = all, standM = laidPlatform(line)
  return { ...numbers, ...(standM && { standM }), ...(glide && { glide: { resist: glide.resist.value, eddy: glide.eddy.value, liftS: glide.liftS.value, landS: glide.landS.value } }), id, type, name: `${numbers.cars} 节${TYPE_NAMES[type] ?? ` ${type} 型车`}`, isDriverless: all.automation?.value === 'GoA4', remark: remark ?? null, facts: all }
}
const createFleets = (raw: RawConfig) => ({ raw, all: new Map(Object.keys(raw.fleets).map((id) => [id, resolve(raw, id)])) })

/** 这条交路开的车 */
export function fleetOf(route: string): Fleet {
  const { raw, all } = fleets(), fleet = all.get(raw.routes[route] ?? '')
  if (!fleet) throw new Error(`${route} 没有配车`)
  return fleet
}
export function sourceOf(id: string): FleetSource {
  const source = fleets().raw.sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}

/** 动力、制动和上限跟着车走，停准、开关门仍是全网同一套，辅助进站也是，磁浮按比例折算 */
export function rulesOf({ topKmh, startAccelMs2, fullForceToKmh, serviceBrakeMs2, emergencyBrakeMs2, glide }: Fleet): MetroRules {
  const share = serviceBrakeMs2 / METRO_RULES.serviceBrakeMs2
  return {
    ...METRO_RULES, topSpeedMs: topKmh / 3.6, startAccelMs2, fullForceToMs: fullForceToKmh / 3.6, serviceBrakeMs2, emergencyBrakeMs2,
    // 同样的空气，开得更快阻力更大
    dragAtTopMs2: METRO_RULES.dragAtTopMs2 * (topKmh / TOP_SPEED_KMH) ** 2,
    // 磁浮的常用制动小得多，提示和辅助进站按同样的几成取，不然一开口就要拉到底
    ...(glide && { glide, assistMs2: METRO_RULES.assistMs2 * share, adviseMs2: METRO_RULES.adviseMs2 * share }),
  }
}

/** 画车要用的尺寸，与车辆包的写法相同 */
export interface TrainShape {
  readonly formation: string[]
  readonly carLengthM: Record<string, number>
  readonly lengthM: number; readonly widthM: number; readonly heightM: number
  readonly doorsPerCar: number
  /** 胶轮车，走导向梁 */
  readonly isTyred: boolean
  readonly doorWidthM?: number; readonly doorGapM?: number; readonly carPitchM?: number
  /** 头尾车靠司机室的那一扇不设 */
  readonly isCabDoorless?: true
  /** 车厢之间走不通：不画风挡 */
  readonly isSplit?: true
  /** 走 T 形导轨梁的高速磁浮。北京 S1 也叫磁浮，但没有这套资料，仍照原来的画 */
  readonly isBeam?: true
  /** 站台从停车点往后、往前各多长。查得到站台长的线才有，不给就照车长 */
  readonly standM?: readonly [behindM: number, aheadM: number]
}
/** 前脸伸出车体，两头各留这么长，与三站任务那列车相同 */
const END_ROOM_M = 1.41
/** 磁浮的门靠近车端：门外再留这么一点，余下的长度都给流线车头。推定 */
const PAST_DOOR_M = 0.25
/** 各节门数不一样的车，资料写的是平均数，画的时候每节取整。查到了门距的，少的就是头尾车靠司机室那一扇 */
export function shapeOf({ type, cars, lengthM, widthM, heightM, doorsPerCar, facts: { doorWidthM, doorGapM, carPitchM, hasGangway }, glide, standM }: Fleet): TrainShape {
  const endM = glide && doorGapM && doorWidthM ? (lengthM - cars * (doorGapM.value + doorWidthM.value + 2 * PAST_DOOR_M)) / 2 : END_ROOM_M
  return { formation: Array.from({ length: cars }, () => type), carLengthM: { [type]: (lengthM - 2 * endM) / cars }, lengthM, widthM, heightM, doorsPerCar: Math.max(1, Math.round(doorsPerCar)), isTyred: type === 'APM', ...(doorWidthM && { doorWidthM: doorWidthM.value }), ...(doorGapM && { doorGapM: doorGapM.value, ...(!Number.isInteger(doorsPerCar) && { isCabDoorless: true }) }), ...(carPitchM && { carPitchM: carPitchM.value }), ...(hasGangway?.value === false && { isSplit: true }), ...(standM && { standM }), ...(glide && { isBeam: true }) }
}
/** 这条交路画哪一种车。全网驾驶和漫游都从这里取 */
export function trainOf(route: string): { readonly id: string; readonly shape: TrainShape } {
  const fleet = fleetOf(route)
  return { id: fleet.id, shape: shapeOf(fleet) }
}

/** 这条交路有几种开法。只有一种时是空表 */
export function servicesOf(route: string): Service[] {
  return Object.values(fleets().raw.services).flat().flatMap(({ stops, ...service }) => { const own = stops[route]; return own ? [{ ...service, stops: own }] : [] })
}
/** 不给、或没有这种开法时用第一种，也就是默认；只有一种开法的线是 null */
export function serviceOf(route: string, id?: ServiceId): Service | null {
  const all = servicesOf(route)
  return all.find((service) => service.id === id) ?? all[0] ?? null
}

type Along = { readonly line: string; readonly stops: readonly { readonly station: string }[] }
/** 两座站之间，照行车方向排 */
function segmentOf(stops: Along['stops'], ends: readonly unknown[]): string[] {
  const all = stops.map(({ station }) => station), [a = -1, b = -1] = ends.map((end) => all.findIndex((station) => station === end)).sort((x, y) => x - y)
  return a < 0 ? [] : all.slice(a, b + 1)
}
/** 这个方向上有哪几种小交路 */
export const runsOf = ({ line, stops }: Along): ShortRun[] => (fleets().raw.runs?.[line] ?? []).map(({ ends, ...run }) => ({ ...run, stops: segmentOf(stops, ends) }))
/** 起讫正好是哪一种小交路。别的都是 undefined，自己截的一段不算 */
export const runOf = (route: Along, from: string | undefined, to: string | undefined): ShortRun | undefined => runsOf(route).find(({ stops }) => stops[0] === from && stops.at(-1) === to)

/** 这种开法的首末站。一站不少的开法就是交路的两头 */
export function terminiOf({ id, stops }: { readonly id: string; readonly stops: readonly { readonly station: string }[] }, service?: ServiceId): readonly [first: string, last: string] {
  const called = (service && serviceOf(id, service)?.stops) ?? stops.map(({ station }) => station)
  return [called[0] ?? '', called.at(-1) ?? '']
}
