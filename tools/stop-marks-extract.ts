// 用法：node --import tsx tools/stop-marks-extract.ts <提取包.osm.pbf> <数据截止日> [--check]
// 从 OpenStreetMap 提取包取出停车处旁边的站台外形，和终点站前方的尾轨，写成仓库内事实子集。提取包只读。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createProjection, packLine } from '../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { ATTRIBUTION, encodeGeo, LICENSE, sourceText, type SourceElement } from './shanghai-source.ts'
import { isPlatform } from './city-platforms.ts'
import { PLATFORMS_URL, TAIL_WAYS } from './stop-marks.ts'
import { readPbf } from './street-pbf.ts'

const [file, dataUntil] = process.argv.slice(2)
if (!file || !dataUntil || !/^\d{4}-\d\d-\d\d$/.test(dataUntil)) throw new Error('请给出提取包和数据截止日')
/** 站台长不过三百多米，停靠点两百米以内碰得到它 */
const NEAR_M = 200
const network = JSON.parse(readFileSync(new URL('../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork, { drawn } = createShanghaiRoutes({ ...network, hash: undefined }), { toLocal } = createProjection(network.origin)
const spots = network.routes.flatMap(({ id, stops }) => stops.map(({ m }) => drawn.route(id).poseAt(m))), tails = new Set(Object.values(TAIL_WAYS).flat())
const pack = readPbf(file, { node: () => false, way: (tags) => isPlatform(tags) || tags.railway === 'subway', relation: () => false }, { south: 30.6, west: 120.8, north: 31.9, east: 122.2 })
const placeOf = (ref: number) => pack.at(ref) ?? (() => { throw new Error(`缺节点 ${ref}`) })()
const isWanted = ({ id, tags, refs }: (typeof pack.ways)[number]): boolean => {
  if (tails.has(id)) return true
  if (!isPlatform(tags)) return false
  const line = refs.map((ref) => toLocal(placeOf(ref)))
  return line.some(({ x, y }) => spots.some((spot) => Math.hypot(spot.x - x, spot.z + y) < NEAR_M))
}
const elements = pack.ways.filter(isWanted).sort((a, b) => a.id - b.id).map(({ id, tags, refs }): SourceElement => ({
  type: 'way', id, tags: Object.fromEntries(['name', 'ref', 'railway', 'public_transport', 'service', 'bridge', 'tunnel', 'layer', 'oneway'].flatMap((key) => (tags[key] === undefined ? [] : [[key, tags[key]]]))),
  marks: refs.flatMap((node, i): [number, number][] => (i === 0 || i === refs.length - 1 ? [[i, node]] : [])),
  line: packLine(refs.map((ref) => encodeGeo(placeOf(ref)))),
}))
const bytes = readFileSync(file), text = sourceText({
  schema: 'itrain.shanghai-source/1', name: 'platforms', attribution: ATTRIBUTION, license: LICENSE,
  snapshot: { file: basename(file), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, osmBase: dataUntil, generator: 'Geofabrik 上海提取包', query: '停靠点 200 米以内的站台外形，和终点站前方的尾轨' }, elements,
})
if (process.argv.includes('--check')) { if (readFileSync(PLATFORMS_URL, 'utf8') !== text) throw new Error('事实子集与提取包不同') } else writeFileSync(PLATFORMS_URL, text)
console.log(`${elements.length} 条，${Buffer.byteLength(text)} 字节`)
