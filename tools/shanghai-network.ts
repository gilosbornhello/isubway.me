// 由事实子集构建全网：交路、站序、线形、换线点和逐线诊断。对不上就抛错，不补线、不猜站。
import { createProjection, packLine, unpackLine, type Geo, type Pair } from '../src/line/shanghai-geo.ts'
import {
  UNKNOWN_FIELDS, type Berth, type Finding, type MetroLine, type MetroRoute, type MetroStation, type NameGroup, type OtherService, type PackHead, type RoutePass, type RouteStop, type ShanghaiNetwork, type StationTrack, type Structure, type Track,
} from '../src/line/shanghai-schema.ts'
import type { Name, Sources } from '../src/line/schema.ts'
import { amendmentsOf, centreOf, evidenceKey, evidenceSources, footBetween, NO_CORRECTIONS, type AddStop, type Applied } from './shanghai-corrections.ts'
import { createBerths, OSM_BERTHS, type Berths } from './shanghai-berths.ts'
import { ANNOUNCED, CORRECTIONS, DRIVABLE, ENGLISH_TYPOS, INFERRED_ENGLISH, SOURCES, SUSPECTED } from './shanghai-facts.ts'
import { decodeGeo, type SourceElement, type SourceFile } from './shanghai-source.ts'

export type Draft<T extends PackHead> = Omit<T, 'hash'>
/** 里程对照表要等线形建好再算，见 shanghai-link.ts */
export type NetworkDraft = Omit<ShanghaiNetwork, 'hash' | 'sampleLink'>

/** 名称相同且各线站位中心相距不超过此值，算作可换线；数值为推定 */
const NEAR_GROUP_M = 500
const LONG_SEGMENT_M = 1500
const SHARP_TURN_DEG = 30
const WIDE_SPACING_RATIO = 3
/** 下面三项超过就停下：地铁线形不会这样，只能是坏点或缺了一段 */
const OUTLIER_TURN_DEG = 60
const METRO_JUMP_M = 3000
const MAGLEV_JUMP_M = 6000
/** 比这更低的叠放层不合常理，多半是笔误 */
const LOWEST_LAYER = -8

const MODES: Record<string, MetroLine['mode']> = { subway: 'subway', light_rail: 'light_rail', monorail: 'maglev' }
const LINE_IDS: Record<string, string> = { 浦江: 'pujiang', 磁浮: 'maglev' }
const LINE_NAMES: Record<string, Name> = { pujiang: { zh: '浦江线', en: 'Pujiang Line' }, maglev: { zh: '磁浮线', en: 'Maglev Line' } }
const round = (value: number, digits: number) => Number(value.toFixed(digits))
const slug = (text: string) => text.toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const distance = (a: Readonly<Pair>, b: Readonly<Pair>) => Math.hypot(a[0] - b[0], a[1] - b[1]) / 100

function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

export function structureOf(tags: Record<string, string>): Pick<Track, 'structure' | 'level' | 'note'> {
  const known = (structure: Structure): Pick<Track, 'structure' | 'level'> => ({ structure, level: 'public' })
  // 道路还有 bridge=viaduct 等写法，都是桥
  if (tags['bridge'] && tags['bridge'] !== 'no') return known('elevated')
  if (tags['tunnel'] === 'yes') return known('underground')
  if (tags['tunnel']) return { structure: 'unknown', level: 'unknown', note: `tunnel=${tags['tunnel']}，穿过楼体，不能判断是否地下` }
  const layer = Number(tags['layer'] ?? 0)
  if (layer !== 0) return { structure: 'unknown', level: 'unknown', note: `没有隧道或桥梁标签，layer=${layer} 不能单独说明高低` }
  return { structure: 'surface', level: 'inferred', note: '没有隧道和桥梁标签，按 OpenStreetMap 惯例当作地面；也可能是漏标' }
}

class Builder {
  readonly tracks: Track[] = []
  readonly stations = new Map<string, MetroStation>()
  readonly findings: Finding[] = []
  readonly corrections: ShanghaiNetwork['corrections'] = []
  private readonly trackIndex = new Map<number, number>()
  private readonly elements: Map<string, SourceElement>
  readonly toCm: (at: Pair) => Pair

