// 由事实子集构建城市包（水系、快速路、公园、地标）和沿线包（道路、公园、水面、建筑外框）。
import type { Name, Sources } from '../src/line/schema.ts'
import { createProjection, packLine, unpackLine, type Geo, type Pair } from '../src/line/shanghai-geo.ts'
import { BUILDING_FIELDS, type Area, type BuildingRow, type Landmark, type PackHead, type River, type ShanghaiCity, type ShanghaiCorridor } from '../src/line/shanghai-schema.ts'
import { CITY_COVERAGE, CORRIDOR_COVERAGE, LANDMARKS, LANDMARK_DUPLICATES, RIVER_WIDTHS, STOREY_M } from './shanghai-city-facts.ts'
import { SOURCES } from './shanghai-facts.ts'
import { structureOf, type Draft } from './shanghai-network.ts'
import { joinPieces, simplify, type Chain, type Piece } from './shanghai-shape.ts'
import { decodeGeo, type SourceElement, type SourceFile, type SourceName } from './shanghai-source.ts'

type Head = Omit<PackHead, 'hash' | 'origin' | 'sources'>
export type SourceSet = Record<SourceName, SourceFile>

export const TOLERANCE_M = { river: 5, coast: 20, road: 5, park: 2 }
const CORRIDOR_TOLERANCE_M = 0.5
/** 已知层数不足这么多栋时，中位数没有代表性，改用全部建筑的 */
const MIN_KNOWN_LEVELS = 5

export const localOf =(origin: Geo) => {
  const { toLocal } = createProjection(origin)
  return (at: Readonly<Pair>): Pair => {
    const { x, y } = toLocal(decodeGeo(at))
    return [Math.round(x * 100), Math.round(y * 100)]
  }
}
type ToCm = ReturnType<typeof localOf>

const thin = (points: readonly Pair[], toleranceM: number) => packLine(simplify(points, toleranceM * 100))

function pieceOf(e: SourceElement, toCm: ToCm): Piece {
  const first = e.marks?.[0]?.[1], last = e.marks?.at(-1)?.[1]
  if (!e.line || first === undefined || last === undefined) throw new Error(`way/${e.id} 缺坐标或端点`)
  return { way: e.id, first, last, points: unpackLine(e.line).map(toCm) }
}

/** 同一组标签的路段才接在一起，名称、高低、车道数不会串 */
function groupChains<K>(elements: readonly SourceElement[], toCm: ToCm, keyOf: (e: SourceElement) => K): { key: K; chain: Chain }[] {
  const groups = new Map<string, { key: K; pieces: Piece[] }>()
  for (const e of elements) {
    const key = keyOf(e), text = JSON.stringify(key), group = groups.get(text) ?? { key, pieces: [] }
    group.pieces.push(pieceOf(e, toCm))
    groups.set(text, group)
  }
  return [...groups.values()].flatMap(({ key, pieces }) => joinPieces(pieces).map((chain) => ({ key, chain })))
}

function areaOf(e: SourceElement, toCm: ToCm, toleranceM: number): Area {
  const { points, first, last, way } = pieceOf(e, toCm)
  if (first !== last) throw new Error(`way/${way} 应是闭合轮廓`)
  return { name: e.tags['name'] ?? null, way, points: thin(points, toleranceM) }
}

/** 多重轮廓的一个环 */
export function ringOf(line: readonly number[], toCm: ToCm, toleranceM: number, name: string): number[] {
  const points = unpackLine(line).map(toCm)
  if (points.length < 4 || String(points[0]) !== String(points.at(-1))) throw new Error(`${name} 的环没有闭合`)
  return thin(points, toleranceM)
}

/** 同名、同高低的路段接成一条 */
export function roadsOf(elements: readonly SourceElement[], toCm: ToCm, source: string): ShanghaiCity['expressways'] {
  return groupChains(elements, toCm, ({ tags }) => ({ name: tags['name'] ?? '', ref: tags['ref'] ?? null, ...structureOf(tags) }))
    .map(({ key, chain }) => ({ ...key, source, points: thin(chain.points, TOLERANCE_M.road) }))
}

export const sourceEntry = ({ snapshot: { osmBase, query } }: SourceFile, title: string): Sources[string] =>
  ({ title: `OpenStreetMap ${title}（Overpass 快照）`, url: 'https://www.openstreetmap.org/', caveat: `数据截至 ${osmBase}，不代表实时；查询：${query}`, accessed: osmBase.slice(0, 10) })

