// 把 pack.json 里公开写明的限速（caps）落到一条交路的里程上，再和弯道推定取低的那个。不联网、不写盘。
import type { CityCap, CityPack } from '../src/line/city-pack.ts'
import { INFERRED_CAP, MAP_CAP, type LimitRow } from '../src/line/metro-limits.ts'
import type { RouteGeometry } from '../src/line/shanghai-route.ts'
import { METHOD, radiiOf } from './metro-limits.ts'

export interface CapSpan { readonly fromM: number; readonly toM: number; readonly kmh: number; readonly source: string }
const toCm = (m: number): number => Math.round(m * 100) / 100
interface Range { readonly fromM: number; readonly toM: number }

/** 半径不到最急那处这么多倍的算同一个弯；另一个弯的最急处不到这么多倍，就分不清说的是哪个，一起套 */
const SAME_BEND = 1.5, ALIKE = 1.2

/** 两站之间最急的弯从哪里到哪里。有几个差不多急的都要 */
export function sharpestBends(radii: readonly number[], { fromM, toM }: Range, stepM: number): Range[] {
  const from = Math.ceil(fromM / stepM), to = Math.min(radii.length, Math.floor(toM / stepM)), least = Math.min(...radii.slice(from, to)), bends: (Range & { readonly sharpestM: number })[] = []
  for (let i = from; i < to; i++) {
    const start = i, own: number[] = []
    for (; i < to && (radii[i] ?? Infinity) <= least * SAME_BEND; i++) own.push(radii[i] ?? Infinity)
    if (own.length > 0) bends.push({ fromM: start * stepM, toM: i * stepM, sharpestM: Math.min(...own) })
  }
  return bends.filter(({ sharpestM }) => sharpestM <= least * ALIKE).map(({ fromM: start, toM: end }) => ({ fromM: start, toM: end }))
}

/** 地图轨道上写的限速 km/h。只认光写一个数的；none、signals、带单位的说的不是一个能直接用的数。分方向写的先看那个方向 */
export function mapSpeedOf(tags: Readonly<Record<string, string>>, direction?: 'forward' | 'backward'): number | null {
  const said = (direction && tags[`maxspeed:${direction}`]) ?? tags['maxspeed'] ?? ''
  return /^[1-9]\d*$/.test(said) ? Number(said) : null
}
/** 重取地图包时，拿写进 caps 的数和地图现在的标签对 */
export function speedDrift(line: string, caps: readonly CityCap[], tagsOf: (way: number) => Readonly<Record<string, string>> | undefined): string[] {
  return caps.flatMap(({ ways = [], value, oneWay }) => ways.flatMap((way) => {
    const tags = tagsOf(way)
    if (!tags) return [`${line} 的限速写了轨道 ${way}，地图上没有了`]
    const said = [mapSpeedOf(tags, 'forward'), mapSpeedOf(tags, 'backward')], isSame = oneWay ? said.includes(value) : said.every((kmh) => kmh === value)
    return isSame ? [] : [`${line} 的限速写了轨道 ${way} 是 ${value}，地图现在写 ${said.map((kmh) => kmh ?? '没有').join('、')}`]
  }))
}
/** 每段轨道在这条交路上从哪里到哪里。同一段走两次就有两处 */
export function wayRanges(tracks: readonly { readonly way: number; readonly points: readonly number[] }[], lengthM: number): Map<number, Range[]> {
  const longs = tracks.map(({ points }) => { let sum = 0; for (let i = 2; i < points.length; i += 2) sum += Math.hypot(points[i] ?? 0, points[i + 1] ?? 0) / 100; return sum })
  const scale = lengthM / longs.reduce((sum, own) => sum + own, 0), at = new Map<number, Range[]>() // 逐段取整会差几厘米，按全长摊平
  let fromM = 0
  tracks.forEach(({ way }, i) => { const toM = fromM + (longs[i] ?? 0) * scale; at.set(way, [...(at.get(way) ?? []), { fromM: toCm(fromM), toM: toCm(toM) }]); fromM = toM })
  return at
}

