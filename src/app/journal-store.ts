import type { AutoState } from '../core/metro-auto.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import { EMPTY_JOURNAL, MAX_RECENT, type DutySave, type Journal, type LegRecord, type LineBest, type ShiftMark, type StopRecord, type Tape, type TripRecord, type TripSetup } from './journal.ts'
import type { PilotMark } from './metro-auto-run.ts'
import type { StorageLike } from './store.ts'
import type { Mate } from './mate.ts'
import type { CityStamps } from './passport.ts'
import { PREFIX, cityKey, isKeyOf, keyIn } from './store-key.ts'

// 司机手册、没开完的交路和录带的存取。键名和 store.ts 同一个前缀，「清除本机数据」一起清掉。
// 读到坏的就当没有。存满时不自己删：告诉玩家，玩家同意了才丢最旧的录带，见 docs/02 第 13.4 节。

const journalKey = (): string => cityKey('journal'), dutyKey = (): string => cityKey('duty'), stampsKey = (): string => cityKey('stamps')
/** 每趟一个键 */
const tapePrefix = (): string => cityKey('tape:')
/** 一座城的录带合计最多这么多字，给成绩和挑错留地方 */
const MAX_TAPE_LETTERS = 1_200_000
/** 各城加起来最多这么多。比一座城的多一截，别的城录满了，这座城也还能录 */
const MAX_ALL_TAPE_LETTERS = 1_800_000
/** 「和自己比」留的那几遍：一座城最多二十条，各城合计最多这么多字 */
const MAX_MATES = 20, MAX_MATE_LETTERS = 300_000
/** 本站在这台电脑上存的全部东西。浏览器一般给五百万字，录带和比较用的到这里就不再收，余下的留给手册、存档和章 */
const MAX_ALL_LETTERS = 3_800_000
const BRAKE_KEY = `${PREFIX}brake`
const mateKey = (trip: string): string => cityKey(`mate:${trip}`)

export interface JournalStore {
  load(): Journal
  /** 上次开过或选过哪条线。没有记过的看最近一趟 */
  lastLine(): string | null
  saveLine(line: string): void
  /** 改一改再存。返回存没存下；没存下时这次打开页面仍用新的 */
  update(change: (journal: Journal) => Journal): boolean
  loadDuty(): DutySave | null
  saveDuty(duty: DutySave): boolean
  dropDuty(): void
  loadTape(id: string): Tape | null
  /** 放不下就不存，返回 false，旧的都不动。已经不在最近十趟里的录带跟着那一趟一起走 */
  saveTape(id: string, tape: Tape): boolean
  loadMate(trip: string): Mate | null
  /** 放不下就不存，返回 false，旧的都不动 */
  saveMate(mate: Mate): boolean
  /** 要腾地方时该问哪一条：这座城满了是这座城最旧的，不然是各城里最旧的 */
  oldestMate(trip: string): (Mate & { readonly key: string }) | null
  /** 玩家同意以后才叫 */
  dropMate(mate: { readonly key: string }): void
  /** 除了 id 以外最旧的一条录带是哪一趟的。没有为 null */
  oldestTape(id: string): TripRecord | null
  /** 玩家同意以后才叫 */
  dropTape(id: string): void
  /** 刹车提示：玩家选的开或关，没选过就是手动线开完了几趟。各城合用 */
  loadBrake(): number | boolean
  saveBrake(kept: number | boolean): boolean
  /** 哪座城都能看。没去过为 null */
  loadStamps(city: string): CityStamps | null
  /** 只存现在这座城的 */
  saveStamps(stamps: CityStamps): boolean
  /** 只清这座城的手册、章、存档和录带，别的不动 */
  clear(): boolean
}