  constructor(source: SourceFile, origin: Geo) {
    this.elements = new Map(source.elements.map((e) => [`${e.type}/${e.id}`, e]))
    const { toLocal } = createProjection(origin)
    this.toCm = (at) => {
      const { x, y } = toLocal(decodeGeo(at))
      return [Math.round(x * 100), Math.round(y * 100)]
    }
  }

  find(type: SourceElement['type'], id: number): SourceElement {
    return must(this.elements.get(`${type}/${id}`), `事实子集里没有 ${type}/${id}`)
  }

  track(id: number): number {
    const known = this.trackIndex.get(id)
    if (known !== undefined) return known
    const { tags, line } = this.find('way', id)
    this.tracks.push({ way: id, ...structureOf(tags), source: 'osm-metro', layerTag: tags['layer'] ?? null, points: packLine(unpackLine(must(line, `轨道 ${id} 没有坐标`)).map(this.toCm)) })
    this.trackIndex.set(id, this.tracks.length - 1)
    return this.tracks.length - 1
  }

  /** 站名以 name:zh 复核；两者不同又没有登记更正依据时停下，不自行挑一个 */
  station(line: string, node: number): MetroStation {
    const { tags } = this.find('node', node)
    const raw = must(tags['name'], `站点 ${node} 没有名称`)
    const correction = CORRECTIONS.find((c) => c.raw === raw && (c.node === null || c.node === node))
    if (!correction && tags['name:zh'] && tags['name:zh'] !== raw) throw new Error(`站点 ${node} 的 name 与 name:zh 不同，需要登记依据`)
    const zh = correction?.used ?? raw
    const rawEn = must(tags['name:en'] ?? INFERRED_ENGLISH[zh], `站点 ${node} 没有英文名`)
    const en = ENGLISH_TYPOS[rawEn] ?? rawEn
    if (en !== rawEn) this.addCorrection({ node, station: `${line}/${slug(en)}`, raw: rawEn, used: en, evidence: '英文拼写错误，同名站的其他停靠点写法正确' })
    // 同一条线内中文名唯一；两个方向的英文名偶有出入，以先遇到的为准并记下
    const known = [...this.stations.values()].find((s) => s.line === line && s.name.zh === zh)
    const id = known?.id ?? `${line}/${slug(en)}`
    if (!known && this.stations.has(id)) throw new Error(`${id} 有两个中文名：${this.stations.get(id)?.name.zh}、${zh}`)
    const station: MetroStation = known ?? { id, line, name: { zh, en }, nameEnLevel: tags['name:en'] ? 'public' : 'inferred', aliases: [] }
    if (station.name.en !== en && !this.findings.some((f) => f.kind === 'english-name' && f.note.startsWith(id))) {
      this.findings.push({ route: null, line, kind: 'english-name', note: `${id} ${zh} 的英文名有两种写法：${station.name.en}、${en}，用前者` })
    }
    for (const alias of [tags['alt_name'], tags['old_name']]) if (alias && alias !== zh && !station.aliases.includes(alias)) station.aliases.push(alias)
    this.stations.set(id, station)
    if (correction) this.addCorrection({ node, station: id, raw, used: zh, evidence: correction.evidence })
    return station
  }

  /** 快照漏掉、由纠错补上的站 */
  addStation({ line, name }: AddStop): MetroStation {
    const id = `${line}/${slug(name.en)}`
    const station = this.stations.get(id) ?? { id, line, name: { ...name }, nameEnLevel: 'public' as const, aliases: [] }
    this.stations.set(id, station)
    return station
  }

  /** 同一节点会被几条交路用到，只记一次 */
  private addCorrection(correction: ShanghaiNetwork['corrections'][number]): void {
    if (!this.corrections.some((c) => c.node === correction.node && c.raw === correction.raw)) this.corrections.push(correction)
  }

