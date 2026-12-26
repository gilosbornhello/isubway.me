// 把 Overture 的几层拼成和提取包一样的形状，后面的步骤不用分来源。文件由 tools/street-overture.py 取得，是下载来的，用之前先核对。
import { readFileSync } from 'node:fs'
import { cityProjection, packLine, type Geo } from '../src/line/shanghai-geo.ts'
import type { OsmMember, OsmNode, OsmPack, OsmRelation, OsmWay, Tags } from './street-pbf.ts'
import { lineRunsOf, runsOf, type Supplement } from './street-supplement.ts'

type Between = readonly [number, number] | null | undefined
interface Flags { values: string[]; between?: Between }
interface Rule<T> { value: T; between?: Between }
interface Access { access_type: string; when?: { heading?: string | null; during?: string | null; using?: string[] | null; mode?: string[] | null; recognized?: string[] | null; vehicle?: unknown } | null; between?: Between }
interface Segment {
  id: string; subtype: string; class?: string; subclass?: string; name?: string; line: number[]
  connectors?: { connector_id: string; at: number }[]; road_flags?: Flags[]; rail_flags?: Flags[]; width_rules?: Rule<number>[]; level_rules?: Rule<number>[]; access_restrictions?: Access[]
}
interface Feature { id: string; layer: string; kind?: string; level?: number; name?: string; tags?: Record<string, string>; point?: number[]; line?: number[]; pieces?: number[][][] }
interface Mapped { id: string; height?: number; floors?: number; subtype?: string; kind?: string; level?: number; name?: string; pieces?: number[][][] }

export interface RailPiece { points: Geo[]; structure: 'underground' | 'elevated' | 'surface'; isMain: boolean; name: string | undefined; /** 轻轨、单轨、旅客自动输送系统 */ isLight?: true }
/** 没有线网包的城市，从同一批数据里取的轨道和车站 */
export interface Rails { pieces: RailPiece[]; stations: { name: string; at: Geo }[] }
export interface GeoArea { south: number; west: number; north: number; east: number }

const isUuid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{32,36}$/.test(id)
const isFlat = (list: unknown): list is number[] => Array.isArray(list) && list.length % 2 === 0 && list.every(Number.isSafeInteger)
export function* rowsOf<T extends { id: string }>(path: string): Generator<T> {
  const text = readFileSync(path, 'utf8')
  for (let from = 0, to = text.indexOf('\n'); to >= 0; from = to + 1, to = text.indexOf('\n', from)) {
    const row = JSON.parse(text.slice(from, to)) as T & Partial<Feature>
    if (!isUuid(row.id) || row.line && !isFlat(row.line) || row.point && !isFlat(row.point) || row.pieces && !row.pieces.every((rings) => rings.every(isFlat))) throw new Error('Overture 数据的格式不对')
    yield row
  }
}
/** 一层分几次取的，挨着的地方两份都有同一个要素，留先读到的。一份之内编号本来就会重复，不动 */
export function* rowsIn<T extends { id: string }>(paths: string | readonly string[]): Generator<T> {
  const list = [paths].flat(), seen = new Set<string>()
  for (const [i, path] of list.entries()) {
    const own = new Set<string>()
    for (const row of rowsOf<T>(path)) {
      if (seen.has(row.id)) continue
      if (i < list.length - 1) own.add(row.id)
      yield row
    }
    for (const id of own) seen.add(id)
  }
}
const geoAt = (flat: readonly number[], i: number): Geo => ({ lat: (flat[i * 2] ?? 0) / 1e7, lon: (flat[i * 2 + 1] ?? 0) / 1e7 })
const geosOf = (flat: readonly number[]): Geo[] => Array.from({ length: flat.length / 2 }, (_, i) => geoAt(flat, i))
const holds = (between: Between, at: number): boolean => !between || between[0] <= at && at <= between[1]
/** 一段一段给的规则，后写的盖住先写的 */
const ruleAt = <T>(rules: readonly Rule<T>[] | undefined, at: number): T | undefined => rules?.filter(({ between }) => holds(between, at)).at(-1)?.value
const flagsAt = (flags: readonly Flags[] | undefined, at: number): Set<string> => new Set(flags?.filter(({ between }) => holds(between, at)).flatMap(({ values }) => values))