function sourcesOf(files: SourceSet, names: readonly SourceName[], titles: Partial<Record<SourceName, string>>): Sources {
  const entries = names.map((name) => [`osm-${name}`, sourceEntry(files[name], titles[name] ?? name)] as const)
  return { ...Object.fromEntries(entries), 'sh01-design': SOURCES['sh01-design'] ?? { title: '', url: '', caveat: '', accessed: '' } }
}

function riverOf(water: readonly SourceElement[], toCm: ToCm, id: River['id'], names: readonly string[], name: Name): River {
  const own = water.filter((e) => e.tags['waterway'] === 'river' && names.includes(e.tags['name'] ?? ''))
  const [chain, ...rest] = joinPieces(own.map((e) => pieceOf(e, toCm)))
  if (!chain || rest.length > 0) throw new Error(`${name.zh} 没有连成一条，断成 ${rest.length + 1} 段`)
  return { id, name, aliases: names.filter((n) => n !== name.zh), points: thin(chain.points, TOLERANCE_M.river), ways: chain.ways, widthM: RIVER_WIDTHS[id] }
}

export const isStop =({ tags }: SourceElement) => Boolean(tags['public_transport'] ?? tags['railway'] ?? tags['highway'] ?? tags['bus'])
const positive = (text: string | undefined) => (text && /^\d+(\.\d+)?( ?m)?$/.test(text) && parseFloat(text) > 0 ? parseFloat(text) : null)

function landmarksOf(files: SourceSet, toCm: ToCm): Landmark[] {
  const byId = new Map([...files.blocks.elements, ...files.anchors.elements].map((e) => [`${e.type}/${e.id}`, e]))
  // 快照里每个不是车站、公交站的同名要素都要有交代，不能悄悄丢掉
  const listed = new Set([...LANDMARKS.map((l) => l.osm), ...LANDMARK_DUPLICATES.map((d) => d.osm)])
  const unlisted = files.anchors.elements.filter((e) => !isStop(e) && !listed.has(`${e.type}/${e.id}`))
  if (unlisted.length > 0) throw new Error(`地标候选没有登记去向：${unlisted.map((e) => `${e.type}/${e.id} ${e.tags['name']}`).join('；')}`)
  const unknown = (note: string) => ({ value: null, level: 'unknown' as const, source: 'sh01-design', note })
  return LANDMARKS.map(({ id, name, kind, osm, note }): Landmark => {
    if (!osm) return { id, name, kind, at: null, osm, heightM: unknown('没有资料'), levels: unknown('没有资料'), level: 'unknown', source: 'sh01-design', note }
    const e = byId.get(osm)
    if (!e || isStop(e)) throw new Error(`地标 ${id} 的 ${osm} 不存在或是车站`)
    const corners = e.box ? [toCm([e.box[0], e.box[1]]), toCm([e.box[2], e.box[3]])] : e.at ? [toCm(e.at)] : []
    const [a, b = a] = corners
    if (!a || !b) throw new Error(`地标 ${id} 没有坐标`)
    const source = e.box ? 'osm-blocks' : 'osm-anchors', heightM = positive(e.tags['height']), levels = positive(e.tags['building:levels'])
    return {
      id, name, kind, at: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)], osm, level: 'public', source, note,
      heightM: heightM === null ? unknown('快照没有高度标签') : { value: heightM, level: 'public', source },
      levels: levels === null ? unknown('快照没有层数标签') : { value: levels, level: 'public', source },
    }
  })
}

export function buildCity(files: SourceSet, origin: Geo, head: Head): Draft<ShanghaiCity> {
  const toCm = localOf(origin), water = files.water.elements, arteries = files.arteries.elements
  return {
    schema: 'itrain.shanghai-city/1', ...head, origin: { lat: origin.lat, lon: origin.lon },
    sources: sourcesOf(files, ['water', 'arteries', 'anchors', 'blocks'], { water: '江河与海岸线', arteries: '快速路与公园', anchors: '地标', blocks: '沿线建筑' }),
    toleranceM: TOLERANCE_M,
    rivers: [
      riverOf(water, toCm, 'huangpu', ['黄浦江'], { zh: '黄浦江', en: 'Huangpu River' }),
      riverOf(water, toCm, 'suzhou-creek', ['苏州河', '吴淞江'], { zh: '苏州河', en: 'Suzhou Creek' }),
    ],
    coast: joinPieces(water.filter((e) => e.tags['natural'] === 'coastline').map((e) => pieceOf(e, toCm))).map(({ ways, points }) => {
      const thinned = simplify(points, TOLERANCE_M.coast * 100)
      return { closed: thinned.length > 3 && String(thinned[0]) === String(thinned.at(-1)), points: packLine(thinned), ways }
    }),
    expressways: roadsOf(arteries.filter((e) => e.tags['highway']), toCm, 'osm-arteries'),
    parks: arteries.filter((e) => e.tags['leisure'] === 'park').map((e) => areaOf(e, toCm, TOLERANCE_M.park)),
    landmarks: landmarksOf(files, toCm), coverage: CITY_COVERAGE,
  }
}

