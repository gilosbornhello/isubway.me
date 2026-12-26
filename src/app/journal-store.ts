import type { AutoState } from '../core/metro-auto.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import { EMPTY_JOURNAL, MAX_RECENT, type DutySave, type Journal, type LegRecord, type LineBest, type StopRecord, type Tape, type TripRecord, type TripSetup } from './journal.ts'
import type { PilotMark } from './metro-auto-run.ts'
import type { StorageLike } from './store.ts'
import { cityKey, isKeyOf } from './store-key.ts'

// 司机手册、没开完的交路和录带的存取。键名和 store.ts 同一个前缀，「清除本机数据」一起清掉。
// 读到坏的就当没有。存满时不自己删：告诉玩家，玩家同意了才丢最旧的录带，见 docs/02 第 13.4 节。

const journalKey = (): string => cityKey('journal'), dutyKey = (): string => cityKey('duty')
/** 每趟一个键 */
const tapePrefix = (): string => cityKey('tape:')
/** 一座城的录带合计最多这么多字，给成绩和挑错留地方 */
const MAX_TAPE_LETTERS = 1_200_000
/** 各城加起来最多这么多。比一座城的多一截，别的城录满了，这座城也还能录 */
const MAX_ALL_TAPE_LETTERS = 1_800_000

export interface JournalStore {
  load(): Journal
  /** 改一改再存。返回存没存下；没存下时这次打开页面仍用新的 */
  update(change: (journal: Journal) => Journal): boolean
  loadDuty(): DutySave | null
  saveDuty(duty: DutySave): boolean
  dropDuty(): void
  loadTape(id: string): Tape | null
  /** 放不下就不存，返回 false，旧的都不动。已经不在最近十趟里的录带跟着那一趟一起走 */
  saveTape(id: string, tape: Tape): boolean
  /** 除了 id 以外最旧的一条录带是哪一趟的。没有为 null */
  oldestTape(id: string): TripRecord | null
  /** 玩家同意以后才叫 */
  dropTape(id: string): void
  /** 只清手册、存档和录带，别的不动 */
  clear(): boolean
}

export function createJournalStore(open: () => StorageLike): JournalStore {
  let kept: { readonly raw: string | null; readonly journal: Journal } | null = null
  const read = (key: string): string | null => { try { return open().getItem(key) } catch { return null } }
  const remove = (key: string): void => { try { open().removeItem(key) } catch { /* 存储用不了，本来也没有存下 */ } }
  const allTapeKeys = (): string[] => {
    try {
      const storage = open()
      return Array.from({ length: storage.length }, (_, i) => storage.key(i)).flatMap((key) => (key !== null && isKeyOf(key, 'tape:.*') ? [key] : [])).sort()
    } catch { return [] }
  }
  const tapeKeys = (): string[] => allTapeKeys().filter((key) => key.startsWith(tapePrefix()))
  const put = (key: string, text: string): boolean => { try { open().setItem(key, text); return true } catch { return false } }
  const write = (key: string, value: unknown): boolean => put(key, JSON.stringify(value))
  function parsed<T>(raw: string | null, parse: (value: unknown) => T): T | null {
    if (raw === null) return null
    try { return parse(JSON.parse(raw)) } catch { return null }
  }
  function load(): Journal {
    const raw = read(journalKey())
    if (kept?.raw !== raw || !kept) kept = { raw, journal: parsed(raw, parseJournal) ?? EMPTY_JOURNAL }
    return kept.journal
  }
  return {
    load,
    update(change) {
      const journal = change(load()), isSaved = write(journalKey(), journal)
      kept = { raw: read(journalKey()), journal }
      return isSaved
    },
    loadDuty: () => parsed(read(dutyKey()), parseDuty),
    saveDuty: (duty) => write(dutyKey(), duty),
    dropDuty: () => remove(dutyKey()),
    loadTape: (id) => parsed(read(tapePrefix() + id), parseTape),
    saveTape(id, tape) {
      const key = tapePrefix() + id, wanted = new Set([key, ...load().recent.map((trip) => tapePrefix() + trip.id)])
      for (const own of tapeKeys()) if (!wanted.has(own)) remove(own)
      const lettersOf = (keys: readonly string[]): number => keys.reduce((sum, own) => sum + (own === key ? 0 : read(own)?.length ?? 0), tape.text.length)
      return lettersOf(tapeKeys()) <= MAX_TAPE_LETTERS && lettersOf(allTapeKeys()) <= MAX_ALL_TAPE_LETTERS && write(key, tape)
    },
    oldestTape(id) { const keys = new Set(tapeKeys()); return load().recent.find((trip) => trip.id !== id && keys.has(tapePrefix() + trip.id)) ?? null },
    dropTape: (id) => remove(tapePrefix() + id),
    clear() {
      for (const key of [journalKey(), dutyKey(), ...tapeKeys()]) remove(key)
      kept = null
      return read(journalKey()) === null && read(dutyKey()) === null
    },
  }
}

// ---- 结构校验：不合格就抛错，合格时只留登记过的字段 ----

