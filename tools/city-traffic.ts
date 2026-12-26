// 各城的班次间隔 data/<城市>/metro-traffic.json：核对和排版。格式见 docs/07 第 6 节。不联网。
import type { CityNetwork } from '../src/line/city-pack.ts'

/** 秒。null 是没查到，读的程序换成示意；0 是查到了，这个时段这个方向一趟都没有 */
export type Cell = number | null
export type Seconds = Cell | readonly [Cell, Cell]
export const PERIODS = ['am', 'flat', 'pm', 'other'] as const
export type Zone = { readonly between: readonly [string, string] } & { readonly [name in (typeof PERIODS)[number]]: Seconds }
export type Trains = { readonly from: string; readonly to: string } & ({ readonly allDay: true } | { readonly first: string | null; readonly last: string | null })
/** 平均多久一趟；最密的一阵多久一趟，照它排车会偏多；高峰两格是最密的一阵，平峰和晚间是平均 */
export const KINDS = ['average', 'least', 'mixed'] as const
export type Kind = (typeof KINDS)[number]
export interface Plan { readonly hours: readonly number[]; readonly zones: readonly Zone[] }
export interface TrafficLine extends Plan { readonly level: 'public' | 'derived' | 'secondary'; readonly kind: Kind; readonly merged?: readonly string[]; readonly source: string; readonly date: string; readonly note?: string; readonly trains?: readonly Trains[]; readonly services?: Readonly<Record<string, Plan & { readonly kind?: Kind; readonly note?: string }>> }
export interface TrafficFile { readonly schema: 'itrain.city-traffic/1'; readonly version: string; readonly note: string; readonly sources: Readonly<Record<string, unknown>>; readonly unknown: Readonly<Record<string, string>>; readonly lines: Readonly<Record<string, TrafficLine>> }

/** 间隔最短、最长；过了多久不收二手说法；一小时以上一趟的要在 note 里写明 */
const LEAST_S = 60, MOST_S = 7200, SPARSE_S = 900, RARE_S = 3600
const bare = (station: string): string => station.slice(station.indexOf('/') + 1)
const minutesOf = (clock: string): number => { const [, h, m] = /^([0-2]\d):([0-5]\d)$/.exec(clock) ?? []; return h === undefined || m === undefined ? NaN : Number(h) * 60 + Number(m) }

/** merged 里的线：车已经数进这条线的格子。要真有这条线，两条线真的走同一股轨道 */
function mergedProblems(id: string, other: string, { lines, routes }: Pick<CityNetwork, 'lines' | 'routes'>): string[] {
  if (other === id || !lines.some((line) => line.id === other)) return [`merged 里的 ${other} 不是别的线`]
  const tracksOf = (line: string): Set<number> => new Set(routes.filter((route) => route.line === line).flatMap(({ tracks }) => tracks)), theirs = tracksOf(other)
  return [...tracksOf(id)].some((track) => theirs.has(track)) ? [] : [`merged 里的 ${other} 和这条线没有共用轨道`]
}
/** 说清是平均还是最密的一阵。不是平均的要在 note 里写原文怎么说 */
function kindProblems({ zones }: Plan, kind: Kind | undefined, note: string | undefined): string[] {
  if (kind === undefined || !KINDS.includes(kind)) return [`kind 要写 ${KINDS.join('、')} 中的一个`]
  if (kind !== 'average' && !note) return [`kind 是 ${kind}，要在 note 里写明原文怎么说`]
  const has = (...names: readonly (typeof PERIODS)[number][]): boolean => zones.some((zone) => names.some((name) => [zone[name]].flat().some((cell) => typeof cell === 'number' && cell > 0)))
  return kind === 'mixed' && !(has('am', 'pm') && has('flat', 'other')) ? ['kind 是 mixed，高峰和高峰以外都要有数；只有一种的写 average 或 least'] : []
}
function planProblems({ hours, zones, note }: Plan & { readonly note?: string }, level: string): string[] {
  const bad: string[] = []
  if (hours.length !== 4 || hours.some((hour, i) => !(hour > (hours[i - 1] ?? 0)) || hour > 24)) bad.push('hours 要四个数，由小到大')
  const cells = zones.flatMap((zone) => PERIODS.map((name) => ({ name: `${zone.between.join('–')} 的 ${name}`, pair: zone[name] })))
  if (cells.every(({ pair }) => (Array.isArray(pair) ? pair : [pair]).every((cell) => cell === null))) bad.push('一格都没查到，应该写进 unknown')
  for (const { name, pair } of cells) {
    const both: readonly unknown[] = Array.isArray(pair) ? pair : [pair]
    if (both.length > 2 || pair === undefined) bad.push(`${name} 要一个或两个数`)
    for (const cell of both) {
      if (cell === null || cell === 0) continue
      if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < LEAST_S || cell > MOST_S) bad.push(`${name} 是 ${String(cell)}，要在 ${LEAST_S} 到 ${MOST_S} 秒`)
      else if (cell > SPARSE_S && level === 'secondary') bad.push(`${name} 是 ${cell}，超过 ${SPARSE_S} 秒不能只凭二手资料`)
      else if (cell > RARE_S && !note) bad.push(`${name} 是 ${cell}，一小时以上一趟，要在 note 里写明`)
    }
  }
  return bad
}