  /** 按成员原顺序首尾相接。要求共用同一个节点，坐标相近不算连通 */
  chain(ways: readonly number[], label: string) {
    const points: Pair[] = [], nodeAt = new Map<number, number>()
    let end: number | null = null
    for (const id of ways) {
      const marks = must(this.find('way', id).marks, `轨道 ${id} 没有节点标记`)
      const first = must(marks[0], `轨道 ${id} 没有首点`)[1]
      if (end !== null && first !== end) throw new Error(`${label} 在 way/${id} 处不连通或方向相反`)
      const base = Math.max(0, points.length - 1)
      points.push(...unpackLine(must(this.tracks[this.track(id)], '').points).slice(points.length === 0 ? 0 : 1))
      for (const [index, node] of marks) if (!nodeAt.has(node)) nodeAt.set(node, base + index)
      end = must(marks.at(-1), '')[1]
    }
    return { points, along: alongOf(points), nodeAt }
  }
}

function sharpestTurn(points: readonly Pair[]): { deg: number; atM: number } {
  let sharpest = { deg: 0, atM: 0 }, alongM = 0
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]].map((p) => must(p, ''))
    if (!a || !b || !c) break
    alongM += distance(a, b)
    const turn = Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1])
    const deg = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI
    if (deg > sharpest.deg) sharpest = { deg, atM: alongM }
  }
  return sharpest
}

/** 登记为过站不停的停靠点，从停靠里分出来 */
function splitPasses(b: Builder, relation: SourceElement, located: readonly { node: number; m: number }[], records: Applied['records']) {
  let served = [...located]
  const passes: RoutePass[] = []
  for (const record of records) {
    if (record.kind !== 'stop-not-served' || !record.relations.includes(relation.id)) continue
    const at = served.findIndex((s) => record.nodes.includes(s.node)), pass = served[at]
    if (!pass) throw new Error(`${record.id}：关系 ${relation.id} 没有停靠点 ${record.nodes.join('、')}`)
    if (b.find('node', pass.node).tags['name'] !== record.name.zh) throw new Error(`${record.id}：节点 ${pass.node} 的名称与登记不同`)
    if (at === 0 || at === served.length - 1) throw new Error(`${record.id}：${record.name.zh}是关系 ${relation.id} 的首末站`)
    passes.push({ name: { ...record.name }, ...pass, level: 'public', source: record.source, note: record.note })
    served = served.filter((s) => s !== pass)
  }
  return { served, passes }
}

/** 把漏掉的站补进两座邻站之间，位置取站中心到本方向轨道的垂足 */
function insertMissing(b: Builder, stops: RouteStop[], chain: ReturnType<Builder['chain']>, record: AddStop, evidence: Applied['evidence']): RouteStop[] {
  const names = stops.map((s) => must(b.stations.get(s.station), s.station).name.zh)
  if (names.includes(record.name.zh)) throw new Error(`${record.id}：快照里已有${record.name.zh}，请撤掉这条纠错`)
  const at = names.findIndex((name, i) => i > 0 && record.between.includes(name) && record.between.includes(names[i - 1] ?? ''))
  const before = stops[at - 1], after = stops[at]
  if (!before || !after) throw new Error(`${record.id}：${record.between.join('与')}不相邻`)
  const { m, offsetM } = footBetween(record, chain, before.m, after.m, b.toCm(centreOf(record, evidence)))
  const placed: RouteStop['placed'] = {
    level: 'inferred', source: evidenceKey(record), note: '快照没有这个方向的停靠点，取站中心到本方向轨道的垂足',
    centre: `node/${record.centre.node}`, offsetM: round(offsetM, 2),
  }
  return [...stops.slice(0, at), { station: b.addStation(record).id, node: null, m: round(m, 2), placed }, ...stops.slice(at)]
}