const bad = (what: string): never => { throw new RangeError(`手册数据不合格：${what}`) }
const record = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : bad('不是对象'))
const list = <T>(value: unknown, parse: (item: unknown) => T): T[] => (Array.isArray(value) ? value.map((item) => parse(item)) : bad('不是列表'))
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : bad('不是数'))
const least0 = (value: unknown): number => { const own = num(value); return own >= 0 ? own : bad('是负数') }
const words = (value: unknown): string => (typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : bad('文字'))
const flag = (value: unknown): boolean => (typeof value === 'boolean' ? value : bad('不是开关'))
const orNull = <T>(value: unknown, parse: (item: unknown) => T): T | null => (value === null ? null : parse(value))
const oneOf = <const T extends string>(value: unknown, allowed: readonly T[]): T => allowed.find((own) => own === value) ?? bad('不认识的值')
/** 用自己的表装，键名是 __proto__ 也不会出事 */
const counts = (value: unknown): Record<string, number> => Object.fromEntries(Object.entries(record(value)).map(([key, count]) => [key, least0(count)]))

const SERVICES: readonly ServiceId[] = ['all', 'express', 'direct', 'turnback']
function parseSetup(value: unknown): TripSetup {
  const { route, service, from, to, train, mode, isUsual, choosesSide, busy, seed, sky, clock } = record(value), { weather, hour } = record(sky), own = clock === undefined ? null : record(clock)
  return { route: words(route), service: orNull(service, (own) => oneOf(own, SERVICES)), from: words(from), to: words(to), train: words(train), mode: oneOf(mode, ['easy', 'limits']), isUsual: flag(isUsual), choosesSide: flag(choosesSide), busy: oneOf(busy, ['calm', 'some', 'peak']), seed: least0(seed), sky: { weather: oneOf(weather, ['clear', 'cloudy', 'rain']), hour: oneOf(hour, ['day', 'night']) }, ...(own && { clock: { startS: num(own.startS), departS: num(own.departS) } }) }
}
function parseStop(value: unknown): StopRecord {
  const { station, m, errorM, plan, fact } = record(value)
  const times = (own: unknown) => { const { arriveS, departS } = record(own); return { arriveS: orNull(arriveS, num), departS: orNull(departS, num) } }
  return { station: words(station), m: num(m), errorM: orNull(errorM, num), plan: orNull(plan, times), fact: times(fact) }
}
function parsePoint(value: unknown): TripRecord['points'][number] {
  if (!Array.isArray(value) || value.length !== 5) return bad('曲线上的点')
  return [num(value[0]), least0(value[1]), orNull(value[2], least0), num(value[3]), least0(value[4])]
}
function parseTrip(value: unknown): TripRecord {
  const { id, at, line, setup, km, seconds, autoS, isTimed, stops, points } = record(value)
  return { id: words(id), at: words(at), line: words(line), setup: parseSetup(setup), km: least0(km), seconds: least0(seconds), autoS: least0(autoS), isTimed: flag(isTimed), stops: list(stops, parseStop), points: list(points, parsePoint) }
}
function parseBest(value: unknown): LineBest {
  const { stop, gap, trip } = record(value)
  return {
    stop: orNull(stop, (own) => { const { errorM, station } = record(own); return { errorM: num(errorM), station: words(station) } }),
    gap: orNull(gap, (own) => { const { gapS, station } = record(own); return { gapS: num(gapS), station: words(station) } }),
    trip: orNull(trip, (own) => { const { from, to, called, onTime, meanS } = record(own); return { from: words(from), to: words(to), called: least0(called), onTime: least0(onTime), meanS: least0(meanS) } }),
  }
}
export function parseJournal(value: unknown): Journal {
  const { km, autoKm, trips, lit, watched, stations, fleets, lines, recent } = record(value)
  // 坏了的几趟丢掉，累计照用
  const kept = list(recent, (own) => { try { return [parseTrip(own)] } catch { return [] } }).flat().slice(-MAX_RECENT)
  return { km: least0(km), autoKm: least0(autoKm), trips: least0(trips), lit: counts(lit), watched: counts(watched), stations: counts(stations), fleets: counts(fleets), lines: Object.fromEntries(Object.entries(record(lines)).map(([line, own]) => [line, parseBest(own)])), recent: kept }
}
function parseTape(value: unknown): Tape {
  const { key, text, hash } = record(value)
  return { key: words(key), text: typeof text === 'string' ? text : bad('录带'), hash: words(hash) }
}
function parsePilot(value: unknown): PilotMark {
  const { state, turns } = record(value), own = record(state)
  const read: AutoState = { isOn: flag(own.isOn), handle: num(own.handle), isBraking: flag(own.isBraking), isConfirmed: flag(own.isConfirmed), isGoing: flag(own.isGoing), isHeld: flag(own.isHeld), isChecked: flag(own.isChecked), waitTicks: least0(own.waitTicks) }
  return { state: read, turns: list(turns, (turn) => { const { tick, isOn } = record(turn); return { tick: least0(tick), isOn: flag(isOn) } }) }
}
const parseLeg = (value: unknown): LegRecord => { const { route, stops } = record(value); return { route: words(route), stops: list(stops, parseStop) } }
function parseDuty(value: unknown): DutySave {
  const { setup, startS, departS, legs, tape, pilot, where } = record(value), at = record(where)
  return {
    setup: parseSetup(setup), startS: least0(startS), departS: least0(departS), legs: list(legs, parseLeg), tape: parseTape(tape), pilot: orNull(pilot, parsePilot),
    where: { line: words(at.line), from: words(at.from), to: words(at.to), station: words(at.station), isAt: flag(at.isAt), lateS: num(at.lateS) },
  }
}