const median = (list: readonly number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 1

function buildingsOf(elements: readonly SourceElement[], toCm: ToCm): ShanghaiCorridor['buildings'] {
  const standing = elements.filter((e) => !/拆除/.test(e.tags['note'] ?? ''))
  const kinds = [...new Set(standing.map((e) => e.tags['building'] ?? 'yes'))].sort()
  const names: Record<string, string> = {}
  const rows = standing.map((e): BuildingRow => {
    if (!e.box) throw new Error(`建筑 ${e.id} 没有外框`)
    const [w, s] = toCm([e.box[0], e.box[1]]), [east, n] = toCm([e.box[2], e.box[3]]), name = e.tags['name'] ?? e.tags['name:zh']
    if (name) names[e.id] = name
    return [e.id, Math.round((w + east) / 2), Math.round((s + n) / 2), east - w, n - s, kinds.indexOf(e.tags['building'] ?? 'yes'), positive(e.tags['building:levels']), positive(e.tags['height'])]
  })
  const known = rows.flatMap(([, , , , , kind, levels]) => (levels === null ? [] : [{ kind, levels }]))
  const overall = median(known.map((k) => k.levels))
  const typicalLevels = kinds.map((_, kind) => {
    const own = known.filter((k) => k.kind === kind).map((k) => k.levels)
    return own.length >= MIN_KNOWN_LEVELS ? median(own) : overall
  })
  return {
    fields: [...BUILDING_FIELDS], kinds, typicalLevels, storeyM: STOREY_M, names, rows,
    note: '只有正南北的外框，楼形、朝向为推定；没有高度标签的，高度按层数乘层高推定；没有层数的，用同类已知层数的中位数推定',
  }
}

export function buildCorridor(files: SourceSet, origin: Geo, head: Head): Draft<ShanghaiCorridor> {
  const toCm = localOf(origin), { elements } = files.corridor
  const range = /way\["building"\]\(([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)/.exec(files.blocks.snapshot.query)?.slice(1).map(Number)
  const [south, west, north, east] = range ?? []
  if (!south || !west || !north || !east) throw new Error('读不出建筑查询范围')
  const { toLocal } = createProjection(origin), sw = toLocal({ lat: south, lon: west }), ne = toLocal({ lat: north, lon: east })
  const [westM, southM, eastM, northM] = [sw.x, sw.y, ne.x, ne.y].map(Math.round)
  if (westM === undefined || southM === undefined || eastM === undefined || northM === undefined) throw new Error('范围换算失败')
  return {
    schema: 'itrain.shanghai-corridor/1', ...head, origin: { lat: origin.lat, lon: origin.lon },
    sources: sourcesOf(files, ['corridor', 'blocks'], { corridor: '三站沿线道路、公园与水面', blocks: '三站沿线建筑外框' }),
    toleranceM: CORRIDOR_TOLERANCE_M, buildingBounds: { westM, southM, eastM, northM },
    roads: groupChains(elements.filter((e) => e.tags['highway']), toCm, ({ tags }) => ({ name: tags['name'] ?? '', ref: tags['ref'] ?? null, roadClass: tags['highway'] ?? '', lanes: positive(tags['lanes']), ...structureOf(tags) }))
      .map(({ key, chain }) => ({ ...key, source: 'osm-corridor', points: thin(chain.points, CORRIDOR_TOLERANCE_M) })),
    parks: elements.filter((e) => e.tags['leisure'] === 'park').map((e) => areaOf(e, toCm, CORRIDOR_TOLERANCE_M)),
    water: elements.filter((e) => e.tags['natural'] === 'water').map((e) => areaOf(e, toCm, CORRIDOR_TOLERANCE_M)),
    buildings: buildingsOf(files.blocks.elements, toCm), coverage: CORRIDOR_COVERAGE,
  }
}