function buildRoute(b: Builder, relation: SourceElement, line: string, { records, evidence }: Applied): MetroRoute {
  const { tags } = relation
  const label = must(tags['name'], `关系 ${relation.id} 没有名称`)
  const ways = must(relation.ways, `${label} 没有轨道`)
  const chain = b.chain(ways, label), { points, along, nodeAt } = chain
  const lengthM = round(must(along.at(-1), label), 2)
  const loop = tags['roundtrip'] !== 'yes' ? null : label.includes('内圈') ? 'inner' : 'outer'
  const located = must(relation.stops, `${label} 没有站点`).map(([node]) => ({ node, m: round(must(along[must(nodeAt.get(node), `${label} 的站点 ${node} 不在轨道上`)], ''), 2) }))
  const { served, passes } = splitPasses(b, relation, located, records)
  let stops = served.map(({ node, m }): RouteStop => ({ station: b.station(line, node).id, node, m }))
  for (const record of records) if (record.kind === 'stop-added' && record.relations.includes(relation.id)) stops = insertMissing(b, stops, chain, record, evidence)
  if (loop) {
    if (distance(must(points[0], ''), must(points.at(-1), '')) !== 0 || stops[0]?.node !== stops.at(-1)?.node) throw new Error(`${label} 没有闭合`)
    stops = stops.slice(0, -1)
  }
  stops.forEach((stop, i) => { if (i > 0 && stop.m <= must(stops[i - 1], '').m) throw new Error(`${label} 站序与里程不符：${stop.station}`) })
  if (new Set(stops.map((s) => s.station)).size !== stops.length) throw new Error(`${label} 有重复站`)
  const [first, last] = [stops[0], stops.at(-1)].map((s) => must(b.stations.get(must(s, label).station), label))
  for (const [tag, station] of [[tags['from'], first], [tags['to'], last]] as const) {
    if (!station || !tag || [station.name.zh, ...station.aliases].includes(tag)) continue
    if (!loop) throw new Error(`${label} 的起讫标签 ${tag} 与首末站 ${station.name.zh} 不同`)
    if (tag !== first?.name.zh) b.findings.push({ route: null, line, kind: 'loop-start', note: `${label}：关系标签写起点 ${tag}，成员从 ${first?.name.zh} 开始。环线不影响闭合，按成员顺序` })
  }
  return {
    id: loop ? `${line}-${loop}` : `${line}-${slug(first?.name.en ?? '')}-to-${slug(last?.name.en ?? '')}`,
    line, relation: relation.id, name: { zh: label, en: tags['name:en'] ?? label }, loop, opposite: '',
    tracks: ways.map((id) => b.track(id)), stops, passes, lengthM,
    checks: checksOf(label, line, points, stops, lengthM, loop !== null),
  }
}

function checksOf(label: string, line: string, points: readonly Pair[], stops: readonly RouteStop[], lengthM: number, isLoop: boolean): MetroRoute['checks'] {
  const along = alongOf(points), gaps = stops.map((s, i) => (i + 1 < stops.length ? must(stops[i + 1], '').m : isLoop ? lengthM : NaN) - s.m).filter(Number.isFinite)
  const segments = along.slice(1).map((m, i) => m - must(along[i], ''))
  const turn = sharpestTurn(points), longestM = Math.max(...segments), limitM = line === 'maglev' ? MAGLEV_JUMP_M : METRO_JUMP_M
  if (turn.deg > OUTLIER_TURN_DEG) throw new Error(`${label} 里程 ${turn.atM.toFixed(0)} m 处折角 ${turn.deg.toFixed(0)}°，疑似离群点`)
  if (longestM > limitM) throw new Error(`${label} 有 ${longestM.toFixed(0)} m 没有折点，疑似跨越跳线`)
  return { spacingMinM: round(Math.min(...gaps), 1), spacingMaxM: round(Math.max(...gaps), 1), longestSegmentM: round(longestM, 1), sharpestTurnDeg: round(turn.deg, 1), oppositeStopMaxM: 0 }
}

