import type { Busy } from '../core/metro-events.ts'
import type { DutyFact, DutyTimes } from '../core/metro-duty.ts'
import type { ShiftLeg, WatchCount } from '../core/metro-shift.ts'
import { isOnTime } from '../core/on-time.ts'
import type { Sky } from '../line/metro-weather.ts'
import type { MetroRoute } from '../line/shanghai-schema.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import type { PilotMark } from './metro-auto-run.ts'
import type { DriveMode } from './metro-limits-run.ts'

// 司机手册记什么、怎么往上加。全是纯函数；存取在 journal-store.ts，不碰页面。

/** 一趟车是怎么开的。重放一条录带、接着开一趟都要这些 */
export interface TripSetup {
  readonly route: string; readonly service: ServiceId | null; readonly from: string; readonly to: string
  readonly train: string; readonly mode: DriveMode
  /** 照这条线平时的方式开 */
  readonly isUsual: boolean
  readonly choosesSide: boolean
  /** 路上忙不忙；同一颗种子，出的事一样 */
  readonly busy: Busy; readonly seed: number
  readonly sky: Sky
  /** 第 0 步几点、计划几点开，路上别的车照它排。以前的记录没有，回看时就没有别的车 */
  readonly clock?: { readonly startS: number; readonly departS: number }
  /** 有站台门的一趟：当时依次各站停偏多少米以内门才开，没有站台门的站是 null。没有这一项就照没有站台门的老规则放，所以旧记录不变样，资料以后改了也不变样 */
  readonly gatesM?: readonly (number | null)[]
  /** 停车点已经从地图停靠点往前挪到站台前端。没有这一项的旧记录照原来的停靠点放。没有挪过站的交路不写，新旧一样 */
  readonly isMoved?: true
  /** 参考时分里短区间少留余量，见 plannedRunS。以前的记录没有，接着开、回看时照旧算，时刻和路上别的车不变样 */
  readonly eased?: true
}
/** 录带和对得上它的东西：key 是当时的资料，hash 是走完以后的样子 */
export interface Tape { readonly key: string; readonly text: string; readonly hash: string }

/** 一站：里程、停准误差、计划和实际的到发。没按时刻表开时没有 plan */
export interface StopRecord { readonly station: string; readonly m: number; readonly errorM: number | null; readonly plan: DutyTimes | null; readonly fact: Pick<DutyFact, 'arriveS' | 'departS'> }
export type CurvePoint = readonly [m: number, speedKmh: number, limitKmh: number | null, handle: number, atS: number]
export interface TripRecord {
  /** 本机编号，录带照它找 */
  readonly id: string
  /** 世界时，只到分钟 */
  readonly at: string
  readonly line: string
  readonly setup: TripSetup
  readonly km: number; readonly seconds: number
  /** 系统开了多少秒 */
  readonly autoS: number
  readonly isTimed: boolean
  readonly stops: readonly StopRecord[]
  readonly points: readonly CurvePoint[]
}

export interface LineBest {
  /** 自己停、自己对准的最小误差 */
  readonly stop: { readonly errorM: number; readonly station: string } | null
  /** 按时刻表开的，到站差得最少的一次 */
  readonly gap: { readonly gapS: number; readonly station: string } | null
  /** 按时刻表开得最准的一趟 */
  readonly trip: { readonly from: string; readonly to: string; readonly called: number; readonly onTime: number; readonly meanS: number } | null
}
export interface Journal {
  /** 自己开的和系统开的分开累计 */
  readonly km: number; readonly autoKm: number
  readonly trips: number
  /** 点亮的区间，键见 litKey，值是开过几次 */
  readonly lit: Readonly<Record<string, number>>
  /** 只看着系统开过的 */
  readonly watched: Readonly<Record<string, number>>
  /** 停过、开过门的站 */
  readonly stations: Readonly<Record<string, number>>
  readonly fleets: Readonly<Record<string, number>>
  readonly lines: Readonly<Record<string, LineBest>>
  /** 由旧到新，最多 MAX_RECENT 趟 */
  readonly recent: readonly TripRecord[]
}
export const MAX_RECENT = 10
export const EMPTY_JOURNAL: Journal = { km: 0, autoKm: 0, trips: 0, lit: {}, watched: {}, stations: {}, fleets: {}, lines: {}, recent: [] }
export const EMPTY_BEST: LineBest = { stop: null, gap: null, trip: null }