/** 从头到尾接得上才算盖满。支线、小交路各用到的几段都要两头在自己的站里 */
function coverProblems({ id, loop, stops }: CityNetwork['routes'][number], { zones }: Plan, line: readonly CityNetwork['routes'][number][]): string[] {
  if (loop) return zones.length === 1 && zones[0]?.between.join() === 'inner,outer' ? [] : [`${id} 是环线，只写一段 inner、outer`]
  const places = new Map<string, number[]>(), at = places
  stops.forEach(({ station }, i) => at.set(bare(station), [...(at.get(bare(station)) ?? []), i]))
  /** 有的站停两次（大江户线的都厅前），光看站名分不清是哪一次：从头接着往下走，取下一次停的 */
  const walk = (all: readonly (readonly [string, string])[], at: ReadonlyMap<string, readonly number[]> = places): [number, number][] | null => { let end = 0; const out: [number, number][] = []; for (const [a, b] of all) { const to = at.get(b)?.find((k) => k > end); if (!at.get(a)?.includes(end) || to === undefined) return null; out.push([end, to]); end = to } return out }
  const pairs = zones.map(({ between }) => between), isTwice = [...at.values()].some(({ length }) => length > 1)
  /** 全程在一座站停两次、这条小交路只停一次的（曼谷蓝线），光看站名也分不清是哪一段：先在全程上走一遍，再截出这条走的 */
  const clip = (): (readonly [number, number])[] | null => {
    const full = line.find((route) => new Set(route.stops.map(({ station }) => station)).size < route.stops.length)?.stops.map(({ station }) => bare(station))
    if (isTwice || !full) return null
    const mine = stops.map(({ station }) => bare(station)), startOf = (all: readonly string[]) => all.findIndex((_, i) => mine.every((name, k) => all[i + k] === name))
    const reversed = [...full].reverse(), all = startOf(full) >= 0 ? full : reversed, from = startOf(all), to = from + mine.length - 1
    if (from < 0) return []
    const seen = new Map<string, number[]>(); all.forEach((name, i) => seen.set(name, [...(seen.get(name) ?? []), i]))
    return (walk(pairs, seen) ?? walk(pairs.map(([a, b]) => [b, a] as const).reverse(), seen) ?? []).filter(([a, b]) => b > from && a < to).map(([a, b]) => [a - from, b - from] as const)
  }
  const own = clip() ?? (isTwice ? walk(pairs) ?? walk(pairs.map(([a, b]) => [b, a] as const).reverse()) ?? [] : pairs.flatMap(([a, b]) => { const from = at.get(a)?.[0], to = at.get(b)?.[0]; return from === undefined || to === undefined ? [] : [[Math.min(from, to), Math.max(from, to)] as const] }).sort((x, y) => x[0] - y[0]))
  let end = 0
  for (const [from, to] of own) { if (from !== end) return [`${id} 在第 ${end} 站和第 ${from} 站之间接不上`]; end = to }
  return end === stops.length - 1 ? [] : [`${id} 只盖到第 ${end} 站`]
}

