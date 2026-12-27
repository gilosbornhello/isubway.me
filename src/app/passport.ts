import { CITIES } from '../line/cities.ts'
import { cityId, viewOnlyOf } from '../line/city-facts.ts'
import { lineCabOf } from '../line/metro-cabs.ts'
import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { roamingOf } from './atlas-lines.ts'
import { ownedSections, type OwnedSection } from './handbook-sections.ts'
import { EMPTY_JOURNAL, settleShared, sharedSections, type Journal } from './journal.ts'
import type { JournalStore } from './journal-store.ts'

// 城市护照：一条线的每一段都开过，盖一个章。章从手册的点亮记录算出来，没存下的下次打开还会补上。
// 每城只留一小份小结，别的城和首页看这份就够，不必读它的线网。

/** own：每段都是自己开的。watch：自动驾驶的线，有几段是看着系统开的 */
export type StampKind = 'own' | 'watch'
export interface Stamp { readonly kind: StampKind; readonly name: string; readonly colour: string; /** 盖章时有几站，线路以后变长也不改 */ readonly stations: number; /** 哪天，当地的年-月-日 */ readonly on: string }
/** of 是能开的线有几条，只能看的不算 */
export interface CityStamps { readonly of: number; readonly lines: Readonly<Record<string, Stamp>> }

export interface LineProgress { readonly line: string; readonly sections: number; readonly left: number; readonly stations: number; readonly kind: StampKind | null }

type Net = Pick<MetroNetwork, 'lines' | 'routes'>
/** 能开的每条线还差几段。几条线共用的一段，各线开过各线的才算；旧记录认不出是哪条线开的，只给确实开过的那几条线算，见 settleShared */
export function progressOf(journal: Pick<Journal, 'lit' | 'watched'> & Partial<Journal>, network: Net): LineProgress[] {
  const { routes } = roamingOf(network), shared = sharedSections(routes), sections = ownedSections(routes, shared), { lit, watched, lines, recent } = settleShared({ ...EMPTY_JOURNAL, ...journal }, shared)
  return network.lines.flatMap(({ id }) => {
    const own = sections.filter(({ line }) => line === id)
    if (own.length === 0 || viewOnlyOf(id) !== null) return []
    const way = lineCabOf(id).way, isWatchable = way.value !== 'unknown' && way.value !== 'GoA1', isDriven = lines[id] !== undefined || recent.some((trip) => trip.line === id)
    const has = (counts: Journal['lit'], { id: key, unsureId }: OwnedSection) => (counts[key] ?? 0) > 0 || (isDriven && unsureId !== null && (counts[unsureId] ?? 0) > 0), isLit = (section: OwnedSection) => has(lit, section)
    const left = own.filter((section) => !isLit(section) && !(isWatchable && has(watched, section))).length
    return [{ line: id, sections: own.length, left, stations: new Set(own.flatMap(({ a, b }) => [a, b])).size, kind: left > 0 ? null : own.every(isLit) ? 'own' : 'watch' }]
  })
}
/** 已有的章不收回；看出来的章，后来全程自己开了就换成自己开的 */
export function addStamps(old: CityStamps | null, progress: readonly LineProgress[], lines: Net['lines'], on: string): { readonly stamps: CityStamps; readonly fresh: readonly Stamp[] } {
  const fresh = progress.flatMap(({ line, kind, stations }): [string, Stamp][] => {
    const own = lines.find(({ id }) => id === line), before = old?.lines[line]
    return kind === null || !own || before?.kind === kind || before?.kind === 'own' ? [] : [[line, { kind, name: own.name.zh, colour: own.colour.value, stations, on }]]
  })
  return { stamps: { of: progress.length, lines: { ...old?.lines, ...Object.fromEntries(fresh) } }, fresh: fresh.map(([, stamp]) => stamp) }
}

/** 照手册把该盖的都盖上，返回这次新盖的 */
export function stampNow(store: JournalStore, network: Net): readonly Stamp[] {
  const old = store.loadStamps(cityId()), { stamps, fresh } = addStamps(old, progressOf(store.load(), network), network.lines, new Date().toLocaleDateString('sv'))
  if (fresh.length > 0 || old?.of !== stamps.of) store.saveStamps(stamps)
  return fresh
}
export interface CityBook { readonly id: string; readonly name: string; readonly stamps: CityStamps | null }
/** 开放的每座城各盖了几个。没去过的 stamps 是 null */
export const cityBooks = (store: Pick<JournalStore, 'loadStamps'>): CityBook[] => CITIES.filter(({ isOpen }) => isOpen).map(({ id, name }) => ({ id, name, stamps: store.loadStamps(id) }))
