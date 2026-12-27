// 用法：node --import tsx tools/city-gtfs-headways.ts <城市> <解开的 GTFS 目录> <服务日编号> <来源编号> <哪一版时刻表> [--write]
// 从公开班次文件数出每条线各段、各时段、各方向平均几秒一趟，和首末班车。原件不进仓库，只留算出来的间隔。不联网。
// 加 --write 才写进 data/<城市>/metro-traffic.json 的 lines，别的字段不动。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { cityUrl } from './city-network.ts'
import { PERIODS, trafficText, type Seconds, type TrafficFile, type TrafficLine, type Trains, type Zone } from './city-traffic.ts'

type Hours = readonly [number, number, number, number]
/** 每座城：早高峰起止、晚高峰起止；班次文件里的线号和我们的不同的。only 是文件里只有这几条线，别的线不动 */
const CITIES: Readonly<Record<string, { readonly hours: Hours; readonly feed: Readonly<Record<string, string>>; readonly only?: true }>> = {
  newyork: { hours: [6.5, 9.5, 15.5, 20], feed: { af: 'A' } },
  tokyo: { hours: [7, 9.5, 17, 20], feed: { asakusa: '1', mita: '2', shinjuku: '3', oedo: '4' }, only: true },
  berlin: { hours: [7, 9, 15, 18], feed: {} },
  santiago: { hours: [7, 9, 18, 20], feed: {} },
  sfbay: { hours: [6, 9, 16, 19], feed: {} },
  paris: { hours: [7, 10, 16, 20], feed: { l7i: 'L7', l13c: 'L13' } },
  busan: { hours: [7, 9, 18, 20], feed: {} },
  seoul: { hours: [7, 9, 18, 20], feed: {} },
}
/** 晚间算到几点 */
const NIGHT_TO = 24
/** 站离中线停车点最多这么远；相邻两段差不到这么多就并成一段，晚间车少、数不稳，放宽；末班到第二天首班不到这么久就算通宵开 */
const NEAR_M = 260, ALIKE = [0.12, 0.12, 0.12, 0.25] as const, ALL_DAY_S = 65 * 60, ROUND_S = 5
/** 一个时段只有一趟的，间隔说不出来，写上限；最稀写到这里 */
const MOST_S = 7200
export type Counts = readonly (readonly number[])[]
export const periodOf = (clockS: number, hours: Hours): number => { const hour = clockS / 3600; return hour >= NIGHT_TO ? -1 : hours.filter((from) => hour >= from).length - 1 }
/** 相邻两趟平均隔几秒。一趟都没有才写 0；只有一趟的写上限 */
export function gapOf(times: readonly number[]): number {
  if (times.length < 2) return times.length * MOST_S
  return Math.min(MOST_S, (Math.max(...times) - Math.min(...times)) / (times.length - 1))
}