/** 相邻两站之间，不分方向 */
export const sectionKey = (a: string, b: string): string => (a < b ? `${a}~${b}` : `${b}~${a}`)

type Stops = Pick<MetroRoute, 'stops' | 'loop'>
/** 这条交路上所有相邻的站，由起点往前。环线最后接回第一站 */
export function sectionsOf({ stops, loop }: Stops): [string, string][] {
  const ids = stops.map(({ station }) => station), [first] = ids
  const pairs = ids.slice(1).map((to, i): [string, string] => [ids[i] ?? to, to]), last = ids.at(-1)
  return loop && first !== undefined && last !== undefined ? [...pairs, [last, first]] : pairs
}
/** 全网每条线各有哪些区间，去掉两个方向和两条支线重复的 */
export function networkSections(routes: readonly Pick<MetroRoute, 'line' | 'stops' | 'loop'>[], lines: readonly string[]): ReadonlyMap<string, readonly string[]> {
  return new Map(lines.map((line) => [line, [...new Set(routes.filter((route) => route.line === line).flatMap((route) => sectionsOf(route).map(([a, b]) => sectionKey(a, b))))]]))
}
/** 几条线共用的区间，和共用它的线。没有共用的城是空的 */
export function sharedSections(routes: readonly Pick<MetroRoute, 'line' | 'stops' | 'loop'>[]): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, Set<string>>()
  for (const route of routes) for (const pair of sectionsOf(route)) { const key = sectionKey(...pair); found.set(key, (found.get(key) ?? new Set()).add(route.line)) }
  return new Map([...found].flatMap(([key, lines]) => (lines.size > 1 ? [[key, [...lines]]] : [])))
}
export type Shared = ReturnType<typeof sharedSections>
/** 旧记录认不出是哪条线开的，记在这个「线」名下 */
export const UNSURE = '?'
/** 点亮记在哪个键上。共用的区间前面加线号，开哪条线就记哪条线 */
export const litKey = (shared: Shared, line: string, key: string): string => (shared.has(key) ? `${line}:${key}` : key)
/** 旧记录里共用的区间没写线路。手册上只开过其中一条线，就归那条；分不清的单放着 */
export function settleShared(journal: Journal, shared: Shared): Journal {
  const isOld = (key: string): boolean => shared.has(key)
  if (![journal.lit, journal.watched].some((counts) => Object.keys(counts).some(isOld))) return journal
  const settle = (counts: Journal['lit']): Journal['lit'] => {
    const next = { ...counts }
    for (const key of Object.keys(counts).filter(isOld)) {
      const [line = UNSURE, other] = (shared.get(key) ?? []).filter((own) => journal.lines[own] || journal.recent.some((trip) => trip.line === own)), to = `${other === undefined ? line : UNSURE}:${key}`
      next[to] = (next[to] ?? 0) + (next[key] ?? 0)
      delete next[key]
    }
    return next
  }
  return { ...journal, lit: settle(journal.lit), watched: settle(journal.watched) }
}
/** 从 from 开到 to 经过哪几段，中间不停的站也算开过 */
export function sectionsBetween(route: Stops, from: string, to: string): string[] {
  const all = sectionsOf(route), start = all.findIndex(([a]) => a === from), found: string[] = []
  if (start < 0) return []
  for (let i = 0; i < all.length; i++) {
    const pair = all[(start + i) % all.length]
    if (!pair || (!route.loop && start + i >= all.length)) return []
    found.push(sectionKey(...pair))
    if (pair[1] === to) return found
  }
  return []
}

const more = (counts: Readonly<Record<string, number>>, keys: readonly string[]): Record<string, number> => {
  const next = { ...counts }
  for (const key of keys) next[key] = (next[key] ?? 0) + 1
  return next
}

