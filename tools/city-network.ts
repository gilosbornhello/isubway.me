// 由事实子集算出一座城的线网包。上海的 shanghai-network.ts 带着上海的错字、小交路和通告，这里只留通用的，另外允许轨道画反。
import { partialNoteOf, type CityCredit, type CityExtract, type CityNetwork, type CityPack } from '../src/line/city-pack.ts'
import { splitStation } from '../src/line/metro-transfers.ts'
import { cityProjection, packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import { UNKNOWN_FIELDS, type Berth, type Finding, type MetroRoute, type Track } from '../src/line/shanghai-schema.ts'
import { structureOf } from './shanghai-network.ts'
import { straightNotes, unshapedSpans } from './city-straights.ts'
import { CORNER_DEG, cornerNotes } from './city-corners.ts'
import { chainWays } from './city-ways.ts'
import { checkBeside, onewayNote, reversedMembers } from './city-reversed.ts'
import { checkLoopEnd, type LoopRun } from './city-loop-end.ts'
import { berthSource, createCitySwap, OSM_BERTHS, type CityBerths } from './city-berths.ts'
import { ATTRIBUTION, decodeGeo, LICENSE, type SourceElement } from './shanghai-source.ts'

export { splitStation }

export interface CitySourceFile { schema: 'itrain.city-source/1'; name: 'metro'; attribution: string; license: string; snapshot: Omit<CityExtract, 'file' | 'relations' | 'joins'>; elements: SourceElement[] }
export const cityUrl = (city: string, name: string): URL => {
  if (!/^[a-z]+$/.test(city)) throw new Error(`城市名不对：${city}`)
  return new URL(`../data/${city}/${name}`, import.meta.url)
}

/** 小交路在首末站外还留多少轨道，够停下整列车再有余 */
const TAIL_M = 200
const LONG_SEGMENT_M = 1500, OUTLIER_TURN_DEG = CORNER_DEG

type MetroStation = CityNetwork['stations'][number]
const round = (value: number, digits: number) => Number(value.toFixed(digits))
const slug = (text: string) => text.toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const distance = (a: Readonly<Pair>, b: Readonly<Pair>) => Math.hypot(a[0] - b[0], a[1] - b[1]) / 100
function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

const OSM: CityCredit = { id: 'osm-metro', attribution: ATTRIBUTION, license: LICENSE, licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', dataUrl: 'https://www.openstreetmap.org/copyright' }

/** 停靠点和它在轨道上的折点差出这么多米，就不是同一个点。原来就在轨道上的只差取整那一点 */
const PLACED_M = 0.5
/** 没画线形的一段两头记到厘米，再和折点的里程比，差几毫米算同一点 */
const SPAN_ROUNDING_M = 0.02

/** 俄文写内圈、外圈，或者写顺时针、逆时针。莫斯科靠右行车，顺时针的在里面 */
const INNER = /内[环圈]|внутренн|по часовой/i, OUTER = /外[环圈]|внешн|против часовой/i
/** 地图上叫内环、外环的，和上海的内圈、外圈是一回事 */
export function loopOf(tags: Record<string, string>, label: string): MetroRoute['loop'] {
  if (tags['roundtrip'] !== 'yes') return null
  if (INNER.test(label) === OUTER.test(label)) throw new Error(`${label} 看不出是内环还是外环`)
  return INNER.test(label) ? 'inner' : 'outer'
}

/** 不是从 OpenStreetMap 来的轨道没有隧道和桥梁标签，读原始子集时按两端车站的样子推出来写在 structure 里 */
const givenStructure = ({ structure }: Record<string, string>): Pick<Track, 'structure' | 'level' | 'note'> => (structure === 'underground' || structure === 'elevated' || structure === 'surface'
  ? { structure, level: 'inferred', note: '两端车站都是这种，按中间也一样推' }
  : structure === 'bridge' ? { structure: 'unknown', level: 'unknown', note: '两端车站都在地下，中间过大桥，在哪里变没有写' }
  : { structure: 'unknown', level: 'unknown', note: '两端车站不一样，中间在哪里变没有写' })

/** 地图没有写清楚、另有依据登记过的轨道，照登记的用，等级是推定 */
export function settledStructure(way: number, drawn: Pick<Track, 'structure' | 'level' | 'note'>, corrections: CityPack['corrections'] = []): Pick<Track, 'structure' | 'level' | 'note'> {
  const own = corrections.find(({ element, tag }) => element === `way/${way}` && tag === 'structure')
  if (!own) return drawn
  if (drawn.structure !== 'unknown') throw new Error(`轨道 ${way} 的地图标签已经看得出是 ${drawn.structure}，应删掉登记的更正`)
  if (own.value !== 'elevated' && own.value !== 'surface' && own.value !== 'underground') throw new Error(`轨道 ${way} 登记的 ${own.value} 不认识`)
  return { structure: own.value, level: 'inferred', note: own.note ?? '' }
}

/** 照登记的依据改地图标签。地图现在的写法和登记时不同就停下，免得改错 */
function corrected(elements: readonly SourceElement[], corrections: CityPack['corrections'] = []): readonly SourceElement[] {
  const left = new Set(corrections), fixed = elements.map((own) => {
    const mine = corrections.filter(({ element }) => element === `${own.type}/${own.id}`)
    for (const item of mine) { left.delete(item); if ((own.tags[item.tag] ?? null) !== item.from) throw new Error(`${item.element} 的 ${item.tag} 现在是 ${own.tags[item.tag] ?? '没有写'}，登记时是 ${item.from ?? '没有写'}`) }
    return mine.length === 0 ? own : { ...own, tags: { ...own.tags, ...Object.fromEntries(mine.map(({ tag, value }) => [tag, value])) } }
  })
  for (const { element } of left) throw new Error(`地图更正写的 ${element} 不在事实子集里`)
  return fixed
}

/** 画图时手抖出来的小台阶：挨着的两个折点不到 2 m，前后都拐得很急。真的轨道拐不了这么急 */
const JOG_M = 2
/** 把小台阶的两个折点挪到前后两点的连线上，折点个数不变。停靠点和两端的点不动 */
export function withoutJogs(line: readonly Pair[], fixed: ReadonlySet<number>): Pair[] {
  const path = line.map((point): Pair => [...point])
  for (let i = 1; i + 2 < path.length; i++) {
    const [a, b, c, d] = [must(path[i - 1], ''), must(path[i], ''), must(path[i + 1], ''), must(path[i + 2], '')], [before, step, after] = [distance(a, b), distance(b, c), distance(c, d)]
    if (step === 0 || step > JOG_M || fixed.has(i) || fixed.has(i + 1) || sharpest([a, b, c]) <= OUTLIER_TURN_DEG || sharpest([b, c, d]) <= OUTLIER_TURN_DEG) continue
    const onLine = (share: number): Pair => [Math.round(a[0] + (d[0] - a[0]) * share), Math.round(a[1] + (d[1] - a[1]) * share)], whole = before + step + after
    path[i] = onLine(before / whole); path[i + 1] = onLine((before + step) / whole)
  }
  return path
}

/** 地图上两个节点画在同一处的并成一个点。零长度的一段没有朝向，留着会凭空多出折角。indexOf 是原来第几点现在排第几 */
export function mergeTwins(line: readonly Pair[]): { path: Pair[]; indexOf: number[] } {
  const path: Pair[] = [], indexOf = line.map((point) => { if (String(point) !== String(path.at(-1))) path.push(point); return path.length - 1 })
  return { path, indexOf }
}

/** 从多少米到多少米走的是对向也走的轨道。挨着的并成一段 */
function sharedSpans(own: readonly Track[], others: ReadonlySet<number | undefined>): [number, number][] {
  const spans: [number, number][] = []
  let m = 0
  for (const { way, points } of own) {
    const path = unpackLine(points), from = m, last = spans.at(-1)
    path.slice(1).forEach((point, i) => { m += distance(must(path[i], ''), point) })
    if (!others.has(way)) continue
    if (last && last[1] === round(from, 2)) last[1] = round(m, 2)
    else spans.push([round(from, 2), round(m, 2)])
  }
  return spans
}

interface Chain { readonly tracks: number[]; readonly points: Pair[]; readonly along: number[]; readonly nodeAt: ReadonlyMap<number, number>; readonly flipped: number[] }

export function buildCityNetwork({ elements: raw, snapshot }: CitySourceFile, { origin, version, extract: { credit, straights = [] }, corrections, lines: facts, lineOrder, splits = [], renames = [] }: CityPack, moved: CityBerths | null = null): Omit<CityNetwork, 'hash'> {
  const elements = corrected(raw, corrections)
  const byId = new Map(elements.map((own) => [`${own.type}/${own.id}`, own])), find = (type: SourceElement['type'], id: number) => must(byId.get(`${type}/${id}`), `事实子集里没有 ${type}/${id}`)
  const { id: SOURCE, attribution, license, licenseUrl, dataUrl } = credit ?? OSM, { toLocal } = cityProjection(origin)
  const toCm = (at: Pair): Pair => { const { x, y } = toLocal(decodeGeo(at)); return [Math.round(x * 100), Math.round(y * 100)] }
  const tracks: Track[] = [], trackAt = new Map<string, number>(), stations = new Map<string, MetroStation>(), findings: Finding[] = []
  // 换下来的整段正线也要有节点编号，编号在线网自己的事实子集里
  const berths: Berth[] = []

  /** 按成员原顺序首尾相接，要求共用同一个节点。画反的掉过头来用 */
  function chainOf(ways: readonly number[], label: string, calls: readonly number[]): Chain {
    const ends = ways.map((id): Pair => { const marks = must(find('way', id).marks, `轨道 ${id} 没有节点`); return [must(marks[0], '')[1], must(marks.at(-1), '')[1]] })
    const own: number[] = [], points: Pair[] = [], nodeAt = new Map<number, number>(), flipped: number[] = []
    let end: number | null = null
    ways.forEach((id, i) => {
      const [from, to] = must(ends[i], ''), next = ends[i + 1]
      // 头一段没有前一段可比，看它哪一头接着下一段。全程只有一段的，看先停的站在哪一头
      const nodes = must(find('way', id).marks, '').map(([, node]) => node), isFlipped = end !== null ? end !== from : next !== undefined ? !next.includes(to) : from !== to && nodes.indexOf(must(calls[0], label)) > nodes.indexOf(must(calls.at(-1), label))
      if ((end !== null && end !== from && end !== to) || (end === null && next && !next.includes(from) && !next.includes(to))) throw new Error(`${label} 在 way/${id} 处不连通`)
      if (isFlipped) flipped.push(id)
      const { tags, line, marks } = find('way', id), drawn = unpackLine(must(line, `轨道 ${id} 没有坐标`)).map(toCm), raw = withoutJogs(drawn, new Set(must(marks, '').map(([index]) => index))), { path: merged, indexOf } = mergeTwins(raw), last = merged.length - 1, base = Math.max(0, points.length - 1)
      if (String(raw) !== String(drawn) && !findings.some(({ note }) => note.startsWith(`轨道 ${id} `))) findings.push({ route: null, line: '', kind: 'straightened-jog', note: `轨道 ${id} 上有一处不到 ${JOG_M} m 的小台阶，折角超过 ${OUTLIER_TURN_DEG}°，按画图误差拉直，折点最多挪 ${Math.max(...raw.map((point, i) => distance(point, must(drawn[i], '')))).toFixed(1)} m` })
      const path = isFlipped ? merged.reverse() : merged, key = `${id}/${isFlipped}`
      if (!trackAt.has(key)) { trackAt.set(key, tracks.length); tracks.push({ way: id, ...(credit ? givenStructure(tags) : settledStructure(id, structureOf(tags), corrections)), source: SOURCE, layerTag: tags['layer'] ?? null, points: packLine(path) }) }
      own.push(must(trackAt.get(key), key))
      points.push(...path.slice(points.length === 0 ? 0 : 1))
      for (const [index, node] of must(marks, '')) { const at = must(indexOf[index], `轨道 ${id} 的节点 ${node}`); if (!nodeAt.has(node)) nodeAt.set(node, base + (isFlipped ? last - at : at)) }
      end = isFlipped ? from : to
    })
    const along = [0]
    for (let i = 1; i < points.length; i++) along.push(must(along[i - 1], '') + distance(must(points[i - 1], ''), must(points[i], '')))
    return { tracks: own, points, along, nodeAt, flipped }
  }

  /** 环线从 start 那个停靠点剪开，首尾仍接在一起。里程从那里算起 */
  function ringFrom({ tracks: own, points, along, nodeAt, flipped }: Chain, start: number, label: string): Chain {
    if (points.length < 3 || String(points[0]) !== String(points.at(-1))) throw new Error(`${label} 没有闭合`)
    const at = must(nodeAt.get(start), `${label} 的停靠点 ${start} 不在轨道上`), last = points.length - 1, head: number[] = [], tail: number[] = []
    let base = 0
    for (const index of own) {
      const track = must(tracks[index], label), path = unpackLine(track.points), end = base + path.length - 1, cut = at - base
      const pieceOf = (part: Pair[]): number => { const key = `${track.way}/${packLine(part).join()}`; if (!trackAt.has(key)) { trackAt.set(key, tracks.length); tracks.push({ ...track, points: packLine(part) }) } return must(trackAt.get(key), key) }
      if (end <= at) head.push(index)
      else if (base >= at) tail.push(index)
      else { head.push(pieceOf(path.slice(0, cut + 1))); tail.push(pieceOf(path.slice(cut))) }
      base = end
    }
    const startM = must(along[at], label), lengthM = must(along.at(-1), label)
    return {
      tracks: [...tail, ...head], points: [...points.slice(at), ...points.slice(1, at + 1)], flipped,
      along: [...along.slice(at).map((m) => m - startM), ...along.slice(1, at + 1).map((m) => m + lengthM - startM)],
      nodeAt: new Map([...nodeAt].map(([node, index]) => [node, index >= at ? index - at : index + last - at])),
    }
  }

  function stationOf(line: string, node: number): MetroStation {
    const { tags } = find('node', node), names = facts[line]?.names
    if (names) {
      const own = must(names.find((item) => item.nodes?.includes(node)) ?? names.find(({ local }) => local === tags['name']), `停靠点 ${node} ${tags['name'] ?? '没有名称'}，站名表里没有`), id = `${line}/${slug(own.en)}${facts[line]?.twice?.some(({ station, apart }) => station === own.local && apart?.includes(node)) ? '-2' : ''}`
      const station = stations.get(id) ?? { id, line, name: { zh: own.zh, en: own.en, local: own.local, ...(own.kana !== undefined && { kana: own.kana }) }, nameEnLevel: 'public' as const, aliases: [] }
      if (station.name.local !== own.local) throw new Error(`${id} 有两座站`)
      stations.set(id, station)
      return station
    }
    const zh = must(tags['name'], `停靠点 ${node} 没有名称`), en = must(tags['name:en'], `停靠点 ${node} 没有英文名`)
    if (tags['name:zh'] && tags['name:zh'] !== zh) throw new Error(`停靠点 ${node} 的 name 与 name:zh 不同，需要登记依据`)
    const known = [...stations.values()].find((own) => own.line === line && own.name.zh === zh)
    if (known) {
      if (known.name.en !== en) findings.push({ route: null, line, kind: 'english-name', note: `${known.id} ${zh} 的英文名有两种写法：${known.name.en}、${en}，用前者` })
      return known
    }
    const station: MetroStation = { id: `${line}/${slug(en)}`, line, name: { zh, en }, nameEnLevel: 'public', aliases: [] }
    if (stations.has(station.id)) throw new Error(`${station.id} 有两个中文名`)
    stations.set(station.id, station)
    return station
  }

  /** 每条交路依次各站的停车点。按第几站记，同一站走两次也不会混 */
  const calledAt = new Map<string, Pair[]>()
  const throughOf = (ref: string | undefined) => Object.values(facts).flatMap(({ services = [] }) => services).find((item) => item.kind === 'through' && item.ref === ref)
  const stopAt = new Map<string, Pair>(), lineOf = (ref: string | undefined): string | undefined => Object.entries(facts).find(([id, own]) => (own.ref ?? id) === ref)?.[0] ?? throughOf(ref)?.lines?.[0]
  /** 贯通的车停的站归各自的线，看站名在哪条线的站表上 */
  function ownerOf(ref: string | undefined, line: string, node: number): string {
    const through = throughOf(ref)?.lines, name = find('node', node).tags['name'] ?? ''
    return through ? must(through.find((own) => facts[own]?.stationOrder.value?.includes(name)), `停靠点 ${node} ${name} 不在 ${through.join('、')} 的站表上`) : line
  }
  /** 环线的停靠点，头尾是同一个。顺着站表走的从头一站起，倒着走的从末一站起，两个方向的站序正好互为倒序 */
  function ringCalls(members: NonNullable<SourceElement['stops']>, line: string, label: string): NonNullable<SourceElement['stops']> {
    if (members[0]?.[0] !== members.at(-1)?.[0]) throw new Error(`${label} 的停靠点没有绕回来`)
    const ring = members.slice(0, -1), order = must(facts[line]?.stationOrder.value, `${line} 没有站表`), nameAt = (i: number) => find('node', must(ring[i % ring.length], label)[0]).tags['name']
    const head = ring.findIndex((_, i) => nameAt(i) === order[0]), at = nameAt(head + 1) === order[1] ? head : (head + 1) % ring.length
    if (head < 0) throw new Error(`${label} 不停 ${order[0] ?? ''}`)
    return [...ring.slice(at), ...ring.slice(0, at)]
  }
  /** 地图把环线的停靠点列反了，或没有绕回来，但轨道是对的。登记过的按轨道先后重排，再补上头一个 */
  function alongTrack(members: NonNullable<SourceElement['stops']>, ways: readonly number[], label: string): NonNullable<SourceElement['stops']> {
    const { nodeAt } = chainOf(ways, label, []), at = ([node]: (typeof members)[number]) => must(nodeAt.get(node), `${label} 的停靠点 ${node} 不在轨道上`)
    const once = members.filter(([node], i) => members.findIndex(([other]) => other === node) === i).sort((a, b) => at(a) - at(b))
    return [...once, ...once.slice(0, 1)]
  }
  /** 地图把轨道的次序列错、或连着列了两遍，登记过的按首尾相接重排，朝着先停的站往后停的站开 */
  function waysInOrder(ways: readonly number[], stops: NonNullable<SourceElement['stops']>, value: string, isLoop: boolean, label: string): number[] {
    if (isLoop) return ringWaysReversed(ways, stops, value, label)
    if (value !== 'track') throw new Error(`${label} 的 ways:order 只能写 track，不是环线不能写 reversed`)
    const nodesOf = (way: number) => must(find('way', way).marks, `轨道 ${way} 没有节点`).map(([, node]) => node), first = must(stops[0], label)[0], last = must(stops.at(-1), label)[0]
    const isForward = (order: readonly number[]) => order.findIndex((way) => nodesOf(way).includes(first)) <= order.findIndex((way) => nodesOf(way).includes(last))
    return chainWays(ways, (way) => { const own = nodesOf(way); return [must(own[0], label), must(own.at(-1), label)] }, label, isForward)
  }
  /** 环线的停靠点是对的，轨道却按另一个方向列了一圈：登记过的整圈倒过来。站序里除了绕回来的那一处，步步都往回走才算 */
  function ringWaysReversed(ways: readonly number[], stops: NonNullable<SourceElement['stops']>, value: string, label: string): number[] {
    if (value !== 'reversed') throw new Error(`${label} 的 ways:order 只能写 reversed，别的写法环线不能用`)
    const { nodeAt } = chainOf(ways, label, []), at = stops.slice(0, -1).map(([node]) => must(nodeAt.get(node), `${label} 的停靠点 ${node} 不在轨道上`)), steps = at.map((own, i) => must(at[(i + 1) % at.length], label) - own)
    if (steps.filter((step) => step < 0).length <= 1) throw new Error(`${label} 的轨道本来就顺着站序，应删掉这条`)
    if (steps.filter((step) => step > 0).length > 1) throw new Error(`${label} 的站序有顺有倒，不是整圈倒着列`)
    return [...ways].reverse()
  }
  /** 停靠点不在轨道上、取了最近一点的，离轨道多少米 */
  function placedOf(node: number, at: Pair): string | undefined {
    const { tags, at: own } = find('node', node), awayM = own ? distance(toCm(own), at) : 0
    return tags['placed'] ?? (awayM > PLACED_M ? String(round(awayM, 2)) : undefined)
  }
  /** 成员倒过来的几条，等对向也排好了再核开在哪股道上 */
  const reversed = new Map<string, { points: readonly Pair[]; line: string; note: string }>(), pointsOf = new Map<string, readonly Pair[]>()
  function routeOf(element: SourceElement): MetroRoute {
    const { id: relation, tags, stops: listed, ways: drawn } = element.tags['members:order'] === undefined ? element : reversedMembers(element, (node) => find('node', node).tags['name'] ?? '', element.tags['name'] ?? '')
    const label = must(tags['name'], `关系 ${relation} 没有名称`), line = must(lineOf(tags['ref']), `${label} 的线号 ${tags['ref'] ?? '没有写'}，pack 里没有登记`), loop = loopOf(tags, label)
    if (tags['stops:order'] !== undefined && !loop) throw new Error(`${label} 只有环线能按轨道排停靠点`)
    const ways = tags['ways:order'] === undefined ? drawn : waysInOrder(must(drawn, label), must(listed, label), tags['ways:order'], loop !== null, label)
    const members = tags['stops:order'] === 'track' ? alongTrack(must(listed, label), must(ways, label), label) : listed
    const calls = loop ? ringCalls(must(members, label), line, label) : must(members, label), whole = chainOf(must(ways, label), label, calls.map(([node]) => node)), { points, along, nodeAt, flipped, ...chain } = loop ? ringFrom(whole, must(calls[0], label)[0], label) : whole
    const stops = calls.map(([node]) => ({ station: stationOf(ownerOf(tags['ref'], line, node), node).id, node, index: must(nodeAt.get(node), `${label} 的停靠点 ${node} 不在轨道上`) })).map(({ index, ...own }) => ({ ...own, m: round(must(along[index], ''), 2), at: must(points[index], '') }))
    stops.forEach(({ station, m }, i) => { if (i > 0 && m <= must(stops[i - 1], '').m) throw new Error(`${label} 站序与里程不符：${station}`) })
    const nameAt = (i: number) => must(stations.get(must(stops.at(i), label).station), label).name, [first, last] = [nameAt(0), nameAt(-1)]
    if (!loop && (tags['from'] !== (first.local ?? first.zh) || tags['to'] !== (last.local ?? last.zh))) throw new Error(`${label} 的起讫标签与首末站不同`)
    const id = loop ? `${line}-${loop}` : `${line}-${slug(first.en)}-to-${slug(last.en)}`, segments = along.slice(1).map((m, i) => m - must(along[i], '')), longestM = Math.max(...segments), turn = sharpest(points), gaps = [...stops.slice(1).map(({ m }) => m), ...(loop ? [must(along.at(-1), label)] : [])].map((m, i) => m - must(stops[i], '').m)
    for (const note of cornerNotes(relation, label, turn, new Map([...nodeAt].map(([node, i]): [number, number] => [node, sharpest(points.slice(Math.max(0, i - 1), i + 2))])), snapshot.corners ?? [], facts[line]?.drawnAsOne !== undefined)) findings.push({ route: id, line, kind: 'coarse-corner', note })
    const named = stops.map(({ station, m }) => ({ name: must(stations.get(station), label).name.zh, m })), known = straightNotes(relation, label, along, named, straights), unshaped = unshapedSpans(relation, along, named, straights)
    if (longestM > LONG_SEGMENT_M) findings.push({ route: id, line, kind: 'long-segment', note: [`有 ${longestM.toFixed(1)} m 没有折点，${unshaped.length > 0 ? '按两点的连线画，真是直的还是地图没画，未知' : '按直线走'}`, ...known].join('。') })
    if (flipped.length > 0) findings.push({ route: id, line, kind: 'flipped-way', note: `轨道 ${flipped.join('、')} 画的方向和行车方向相反，已掉过头来用` })
    for (const { station, at } of stops) stopAt.set(`${id} ${station}`, at)
    calledAt.set(id, stops.map(({ at }) => at))
    pointsOf.set(id, points)
    if (tags['members:order'] !== undefined) reversed.set(id, { points, line, note: onewayNote(must(ways, label), flipped, (way) => find('way', way).tags['oneway'], label) })
    return {
      id, line, relation, name: { zh: label, en: tags['name:en'] ?? label }, loop, opposite: '', tracks: chain.tracks, stops: stops.map(({ station, node, m, at }) => { const offsetM = placedOf(node, at); return offsetM === undefined ? { station, node, m } : { station, node: null, m, placed: { level: 'inferred' as const, source: SOURCE, centre: String(node), offsetM: Number(offsetM), note: find('node', node).tags['placed:note'] ?? '资料只给车站中心，取轨道上离它最近的点', ...(find('node', node).tags['placed:unsettled'] === 'yes' ? { unsettled: true as const } : {}) } } }), passes: [], ...(unshaped.length > 0 ? { unshaped } : {}), lengthM: round(must(along.at(-1), label), 2),
      checks: { spacingMinM: round(Math.min(...gaps), 1), spacingMaxM: round(Math.max(...gaps), 1), longestSegmentM: round(longestM, 1), sharpestTurnDeg: round(turn, 1), oppositeStopMaxM: 0 },
    }
  }

  /** 从全程的轨道里截出 fromM 到 toM，多出的在折点上剪掉。没剪的照用原来那段，剪过的另存一段 */
  function cutTracks(whole: MetroRoute, fromM: number, toM: number): { kept: number[]; points: Pair[]; skippedM: number } {
    const kept: number[] = [], points: Pair[] = []
    let m = 0, skippedM: number | null = null
    for (const index of whole.tracks) {
      const track = must(tracks[index], whole.id), path = unpackLine(track.points), at = [m]
      path.slice(1).forEach((point, i) => { at.push(must(at[i], '') + distance(must(path[i], ''), point)) })
      m = must(at.at(-1), '')
      const first = Math.max(0, at.filter((own) => own <= fromM).length - 1), after = at.findIndex((own) => own >= toM), last = after < 0 ? path.length - 1 : after
      if (m <= fromM || last <= first) continue
      skippedM ??= must(at[first], '')
      const part = path.slice(first, last + 1)
      if (part.length === path.length) kept.push(index)
      else {
        const key = `${track.way}/${packLine(part).join()}`
        if (!trackAt.has(key)) { trackAt.set(key, tracks.length); tracks.push({ ...track, points: packLine(part) }) }
        kept.push(must(trackAt.get(key), key))
      }
      points.push(...part.slice(points.length === 0 ? 0 : 1))
    }
    return { kept, points, skippedM: skippedM ?? 0 }
  }
  /** 中线上走到 m 处的那一点 */
  function pointAt(points: readonly Pair[], m: number, label: string): Pair {
    let left = m
    for (let i = 1; i < points.length; i++) {
      const a = must(points[i - 1], label), b = must(points[i], label), long = distance(a, b)
      if (left <= long && long > 0) return [Math.round(a[0] + (b[0] - a[0]) * left / long), Math.round(a[1] + (b[1] - a[1]) * left / long)]
      left -= long
    }
    return must(points.at(-1), label)
  }
  const pointsAlong = (indexes: readonly number[], label: string): Pair[] => indexes.flatMap((index, i) => unpackLine(must(tracks[index], label).points).slice(i === 0 ? 0 : 1))
  /** 换股道以后前面走的路长了一点，没画线形的几段照两头的折点在新中线上重新量，标的还是原来那几段。startM 是 before 从全程的多少米开始；不在 before 里的不带过来 */
  function carriedSpans(whole: MetroRoute, id: string, before: readonly Pair[], startM: number, after: readonly Pair[]): Pick<MetroRoute, 'unshaped'> {
    const alongOf = (points: readonly Pair[]) => { let m = 0; return points.map((point, i) => { const last = points[i - 1]; if (last) m += distance(last, point); return m }) }, was = alongOf(before), now = alongOf(after), isAt = (a: Pair | undefined, b: Pair | undefined) => a !== undefined && String(a) === String(b)
    const unshaped = (whole.unshaped ?? []).flatMap(([fromM, toM]): [number, number][] => {
      if (toM <= startM || fromM >= startM + must(was.at(-1), id)) return []
      const i = was.findIndex((m) => Math.abs(startM + m - fromM) <= SPAN_ROUNDING_M), at = after.findIndex((point, k) => isAt(point, before[i]) && isAt(after[k + 1], before[i + 1]))
      if (i < 0 || at < 0) throw new Error(`${id}：换股道的位置落在没画线形的一段里（全程 ${fromM.toFixed(0)} 到 ${toM.toFixed(0)} m），不能照登记补出线形`)
      return [[round(must(now[at], id), 2), round(must(now[at + 1], id), 2)]]
    })
    return unshaped.length > 0 ? { unshaped } : {}
  }
  /** 登记过停另一股的，先在全程的整段轨道上换好股道再截。只带首末站外够用的几段，别的站不受影响 */
  function swapped(whole: MetroRoute, id: string, cut: readonly MetroRoute['stops'][number][], startAt: number): { route: MetroRoute; own: readonly Berth[] } {
    const fromM = must(cut[0], id).m - TAIL_M, toM = must(cut.at(-1), id).m + TAIL_M, near: number[] = []
    let m = 0, nearM: number | null = null
    for (const index of whole.tracks) { const points = unpackLine(must(tracks[index], id).points), startM = m; m += points.slice(1).reduce((sum, p, i) => sum + distance(must(points[i], id), p), 0); if (m > fromM && startM < toM) { near.push(index); nearM ??= startM } }
    const calls = must(calledAt.get(whole.id), whole.id).slice(startAt, startAt + cut.length), made = swap?.apply({ ...whole, id, tracks: near, stops: [...cut] }, (stop) => must(calls[cut.indexOf(stop)], id))
    if (!made) return { route: { ...whole, stops: [...cut] }, own: [] }
    const { unshaped: _whole, ...rest } = whole
    return { route: { ...rest, ...made, ...carriedSpans(whole, id, pointsAlong(near, id), nearM ?? 0, pointsAlong(made.tracks, id)) }, own: made.berths }
  }
  /** 小交路从全程的那条上截一段 */
  function shortOf(whole: MetroRoute, line: string, [from, to]: readonly [string, string]): MetroRoute {
    const at = (name: string) => whole.stops.findIndex(({ station }) => { const own = stations.get(station)?.name; return (own?.local ?? own?.zh) === name })
    const drawn = whole.stops.slice(at(from), at(to) + 1), nameAt = (i: number) => must(stations.get(must(drawn.at(i), whole.id).station), whole.id).name, [first, last] = [nameAt(0), nameAt(-1)], id = `${line}-${slug(first.en)}-to-${slug(last.en)}`
    const { route, own } = swapped(whole, id, drawn, at(from)), cut = route.stops, { kept, points, skippedM } = cutTracks(route, must(cut[0], from).m - TAIL_M, must(cut.at(-1), to).m + TAIL_M)
    const segments = points.slice(1).map((point, i) => distance(must(points[i], ''), point)), lengthM = round(segments.reduce((sum, own) => sum + own, 0), 2)
    // stop.m 在全程里已经取过一次两位小数，减去截掉的一段再取一次，两次叠加会比轨道多出 1 cm
    const stops = cut.map((stop) => ({ ...stop, m: Math.min(lengthM, round(stop.m - skippedM, 2)) }))
    const gaps = stops.slice(1).map((stop, i) => stop.m - must(stops[i], '').m), title = must(facts[line], line).name, isMoved = (station: string) => own.some((berth) => berth.station === station)
    const calls = stops.map(({ station, m }, i): Pair => (isMoved(station) ? pointAt(points, m, id) : must(calledAt.get(whole.id)?.[at(from) + i], id)))
    stops.forEach(({ station }, i) => { stopAt.set(`${id} ${station}`, must(isMoved(station) ? calls[i] : stopAt.get(`${whole.id} ${station}`), station)) })
    calledAt.set(id, calls)
    berths.push(...own.map((berth): Berth => ({ ...berth, turnouts: { ...berth.turnouts, spans: berth.turnouts.spans.map(([fromM, toM]): [number, number] => [round(fromM - skippedM, 2), round(toM - skippedM, 2)]) } })))
    // 换股道时把截不到的那几段去掉了，不能又从全程带回来
    const { unshaped: _whole, ...drawnOnly } = whole
    return {
      ...(route.unshaped ? whole : drawnOnly), id, line, name: { zh: `${title.zh}小交路：${first.zh} → ${last.zh}`, en: `${title.en} short turn: ${first.en} → ${last.en}` }, opposite: '', tracks: kept, stops, ...(route.unshaped ? { unshaped: route.unshaped.map(([fromM, toM]): [number, number] => [round(fromM - skippedM, 2), round(toM - skippedM, 2)]) } : {}), lengthM,
      checks: { spacingMinM: round(Math.min(...gaps), 1), spacingMaxM: round(Math.max(...gaps), 1), longestSegmentM: round(Math.max(...segments), 1), sharpestTurnDeg: round(sharpest(points), 1), oppositeStopMaxM: 0 },
    }
  }
  for (const { element, tag, from, value, note } of corrections ?? []) findings.push({ route: null, line: '', kind: 'corrected-tag', note: `${element} 的 ${tag} ${from === null ? '没有写' : `写作 ${from}`}，按 ${value} 用。${note ?? ''}` })
  for (const own of snapshot.stops ?? []) findings.push({ route: null, line: '', kind: own.kind === 'drop' ? 'dropped-stop' : 'added-stop', note: own.kind === 'drop' ? `停靠点 ${own.node} ${own.name} 在地图上，没有收。${own.note}` : `关系 ${own.relation} 补了 ${own.name}。${own.note}` })
  for (const own of snapshot.strays ?? []) findings.push({ route: null, line: '', kind: 'stray-stop', note: `轨道 ${own.way} 去掉了误连的停靠点 ${own.node} ${own.name}。${own.note}` })
  for (const { relations: [a, b], ways, note } of snapshot.swaps ?? []) findings.push({ route: null, line: '', kind: 'swapped-track', note: `关系 ${a} 和 ${b} 互换了轨道 ${ways.map((own) => own.map(([way]) => way).join('、')).join(' 和 ')}。${note}` })
  for (const own of snapshot.trims ?? []) findings.push({ route: null, line: '', kind: 'trimmed-route', note: `关系 ${own.relation} ${'keep' in own ? `只收${own.keep.join('到')}` : 'change' in own ? `在${own.change}截成 ${own.lines.join('、')} 两条，车是${own.vehicles.join('、')}` : 'loop' in own ? `在${own.loop}截掉一头的单向环，环上 ${own.stations.join('、')} 没收` : `的轨道 ${own.way} 从折点 ${own.beyond} 往外剪掉 ${own.cutM} m`}。${own.note}` })
  for (const { relation, of, note } of snapshot.mirrors ?? []) findings.push({ route: null, line: '', kind: 'mirrored-track', note: `关系 ${relation} 照 ${of} 反着走，两个方向画在同一条轨道上。${note}` })
  for (const own of snapshot.kinks ?? []) findings.push({ route: null, line: '', kind: 'kinked-point', note: `轨道 ${own.way} 的折点 ${own.node} 点歪了，画线时略过，这一段短 ${own.shorterM} m。${own.note}` })
  /** 只收了一段的线，地图上往没收的那头接着画的轨道剪掉，不当成能开的线。站外留的和小交路一样长 */
  function withinPartial(route: MetroRoute): MetroRoute {
    const own = facts[route.line], said = own ? partialNoteOf({ ...own, missing: [] }) : null
    if (!own?.partial || said === null) return route
    const first = must(route.stops[0], route.id), last = must(route.stops.at(-1), route.id), { kept, points, skippedM } = cutTracks(route, first.m - TAIL_M, last.m + TAIL_M), segments = points.slice(1).map((point, i) => distance(must(points[i], ''), point)), lengthM = round(segments.reduce((sum, each) => sum + each, 0), 2)
    findings.push({ route: route.id, line: route.line, kind: 'partial-line', note: `${said}。没收的轨道剪掉 ${(route.lengthM - lengthM).toFixed(0)} m，全线 ${String(own.lengthKm.value)} km、${own.partial.stations} 站照公开的写，不和这一段比` })
    return { ...route, tracks: kept, lengthM, stops: route.stops.map((stop) => ({ ...stop, m: round(stop.m - skippedM, 2) })), ...(route.unshaped ? { unshaped: route.unshaped.map(([fromM, toM]): [number, number] => [round(fromM - skippedM, 2), round(toM - skippedM, 2)]) } : {}), checks: { ...route.checks, longestSegmentM: round(Math.max(...segments), 1), sharpestTurnDeg: round(sharpest(points), 1) } }
  }
  const relations = elements.filter(({ type }) => type === 'relation'), routes = relations.map(routeOf).map(withinPartial), wholes = [...routes]
  // 等交路都排好再建：线网里掉过头的轨道，换股道时也要照掉过头的认，不然对不上。两个方向都走的认不出是哪一种，照地图原样，用到时会报错
  const facing = (element: SourceElement): SourceElement => {
    const { type, id, line, marks } = element
    if (type !== 'way' || !line || !marks || !trackAt.has(`${id}/true`) || trackAt.has(`${id}/false`)) return element
    const last = line.length / 2 - 1
    return { ...element, line: packLine(unpackLine(line).reverse()), marks: marks.map(([at, node]): [number, number] => [last - at, node]).reverse() }
  }
  const swap = moved && createCitySwap({ ...moved, evidence: { ...moved.evidence, elements: [...elements.filter(({ type }) => type === 'way'), ...moved.evidence.elements].map(facing) } }, { tracks, toCm, structureOf, nameOf: (id) => must(stations.get(id), id).name.zh })
  for (const [line, { services = [] }] of Object.entries(facts)) for (const { kind, value } of services) if (kind === 'short') {
    const [from = '', to = ''] = value ?? [], whole = wholes.filter((own) => own.stops.some(({ station }) => station.startsWith(`${line}/`)))
    if (whole.length !== 2) throw new Error(`${line} 的小交路 ${from}—${to} 应从两条全程上截，找到 ${whole.length} 条`)
    const nameOf = (id: string) => { const own = stations.get(id)?.name; return own?.local ?? own?.zh }
    for (const own of whole) { const names = own.stops.map(({ station }) => nameOf(station)); routes.push(shortOf(own, line, names.indexOf(from) < names.indexOf(to) ? [from, to] : [to, from])) }
  }
  // 全程的交路自己登记过的，等小交路都截完再换，免得带过去
  for (const own of wholes) {
    const made = swap?.apply(own, (stop) => must(calledAt.get(own.id)?.[own.stops.indexOf(stop)], own.id))
    if (!made) continue
    if (own.loop) throw new Error(`${own.id}：环线还不会换股道`)
    const { berths: added, ...path } = made, points = pointsAlong(made.tracks, own.id), spans = carriedSpans(own, own.id, pointsAlong(own.tracks, own.id), 0, points), segments = points.slice(1).map((point, i) => distance(must(points[i], ''), point)), gaps = made.stops.slice(1).map((stop, i) => stop.m - must(made.stops[i], '').m), calls = made.stops.map(({ m }) => pointAt(points, m, own.id))
    Object.assign(own, path, spans, { checks: { spacingMinM: round(Math.min(...gaps), 1), spacingMaxM: round(Math.max(...gaps), 1), longestSegmentM: round(Math.max(...segments), 1), sharpestTurnDeg: round(sharpest(points), 1), oppositeStopMaxM: 0 } })
    made.stops.forEach(({ station }, i) => { stopAt.set(`${own.id} ${station}`, must(calls[i], station)) })
    calledAt.set(own.id, calls)
    berths.push(...added)
  }
  swap?.finish()
  /** 登记了单方向停站的线，先记下这个方向不停哪几站；没登记的一站也不放过 */
  for (const route of routes) {
    const { oneWayStops, stationOrder } = facts[route.line] ?? {}
    if (!oneWayStops) continue
    const nameOf = ({ station }: { station: string }) => { const own = must(stations.get(station), station).name; return own.local ?? own.zh }, idOf = (name: string) => must([...stations.values()].find((own) => own.line === route.line && (own.name.local ?? own.name.zh) === name), `${route.line} 没有 ${name}`).id
    const order = must(stationOrder?.value, route.line), first = must(route.stops[0], route.id), isDown = nameOf(first) === order[0], called = new Set(route.stops.map(nameOf))
    const skips = oneWayStops.filter(({ toward }) => toward !== (isDown ? order.at(-1) : order[0])).flatMap(({ stations: names }) => names)
    for (const name of skips) if (called.has(name)) throw new Error(`${route.id} 停 ${name}，登记的是只有往另一头开的车停`)
    if (skips.length > 0) route.skips = skips.map(idOf)
  }
  for (const route of routes) {
    /** 对向也停的各次停站。大江户线有一站走两次，所以连停车位置一起按次序配，不按站名找 */
    const sharedOf = (own: MetroRoute, other: MetroRoute) => own.stops.flatMap(({ station }, i) => (other.skips?.includes(station) ? [] : [{ station, at: must(calledAt.get(own.id)?.[i], station) }]))
    const namesOf = (calls: readonly { readonly station: string }[]) => calls.map(({ station }) => station)
    const pairOf = (own: MetroRoute) => ({ here: sharedOf(route, own), there: sharedOf(own, route).reverse() })
    const other = must(routes.find((own) => { const { here, there } = pairOf(own); return own !== route && namesOf(here).join() === namesOf(there).join() }), `${route.id} 没有站序相反的对向交路`), { here, there } = pairOf(other)
    route.opposite = other.id
    route.checks.oppositeStopMaxM = round(Math.max(...here.map(({ station, at }, i) => distance(at, must(there[i], station).at))), 1)
  }
  for (const [line, { loopEnd }] of Object.entries(facts)) if (loopEnd) {
    const runOf = (depart: boolean): LoopRun & { readonly id: string } => {
      const route = must(routes.find((own) => own.line === line && (must(own.stops[0], line).station === stationAt(loopEnd.depart)) === depart), line)
      return { id: route.id, points: must(pointsOf.get(route.id), route.id).map(([x, y]) => [x / 100, y / 100] as const), stops: route.stops.map(({ station, m }) => ({ name: must(stations.get(station), station).name.local ?? '', m })) }
    }, stationAt = (name: string) => [...stations.values()].find((own) => own.line === line && own.name.local === name)?.id, [inbound, outbound] = [runOf(false), runOf(true)], { rejoinM } = checkLoopEnd(line, loopEnd, inbound, outbound)
    findings.push({ route: outbound.id, line, kind: 'loop-end', note: `进城到 ${loopEnd.arrive} 算终点，回程从同一处接着往前开，${loopEnd.turn === 'clockwise' ? '顺' : '逆'}时针停 ${loopEnd.stations.slice(1).join('、')}，开出 ${rejoinM.toFixed(0)} m 后接回原路，下一站 ${loopEnd.rejoin.station}。${loopEnd.note}` })
  }
  for (const route of routes) {
    const { drawnAsOne } = facts[route.line] ?? {}, other = must(routes.find(({ id }) => id === route.opposite), route.id)
    if (!drawnAsOne) { if (snapshot.mirrors?.some(({ relation }) => relation === route.relation)) throw new Error(`${route.id} 照对向反着走，${route.line} 要写 drawnAsOne`); continue }
    const shared = sharedSpans(route.tracks.map((index) => must(tracks[index], route.id)), new Set(other.tracks.map((index) => tracks[index]?.way)))
    if (shared.length > 0) route.drawnAsOne = shared
  }
  for (const { relation, node, splitM } of snapshot.kinks ?? []) if (splitM !== undefined && !routes.some((own) => own.relation === relation && own.drawnAsOne)) throw new Error(`折点 ${node} 写了 splitM，那条线却没有画在一起、只能看的标记`)
  for (const [line, { drawnAsOne }] of Object.entries(facts)) if (drawnAsOne && !routes.some((own) => own.line === line && own.drawnAsOne)) throw new Error(`${line} 的两个方向已经分开画了，应删掉 drawnAsOne`)
  for (const [id, { points, line, note }] of reversed) {
    const route = must(routes.find((own) => own.id === id), id), said = checkBeside(points, must(pointsOf.get(route.opposite), id), must(facts[line]?.runningSide.value, `${line} 没有写靠哪边行车`), route.name.zh)
    findings.push({ route: id, line, kind: 'reversed-members', note: `停靠点和轨道的次序一起倒了过来。${said}；${note}` })
  }
  const running = [...new Set([...stations.values()].map(({ line }) => line))]
  if (lineOrder && [...lineOrder].sort().join() !== [...running].sort().join()) throw new Error(`lineOrder 和线网对不上：${lineOrder.join('、')}；线网有 ${running.join('、')}`)
  const lines = (lineOrder ?? running).map((id) => {
    const own = routes.filter(({ line }) => line === id), given = facts[id]?.colour, colours = new Set(relations.filter(({ tags }) => lineOf(tags['ref']) === id || throughOf(tags['ref'])?.lines?.includes(id)).map(({ tags }) => tags[`colour:${facts[id]?.ref ?? id}`] ?? tags['colour'])), [colour] = colours
    if (!given && (colours.size !== 1 || !colour)) throw new Error(`${id} 的颜色标签没有或不一致`)
    return { id, name: must(facts[id], `pack 里没有 ${id}`).name, mode: 'subway' as const, colour: given ? { ...given, value: must(given.value, `${id} 的颜色`) } : { value: must(colour, id), level: 'public' as const, source: SOURCE, note: '只用于在地图上区分线路' }, stations: [...new Set(routes.flatMap(({ stops }) => stops.map(({ station }) => station)).filter((station) => stations.get(station)?.line === id))], routes: (own.length > 0 ? own : routes.filter(({ stops }) => stops.some(({ station }) => stations.get(station)?.line === id))).map((route) => route.id) } // 只和别的线贯通、自己不单独开的线，写贯通的那两条
  })
  for (const { name, from, en } of renames) {
    const wrong = [...stations.values()].filter((own) => own.name.zh === name && own.name.en === from)
    if (wrong.length === 0) throw new Error(`renames 写的 ${name} 现在不叫 ${from}，地图改过来了就撤掉这条`)
    for (const own of wrong) stations.set(own.id, { ...own, name: { ...own.name, en } })
  }
  /** 几条线共用的站。只按中文名归在一起，是不是同一座站由 city-pack 的核对去看 */
  const byName = new Map<string, MetroStation[]>()
  for (const station of stations.values()) byName.set(station.name.zh, [...byName.get(station.name.zh) ?? [], station])
  // 同名却不通的，照登记的线拆成几座；只剩一条线的那座不成组
  const places = [...byName].flatMap(([name, own]) => splitStation(name, own, splits.filter((item) => item.name === name)))
  for (const { name } of splits) if (!byName.has(name)) throw new Error(`splits 写的 ${name} 不在线网里`)
  const nameGroups = places.filter(([, own]) => new Set(own.map(({ line }) => line)).size > 1).map(([name, own]) => {
    const centres = own.map(({ id }): Pair => { const at = routes.flatMap((route) => { const own = stopAt.get(`${route.id} ${id}`); return own ? [own] : [] }); return [at.reduce((sum, [x]) => sum + x, 0) / at.length, at.reduce((sum, [, y]) => sum + y, 0) / at.length] })
    return { name, stations: own.map(({ id }) => id), spreadM: round(Math.max(...centres.flatMap((a) => centres.map((b) => distance(a, b)))), 1), near: true, level: 'inferred' as const, source: SOURCE, note: '几条线站名相同，按同一座换乘站处理' }
  })
  const stationTracks = swap?.tracksOf({ routes, tracks, stations: [...stations.values()] }) ?? []
  return {
    schema: 'itrain.city-network/1', version, attribution, license, licenseUrl, dataUrl, origin: { ...origin },
    sources: {
      [SOURCE]: { title: snapshot.title, url: snapshot.url, licence: snapshot.licence, level: snapshot.level, caveat: `数据截至 ${snapshot.dataUntil}，不代表实时；SHA-256 ${snapshot.sha256}`, accessed: snapshot.accessed },
      design: { title: '本项目推定与说明', licence: '本项目', level: 'inferred', url: 'docs/07-城市包格式.md', caveat: '理由见该文件和各项说明', accessed: snapshot.accessed },
      ...(moved ? { [OSM_BERTHS]: berthSource(moved.evidence), ...moved.file.sources } : {}),
    },
    lines, separateLines: [], stations: [...stations.values()], routes, tracks, nameGroups, otherServices: [], corrections: [], amendments: [], findings,
    unknowns: Object.fromEntries(UNKNOWN_FIELDS.map((key) => [key, { value: null, level: 'unknown', source: 'design', note: '地图数据里没有。另查到的写在同目录其他文件' }])) as CityNetwork['unknowns'], // 键来自同一张表
    drivable: [], ...(berths.length > 0 ? { berths, stationTracks } : {}),
  }
}

function sharpest(points: readonly Pair[]): number {
  return points.slice(1, -1).reduce((most, b, i) => {
    const a = must(points[i], ''), c = must(points[i + 2], ''), turn = Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1])
    return Math.max(most, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI)
  }, 0)
}