/** 把登记过的停靠换到该停的那一股。原来的轨道都留着，下标不变 */
function applyBerths(b: Builder, routes: MetroRoute[], berths: Berths): { berths: Berth[]; stationTracks: StationTrack[] } {
  const { apply, yard } = createBerths(berths, { tracks: b.tracks, toCm: b.toCm, structureOf, nameOf: (id) => must(b.stations.get(id), id).name.zh })
  const unknown = berths.file.records.find(({ relation }) => !routes.some((route) => route.relation === relation))
  if (unknown) throw new Error(`${unknown.id}：没有关系 ${unknown.relation}`)
  const moved = routes.flatMap((route) => {
    const made = apply(route, (stop) => stopPosition(b, route, stop))
    if (!made) return []
    const check = (path: Pick<MetroRoute, 'tracks' | 'stops' | 'lengthM'>) => checksOf(route.id, route.line, pointsOf(b, path), path.stops, path.lengthM, route.loop !== null)
    if (made.through) check(made.through)
    Object.assign(route, made.path, made.through && { through: made.through }, { checks: check(made.path) })
    return made.berths
  })
  // 一股轨道的每一小段都在某条中线上，就是那条中线走的这一股；两股可能在道岔处共用一个点，只看点会认错
  const linksOf = (points: readonly Pair[]) => points.slice(1).map((p, i) => [String(p), String(points[i])].sort().join('|'))
  const paths = routes.filter(({ id }) => moved.some(({ route }) => id === route || routes.some((own) => own.id === route && own.line === id.split('-')[0]))).flatMap((route) => [{ route: route.id, path: 'main' as const, links: new Set(linksOf(pointsOf(b, route))) }, ...(route.through ? [{ route: route.id, path: 'through' as const, links: new Set(linksOf(pointsOf(b, route.through))) }] : [])])
  const stationTracks = yard().map(({ name, track }): StationTrack => {
    const links = linksOf(unpackLine(track.points)), station = must(moved.find(({ station }) => b.stations.get(station)?.name.zh === name), name).station
    return { station, ...track, usedBy: paths.filter((path) => links.every((link) => path.links.has(link))).map(({ route, path }) => ({ route, path })) }
  })
  return { berths: moved, stationTracks }
}

function pairOpposites(b: Builder, routes: MetroRoute[]): void {
  const ring = (route: MetroRoute, reverse: boolean) => {
    const ids = route.stops.map((s) => s.station)
    if (reverse) ids.reverse()
    const start = route.loop ? ids.indexOf([...ids].sort()[0] ?? '') : 0
    return [...ids.slice(start), ...ids.slice(0, start)].join('|')
  }
  for (const route of routes) {
    const other = must(routes.find((r) => r !== route && ring(r, true) === ring(route, false)), `${route.id} 没有站序相反的对向交路`)
    route.opposite = other.id
    const at = (r: MetroRoute, station: string) => stopPosition(b, r, must(r.stops.find((s) => s.station === station), ''))
    route.checks.oppositeStopMaxM = round(Math.max(...route.stops.map((s) => distance(at(route, s.station), at(other, s.station)))), 1)
  }
}

const positions = new WeakMap<Builder, Map<number, Pair>>()
function positionOf(b: Builder, node: number): Pair {
  let known = positions.get(b)
  if (!known) positions.set(b, known = new Map())
  if (known.size === 0) {
    for (const track of b.tracks) {
      if (track.part) continue // 折点的下标是按整段记的
      const points = unpackLine(track.points)
      for (const [index, id] of b.find('way', track.way).marks ?? []) known.set(id, must(points[index], ''))
    }
  }
  return must(known.get(node), `找不到节点 ${node}`)
}

const pointsOf = (b: Builder, { tracks }: Pick<MetroRoute, 'tracks'>): Pair[] => tracks.flatMap((i, k) => unpackLine(must(b.tracks[i], '').points).slice(k === 0 ? 0 : 1))
function alongOf(points: readonly Pair[]): number[] {
  const along = [0]
  for (let i = 1; i < points.length; i++) along.push(must(along[i - 1], '') + distance(must(points[i - 1], ''), must(points[i], '')))
  return along
}

/** 推定的停靠位置没有节点，按里程在线上取 */
function stopPosition(b: Builder, route: MetroRoute, { node, m }: RouteStop): Pair {
  if (node !== null) return positionOf(b, node)
  const points = pointsOf(b, route), along = alongOf(points)
  const i = along.findIndex((at) => at >= m), p = must(points[i - 1], route.id), q = must(points[i], route.id), fromM = must(along[i - 1], '')
  const t = (m - fromM) / (must(along[i], '') - fromM)
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
}

function buildLines(b: Builder, routes: MetroRoute[], relations: ReadonlyMap<number, SourceElement>): MetroLine[] {
  return [...new Set(routes.map((r) => r.line))].map((id) => {
    const own = routes.filter((r) => r.line === id)
    const tags = own.map((r) => must(relations.get(r.relation), '').tags)
    const colours = new Set(tags.map((t) => t['colour']))
    if (colours.size !== 1) throw new Error(`${id} 号线颜色标签不一致`)
    return {
      id, name: LINE_NAMES[id] ?? { zh: `${id} 号线`, en: `Line ${id}` }, mode: must(MODES[tags[0]?.['route'] ?? ''], `${id} 制式未知`),
      colour: { value: must([...colours][0], `${id} 没有颜色`), level: 'public', source: 'osm-metro', note: '只用于在地图上区分线路' },
      stations: [...new Set(own.flatMap((r) => r.stops.map((s) => s.station)))], routes: own.map((r) => r.id),
    }
  })
}