interface Piece { from: number; to: number; middle: number }
/** 在规则变化的地方断开。那些地方原本就是两条路相接的点，所以取最近的一个折点 */
export function piecesOf(line: readonly number[], rules: readonly ({ between?: Between }[] | undefined)[]): { along: number[]; pieces: Piece[] } {
  const geos = geosOf(line), wide = Math.cos((geos[0]?.lat ?? 0) * Math.PI / 180), along = [0]
  geos.forEach((b, i) => { const a = geos[i - 1]; if (a) along.push((along[i - 1] ?? 0) + Math.hypot(b.lat - a.lat, (b.lon - a.lon) * wide)) })
  const whole = along.at(-1) || 1, nearest = (at: number) => along.reduce((best, own, i) => (Math.abs(own / whole - at) < Math.abs((along[best] ?? 0) / whole - at) ? i : best), 0)
  const cuts = [...new Set([0, geos.length - 1, ...rules.flatMap((own) => own ?? []).flatMap(({ between }) => between ?? []).map(nearest)])].sort((a, b) => a - b)
  return { along: along.map((own) => own / whole), pieces: cuts.slice(1).map((to, i) => { const from = cuts[i] ?? 0; return { from, to, middle: ((along[from] ?? 0) + (along[to] ?? 0)) / 2 / whole } }) }
}

const NOT_YET = ['is_under_construction', 'is_abandoned']
/** 只看对所有车、所有时候都成立的：反向不让走就是单行 */
function onewayAt(rules: readonly Access[] | undefined, at: number): string | undefined {
  const shut = (heading: string) => (rules ?? []).some(({ access_type: own, when, between }) => own === 'denied' && when?.heading === heading && !when.during && !when.using && !when.mode && !when.recognized && !when.vehicle && holds(between, at))
  return shut('backward') ? 'yes' : shut('forward') ? '-1' : undefined
}
const isPrivate = (rules: readonly Access[] | undefined, at: number): boolean => (rules ?? []).some(({ when, between }) => !when?.mode && when?.recognized?.includes('as_private') === true && holds(between, at))
const SUBCLASS: Readonly<Record<string, Tags>> = { crosswalk: { footway: 'crossing' }, sidewalk: { footway: 'sidewalk' }, cycle_crossing: { cycleway: 'crossing' }, parking_aisle: { service: 'parking_aisle' }, driveway: { service: 'driveway' }, alley: { service: 'alley' } }

/** 等级不明的路不收：说不清是路还是别的，其中还有另一家来源的 */
export function roadTags(own: Segment, at: number): Tags | null {
  const flags = flagsAt(own.road_flags, at)
  if (own.subtype !== 'road' || !own.class || own.class === 'unknown' || NOT_YET.some((flag) => flags.has(flag))) return null
  const tags: Record<string, string> = { ...SUBCLASS[own.subclass ?? ''], highway: own.class + (own.subclass === 'link' || flags.has('is_link') ? '_link' : '') }
  const oneway = onewayAt(own.access_restrictions, at), layer = ruleAt(own.level_rules, at), width = ruleAt(own.width_rules, at)
  if (own.name) tags['name'] = own.name
  if (flags.has('is_bridge')) tags['bridge'] = 'yes'
  if (flags.has('is_tunnel')) tags['tunnel'] = 'yes'
  if (flags.has('is_indoor')) tags['indoor'] = 'yes'
  if (oneway) tags['oneway'] = oneway
  if (layer) tags['layer'] = String(layer)
  if (width) tags['width'] = String(width)
  if (isPrivate(own.access_restrictions, at)) tags['access'] = 'private'
  return tags
}

/** 有些楼只归了大类 */
const BY_SUBTYPE: Readonly<Record<string, string>> = { residential: 'residential', commercial: 'commercial', industrial: 'industrial', education: 'school', medical: 'hospital', religious: 'religious', civic: 'civic', transportation: 'transportation', outbuilding: 'shed', service: 'service' }
const buildingTags = ({ subtype, kind, height, floors, level, name }: Mapped): Tags => ({
  building: kind ?? BY_SUBTYPE[subtype ?? ''] ?? 'yes', ...(name ? { name } : {}), ...(level ? { layer: String(level) } : {}), ...(height ? { height: String(height) } : {}), ...(floors ? { 'building:levels': String(floors) } : {}),
})

