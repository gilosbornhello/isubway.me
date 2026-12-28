import { createDice } from '../core/metro-events.ts'
import { evenAt, planLine, reachOf, shareSlots, type AheadOptions, type Breaks, type FlowOptions, type LineRun, type Share, type Zone } from '../core/metro-traffic.ts'
import config from '../../data/shanghai/metro-traffic.json'
import { cityHas, isShanghai, perCity } from './city-facts.ts'
import { lineCabOf } from './metro-cabs.ts'
import { dwellsOf } from './metro-dwell.ts'
import { fleetOf, rulesOf, shapeOf } from './metro-fleet.ts'
import { planTrip, type TripPlan } from './metro-drive.ts'
import { limitsOf, tripLimits } from './metro-limits.ts'
import type { RouteGeometry, ShanghaiRoutes } from './shanghai-route.ts'

// 路上别的车怎么排：每条线分时段的行车间隔（metro-traffic.json）变成内核要的一段一段。
// 一趟里只用发车那一刻的时段，不在半路换图。

export const TRAFFIC_CONFIG: unknown = config
/** 不按时刻表开时当作几点，看选的是白天还是夜里。游戏约定 */
export const USUAL_CLOCK_S = { day: 10 * 3600, night: 20.5 * 3600 } as const

/** 间隔从哪里来：上海官网写的数；写的范围取中间；别的城市官方写的数；由公开的班次文件算出；二手资料；没有查到，用示意的数 */
export type HeadwayBasis = 'public' | 'range' | 'official' | 'derived' | 'secondary' | 'unknown'
export type Period = 'am' | 'flat' | 'pm' | 'other'
/** 一个数两个方向相同；两个数的，前一个由前一站往后一站。null 是没查到，换成示意；0 是查到了没有车，不出车。只有别的城市会这样写 */
type Seconds = number | null | readonly (number | null)[]
interface RawZone extends Readonly<Record<Period, Seconds>> { readonly between: readonly string[] }
/** 首末班车。写 allDay 的通宵开 */
interface RawTrains { readonly from: string; readonly to: string; readonly allDay?: boolean; readonly first?: string | null; readonly last?: string | null }
interface RawLine { readonly hours: readonly number[]; readonly zones: readonly RawZone[]; readonly level?: 'public' | 'derived' | 'secondary'; readonly trains?: readonly RawTrains[]
  /** 写的是平均，还是最密时的间隔。mixed 是早晚高峰两格写最密，别的时段写平均。上海没有写 */
  readonly kind?: 'average' | 'least' | 'mixed'
  /** 这几条线的车已经算在这条线的格子里 */
  readonly merged?: readonly string[]
}
type Lines = Readonly<Record<string, RawLine>>
const own = perCity('metro-traffic', config, (raw) => (raw as { readonly lines: Lines }).lines)
/** 别的城市的班次放在 data/<城市>/metro-traffic.json，格式见 docs/07 第 6 节，由 data:check 核对过。没有这份文件，整座城用示意 */
const linesNow = (): Lines => (cityHas('metro-traffic') ? own() : {})

export function periodAt(hours: readonly number[], clockS: number): Period {
  const hour = clockS / 3600 % 24, [amFrom = 0, amTo = 0, pmFrom = 0, pmTo = 0] = hours
  return hour >= amFrom && hour < amTo ? 'am' : hour >= amTo && hour < pmFrom ? 'flat' : hour >= pmFrom && hour < pmTo ? 'pm' : 'other'
}
const pickSeconds = (value: Seconds, isBack: boolean): number | null => (typeof value === 'number' || value === null ? value : value[isBack ? 1 : 0] ?? null)
const bare = (station: string): string => station.slice(station.indexOf('/') + 1)