function buildNameGroups(b: Builder, routes: readonly MetroRoute[]): NameGroup[] {
  const centre = (station: string): Pair => {
    // 几条交路共用的停靠点只算一次
    const at = [...new Map(routes.flatMap((r) => r.stops.filter((s) => s.station === station).map((s): [string | number, Pair] => [s.node ?? r.id, stopPosition(b, r, s)]))).values()]
    return [0, 1].map((k) => at.reduce((sum, p) => sum + (p[k] ?? 0), 0) / at.length) as Pair // 两个分量，长度固定
  }
  const byName = new Map<string, MetroStation[]>()
  for (const station of b.stations.values()) byName.set(station.name.zh, [...(byName.get(station.name.zh) ?? []), station])
  return [...byName].filter(([, list]) => list.length > 1).map(([name, list]) => {
    const centres = list.map((s) => centre(s.id))
    const spreadM = round(Math.max(...centres.flatMap((p) => centres.map((q) => distance(p, q)))), 1)
    const near = spreadM <= NEAR_GROUP_M
    return {
      name, stations: list.map((s) => s.id), spreadM, near, level: 'inferred', source: 'osm-metro',
      note: near ? '名称相同且相距近，推定可在此换线；站内能否直接换乘未知' : `名称相同，但站位中心相距 ${spreadM} m，按不同车站处理`,
    }
  })
}

/** 不算错误、但要人看一眼的情况 */
function review(b: Builder, routes: readonly MetroRoute[]): void {
  const add = (route: MetroRoute, kind: string, note: string) => b.findings.push({ route: route.id, line: route.line, kind, note })
  for (const route of routes) {
    const names = route.stops.map((s) => must(b.stations.get(s.station), '').name.zh)
    const gaps = route.stops.slice(1).map((s, i) => s.m - must(route.stops[i], '').m)
    const median = [...gaps].sort((p, q) => p - q)[Math.floor(gaps.length / 2)] ?? 0
    gaps.forEach((gap, i) => { if (gaps.length > 2 && gap > median * WIDE_SPACING_RATIO) add(route, 'wide-spacing', `${names[i]}→${names[i + 1]} ${gap.toFixed(0)} m，超过本线中位站距 ${median.toFixed(0)} m 的 ${WIDE_SPACING_RATIO} 倍`) })
    const { longestSegmentM, sharpestTurnDeg } = route.checks
    if (longestSegmentM > LONG_SEGMENT_M) add(route, 'long-segment', `有 ${longestSegmentM} m 没有折点，按直线走`)
    if (sharpestTurnDeg > SHARP_TURN_DEG) {
      const points = route.tracks.flatMap((i, k) => unpackLine(must(b.tracks[i], '').points).slice(k === 0 ? 0 : 1))
      add(route, 'sharp-turn', `里程 ${sharpestTurn(points).atM.toFixed(0)} m 处折线转 ${sharpestTurnDeg}°，是地图折点，不是弯道半径`)
    }
  }
  for (const track of b.tracks) {
    if (track.part) continue // 换上去的一段不在线路快照里
    const { tags } = b.find('way', track.way), route = must(routes.find((r) => r.tracks.some((i) => b.tracks[i]?.way === track.way)), '')
    if (Number(track.layerTag ?? 0) < LOWEST_LAYER) add(route, 'odd-layer', `way/${track.way} 的 layer=${track.layerTag} 不合常理，未采用为深度`)
    if (tags['fixme']) add(route, 'mapper-doubt', `way/${track.way} 的绘制者注明：${tags['fixme']}`)
  }
}