/** 股道写成和提取包一样的标签。在建、停用和有轨电车不收；归谁 Overture 没带，留着不写 */
const RAIL_CLASS: Readonly<Record<string, string>> = { subway: 'subway', light_rail: 'light_rail', monorail: 'monorail', standard_gauge: 'rail', broad_gauge: 'rail' }
function railTags(own: Segment, at: number): Tags | null {
  const flags = flagsAt(own.rail_flags, at), kind = RAIL_CLASS[own.class ?? ''], layer = ruleAt(own.level_rules, at)
  if (!kind || flags.has('is_disused') || NOT_YET.some((flag) => flags.has(flag))) return null
  return { railway: kind, ...(own.name ? { name: own.name } : {}), ...(flags.has('is_bridge') ? { bridge: 'yes' } : {}), ...(flags.has('is_tunnel') ? { tunnel: 'yes' } : {}), ...(layer ? { layer: String(layer) } : {}) }
}

export interface OverturePaths { segment: string | readonly string[]; base: string | readonly string[]; mapped: string | readonly string[] }
/** 轨道和车站，要先读。给了 lines 就照线路关系认正线，不给就看 Overture 的客运标记：那个标记各城标得不全 */
export function readRails({ segment, base }: Pick<OverturePaths, 'segment' | 'base'>, without: readonly GeoArea[], lines: Supplement | null = null): Rails {
  const pieces: RailPiece[] = [], stations = new Map<string, { name: string; at: Geo }[]>(), light: Rails['stations'] = []
  const isOut = ({ lat, lon }: Geo) => without.some((box) => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east)
  for (const own of rowsIn<Segment>(segment)) {
    // 有的地铁按干线铁路画（广州 18、22 号线），照线路关系认的时候也要看
    const isSubway = own.class === 'subway'
    if (own.subtype !== 'rail' || !isSubway && !lines || isOut(geoAt(own.line, 0))) continue
    const geos = geosOf(own.line)
    for (const { from, to, middle } of piecesOf(own.line, [own.rail_flags]).pieces) {
      const flags = flagsAt(own.rail_flags, middle)
      if (NOT_YET.some((flag) => flags.has(flag)) || flags.has('is_disused')) continue
      const structure = flags.has('is_tunnel') ? 'underground' : flags.has('is_bridge') ? 'elevated' : 'surface'
      if (!lines) pieces.push({ points: geos.slice(from, to + 1), structure, isMain: flags.has('is_passenger'), name: own.name })
      else for (const run of lineRunsOf(geos, from, to, lines)) if (isSubway || run.line !== null) pieces.push({ points: geos.slice(run.from, run.to + 1), structure, isMain: run.line !== null, name: run.line ?? own.name, ...(own.class === 'light_rail' || own.class === 'monorail' ? { isLight: true as const } : {}) })
    }
  }
  for (const own of rowsIn<Feature>(base)) {
    const flat = own.point ?? own.pieces?.[0]?.[0]
    const isLight = lines !== null && own.kind === 'railway_station' && /^(light_rail|monorail)$/.test(own.tags?.['station'] ?? (own.tags?.['monorail'] === 'yes' ? 'monorail' : ''))
    if (own.kind !== 'subway_station' && !isLight || own.tags?.['railway'] !== 'station' || !flat || isOut(geoAt(flat, 0))) continue
    const geos = geosOf(flat), at = { lat: geos.reduce((sum, p) => sum + p.lat, 0) / geos.length, lon: geos.reduce((sum, p) => sum + p.lon, 0) / geos.length }, name = own.name ?? '', list = stations.get(name) ?? []
    if (isLight) { light.push({ name, at }); continue }
    // 换乘站常常一条线一个点
    if (!list.some((other) => Math.hypot(other.at.lat - at.lat, other.at.lon - at.lon) < 0.0005)) stations.set(name, [...list, { name, at }])
  }
  const all = [...stations.values()].flat()
  // 轻轨的站只看轻轨的线，不然地铁边上的有轨电车站也会进来；和地铁同站的不重复
  const beside = besideMain(light, pieces.filter(({ isLight }) => isLight)).filter(({ name, at }) => !all.some((own) => own.name === name && Math.hypot(own.at.lat - at.lat, own.at.lon - at.lon) < 0.0005))
  return { pieces, stations: lines ? [...besideMain(all, pieces), ...beside] : all }
}