type Info = Pick<RouteGeometry, 'info' | 'loop'>
export interface Zones {
  /** 由头到尾，不出车的几段不在里面 */
  readonly zones: readonly Zone[]
  readonly period: Period
  readonly basis: HeadwayBasis
  /** 从第几站起的那几段没有查到，用的是示意的数 */
  readonly guessed: readonly number[]
  /** 从第几站起的那几段，资料写的只是最密时的间隔，秒 */
  readonly least: ReadonlyMap<number, number>
}
/** 最密时的间隔乘这个数，当作整个时段的平均。推定，依据写在资料里 */
const LEAST_TO_MEAN = config.usual.leastToMean
/** 各段两头是第几站，倒着开的前大后小。有的站停两次，要从上一段的终点接着往后找 */
function spansOf({ info: { stops } }: Info, zones: readonly RawZone[]): (readonly [number, number] | undefined)[] {
  const names = stops.map(({ station }) => bare(station)), last = names.length - 1
  const walk = (all: readonly string[]) => {
    let at = 0
    return zones.map(({ between: [a = '', b = ''] }): [number, number] | undefined => {
      const next = all.indexOf(a, at), from = next < 0 ? all.indexOf(a) : next, to = from < 0 ? -1 : all.indexOf(b, from + 1)
      if (to < 0) return undefined
      at = to
      return [from, to]
    })
  }
  const out = walk(names), back = walk([...names].reverse()).map((span) => span && ([last - span[0], last - span[1]] as const)), count = (all: readonly unknown[]) => all.filter(Boolean).length
  return count(back) > count(out) ? back : out
}
/** 这条交路由头到尾各段的间隔。没有查到公开数的线、没有查到的一格用统一的推定值 */
export function zonesOf(route: Info, clockS: number): Zones {
  const { info, loop } = route, own = linesNow()[info.line], end = loop ? info.stops.length : info.stops.length - 1, usualS = config.usual[periodAt(config.usual.hours, clockS)], least = new Map<number, number>()
  if (!own) return { zones: [{ from: 0, to: end, headwayS: usualS }], period: periodAt(config.usual.hours, clockS), basis: 'unknown', guessed: [0], least }
  const period = periodAt(own.hours, clockS), basis = own.level === 'public' ? 'official' : own.level ?? (period === 'other' ? 'range' : 'public'), guessed: number[] = []
  const spans = info.loop ? own.zones.map(() => (info.loop === 'outer' ? [end, 0] as const : [0, end] as const)) : spansOf(route, own.zones)
  const cells = own.zones.flatMap((zone, i) => { const span = spans[i]; return span ? [{ from: Math.min(...span), to: Math.max(...span), at: (when: Period) => pickSeconds(zone[when], span[0] > span[1]) }] : [] })
  const isLeast = (when: Period): boolean => own.kind === 'least' || (own.kind === 'mixed' && (when === 'am' || when === 'pm')), meanOf = (seconds: number | null, when: Period): number => (seconds ?? 0) * (isLeast(when) ? LEAST_TO_MEAN : 1)
  const zones = cells.flatMap(({ from, to, at }): Zone[] => {
    const seconds = at(period)
    if (seconds === 0) return []
    if (seconds === null) {
      guessed.push(from)
      // 示意的数不能比旁边查到的还密
      return [{ from, to, headwayS: Math.max(usualS, meanOf(at('am'), 'am'), meanOf(at('pm'), 'pm'), ...cells.map((cell) => meanOf(cell.at(period), period))) }]
    }
    if (!isLeast(period)) return [{ from, to, headwayS: seconds }]
    least.set(from, seconds)
    return [{ from, to, headwayS: Math.max(seconds, Math.min(meanOf(seconds, period), meanOf(at('flat'), 'flat') || Infinity)) }]
  }).sort((a, b) => a.from - b.from)
  return { zones, period, basis, guessed, least }
}

// ---- 几条线走同一股轨道 ----