/** 开到一站、开了门 */
export interface Arrival {
  readonly line: string; readonly fleet: string; readonly station: string
  /** 上一次停的站到这一站经过的区间 */
  readonly sections: readonly string[]
  readonly manualM: number; readonly autoM: number
  readonly errorM: number
  /** 停稳时是自己在开 */
  readonly isOwnStop: boolean
  /** 和计划差多少，没按时刻表开为 null */
  readonly gapS: number | null
}
/** 自己开的路过半才点亮，系统开的只算看过 */
export function addArrival(journal: Journal, { line, fleet, station, sections, manualM, autoM, errorM, isOwnStop, gapS }: Arrival): Journal {
  const isOwn = manualM > 0 && manualM >= autoM, best = journal.lines[line] ?? EMPTY_BEST
  const stop = isOwn && isOwnStop && (!best.stop || Math.abs(errorM) < Math.abs(best.stop.errorM)) ? { errorM, station } : best.stop
  const gap = isOwn && isOwnStop && gapS !== null && (!best.gap || Math.abs(gapS) < Math.abs(best.gap.gapS)) ? { gapS, station } : best.gap
  return {
    ...journal, km: journal.km + manualM / 1000, autoKm: journal.autoKm + autoM / 1000,
    lit: isOwn ? more(journal.lit, sections) : journal.lit, watched: isOwn ? journal.watched : more(journal.watched, sections),
    stations: more(journal.stations, [station]), fleets: isOwn ? more(journal.fleets, [fleet]) : journal.fleets,
    lines: stop === best.stop && gap === best.gap ? journal.lines : { ...journal.lines, [line]: { ...best, stop, gap } },
  }
}
/** 三站任务开完了：区间点亮、车站算到过。它有自己的成绩单，不进这里的最好成绩 */
export const addTrial = (journal: Journal, sections: readonly string[], stations: readonly string[], km: number): Journal =>
  ({ ...journal, trips: journal.trips + 1, km: journal.km + km, lit: more(journal.lit, sections), stations: more(journal.stations, stations) })

const gapOf = ({ plan, fact }: StopRecord): number | null => (plan?.arriveS === null || plan === null || fact.arriveS === null ? null : fact.arriveS - plan.arriveS)
/** 按时刻表自己开完的才比。先比准点站的份额，再比站数，再比平均差 */
function betterTrip(old: LineBest['trip'], { isTimed, autoS, stops }: TripRecord): LineBest['trip'] {
  const called = stops.length - 1, gaps = stops.slice(1).flatMap((stop) => gapOf(stop) ?? []), from = stops[0]?.station, to = stops.at(-1)?.station
  if (!isTimed || autoS > 0 || gaps.length === 0 || from === undefined || to === undefined) return old
  const next = { from, to, called, onTime: gaps.filter(isOnTime).length, meanS: gaps.reduce((sum, gap) => sum + Math.abs(gap), 0) / gaps.length }
  if (!old) return next
  const by = next.onTime / next.called - old.onTime / old.called || next.called - old.called || old.meanS - next.meanS
  return by > 0 ? next : old
}
export function addTrip(journal: Journal, trip: TripRecord): Journal {
  const best = journal.lines[trip.line] ?? EMPTY_BEST, kept = betterTrip(best.trip, trip)
  return { ...journal, trips: journal.trips + 1, recent: [...journal.recent.filter(({ id }) => id !== trip.id), trip].slice(-MAX_RECENT), lines: kept === best.trip ? journal.lines : { ...journal.lines, [trip.line]: { ...best, trip: kept } } }
}

/** 这趟交路里开完的一程。运行图把几程画在一起 */
export interface LegRecord { readonly route: string; readonly stops: readonly StopRecord[] }
/** 一个班开到哪里：一共几趟、开完的几趟、照不照平时的方式开，和现在这一趟值守得怎样 */
export interface ShiftMark { readonly of: number; readonly isUsual: boolean; readonly legs: readonly ShiftLeg[]; readonly watch?: WatchCount }
/** 开到一半的交路。时刻全由发车时刻加步数算，离开多久都不会变成晚点 */
export interface DutySave {
  readonly setup: TripSetup
  /** 第 0 步是几点；第一站计划几点开 */
  readonly startS: number; readonly departS: number
  readonly legs: readonly LegRecord[]
  /** 时刻表每站停多久照 metro-dwell.ts 分站算。以前存下的没有这一项，接着开时仍照每站 25 秒 */
  readonly dwell?: 'station'
  readonly tape: Tape
  readonly pilot: PilotMark | null
  /** 在班上才有 */
  readonly shift?: ShiftMark
  /** 给首页写一行字，全是中文名：首页没有全网资料，查不到 */
  readonly where: { readonly line: string; readonly from: string; readonly to: string; readonly station: string; readonly isAt: boolean; readonly lateS: number }
}
