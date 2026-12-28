import '../styles/duty.css'
import '../styles/handbook.css'
import { inferredOf, limitsOf } from '../line/metro-limits.ts'
import { isOnTime } from '../core/metro-duty.ts'
import { lineCabOf, trainOf, trainsOf } from '../line/metro-cabs.ts'
import { rulesOf } from '../line/metro-fleet.ts'
import { lineRides } from '../line/metro-rides.ts'
import { createShanghaiRoutes } from '../line/shanghai-route.ts'
import { dataCredit, loadNetwork } from '../line/city-network-load.ts'
import type { MetroNetwork, MetroRoute } from '../line/shanghai-schema.ts'
import { openHandbook, type BookLine, type BookTrain, type BookTrip, type HandbookData, type Passport } from '../ui/handbook.ts'
import { handbookText as words } from '../ui/text.handbook.zh.ts'
import { roamingOf } from './atlas-lines.ts'
import { cityId, cityName, partialOf } from '../line/city-facts.ts'
import { EMPTY_BEST, settleShared, sharedSections, type Journal, type TripRecord } from './journal.ts'
import type { JournalStore } from './journal-store.ts'
import type { MetroOpening } from './metro-entry.ts'
import { placesIn, sectionsIn, wayThrough, type Section } from './handbook-sections.ts'
import { createPadMenu } from './pad-menu.ts'
import { cityBooks, progressOf, stampNow } from './passport.ts'
import { ageOf } from './tape-key.ts'

// 司机手册：把本机记的数和线网对起来，交给 ui/handbook.ts 画。点开才载入。

export interface HandbookOptions {
  readonly journal: JournalStore
  readonly tab: 'map' | 'trips'
  readonly onDrive: (opening: MetroOpening) => void
  readonly onReplay: (id: string) => void
  readonly onExit: () => void
  readonly onError: (error: unknown) => void
}

export function openHandbookPage(root: HTMLElement, { journal, tab, onDrive, onReplay, onExit, onError }: HandbookOptions): () => void {
  let isClosed = false, net: { readonly network: MetroNetwork; readonly routes: readonly MetroRoute[]; readonly sections: readonly Section[] } | null = null, frameId = 0
  const page = openHandbook(root, tab, {
    onSection(line, from, to) { const way = net && wayThrough(net.routes, from, to, line); if (way) onDrive(way) },
    onReplay,
    onAgain(id) { const trip = journal.load().recent.find((own) => own.id === id); if (trip) { const { route, service, from, to } = trip.setup; onDrive({ kind: 'trip', route, service, from, to }) } },
    onExport: () => download('itrain-handbook.json', JSON.stringify({ schema: 'itrain.handbook/1', ...journal.load(), stamps: Object.fromEntries(cityBooks(journal).flatMap(({ id, stamps }) => (stamps ? [[id, stamps]] : []))) }, null, 1)),
    onDrop() { const isGone = journal.clear(); if (isGone) redraw(); return isGone },
    onExit,
  })
  const nameOf = (id: string): string => net?.network.stations.find((station) => station.id === id)?.name.zh ?? id
  const redraw = (): void => { if (net) stampNow(journal, net.network); if (net) page.show(describe(journal, net.network, net.routes, net.sections, nameOf), nameOf) }
  function load(): void {
    loadNetwork().then((network) => {
      if (isClosed) return
      const { routes } = roamingOf(network)
      net = { network, routes, sections: sectionsIn(routes, createShanghaiRoutes(network)) }
      try { redraw() } catch (error) { onError(error) }
    }, (error: unknown) => { if (isClosed) return; console.error(error); page.problem(load) })
  }
  load()
  const pad = createPadMenu(root, () => { const node = root.querySelector<HTMLElement>('.book'); return node && { node, first: '.book-tab' } })
  const step = (nowMs: number): void => { pad.poll(nowMs); frameId = window.requestAnimationFrame(step) }
  frameId = window.requestAnimationFrame(step)
  return () => { isClosed = true; window.cancelAnimationFrame(frameId); page.close() }
}

