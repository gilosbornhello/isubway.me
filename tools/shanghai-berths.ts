// 到站停在哪一股：登记在 data/shanghai/berths.json，构建时把交路的中线换到那一股。线路关系只给一条中线，说不出站前折返和待避。
// 原图事实不改，换出来的轨道接在后面。对不上就抛错，不补线、不猜股道。
import { readFileSync } from 'node:fs'
import { packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import type { Berth, MetroRoute, RouteStop, StationTrack, ThroughPath, Track } from '../src/line/shanghai-schema.ts'
import type { Sources } from '../src/line/schema.ts'
import type { SourceFile } from './shanghai-source.ts'

/** 从 from 走到 to；下标倒着就是逆着地图折线的方向走 */
export interface BerthLeg { way: number; from: number; to: number }
export interface BerthRecord {
  id: string
  relation: number
  /** 站的中文名，核对用 */
  station: string
  /** 同一段股道上接着还停哪几站，站名同上。中间没有渡线、只能整段换的才写 */
  also?: readonly string[]
  /** normal 是站站停的车，fast 是大站车和直达车。不写就是所有的车 */
  only?: 'normal' | 'fast'
  /** 在哪个节点离开原来的中线，null 是从起点就不走原来的；在哪个节点回到原来的中线，null 是走到头 */
  after: number | null; before: number | null
  path: BerthLeg[]
  /** 侧向过岔的限速，推定。ways 是哪几段 */
  turnout: { kmh: number; ways: number[]; source: string; note: string }
  source: string; evidence: string[]; note: string; undoWhen: string
}
export interface BerthFile { schema: 'itrain.shanghai-berths/1'; note: string; sources: Sources; records: BerthRecord[] }
export interface Berths { file: BerthFile; evidence: SourceFile }

const BERTHS_URL = new URL('../data/shanghai/berths.json', import.meta.url)
export const BERTH_EVIDENCE_URL = new URL('../data/shanghai/source/corrections/berths.json', import.meta.url)
export const OSM_BERTHS = 'osm-berths'
export const readBerthFile = (): BerthFile => JSON.parse(readFileSync(BERTHS_URL, 'utf8')) as BerthFile
export const readBerths = (): Berths => ({ file: readBerthFile(), evidence: JSON.parse(readFileSync(BERTH_EVIDENCE_URL, 'utf8')) as SourceFile })

/** 停车点换了股道，离原来那一点超过这么多，多半是接错了轨道 */
const MOST_ASIDE_M = 25
const cm = (value: number): number => Math.round(value * 100) / 100
const apart = (a: Readonly<Pair>, b: Readonly<Pair>): number => Math.hypot(a[0] - b[0], a[1] - b[1]) / 100
function must<T>(value: T | null | undefined, message: string): T { if (value === null || value === undefined) throw new Error(message); return value }

/** 一段轨道上从第 from 点到第 to 点。换上去的一段带着登记，原来的没有 */
interface Piece { way: number; from: number; to: number; points: Pair[]; berth: BerthRecord | null; track: number | null }
export interface BerthContext {
  tracks: Track[]
  toCm(at: Pair): Pair
  structureOf(tags: Record<string, string>): Pick<Track, 'structure' | 'level' | 'note'>
  nameOf(station: string): string
}

/** 登记归哪条交路：上海按线路关系认，外城的小交路和全程共用一个关系，由调用的一方按交路认 */
const byRelation = (record: BerthRecord, route: MetroRoute): boolean => record.relation === route.relation

export function createBerths({ file: { records }, evidence }: { file: Pick<BerthFile, 'records'>; evidence: Pick<SourceFile, 'elements'> }, { tracks, toCm, structureOf, nameOf }: BerthContext, isFor = byRelation) {
  const known = new Map(evidence.elements.map((element) => [element.id, element])), made = new Map<string, number>()
  const lineOf = (way: number): Pair[] => unpackLine(must(known.get(way)?.line, `事实子集里没有 way/${way}，可能地图改了编号`)).map(toCm)
  const indexOf = (way: number, node: number): number | undefined => known.get(way)?.marks?.find(([, id]) => id === node)?.[0]
  const sliceOf = (way: number, from: number, to: number): Pair[] => { const line = lineOf(way), part = line.slice(Math.min(from, to), Math.max(from, to) + 1); return from <= to ? part : part.reverse() }

  /** 渡线常常没标桥和隧道，照它接着的正线算 */
  function builtLike(tags: Record<string, string>, like: Track): Pick<Track, 'structure' | 'level' | 'note'> {
    const own = structureOf(tags)
    return own.level === 'public' ? own : { structure: like.structure, level: 'inferred', note: '没有隧道和桥梁标签，照它接着的正线算' }
  }
  function trackOf({ way, from, to, points, track }: Piece, like: Track): number {
    if (track !== null) return track
    const key = `${way} ${from} ${to}`, own = made.get(key)
    if (own !== undefined) return own
    const { tags } = must(known.get(way), `没有 way/${way}`)
    tracks.push({ way, ...builtLike(tags, like), source: OSM_BERTHS, layerTag: tags['layer'] ?? null, part: [from, to], points: packLine(points) })
    made.set(key, tracks.length - 1)
    return tracks.length - 1
  }
  /** 在这个节点把原来的中线切开，返回后半截从第几段开始 */
  function cutAt(pieces: Piece[], node: number, name: string): number {
    for (const [i, piece] of pieces.entries()) {
      const at = indexOf(piece.way, node)
      if (at === undefined || piece.berth || at < piece.from || at > piece.to) continue
      if (piece.track !== null && String(packLine(lineOf(piece.way))) !== String(must(tracks[piece.track], name).points)) throw new Error(`${name}：way/${piece.way} 和线路快照里的不一样`)
      if (at === piece.from) return i
      if (at === piece.to) return i + 1
      const part = (from: number, to: number): Piece => ({ ...piece, from, to, points: sliceOf(piece.way, from, to), track: null })
      pieces.splice(i, 1, part(piece.from, at), part(at, piece.to))
      return i + 1
    }
    throw new Error(`${name}：节点 ${node} 不在原来的中线上`)
  }
  /** 让出来的和换上去的都记下，站里有几股就有几条。同一段两个方向都登记过的只记一次 */
  const yard = new Map<string, { track: Omit<StationTrack, 'station' | 'usedBy'>; name: string }>()
  function noteTracks(pieces: readonly Piece[], name: string, like: Track): void {
    for (const { way, from, to, track } of pieces) {
      const part: [number, number] = [Math.min(from, to), Math.max(from, to)], nodeAt = (index: number) => must(known.get(way)?.marks?.find(([at]) => at === index)?.[1], `way/${way} 第 ${index} 点没有节点编号`), whole = must(track === null ? tracks.find((own) => own.way === way && !own.part) ?? like : tracks[track], name), { structure, level, note } = track === null ? builtLike(known.get(way)?.tags ?? {}, whole) : whole
      yard.set(`${name} ${way} ${part.join()}`, { name, track: { way, nodes: [nodeAt(part[0]), nodeAt(part[1])], part, structure, level, source: OSM_BERTHS, ...(note && { note }), points: packLine(sliceOf(way, ...part)) } })
    }
  }
  function swap(pieces: Piece[], berth: BerthRecord): void {
    const { id, after, before, path } = berth
    if (after === null && before === null) throw new Error(`${id}：两头都没有接上`)
    const from = after === null ? 0 : cutAt(pieces, after, id), to = before === null ? pieces.length : cutAt(pieces, before, id)
    if (to <= from) throw new Error(`${id}：离开和回来的次序反了`)
    let end = after
    const added = path.map(({ way, from: a, to: b }): Piece => {
      const i = must(indexOf(way, a), `${id}：way/${way} 上没有节点 ${a}`), j = must(indexOf(way, b), `${id}：way/${way} 上没有节点 ${b}`)
      if (i === j || (end !== null && a !== end)) throw new Error(`${id}：way/${way} 和前一段接不上`)
      end = b
      return { way, from: i, to: j, points: sliceOf(way, i, j), berth, track: null }
    })
    if (before !== null && end !== before) throw new Error(`${id}：最后一段没有接回 ${before}`)
    const near = pieces.slice(0, from).reverse().concat(pieces.slice(to)).find(({ way }) => tracks.some((own) => own.way === way && !own.part)), like = must(tracks.find((own) => own.way === near?.way && !own.part), id)
    noteTracks([...pieces.splice(from, to - from, ...added), ...added], berth.station, like)
  }

  /** 照登记换过股道的中线、停车点，和侧向过岔的几段 */
  function pathOf(route: MetroRoute, own: readonly BerthRecord[], original: readonly Pair[]): { path: Omit<ThroughPath, 'services'>; berths: Berth[] } {
    const pieces: Piece[] = route.tracks.map((track) => { const { way, points } = must(tracks[track], route.id), line = unpackLine(points); return { way, from: 0, to: line.length - 1, points: line, berth: null, track } })
    for (const berth of own) swap(pieces, berth)
    const spans: { piece: Piece; fromM: number; toM: number; along: number[] }[] = []
    let lengthM = 0, last: Pair | undefined
    for (const piece of pieces) {
      if (last && String(piece.points[0]) !== String(last)) throw new Error(`${route.id} 在 way/${piece.way} 处不连通`)
      const fromM = lengthM, along = piece.points.map((p, i) => { const q = piece.points[i - 1]; if (q) lengthM += apart(q, p); return lengthM })
      spans.push({ piece, fromM, toM: lengthM, along })
      last = piece.points.at(-1)
    }
    const stops = route.stops.map((stop, i): RouteStop => {
      const at = must(original[i], route.id), station = nameOf(stop.station), kept = spans.find(({ piece }) => !piece.berth && piece.points.some((p) => String(p) === String(at)))
      // 同一站停两次的线，只换了其中一次的股道：停车点还在没换的那几段上，就是另外那一次
      const isOther = kept !== undefined && route.stops.filter((other) => other.station === stop.station).length > 1, berth = isOther ? undefined : own.find((record) => record.station === station || record.also?.includes(station))
      // 没换股道的站，停车点还在原来那个折点上，只是前面走的路长了一点
      if (!berth) {
        return { ...stop, m: cm(must(kept?.along[kept.piece.points.findIndex((p) => String(p) === String(at))], `${route.id}：${station}不在换过的中线上`)) }
      }
      let best = { m: 0, asideM: Infinity }
      for (const { piece, along } of spans) if (piece.berth === berth) piece.points.forEach((b, k) => {
        const a = piece.points[k - 1], aM = along[k - 1], bM = along[k]
        if (!a || aM === undefined || bM === undefined) return
        const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / (dx * dx + dy * dy))), asideM = Math.hypot(at[0] - a[0] - t * dx, at[1] - a[1] - t * dy) / 100
        if (asideM < best.asideM) best = { m: aM + (bM - aM) * t, asideM }
      })
      if (best.asideM > MOST_ASIDE_M) throw new Error(`${berth.id}：新股道离原来的停车点 ${best.asideM.toFixed(1)} m`)
      return { station: stop.station, node: null, m: cm(best.m), placed: { level: 'inferred', source: OSM_BERTHS, centre: `node/${String(stop.node)}`, offsetM: cm(best.asideM), note: '停在另一股。取原停靠点到这一股的垂足，两股并排' } }
    })
    const berths = own.flatMap((record): Berth[] => {
      const { id, station, also = [], turnout, source, evidence, note, undoWhen } = record
      const slow = spans.filter(({ piece }) => piece.berth === record && turnout.ways.includes(piece.way)).map(({ fromM, toM }): [number, number] => [cm(fromM), cm(toM)])
      if (slow.length !== turnout.ways.length) throw new Error(`${id}：侧向过岔的轨道不在走法里`)
      // 一站写一条，过岔的几段只写在头一条里，免得同一处限速算几遍
      return [station, ...also].map((name, k): Berth => {
        const stop = stops.find((own) => own.placed && nameOf(own.station) === name)
        if (!stop) throw new Error(`${id}：${route.id} 不停${name}`)
        return { id: k === 0 ? id : `${id}-${k + 1}`, route: route.id, station: stop.station, path: 'main', turnouts: { kmh: turnout.kmh, spans: k === 0 ? slow : [], level: 'inferred', source: turnout.source, note: turnout.note }, level: 'inferred', source, evidence, note, undoWhen }
      })
    })
    const wayTrack = (piece: Piece | undefined): Track | undefined => (piece && !piece.berth ? tracks[route.tracks.find((i) => tracks[i]?.way === piece.way) ?? -1] : undefined)
    const likes = pieces.map((piece, i) => { for (let by = 0; by < pieces.length; by++) { const found = wayTrack(pieces[i - by]) ?? wayTrack(pieces[i + by]); if (found) return found } throw new Error(`${route.id} 没有剩下原来的正线：way/${piece.way}`) })
    return { path: { tracks: pieces.map((piece, i) => trackOf(piece, must(likes[i], route.id))), stops, lengthM: cm(lengthM) }, berths }
  }

  /** 换掉默认的中线；大站车、直达车走法不同时另写一条 */
  const apply = (route: MetroRoute, originalOf: (stop: RouteStop) => Pair): { path: Omit<ThroughPath, 'services'>; through?: ThroughPath; berths: Berth[] } | null => {
    const own = records.filter((record) => isFor(record, route))
    if (own.length === 0) return null
    const original = route.stops.map(originalOf), main = pathOf(route, own.filter(({ only }) => only !== 'fast'), original)
    if (own.every(({ only }) => only === undefined)) return main
    const fast = pathOf(route, own.filter(({ only }) => only !== 'normal'), original)
    return { path: main.path, through: { services: ['express', 'direct'], ...fast.path }, berths: [...main.berths, ...fast.berths.map((berth): Berth => ({ ...berth, path: 'through' }))] }
  }
  return { apply, yard: () => [...yard.values()] }
}