const RAIL_LINE = /^(rail|subway|light_rail|monorail|tram|narrow_gauge|construction|disused|abandoned)$/
const BESIDE_DEG = 0.002
/** 别的城市的站、没写名字的重复点去掉。约 200 m */
function besideMain(stations: Rails['stations'], pieces: readonly RailPiece[]): Rails['stations'] {
  const near = new Set<string>(), cell = ({ lat, lon }: Geo): [number, number] => [Math.floor(lat / BESIDE_DEG), Math.floor(lon / BESIDE_DEG)]
  for (const { points, isMain } of pieces) if (isMain) points.forEach((b, i) => {
    const a = points[i - 1] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.lat - a.lat, b.lon - a.lon) / BESIDE_DEG * 2))
    for (let k = 0; k <= count; k++) {
      const [row, column] = cell({ lat: a.lat + (b.lat - a.lat) * k / count, lon: a.lon + (b.lon - a.lon) * k / count })
      for (const di of [-1, 0, 1]) for (const dj of [-1, 0, 1]) near.add(`${row + di},${column + dj}`)
    }
  })
  return stations.filter(({ name, at }) => name !== '' && near.has(cell(at).join()))
}

export function readOverture(paths: OverturePaths, isNear: (geos: readonly Geo[]) => boolean, supplement: Supplement | null = null, withRails = false, /** 大片空地另有远近 */ isNearGround: (geos: readonly Geo[], tags: Tags) => boolean = () => false): OsmPack {
  const places: Geo[] = [], nodes: OsmNode[] = [], ways: OsmWay[] = [], relations: OsmRelation[] = [], connectors = new Map<string, number>()
  /** 车行路和人行路上的点按坐标记下来，信号灯和过街要认得自己在哪条路上 */
  const onRoad = new Map<string, number>(), keyOf = (flat: readonly number[], i: number) => `${flat[i * 2]},${flat[i * 2 + 1]}`
  const nodeAt = (geo: Geo): number => places.push(geo)
  let last = 0
  for (const own of rowsIn<Segment>(paths.segment)) {
    const isRail = own.subtype === 'rail'
    if (own.subtype !== 'road' && !(withRails && isRail)) continue
    const geos = geosOf(own.line)
    if (!isNear(geos)) continue
    const { along, pieces } = piecesOf(own.line, isRail ? [own.rail_flags, own.level_rules] : [own.road_flags, own.level_rules, own.width_rules, own.access_restrictions]), ids: (number | undefined)[] = geos.map(() => undefined)
    // 相接的点两条路共用一个编号，别处哪怕坐标相同也不相接：上下两层的路常有这种事
    for (const { connector_id: id, at } of own.connectors ?? []) {
      const i = along.reduce((best, m, k) => (Math.abs(m - at) < Math.abs((along[best] ?? 0) - at) ? k : best), 0), geo = geos[i]
      if (!geo) continue
      const node = connectors.get(id) ?? nodeAt(geo)
      connectors.set(id, node)
      ids[i] = node
    }
    const refs = ids.map((id, i) => id ?? nodeAt(geos[i] ?? { lat: 0, lon: 0 })), isDrive = !['footway', 'path', 'steps', 'pedestrian', 'cycleway', 'bridleway'].includes(own.class ?? '')
    if (!isRail) refs.forEach((node, i) => { const key = keyOf(own.line, i); if (isDrive || !onRoad.has(key)) onRoad.set(key, node) })
    for (const { from, to, middle } of pieces) {
      const tags = isRail ? railTags(own, middle) : roadTags(own, middle)
      if (tags) for (const run of runsOf(geos, from, to, own.class ?? '', supplement)) ways.push({ id: ++last, tags: { ...tags, ...run.tags }, refs: refs.slice(run.from, run.to + 1) })
    }
  }
  for (const { lat, lon, tags } of supplement?.entrances ?? []) if (isNear([{ lat, lon }])) nodes.push({ id: nodeAt({ lat, lon }), lat, lon, tags })
  const addArea = (tags: Tags, pieces: readonly (readonly number[][])[]): void => {
    const closed = (flat: readonly number[]): number[] => { const refs = geosOf(flat).map(nodeAt); return [...refs, refs[0] ?? 0] }
    const [only] = pieces
    if (pieces.length === 1 && only?.length === 1 && only[0]) { ways.push({ id: ++last, tags, refs: closed(only[0]) }); return }
    const members: OsmMember[] = pieces.flatMap((rings) => rings.map((flat, i) => { ways.push({ id: ++last, tags: {}, refs: closed(flat) }); return { type: 'way' as const, ref: last, role: i === 0 ? 'outer' : 'inner' } }))
    relations.push({ id: ++last, tags: { ...tags, type: 'multipolygon' }, members })
  }
  const areas = new Map<string, { tags: Tags; pieces: number[][][] }>()
  for (const own of rowsIn<Feature>(paths.base)) {
    const tags: Tags = { ...own.tags, ...(own.name ? { name: own.name } : {}), ...(own.level ? { layer: String(own.level) } : {}) }
    if (own.point) {
      const geo = geoAt(own.point, 0)
      if (isNear([geo])) nodes.push({ id: onRoad.get(keyOf(own.point, 0)) ?? nodeAt(geo), ...geo, tags })
    // 桥和隧道在这一层又各画一条线，带着路和股道的标记。路和股道已经从 segment 读了，再收就叠成两条
    } else if (own.line) { const geos = geosOf(own.line); if (tags['highway'] === undefined && !RAIL_LINE.test(tags['railway'] ?? '') && isNear(geos)) ways.push({ id: ++last, tags: { ...tags, area: 'no' }, refs: geos.map(nodeAt) }) }
    // 同一个要素可能同时算用地和水面，合成一个
    else if (own.pieces && [geosOf(own.pieces.flatMap(([outer]) => outer ?? []))].some((geos) => isNear(geos) || isNearGround(geos, tags))) { const key = JSON.stringify(own.pieces); areas.set(key, { tags: { ...areas.get(key)?.tags, ...tags }, pieces: own.pieces }) }
  }
  for (const { tags, pieces } of areas.values()) addArea(tags, pieces)
  for (const own of rowsIn<Mapped>(paths.mapped)) if (own.pieces && isNear(geosOf(own.pieces[0]?.[0] ?? []))) addArea(buildingTags(own), own.pieces)
  return { nodes, ways, relations, at: (id) => places[id - 1] ?? null }
}