/** 两趟车再密也不会密过这个数，秒 */
const DENSEST_S = 90
/** b 的车是不是已经算在 a 的格子里 */
const isCounted = (a: string, b: string): boolean => linesNow()[a]?.merged?.includes(b) ?? false
/** 差不到一厘米，画出来看不出 */
const LOOK_M = 0.01
/** 画出来是不是一样的车：节数、长宽高、每节几扇门、车轮和车头。型号名不同没关系，路上的车都是同一种颜色 */
function looksSame(a: RouteGeometry, b: RouteGeometry): boolean {
  const one = shapeOf(fleetOf(a.id)), other = shapeOf(fleetOf(b.id))
  return one.formation.length === other.formation.length && one.doorsPerCar === other.doorsPerCar && one.isTyred === other.isTyred
    && (['lengthM', 'widthM', 'heightM'] as const).every((size) => Math.abs(one[size] - other[size]) < LOOK_M)
    && (!cityHas('metro-cabs') || lineCabOf(a.info.line).front.value === lineCabOf(b.info.line).front.value) // 还没开放的城有的没有这一份
}
interface Joined { readonly zones: readonly Zone[]; /** 从第 at 站起的一段上还有哪条线的车；没有画的是 isDrawn 为假 */ readonly others: readonly { readonly at: number; readonly line: string; readonly headwayS: number; readonly isDrawn: boolean }[] }
/** 共轨的几条线，画出来一样的合在一起排；画出来不一样、间隔没查到的不排，记下来 */
function joinLines(routes: ShanghaiRoutes, own: RouteGeometry, zones: readonly Zone[], clockS: number): Joined {
  const { loop, info: { line, stops, tracks } } = own
  if (loop || isShanghai()) return { zones, others: [] } // 上海只有 3、4 号线共轨，另按一格一格穿插
  const ids = new Set(stops.flatMap(({ station }) => routes.transfersAt(station).filter((other) => other.line !== line).map(({ route }) => route)))
  // 隧道会上下叠着，光看平面位置认不准，先要有同一段轨道
  const near = [...ids].map((id) => routes.route(id)).filter((other) => other.info.tracks.some((track) => tracks.includes(track))), others: { at: number; line: string; headwayS: number; isDrawn: boolean }[] = []
  const out: Zone[] = []
  for (const { from, to, headwayS } of zones) for (let at = from; at < to; at++) {
    const fromM = stops[at]?.m ?? 0, longM = (stops[at + 1]?.m ?? 0) - fromM, seen = [line]
    const footOn = (other: RouteGeometry, part: number): number | null => { const { x, z, headingRad } = own.poseAt(fromM + longM * part), { m, offsetM } = other.project(x, z); return offsetM < 0.5 && Math.cos(other.poseAt(m).headingRad - headingRad) > 0.9 ? m : null }
    let perS = 1 / headwayS
    for (const other of near) {
      const theirs = other.info.line
      if (seen.some((known) => known === theirs || isCounted(known, theirs))) continue
      const m = footOn(other, 0.4)
      if (m === null || footOn(other, 0.6) === null) continue // 量两处，只是交叉一下的不算
      const { zones: all, basis, guessed } = zonesOf(other, clockS), zone = all.find((one) => m >= (other.info.stops[one.from]?.m ?? 0) && m < (other.info.stops[one.to]?.m ?? Infinity))
      if (!zone) continue
      const isDrawn = basis !== 'unknown' && !guessed.includes(zone.from) && looksSame(own, other)
      seen.push(theirs)
      others.push({ at, line: theirs, headwayS: zone.headwayS, isDrawn })
      if (isDrawn) perS += 1 / zone.headwayS
    }
    const all = Math.min(headwayS, Math.max(DENSEST_S, 1 / perS)), last = out.at(-1)
    if (last && last.to === at && Math.abs(last.headwayS - all) < 1e-6) out[out.length - 1] = { ...last, to: at + 1 }
    else out.push({ from: at, to: at + 1, headwayS: all })
  }
  return { zones: out, others }
}
/** 把第 id 趟分给哪条线，同一趟一直是同一条线，只分给它走过的每一段上都有的线。开出共轨段的是本线的车；不开出去的分给别的线，按各自的间隔分匀 */
function lineOfTrain({ loop, info: { line, stops } }: RouteGeometry, zones: readonly Zone[], others: Joined['others'], id: number): string {
  if (loop) return line
  const { from, to } = reachOf(zones, id), drawn = others.filter((own) => own.isDrawn && own.at >= from && own.at < to)
  const guests = [...new Set(drawn.map((own) => own.line))].flatMap((name) => { const own = drawn.filter((one) => one.line === name); return own.length === to - from ? [{ name, share: 1 / (own[0]?.headwayS ?? 1) }] : [] })
  if (guests.length === 0) return line
  const own = zones.find((zone) => from >= zone.from && from < zone.to), isWhole = from === 0 && to === stops.length - 1
  const all = [...(isWhole && own ? [{ name: line, share: Math.max(0, 1 / own.headwayS - guests.reduce((sum, { share }) => sum + share, 0)) }] : []), ...guests]
  let left = evenAt(id) * all.reduce((sum, { share }) => sum + share, 0)
  return all.find(({ share }) => (left -= share) < 0)?.name ?? line
}
/** 本线独走的一段最疏，再往外共轨的一段就排不满：缺的是别的线的车，照各自的间隔补在空着的格子里，只开这一段 */
function fillsOf(zones: readonly Zone[], others: Joined['others']): { readonly line: string; readonly zones: readonly Zone[]; readonly low: number; readonly high: number }[] {
  const headways = zones.map(({ headwayS }) => headwayS), least = Math.min(...headways), core = headways.indexOf(least)
  const nested = headways.map((_, i) => Math.max(...headways.slice(Math.min(i, core), Math.max(i, core) + 1)))
  const short = zones.flatMap(({ from, to, headwayS }, i) => (nested[i] ?? 0) > headwayS * 1.01 ? [{ from, to, headwayS, mainS: nested[i] ?? headwayS }] : [])
  return short.flatMap(({ from, to, headwayS, mainS }) => {
    // 同一段上的几条线全程都在才补，免得半路换号
    const guests = [...new Set(others.filter((own) => own.isDrawn && own.at === from).map(({ line }) => line))].flatMap((line) => { const own = others.filter((one) => one.isDrawn && one.line === line && one.at >= from && one.at < to); return own.length === to - from ? [{ line, share: 1 / (own[0]?.headwayS ?? 1) }] : [] })
    const all = guests.reduce((sum, { share }) => sum + share, 0), part = Math.min(1, (1 / headwayS - 1 / mainS) / (1 / least - 1 / mainS))
    let low = 0
    return guests.map(({ line, share }) => { const at = low; low += part * share / all; return { line, zones: [{ from, to, headwayS }], low: at, high: low } })
  })
}
/** 中间有一段不出车，就断成前后两股车流 */
function streamsOf(zones: readonly Zone[]): Zone[][] {
  const out: Zone[][] = []
  for (const zone of zones) { const last = out.at(-1); if (last && last.at(-1)?.to === zone.from) last.push(zone); else out.push([zone]) }
  return out
}
const secondsOf = (clock: string): number => { const [h = 0, m = 0] = clock.split(':').map(Number); return h * 3600 + m * 60 }
/** 这个方向几点到几点有车从起点站开。通宵开、没有写的不限。过半夜的写成 24 点以后 */
export function serviceOf({ info }: Pick<RouteGeometry, 'info'>): { readonly firstS: number; readonly lastS: number } | undefined {
  const names = info.stops.map(({ station }) => bare(station)), own = (linesNow()[info.line]?.trains ?? []).filter(({ from, to }) => (info.loop ? from === info.loop : names.includes(from) && names.indexOf(from) < names.lastIndexOf(to)))
  if (own.length === 0 || own.some(({ allDay, first, last }) => allDay || !first || !last)) return undefined
  return { firstS: Math.min(...own.map(({ first }) => secondsOf(first ?? ''))), lastS: Math.max(...own.map(({ last }) => secondsOf(last ?? ''))) }
}