/** 每个站间一行间隔（两个方向各四个时段），差不多的相邻站间并成一段：每次并最像的一对，直到都差得够多。开和不开的不并 */
export function mergeAlike(rows: Counts): { from: number; to: number; mean: number[] }[] {
  const zones = rows.map((row, i) => ({ from: i, to: i + 1, mean: [...row] }))
  const apart = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((x, i) => { const y = b[i] ?? 0, top = Math.max(x, y); return top === 0 ? 0 : (top - Math.min(x, y)) / top / (ALIKE[i % 4] ?? 1) }))
  for (;;) {
    let best = -1, least = 1
    zones.forEach((zone, i) => { const next = zones[i + 1], far = next ? apart(zone.mean, next.mean) : 2; if (far <= least) { least = far; best = i } })
    const a = zones[best], b = zones[best + 1]
    if (!a || !b) return zones
    const [la, lb] = [a.to - a.from, b.to - b.from]
    zones.splice(best, 2, { from: a.from, to: b.to, mean: a.mean.map((x, i) => (x * la + (b.mean[i] ?? 0) * lb) / (la + lb)) })
  }
}
/** 一趟车依次停的站各是我们交路上的第几站。站会经过两次的（环上那种），挑能接着往一头走的那个；两个方向都试，认得多的算 */
export function placesOf(calls: readonly (readonly number[])[]): (number | undefined)[] {
  const walk = (order: readonly (readonly number[])[]): (number | undefined)[] => { let before = Infinity; return order.map((all) => { const next = all.filter((i) => i < before).sort((a, b) => b - a)[0]; if (next !== undefined) before = next; return next }) }
  const back = walk(calls), onward = walk([...calls].reverse()).reverse(), known = (all: readonly unknown[]): number => all.filter((one) => one !== undefined).length
  return known(onward) >= known(back) ? onward : back
}
/** 一行 CSV，认双引号 */
export function cellsOf(line: string): string[] {
  if (!line.includes('"')) return line.split(',')
  return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain ?? '')
}
function* rowsOf(dir: string, name: string): Generator<Readonly<Record<string, string>>> {
  const [head = '', ...lines] = readFileSync(join(dir, `${name}.txt`), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/), keys = cellsOf(head)
  for (const line of lines) if (line) { const cells = cellsOf(line); yield Object.fromEntries(keys.map((key, i) => [key, cells[i] ?? ''])) }
}
const secondsOf = (clock: string): number => { const [h = 0, m = 0, s = 0] = clock.split(':').map(Number); return h * 3600 + m * 60 + s }
export const clockOf = (clockS: number): string => { const minutes = Math.floor(clockS / 60); return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` }

interface Network { readonly origin: { readonly lat: number; readonly lon: number; readonly metresPerDegree?: { readonly lat: number; readonly lon: number } }; readonly routes: readonly { readonly id: string; readonly line: string; readonly opposite: string; readonly stops: readonly { readonly station: string; readonly m: number }[] }[] }
interface Call { readonly stop: string; readonly atS: number }

function survey(city: string, dir: string, day: string, source: string, date: string, isWrite: boolean): void {
  const setup = CITIES[city]
  if (!setup) throw new Error(`还没写 ${city} 的时段和线号`)
  const { hours, feed: feeds, only } = setup, amS = (hours[1] - hours[0]) * 3600
  const network = JSON.parse(readFileSync(cityUrl(city, 'network.json'), 'utf8')) as Network, pack = JSON.parse(readFileSync(cityUrl(city, 'pack.json'), 'utf8')) as { origin: Network['origin'] }
  const metres = pack.origin.metresPerDegree ?? { lat: 110_900, lon: 111_320 * Math.cos(network.origin.lat * Math.PI / 180) }, routes = createShanghaiRoutes(network as never)
  const parent = new Map<string, string>(), place = new Map<string, { x: number; z: number }>()
  for (const { stop_id: id = '', parent_station: up, stop_lat: lat, stop_lon: lon } of rowsOf(dir, 'stops')) { parent.set(id, up || id); place.set(id, { x: (Number(lon) - network.origin.lon) * metres.lon, z: -(Number(lat) - network.origin.lat) * metres.lat }) }
  const feedOf = new Map<string, string>(), trips = new Map<string, Call[]>()
  for (const { trip_id: id = '', route_id: route = '', service_id: service } of rowsOf(dir, 'trips')) if (service === day) { feedOf.set(id, route); trips.set(id, []) }
  for (const { trip_id: id = '', stop_id: stop = '', departure_time: at = '' } of rowsOf(dir, 'stop_times')) trips.get(id)?.push({ stop: parent.get(stop) ?? stop, atS: secondsOf(at) })
  const byFeed = new Map<string, Call[][]>()
  for (const [id, calls] of trips) { const feed = feedOf.get(id) ?? ''; byFeed.set(feed, [...(byFeed.get(feed) ?? []), calls.sort((a, b) => a.atS - b.atS)]) }

  const lines: Record<string, TrafficLine> = {}, done = new Set<string>()
  for (const route of network.routes) {
    if (done.has(route.opposite) || done.has(route.id)) continue
    // 小交路的车经过哪几个站间，数全程那条交路时已经数在里面
    if (network.routes.some(({ line, stops }) => line === route.line && stops.length > route.stops.length)) continue
    done.add(route.id)
    if (only && !(route.line in feeds)) continue
    const feed = feeds[route.line] ?? route.line.toUpperCase(), own = byFeed.get(feed) ?? [], served = new Set(own.flatMap((calls) => calls.map(({ stop }) => stop))), pose = routes.route(route.id)
    const index = new Map<string, number[]>()
    route.stops.forEach(({ station, m }, i) => {
      const here = pose.poseAt(Math.min(m, pose.lengthM)), near = [...served].map((stop) => { const at = place.get(stop); return { stop, offM: at ? Math.hypot(at.x - here.x, at.z - here.z) : Infinity } }).sort((a, b) => a.offM - b.offM)[0]
      if (!near || near.offM > NEAR_M) console.log(`  ${route.id}：${station} 对不上（最近 ${Math.round(near?.offM ?? -1)} m）`)
      else index.set(near.stop, [...(index.get(near.stop) ?? []), i])
    })
    const last = route.stops.length - 1, times = [0, 1].map(() => route.stops.slice(1).map((): number[][] => [[], [], [], []])), ends: number[][] = [[], []], whole: number[] = [0, 0]
    /** 早高峰每个站间跑多久，拿来反算路上有几列车 */
    const runs = route.stops.slice(1).map((): [number, number][] => [])
    let busyS = 0
    for (const calls of own) {
      const places = placesOf(calls.map(({ stop }) => index.get(stop) ?? [])), on = calls.flatMap(({ atS }, k) => { const i = places[k]; return i === undefined ? [] : [{ i, atS }] }), [a, b] = [on[0], on.at(-1)]
      if (!a || !b || a.i === b.i) continue
      const way = a.i < b.i ? 0 : 1
      if (Math.abs(a.i - b.i) === last) whole[way] = (whole[way] ?? 0) + 1
      if (a.i === (way === 0 ? 0 : last)) ends[way]?.push(a.atS)
      on.forEach(({ i, atS }, k) => {
        const next = on[k + 1], period = periodOf(atS, hours)
        if (!next || period < 0) return
        const [low, high] = [Math.min(i, next.i), Math.max(i, next.i)]
        for (let gap = low; gap < high; gap++) { times[way]?.[gap]?.[period]?.push(atS); if (period === 0) runs[gap]?.push([way, (next.atS - atS) / (high - low)]) }
        if (period === 0) busyS += next.atS - atS
      })
    }
    const gaps = route.stops.slice(1).map((_, i) => [0, 1].flatMap((way) => PERIODS.map((_name, period) => gapOf(times[way]?.[i]?.[period] ?? [])))), merged = mergeAlike(gaps)
    const bare = (i: number): string => { const id = route.stops[i]?.station ?? ''; return id.slice(id.indexOf('/') + 1) }, rounded = (gapS: number | undefined): number => Math.round((gapS ?? 0) / ROUND_S) * ROUND_S
    /** 有车但很稀的站间，逐个列出来好写说明 */
    const sparse = route.stops.slice(1).flatMap((_, i) => [0, 1].flatMap((way) => PERIODS.flatMap((name, period) => { const own = times[way]?.[i]?.[period] ?? []; return own.length > 0 && (own.length === 1 || gapOf(own) > 3600) ? [`${bare(way === 0 ? i : i + 1)} 往 ${bare(way === 0 ? i + 1 : i)} ${name}：${own.length} 趟 ${own.map(clockOf).join(' ')}`] : [] })))
    const trains = ends.map((all, way): Trains => {
      all.sort((a, b) => a - b)
      const [first, final] = [all[0], all.at(-1)], from = bare(way === 0 ? 0 : last), to = bare(way === 0 ? last : 0)
      if (first === undefined || final === undefined) return { from, to, first: null, last: null }
      return first + 86_400 - final <= ALL_DAY_S ? { from, to, allDay: true } : { from, to, first: clockOf(first), last: clockOf(final) }
    })
    const zones = merged.map(({ from, to, mean }) => {
      const cells = PERIODS.map((name, period): [string, Seconds] => { const a = rounded(mean[period]), b = rounded(mean[period + 4]); return [name, a === b ? a : [a, b]] })
      return { between: [bare(from), bare(to)], ...Object.fromEntries(cells) } as unknown as Zone // 四个时段都在上面列全了
    })
    lines[route.line] = { hours, level: 'derived', kind: 'average', source, date, trains, zones }
    // 由并好的间隔反算早高峰路上平均几列，和班次文件逐趟数的比。差两成以上说明并得太粗
    const mean = (own: readonly number[]): number => (own.length === 0 ? 0 : own.reduce((sum, one) => sum + one, 0) / own.length)
    const back = merged.reduce((sum, zone) => sum + runs.slice(zone.from, zone.to).reduce((all, own) => all + [0, 1].reduce((both, way) => { const gapS = zone.mean[way * 4] ?? 0; return both + (gapS > 0 ? mean(own.flatMap(([w, s]) => (w === way ? [s] : []))) / gapS : 0) }, 0), 0), 0), real = busyS / amS
    console.log(`${route.line}（${feed}）：${own.length} 趟，跑全程 ${whole.join('、')}；早高峰路上平均 ${real.toFixed(1)} 列，由间隔反算 ${back.toFixed(1)} 列${Math.abs(back - real) > 0.2 * real ? '，差两成以上' : ''}；${trains.map((one) => `${one.from} 发 ${'allDay' in one ? '通宵' : `${one.first ?? '无'}–${one.last ?? '无'}`}`).join('，')}`)
    for (const text of sparse) console.log(`    稀：${text}`)
    for (const zone of zones) console.log(`    ${zone.between.join(' → ')}：${PERIODS.map((name) => `${name} ${JSON.stringify(zone[name])}`).join('，')}`)
  }
  if (!isWrite) return
  const url = cityUrl(city, 'metro-traffic.json'), file = JSON.parse(readFileSync(url, 'utf8')) as TrafficFile, order = network.routes.map(({ line }) => line)
  writeFileSync(url, trafficText({ ...file, lines: Object.fromEntries([...new Set(order)].flatMap((line) => { const own = lines[line] ?? file.lines[line], kept = file.lines[line]; return own ? [[line, { ...own, ...(kept?.merged && { merged: kept.merged }), ...(kept?.note && { note: kept.note }) }]] : [] })) }))
}

if (process.argv[1]?.endsWith('city-gtfs-headways.ts')) {
  const [city, dir, day, source, date] = process.argv.slice(2)
  if (!city || !dir || !day || !source || !date) throw new Error('要给城市、班次文件目录、服务日编号、来源编号和时刻表版本')
  survey(city, dir, day, source, date, process.argv.includes('--write'))
}