/** 写成线网包里轨道和车站那一部分的样子 */
export interface RailMap {
  schema: 'itrain.rails/1'; attribution: string; license: string; origin: Geo
  tracks: { structure: RailPiece['structure']; isMain: boolean; name?: string; points: number[] }[]
  /** x 向东、z 向南，米 */
  stops: { name: string; x: number; z: number; isOpen: boolean }[]
}
const OPEN_AT_M = 60
export function railMapOf({ pieces, stations }: Rails, origin: Geo, attribution: string, license: string): RailMap {
  const { toLocal } = cityProjection(origin), open: { x: number; y: number }[] = []
  const tracks = pieces.map(({ points, structure, isMain, name }) => {
    const local = points.map(toLocal)
    if (isMain && structure !== 'underground') local.forEach((b, i) => { const a = local[i - 1] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20)); for (let k = 1; k <= count; k++) open.push({ x: a.x + (b.x - a.x) * k / count, y: a.y + (b.y - a.y) * k / count }) })
    return { structure, isMain, ...(name ? { name } : {}), points: packLine(local.map(({ x, y }) => [Math.round(x * 100), Math.round(y * 100)])) }
  })
  return {
    schema: 'itrain.rails/1', attribution, license, origin, tracks,
    stops: stations.map(({ name, at }) => { const { x, y } = toLocal(at); return { name, x: Math.round(x), z: Math.round(-y), isOpen: open.some((p) => Math.hypot(p.x - x, p.y - y) < OPEN_AT_M) } }),
  }
}