/** 一股车流：走哪条交路、怎么排 */
export interface Flow { readonly route: RouteGeometry; readonly options: FlowOptions; /** 第 id 趟是哪条线的车。共轨的几条线合在一起排，车头上要各写各的线号 */ lineOf(id: number): string }
export interface Traffic {
  /** 对向，和同一股轨道上别的线的对向车 */
  readonly flows: readonly Flow[]
  /** 前车。headwayS 是 0 时只有「前车未走」用得上 */
  readonly ahead: AheadOptions
  readonly basis: HeadwayBasis
  /** 自己这个方向，出发的那一段平均几秒一趟。0 是资料写明没有车 */
  readonly headwayS: number
  /** 两个方向里有几段没查到，用的是示意的数。整条线都没查到时看 basis */
  readonly isPatched: boolean
  /** 自己出发的那一段，资料写的只是最密时的间隔，秒 */
  readonly leastS: number | null
  /** 这一趟路过的地方，对向轨道上还有哪几条线的车：合在一起排了的、没有画的 */
  readonly joined: readonly string[]
  readonly undrawn: readonly string[]
}
export interface TrafficTrip {
  readonly routes: ShanghaiRoutes
  readonly route: RouteGeometry
  readonly plan: Pick<TripPlan, 'stations'>
  /** 大站车、直达车停的站，前车也这样停 */
  readonly only?: readonly string[] | undefined
  /** 第 0 步几点，第一站计划几点开 */
  readonly clockS: number
  readonly departS: number
  readonly seed: number
  /** 对向交路上，站台处没有画轨道的几站。由画面按对向轨道算好 */
  readonly breaks?: Breaks | undefined
  /** 对向的车头在各站停在哪，由画面按画出来的站台算好。和站数对不上、不给，就照资料里的停车点 */
  readonly halts?: readonly number[] | undefined
  /** 见 TripSetup：和自己的时刻表用同一种算法 */
  readonly eased?: boolean | undefined
}