function describe(store: JournalStore, network: MetroNetwork, routes: readonly MetroRoute[], sections: readonly Section[], nameOf: (id: string) => string): HandbookData {
  const own = settleShared(store.load(), sharedSections(routes)), { km, autoKm, trips, stations, recent } = own, lines = network.lines.map((line) => describeLine(line, own, sections, nameOf))
  return {
    passport: describePassport(store, network, lines),
    sum: words.sum(km, placesIn(network, Object.keys(stations)), placesIn(network, sections.flatMap(({ a, b }) => [a, b])), trips), auto: autoKm > 0 ? words.auto(autoKm) : null,
    lines, trips: [...recent].reverse().map((trip) => describeTrip(trip, store, network, lines, nameOf)), trains: describeTrains(own, routes, network), credit: dataCredit().attribution,
  }
}
function describePassport(store: JournalStore, network: MetroNetwork, lines: readonly BookLine[]): Passport {
  const books = cityBooks(store), { stamps: own } = words, here = store.loadStamps(cityId())
  const pages = progressOf(store.load(), network).flatMap(({ line: id, left, stations }) => {
    const line = lines.find((one) => one.id === id), stamp = here?.lines[id]
    if (!line) return []
    return [{ line, kind: stamp?.kind ?? null, notes: [...(stamp ? [own.on(stamp.on, stamp.stations)] : [own.left(left)]), ...(stamp && stamp.stations !== stations ? [own.grown(stations)] : []), ...(partialOf([id]) ? [partialOf([id]) ?? ''] : [])] }]
  })
  return {
    city: cityName(), pages,
    others: books.filter(({ id }) => id !== cityId()).map(({ name, stamps }) => ({ name, of: stamps?.of ?? null, stamps: Object.entries(stamps?.lines ?? {}).map(([id, stamp]) => ({ id, ...stamp })) })),
    total: books.reduce((sum, { stamps }) => sum + Object.keys(stamps?.lines ?? {}).length, 0),
  }
}
function describeLine({ id, name, colour }: MetroNetwork['lines'][number], { lit, watched, lines }: Journal, sections: readonly Section[], nameOf: (id: string) => string): BookLine {
  const { stop, gap, trip } = lines[id] ?? EMPTY_BEST
  return {
    id, name: name.zh, colour: lineRides().find((ride) => ride.id === id)?.colour ?? colour.value, // 和首页同一套颜色
    sections: sections.filter(({ line }) => line === id).map((section) => {
      const { id: key, unsureId } = section, of = (counts: Journal['lit']): number => (counts[key] ?? 0) + (unsureId === null ? 0 : counts[unsureId] ?? 0), times = of(lit)
      return { ...section, times, isUnsure: unsureId !== null && Boolean(lit[unsureId]), state: times > 0 ? 'lit' : of(watched) > 0 ? 'watched' : 'dark' }
    }),
    stop: stop && words.best.stopAt(stop.errorM, nameOf(stop.station)), gap: gap && words.best.gapAt(gap.gapS, nameOf(gap.station)), trip: trip && words.best.tripOf(nameOf(trip.from), nameOf(trip.to), trip.onTime, trip.called),
  }
}
function describeTrip({ id, at, line, setup, km, seconds, autoS, isTimed, stops, points }: TripRecord, store: JournalStore, { hash }: MetroNetwork, lines: readonly BookLine[], nameOf: (id: string) => string): BookTrip {
  const gaps = stops.slice(1).flatMap(({ plan, fact }) => (plan?.arriveS != null && fact.arriveS !== null ? [fact.arriveS - plan.arriveS] : [])), tape = store.loadTape(id)
  const isFresh = tape !== null && ageOf(tape.key, hash, setup, rulesOf(trainOf(setup.route, setup.train).fleet)) !== null
  return {
    id, when: new Date(at).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' }), line: lines.find((own) => own.id === line), from: nameOf(setup.from), to: nameOf(setup.to),
    facts: words.trips.facts(km, seconds, stops.slice(1).filter(({ fact }) => fact.arriveS !== null).length), timed: isTimed ? words.trips.timed(gaps.filter(isOnTime).length, stops.length - 1) : null, isAuto: autoS > 0,
    noReplay: tape === null ? words.trips.noTape : isFresh ? null : words.trips.stale,
    samples: points.map(([m, speedKmh, limitKmh, handle, atS]) => ({ m, speedKmh, limitKmh, handle, atS })), stops: stops.map(({ station, m, errorM }) => ({ m, station, name: nameOf(station), errorM })),
    isLimitInferred: inferredOf(limitsOf(setup.route)), duty: isTimed ? stops.map((stop) => ({ ...stop, name: nameOf(stop.station) })) : null,
  }
}
/** 同一种车几条线都有的只列一次 */
function describeTrains({ fleets }: Journal, routes: readonly MetroRoute[], { lines }: MetroNetwork): BookTrain[] {
  const found = new Map<string, BookTrain & { readonly lines: string[] }>()
  for (const { id, line } of routes) for (const { fleet } of trainsOf(id)) {
    const name = lines.find((own) => own.id === line)?.name.zh ?? line, own = found.get(fleet.id)
    if (own) { if (!own.lines.includes(name)) own.lines.push(name) } else found.set(fleet.id, { name: fleet.name, lines: [name], cars: fleet.cars, way: words.trains.way[lineCabOf(line).way.value], times: fleets[fleet.id] ?? 0 })
  }
  return [...found.values()]
}

function download(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' })), link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000) // 等浏览器开始存
}