/** nameOf 给的是站表上的写法。一条交路上每条公开限速管哪几段。站到站按车头停的位置算；写到首末站的，一直管到轨道尽头 */
export function capSpans(route: RouteGeometry, lines: CityPack['lines'], trainLengthM: number, nameOf: (station: string) => string, waysAt: ReadonlyMap<number, readonly Range[]> = new Map()): CapSpan[] {
  const { stops } = route.info, { lengthM } = route
  return Object.entries(lines).flatMap(([line, { caps = [], stationOrder }]) => {
    const order = stationOrder.value ?? []
    const own = stops.flatMap((stop) => (stop.station.startsWith(`${line}/`) ? [{ ...stop, name: nameOf(stop.station) }] : []))
    const rangeOf = ({ between: [a, b] }: CityCap): Range | null => {
      const [low, high] = [order.indexOf(a), order.indexOf(b)].sort((x, y) => x - y), inside = new Set(order.slice(low, (high ?? 0) + 1)), at = own.filter(({ name }) => inside.has(name)).map(({ m }) => m)
      if (at.length < 2) return null
      const first = Math.min(...at), last = Math.max(...at)
      return { fromM: first === stops[0]?.m ? 0 : first, toM: last === stops.at(-1)?.m ? lengthM : last }
    }
    /** 这趟车是不是开往 toward 那一头：看它在站表上是顺着走还是倒着走 */
    const isToward = ({ between: [a, b], toward }: CityCap): boolean => toward === undefined || (order.indexOf(own[0]?.name ?? '') < order.indexOf(own.at(-1)?.name ?? '')) === (order.indexOf(toward) > order.indexOf(toward === a ? b : a))
    const goesFrom = ([a, b]: CityCap['between']): boolean => { const [first = 0, second = 0] = own.filter(({ name }) => name === a || name === b).map(({ name }) => order.indexOf(name)), wanted = order.indexOf(b) - order.indexOf(a); return (second - first) * wanted > 0 }
    return caps.flatMap((cap) => {
      if (cap.kind === 'track') return cap.value === null || (cap.oneWay && !goesFrom(cap.between)) ? [] : (cap.ways ?? []).flatMap((way) => waysAt.get(way) ?? []).map((range) => ({ ...range, kmh: Number(cap.value), source: MAP_CAP }))
      const range = rangeOf(cap), kmh = cap.value
      if (range === null || kmh === null || !isToward(cap)) return []
      if (cap.atM !== undefined) return cap.atM.map(([fromM, toM]) => ({ fromM, toM: Math.min(toM, lengthM), kmh, source: MAP_CAP }))
      const inside = ({ fromM, toM }: Range): Range[] => { const a = Math.max(fromM, range.fromM), b = Math.min(toM, range.toM); return b > a ? [{ fromM: a, toM: b }] : [] }
      const ranges = cap.kind === 'curve' ? sharpestBends(radiiOf(route), range, METHOD.stepM)
        : cap.kind === 'approach' ? own.flatMap(({ m }) => inside({ fromM: m - trainLengthM, toM: m }))
          : cap.only === undefined ? [range] : route.structures.filter(({ structure }) => structure === 'underground').flatMap(inside)
      return ranges.map((own) => ({ ...own, kmh, source: cap.level === 'public' ? cap.source : INFERRED_CAP }))
    })
  })
}

/** 每一小段取推定和公开里低的；一样低时算公开的。盖不到的地方和原来一个字不差 */
export function capRows(rows: readonly LimitRow[], spans: readonly CapSpan[]): LimitRow[] {
  if (spans.length === 0) return [...rows]
  const lengthM = rows.at(-1)?.[0] ?? 0, cuts = [...new Set([...rows.map(([toM]) => toM), ...spans.flatMap(({ fromM, toM }) => [toCm(fromM), toCm(toM)])])].filter((m) => m > 0 && m <= lengthM).sort((a, b) => a - b)
  const cells = cuts.map((toM, i): LimitRow => {
    const middle = ((cuts[i - 1] ?? 0) + toM) / 2, [, kmh, radiusM] = rows.find(([end]) => middle < end) ?? [0, 0, null]
    const least = spans.filter((span) => span.fromM <= middle && middle < span.toM).reduce<CapSpan | null>((now, span) => (now === null || span.kmh < now.kmh ? span : now), null)
    return least !== null && least.kmh <= kmh ? [toM, least.kmh, null, least.source] : [toM, kmh, radiusM]
  })
  return cells.filter(([, kmh, radiusM, source], i) => { const next = cells[i + 1]; return next === undefined || next[1] !== kmh || next[2] !== radiusM || next[3] !== source })
}
