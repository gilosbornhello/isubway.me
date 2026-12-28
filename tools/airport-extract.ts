// 用法：node --import tsx tools/airport-extract.ts <提取包.osm.pbf> <数据截止日> [--check]
// 市域机场线不在原来的地铁快照里。从 OpenStreetMap 提取包取出它两个方向的线路关系、停靠点、走过的轨道、停靠点旁边的站台外形，和两座终点站前方的尾轨，写成仓库内事实子集。提取包只读，原来的快照不改。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createProjection, packLine } from '../src/line/shanghai-geo.ts'
import { AIRPORT_TAILS } from './airport-lines.ts'
import { isPlatform } from './city-platforms.ts'
import { ATTRIBUTION, encodeGeo, LICENSE, sourceText, type SourceElement } from './shanghai-source.ts'
import { readPbf, type Tags } from './street-pbf.ts'

export const AIRPORT_SOURCE_URL = new URL('../data/shanghai/source/supplements/airport.json', import.meta.url)
/** 已经载客的两个方向。去浦东3号航站楼、上海东站的一段在建，不在这两个关系里 */
const RELATIONS = [16404066, 18468815]
/** 站台长不过三百多米，停靠点两百米以内碰得到它 */
const NEAR_M = 200
const KEPT = ['name', 'name:zh', 'name:en', 'ref', 'type', 'route', 'from', 'to', 'from:en', 'to:en', 'start_date', 'railway', 'service', 'usage', 'bridge', 'tunnel', 'layer', 'maxspeed', 'electrified', 'voltage', 'frequency', 'gauge', 'public_transport', 'oneway']
const kept = (tags: Tags): Record<string, string> => Object.fromEntries(KEPT.flatMap((key) => (tags[key] === undefined ? [] : [[key, tags[key]]])))

const [file, dataUntil] = process.argv.slice(2)
if (!file || !dataUntil || !/^\d{4}-\d\d-\d\d$/.test(dataUntil)) throw new Error('请给出提取包和数据截止日')
const pack = readPbf(file, {
  node: (tags) => tags['public_transport'] === 'stop_position' || tags['railway'] === 'stop', way: (tags) => tags['railway'] === 'rail' || isPlatform(tags), relation: ({ type, route, ref }) => type === 'route' && route === 'train' && ref === '市域机场线',
}, { south: 30.6, west: 120.8, north: 31.9, east: 122.2 })
const geoOf = (id: number) => { const at = pack.at(id); if (!at) throw new Error(`缺节点 ${id}`); return encodeGeo(at) }
const relations = RELATIONS.map((id) => pack.relations.find((own) => own.id === id) ?? (() => { throw new Error(`提取包里没有关系 ${id}`) })())
if (relations.length !== pack.relations.length) throw new Error(`这条线现在有 ${pack.relations.length} 个关系，登记的是 ${RELATIONS.length} 个，先核对再取`)
const stops = new Set(relations.flatMap(({ members }) => members.filter(({ type }) => type === 'node').map(({ ref }) => ref)))
const ways = new Set(relations.flatMap(({ members }) => members.filter(({ type, role }) => type === 'way' && !role.startsWith('platform')).map(({ ref }) => ref)))
const spots = [...stops].map((id) => pack.at(id)).filter((at) => at !== null), tails = new Set<number>(Object.values(AIRPORT_TAILS).flat())
/** 换线站里别的线的站台也会收进来，算停车点时按离轨道多远再挑 */
const isNear = (refs: readonly number[]): boolean => spots.some((spot) => { const { toLocal } = createProjection(spot); return refs.some((ref) => { const at = pack.at(ref); if (!at) return false; const { x, y } = toLocal(at); return Math.hypot(x, y) < NEAR_M }) })
const isWanted = ({ id, tags, refs }: (typeof pack.ways)[number]): boolean => ways.has(id) || tails.has(id) || (isPlatform(tags) && isNear(refs))
const elements: SourceElement[] = [
  ...relations.map(({ id, tags, members }): SourceElement => ({ type: 'relation', id, tags: kept(tags), stops: members.filter(({ type }) => type === 'node').map(({ ref, role }) => [ref, role]), ways: members.filter(({ type, ref }) => type === 'way' && ways.has(ref)).map(({ ref }) => ref) })),
  ...[...stops].sort((a, b) => a - b).map((id): SourceElement => { const own = pack.nodes.find((node) => node.id === id); if (!own) throw new Error(`停靠点 ${id} 没有标签`); return { type: 'node', id, tags: kept(own.tags), at: geoOf(id) } }),
  ...pack.ways.filter(isWanted).sort((a, b) => a.id - b.id).map(({ id, tags, refs }): SourceElement => ({
    type: 'way', id, tags: kept(tags), marks: refs.flatMap((node, i): [number, number][] => (i === 0 || i === refs.length - 1 || stops.has(node) ? [[i, node]] : [])), line: packLine(refs.map(geoOf)),
  })),
]
const bytes = readFileSync(file), text = sourceText({
  schema: 'itrain.shanghai-source/1', name: 'airport', attribution: ATTRIBUTION, license: LICENSE,
  snapshot: { file: basename(file), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, osmBase: dataUntil, generator: 'Geofabrik 上海提取包', query: `线路关系 ${RELATIONS.join('、')}（市域机场线两个方向）和它们的停靠点、轨道，停靠点 ${NEAR_M} 米以内的站台外形，终点站前方的尾轨` }, elements,
})
if (process.argv.includes('--check')) { if (readFileSync(AIRPORT_SOURCE_URL, 'utf8') !== text) throw new Error('事实子集与提取包不同') } else writeFileSync(AIRPORT_SOURCE_URL, text)
console.log(`${relations.length} 个方向，${stops.size} 个停靠点，${ways.size} 段轨道，${Buffer.byteLength(text)} 字节`)