/** 和别的线共用一段轨道时，两条线的车怎么一格一格穿插 */
function shareOf(routes: ShanghaiRoutes, route: RouteGeometry, clockS: number, headwayS: number): { readonly share: Share; readonly cycleS: number } | null {
  const other = partnerOf(routes, route), theirs = other && zonesOf(other, clockS).zones[0]?.headwayS
  if (theirs === undefined) return null
  const isRest = route.info.line === config.shared.lines[1], { slotS, ratio, cycleS } = isRest ? shareSlots(theirs, headwayS) : shareSlots(headwayS, theirs)
  return { share: { stop: sharedStop(route), slotS, ratio, isRest }, cycleS }
}
/** 从第几站开进共用的那一段：两头里先到的一头。环线从第一站起就在里面的，也算那一站 */
function sharedStop({ info }: Info): number {
  const [a, b] = config.shared.between.map((name) => info.stops.findIndex(({ station }) => bare(station) === name))
  return Math.min(a ?? 0, b ?? 0)
}

function lineAlong(route: RouteGeometry, stopsM: readonly number[], dwells: readonly number[], eased?: boolean, lapS?: number, breaks?: Breaks): LineRun {
  const fleet = fleetOf(route.id)
  return planLine({ stopsM, limits: tripLimits(limitsOf(route.id), { stopsM, ...(route.isThrough && { isThrough: true }), ...(route.isDrawn && { isDrawn: true }) }, route.loop), lengthM: fleet.lengthM, eased }, rulesOf(fleet), lapS, breaks, dwells)
}
/** 从 route 的第一站到最后一站；环线走一圈，回到第一站 */
function wholeRun(routes: ShanghaiRoutes, route: RouteGeometry, eased?: boolean, lapS?: number, breaks?: Breaks, halts?: readonly number[]): LineRun {
  const { info: { stops }, loop, lengthM: lapM } = route, ms = halts?.length === stops.length ? halts : stops.map(({ m }) => m), dwells = dwellsOf(routes, stops.map(({ station }) => station))
  return lineAlong(route, loop ? [...ms, (ms[0] ?? 0) + lapM] : ms, loop ? [...dwells, ...dwells.slice(0, 1)] : dwells, eased, loop ? lapS : undefined, breaks)
}

/** 共用对向轨道的另一条线，同名的站跟着挪一样多；只有它停的站照前一座挪，免得两条线的车忽近忽远 */
function haltsBeside({ info: { stops } }: Info, back: Info, halts: readonly number[]): number[] {
  const by = new Map(back.info.stops.map(({ station, m }, i) => [bare(station), (halts[i] ?? m) - m]))
  let last = stops.map(({ station }) => by.get(bare(station))).find((own) => own !== undefined) ?? 0
  return stops.map(({ station, m }) => m + (last = by.get(bare(station)) ?? last))
}