const berthSources = ({ evidence: { snapshot } }: Berths): Sources => ({ [OSM_BERTHS]: { title: 'OpenStreetMap：站线、渡线和接轨点（Geofabrik 上海提取包）', url: 'https://download.geofabrik.de/asia/china/shanghai.html', caveat: `数据截至 ${snapshot.osmBase}，不代表实时；SHA-256 ${snapshot.sha256.slice(0, 16)}…`, accessed: snapshot.osmBase } })

/** 不给 applied 就是原图事实；给了才套用停靠站纠错 */
export function buildNetwork(source: SourceFile, origin: Geo, head: Omit<PackHead, 'hash' | 'origin' | 'sources'>, applied: Applied = NO_CORRECTIONS, berths?: Berths): NetworkDraft {
  const b = new Builder(source, origin)
  const relations = new Map(source.elements.filter((e) => e.type === 'relation').map((e) => [e.id, e]))
  const lineOf = (tags: Record<string, string>) => LINE_IDS[tags['ref'] ?? ''] ?? must(tags['ref'], '关系没有线路号')
  const order = (line: string) => (Number.isNaN(Number(line)) ? (line === 'maglev' ? 200 : 100) : Number(line))
  const sorted = [...relations.values()].sort((p, q) => order(lineOf(p.tags)) - order(lineOf(q.tags)) || p.id - q.id)

  const kindOf = ({ tags }: SourceElement): OtherService['kind'] | null => {
    if (/大站车|直达车/.test(tags['name'] ?? '')) return 'express'
    return tags['ref'] === '1' && [tags['from'], tags['to']].includes('上海火车站') ? 'short' : null
  }
  const routes = sorted.filter((r) => kindOf(r) === null).map((r) => buildRoute(b, r, lineOf(r.tags), applied))
  const moved = berths ? applyBerths(b, routes, berths) : null
  pairOpposites(b, routes)
  review(b, routes)
  const otherServices = sorted.flatMap((r): OtherService[] => {
    const kind = kindOf(r), line = lineOf(r.tags), name = r.tags['name'] ?? ''
    if (!kind) return []
    const stops = (r.stops ?? []).map(([node]) => b.station(line, node).id)
    const doubt = name.includes('直达车') && stops.length > 2 ? `；名为直达车却列了 ${stops.length} 站，资料自相矛盾` : ''
    return [{ relation: r.id, line, kind, name, stops, note: `${kind === 'short' ? '只走全线的一段' : '不停全部车站'}，不进全停站交路${doubt}` }]
  })
  const lines = buildLines(b, routes, relations)
  for (const { line, stations } of ANNOUNCED) {
    for (const zh of stations) if (!lines.find((l) => l.id === line)?.stations.some((id) => b.stations.get(id)?.name.zh === zh)) throw new Error(`${line} 号线缺官方通告里的 ${zh}`)
  }
  const solved = new Set(applied.records.map((r) => r.id))
  const doubts = SUSPECTED.map(({ finding, resolvedBy, resolution }): Finding => (solved.has(resolvedBy) ? { ...finding, kind: 'missing-station-resolved', note: resolution } : finding))
  const { osmBase, query } = source.snapshot
  const sources: Sources = { 'osm-metro': { title: 'OpenStreetMap 线路关系（Overpass 快照）', url: 'https://www.openstreetmap.org/', caveat: `数据截至 ${osmBase}，不代表实时；查询：${query}`, accessed: osmBase.slice(0, 10) }, ...SOURCES, ...evidenceSources(applied), ...applied.sources, ...(berths && { ...berthSources(berths), ...berths.file.sources }) }
  return {
    schema: 'itrain.shanghai-network/1', ...head, origin: { lat: origin.lat, lon: origin.lon }, sources,
    lines: lines.filter((l) => l.mode !== 'maglev'), separateLines: lines.filter((l) => l.mode === 'maglev'),
    stations: [...b.stations.values()], routes, tracks: b.tracks, nameGroups: buildNameGroups(b, routes),
    otherServices, corrections: b.corrections, amendments: amendmentsOf(applied.records, routes), ...moved, findings: [...b.findings, ...doubts],
    unknowns: Object.fromEntries(UNKNOWN_FIELDS.map((key) => [key, { value: null, level: 'unknown', source: 'sh01-design', note: '本次资料没有' }])) as ShanghaiNetwork['unknowns'], // 键来自同一张表
    drivable: DRIVABLE,
  }
}