export function createJournalStore(open: () => StorageLike): JournalStore {
  let kept: { readonly raw: string | null; readonly journal: Journal } | null = null
  const read = (key: string): string | null => { try { return open().getItem(key) } catch { return null } }
  const remove = (key: string): void => { try { open().removeItem(key) } catch { /* 存储用不了，本来也没有存下 */ } }
  const keysOf = (kind: string): string[] => {
    try {
      const storage = open()
      return Array.from({ length: storage.length }, (_, i) => storage.key(i)).flatMap((key) => (key !== null && isKeyOf(key, kind) ? [key] : [])).sort()
    } catch { return [] }
  }
  const allTapeKeys = (): string[] => keysOf('tape:.*'), ownMates = (): string[] => keysOf('mate:.*').filter((key) => key.startsWith(mateKey('')))
  /** 换上 text 以后，这些键一共多少字 */
  const lettersOf = (keys: readonly string[], key: string, text: string): number => keys.reduce((sum, own) => sum + (own === key ? 0 : read(own)?.length ?? 0), text.length)
  const hasRoom = (key: string, text: string): boolean => lettersOf(keysOf('.*'), key, text) <= MAX_ALL_LETTERS
  const tapeKeys = (): string[] => allTapeKeys().filter((key) => key.startsWith(tapePrefix()))
  const put = (key: string, text: string): boolean => { try { open().setItem(key, text); return true } catch { return false } }
  /** 写满了先丢各城「上次」的曲线再试一次：那只是图上一条虚线。成绩、存档、章和录带都不动 */
  function write(key: string, value: unknown): boolean {
    const text = JSON.stringify(value)
    if (put(key, text)) return true
    const curves = keysOf('curves')
    curves.forEach(remove)
    return curves.length > 0 && put(key, text)
  }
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
    load, lastLine: () => read(cityKey('line')) ?? load().recent.at(-1)?.line ?? null, saveLine(line) { put(cityKey('line'), line) },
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
      const text = JSON.stringify(tape)
      return lettersOf(tapeKeys(), key, tape.text) <= MAX_TAPE_LETTERS && lettersOf(allTapeKeys(), key, tape.text) <= MAX_ALL_TAPE_LETTERS && hasRoom(key, text) && write(key, tape)
    },
    loadMate: (trip) => parsed(read(mateKey(trip)), parseMate),
    saveMate(mate) {
      const key = mateKey(mate.trip), text = JSON.stringify(mate), own = ownMates()
      return (own.includes(key) || own.length < MAX_MATES) && lettersOf(keysOf('mate:.*'), key, text) <= MAX_MATE_LETTERS && hasRoom(key, text) && write(key, mate)
    },
    oldestMate(trip) {
      const own = ownMates(), keys = own.length >= MAX_MATES ? own : keysOf('mate:.*')
      return keys.filter((key) => key !== mateKey(trip)).flatMap((key) => { const mate = parsed(read(key), parseMate); return mate ? [{ ...mate, key }] : [] }).sort((a, b) => (a.at < b.at ? -1 : 1))[0] ?? null
    },
    dropMate: ({ key }) => remove(key),
    oldestTape(id) { const keys = new Set(tapeKeys()); return load().recent.find((trip) => trip.id !== id && keys.has(tapePrefix() + trip.id)) ?? null },
    dropTape: (id) => remove(tapePrefix() + id),
    loadBrake: () => parsed(read(BRAKE_KEY), (own) => (typeof own === 'boolean' ? own : least0(own))) ?? 0,
    saveBrake: (own) => write(BRAKE_KEY, own),
    loadStamps: (city) => parsed(read(keyIn(city, 'stamps')), parseStamps),
    saveStamps: (stamps) => write(stampsKey(), stamps),
    clear() {
      for (const key of [journalKey(), dutyKey(), stampsKey(), cityKey('line'), ...tapeKeys(), ...ownMates()]) remove(key)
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
  const { route, service, from, to, train, mode, isUsual, choosesSide, busy, seed, sky, clock, gatesM, isMoved, eased } = record(value), { weather, hour } = record(sky), own = clock === undefined ? null : record(clock)
  return { route: words(route), service: orNull(service, (own) => oneOf(own, SERVICES)), from: words(from), to: words(to), train: words(train), mode: oneOf(mode, ['easy', 'limits']), isUsual: flag(isUsual), choosesSide: flag(choosesSide), busy: oneOf(busy, ['calm', 'some', 'peak']), seed: least0(seed), sky: { weather: oneOf(weather, ['clear', 'cloudy', 'rain']), hour: oneOf(hour, ['day', 'night']) }, ...(own && { clock: { startS: num(own.startS), departS: num(own.departS) } }), ...(gatesM !== undefined && { gatesM: list(gatesM, (item) => orNull(item, least0)) }), ...(isMoved !== undefined && flag(isMoved) && { isMoved: true as const }), ...(eased === true && { eased }) }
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
function parseMate(value: unknown): Mate {
  const { trip, hash, at, from, to, score, stops, points } = record(value)
  return {
    trip: words(trip), hash: words(hash), at: words(at), from: words(from), to: words(to), score: orNull(score, num),
    stops: list(stops, (own) => { const { station, atS, errorM } = record(own); return { station: words(station), atS: orNull(atS, num), errorM: orNull(errorM, num) } }),
    points: list(points, (own) => (Array.isArray(own) && own.length === 3 ? [num(own[0]), least0(own[1]), least0(own[2])] as const : bad('曲线上的点'))),
  }
}
function parseStamps(value: unknown): CityStamps {
  const { of, lines } = record(value)
  return {
    of: least0(of),
    lines: Object.fromEntries(Object.entries(record(lines)).map(([line, own]) => { const { kind, name, colour, stations, on } = record(own); return [line, { kind: oneOf(kind, ['own', 'watch']), name: words(name), colour: words(colour), stations: least0(stations), on: words(on) }] })),
  }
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
function parseShift(value: unknown): ShiftMark {
  const { of, isUsual, legs, watch } = record(value), count = watch === undefined ? null : record(watch)
  return {
    of: least0(of), isUsual: flag(isUsual), ...(count && { watch: { slow: least0(count.slow), needless: least0(count.needless) } }),
    legs: list(legs, (own) => {
      const { from, to, score, called, onTime, meanM, best, turn, isAuto } = record(own)
      return {
        from: words(from), to: words(to), score: orNull(score, least0), called: least0(called), onTime: least0(onTime), meanM: orNull(meanM, least0),
        best: orNull(best, (one) => { const { station, errorM } = record(one); return { station: words(station), errorM: num(errorM) } }), turn: orNull(turn, (one) => { const { tookS, planS } = record(one); return { tookS: least0(tookS), planS: least0(planS) } }), ...(isAuto === true && { isAuto }),
      }
    }),
  }
}
const parseLeg = (value: unknown): LegRecord => { const { route, stops } = record(value); return { route: words(route), stops: list(stops, parseStop) } }
function parseDuty(value: unknown): DutySave {
  const { setup, startS, departS, legs, dwell, tape, pilot, shift, where } = record(value), at = record(where)
  return {
    setup: parseSetup(setup), startS: least0(startS), departS: least0(departS), legs: list(legs, parseLeg), ...(dwell === 'station' && { dwell }), tape: parseTape(tape), pilot: orNull(pilot, parsePilot), ...(shift !== undefined && { shift: parseShift(shift) }),
    where: { line: words(at.line), from: words(at.from), to: words(at.to), station: words(at.station), isAt: flag(at.isAt), lateS: num(at.lateS) },
  }
}