export function trafficProblems(file: TrafficFile, network: Pick<CityNetwork, 'lines' | 'routes' | 'stations'>): string[] {
  const bad: string[] = [], known = new Set(network.stations.map(({ id }) => id))
  if (file.schema !== 'itrain.city-traffic/1') bad.push('格式名不对')
  /** 有的线全归别的线开（北京八通线、大兴线），自己没有交路，写不写都行 */
  const run = new Set(network.routes.map(({ line }) => line))
  for (const { id } of network.lines) if ((run.has(id) || id in file.lines && id in file.unknown) && (id in file.lines) === (id in file.unknown)) bad.push(`${id} 要么写进 lines，要么写进 unknown，不能都写或都不写`)
  for (const id of [...Object.keys(file.lines), ...Object.keys(file.unknown)]) if (!network.lines.some((line) => line.id === id)) bad.push(`没有 ${id} 这条线`)
  for (const [id, why] of Object.entries(file.unknown)) if (!why) bad.push(`${id} 没写查过什么、为什么没有`)
  for (const [id, line] of Object.entries(file.lines)) {
    /** 交路会开到别的线的站上，也算自己的站 */
    const own: string[] = [], served = new Set(network.routes.filter((route) => route.line === id).flatMap(({ stops }) => stops.map(({ station }) => bare(station)))), isKnown = (station: string): boolean => served.has(station) || known.has(`${id}/${station}`), loop = network.routes.some((route) => route.line === id && route.loop)
    if (!['public', 'derived', 'secondary'].includes(line.level)) own.push(`等级 ${line.level} 不对`)
    if (!(line.source in file.sources)) own.push(`没有来源 ${line.source}`)
    for (const other of line.merged ?? []) own.push(...mergedProblems(id, other, network))
    if (!line.date) own.push('没写是哪一版时刻表')
    for (const [name, plan] of [['', line], ...Object.entries(line.services ?? {})] as const) {
      own.push(...[...planProblems(plan, line.level), ...kindProblems(plan, plan.kind ?? line.kind, plan.note ?? line.note)].map((text) => `${name}${text}`))
      if (!loop) for (const { between } of plan.zones) for (const station of between) if (!isKnown(station)) own.push(`${name}没有 ${station} 这座站`)
    }
    for (const route of network.routes) if (route.line === id) own.push(...coverProblems(route, line, network.routes.filter((other) => other.line === id)))
    for (const one of line.trains ?? []) {
      const name = `${one.from} 往 ${one.to}`
      for (const station of [one.from, one.to]) if (!isKnown(station) && !(loop && (station === 'inner' || station === 'outer'))) own.push(`首末班车：没有 ${station} 这座站`)
      if ('allDay' in one) { if ('first' in one || 'last' in one) own.push(`${name} 通宵开，不写首末班车`); continue }
      const times = [one.first, one.last].flatMap((clock) => (clock === null ? [] : [minutesOf(clock)]))
      if (times.some(Number.isNaN)) own.push(`${name} 的钟点要写成 05:30、24:30 这样`)
      if (times.length === 2 && !((times[1] ?? 0) > (times[0] ?? 0))) own.push(`${name} 的末班车不比首班车晚`)
    }
    bad.push(...own.map((text) => `${id}：${text}`))
  }
  return bad
}

/** 一条线一行，改了哪条看得出来 */
export function trafficText({ lines, unknown, ...head }: TrafficFile): string {
  const rows = (own: Readonly<Record<string, unknown>>): string => { const all = Object.entries(own); return all.length === 0 ? '{}' : `{\n${all.map(([id, one]) => `    ${JSON.stringify(id)}: ${JSON.stringify(one)}`).join(',\n')}\n  }` }
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "unknown": ${rows(unknown)},\n  "lines": ${rows(lines)}\n}\n`
}