/** 开一趟之前算好，之后每一刻都从它问。同样的钟和种子，给出的完全相同 */
export function planTraffic({ routes, route, plan, only, clockS, departS, seed, breaks, halts, eased }: TrafficTrip): Traffic {
  // 大站车、直达车另有一条中线，画出来的对向轨道也是那一条，里程才对得上
  const back = routes.route(route.info.opposite, route.isThrough ? route.info.through?.services[0] : undefined), shift = createDice(seed ^ 0x5eed)(), start = plan.stations[0] ?? '', startIndex = route.info.stops.findIndex(({ station }) => station === start)
  const flowsOf = (own: RouteGeometry, all: readonly Zone[]): Flow[] => streamsOf(all).flatMap((zones) => {
    const headwayS = Math.min(...zones.map((zone) => zone.headwayS)), shared = shareOf(routes, own, clockS, headwayS), service = serviceOf(own)
    const met = own === back ? others : [], fills = fillsOf(zones, met), options: FlowOptions = { run: wholeRun(routes, own, eased, shared?.cycleS ?? headwayS, own === back ? breaks : undefined, halts && (own === back ? halts : haltsBeside(own, back, halts))), zones, isLoop: own.loop, shift, ...(shared && { shared: shared.share }), ...(service && { service }), ...(fills.length > 0 && { isBrief: true }) }
    return [{ route: own, lineOf: (id) => lineOfTrain(own, zones, met, id), options }, ...fills.map(({ line, zones: part, low, high }): Flow => ({ route: own, lineOf: () => line, options: { ...options, zones: part, fill: { zones, low, high } } }))]
  })
  const beside = besideRoute(routes, route), { zones, period, basis: known, guessed, least } = zonesOf(route, clockS), theirs = zonesOf(back, clockS), { zones: facing, others } = joinLines(routes, back, theirs.zones, clockS)
  const here = zones.find(({ from, to }) => startIndex >= from && startIndex < to), headwayS = here?.headwayS ?? 0, basis = here && guessed.includes(here.from) ? 'unknown' : known
  const ends = [start, plan.stations.at(-1)].map((station) => back.info.stops.findIndex((own) => own.station === station)), met = others.filter(({ at }) => at >= Math.min(...ends) && at < Math.max(...ends)), linesOf = (isDrawn: boolean) => [...new Set(met.filter((own) => own.isDrawn === isDrawn).map(({ line }) => line))]
  return {
    flows: [...flowsOf(back, facing), ...(beside ? flowsOf(beside, zonesOf(beside, clockS).zones) : [])], ahead: { run: aheadRun(routes, route, start, eased, only), departS, headwayS: headwayS || config.usual[period], lengthM: fleetOf(route.id).lengthM, ...tailOf(route, only) },
    basis, headwayS, isPatched: known !== 'unknown' && guessed.length + theirs.guessed.length > 0, leastS: least.get(here?.from ?? -1) ?? null, joined: linesOf(true), undrawn: linesOf(false),
  }
}
/** 同一股轨道上另一条线朝同一头走的交路：先到共用段的同一座站。上海 3、4 号线才有，别的城没有带这一份 */
function partnerOf(routes: ShanghaiRoutes, own: RouteGeometry): RouteGeometry | undefined {
  if (!isShanghai() || !config.shared.lines.includes(own.info.line)) return undefined
  const stationOf = (one: RouteGeometry) => one.info.stops[sharedStop(one)]?.station ?? '', station = stationOf(own)
  return routes.transfersAt(station).filter(({ line }) => line !== own.info.line && config.shared.lines.includes(line)).map((other) => routes.route(other.route)).find((other) => bare(stationOf(other)) === bare(station))
}
/** 对向轨道上还跑着哪条线的哪条交路 */
export const besideRoute = (routes: ShanghaiRoutes, route: RouteGeometry): RouteGeometry | undefined => partnerOf(routes, routes.route(route.info.opposite))
/** 终点停车点往前，图上还有多长的轨道，前车不开到外面去。别的城还没有逐站量过，照旧 */
function tailOf(route: RouteGeometry, only?: readonly string[]): { readonly tailM?: number } {
  const last = route.info.stops.filter(({ station }) => !only || only.includes(station)).at(-1)
  return isShanghai() && !route.loop && last ? { tailM: Math.max(0, route.endM - last.m) } : {}
}
/** 前车：从自己出发的那一站往前，一直到终点；环线多排一圈，自己绕完之前它都在前面 */
function aheadRun(routes: ShanghaiRoutes, route: RouteGeometry, start: string, eased?: boolean, only?: readonly string[]): LineRun {
  const { stopsM: once, stations } = planTrip(route, start, undefined, only), dwells = dwellsOf(routes, stations)
  return lineAlong(route, route.loop ? [...once, ...once.slice(1).map((m) => m + route.lengthM)] : once, route.loop ? [...dwells, ...dwells.slice(1)] : dwells, eased)
}
