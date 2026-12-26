// 用法：node --import tsx tools/shanghai-berths-extract.ts <提取包.osm.pbf> <数据截止日> [--check]
// 按 data/shanghai/berths.json 的登记，从 OpenStreetMap 提取包取出要用的站线、渡线和被接上的正线，写成仓库内事实子集。提取包只读。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { packLine } from '../src/line/shanghai-geo.ts'
import { BERTH_EVIDENCE_URL, readBerthFile } from './shanghai-berths.ts'
import { ATTRIBUTION, encodeGeo, LICENSE, sourceText, type SourceElement } from './shanghai-source.ts'
import { readPbf } from './street-pbf.ts'

const [file, dataUntil] = process.argv.slice(2)
if (!file || !dataUntil || !/^\d{4}-\d\d-\d\d$/.test(dataUntil)) throw new Error('请给出提取包和数据截止日')
const { records } = readBerthFile(), legs = records.flatMap(({ path }) => path), ids = new Set(legs.map(({ way }) => way))
const joints = new Set(records.flatMap(({ after, before, path }) => [after, before, ...path.flatMap(({ from, to }) => [from, to])]).filter((node) => node !== null))
const pack = readPbf(file, { node: () => false, way: ({ railway }) => railway === 'subway', relation: () => false }, { south: 30.6, west: 120.8, north: 31.9, east: 122.2 })
const elements = pack.ways.filter(({ id, refs }) => ids.has(id) || refs.some((ref) => joints.has(ref))).sort((a, b) => a.id - b.id).map(({ id, tags, refs }): SourceElement => ({
  type: 'way', id, tags: Object.fromEntries(['name', 'railway', 'service', 'bridge', 'tunnel', 'layer', 'oneway'].flatMap((key) => (tags[key] === undefined ? [] : [[key, tags[key]]]))),
  marks: refs.flatMap((node, i): [number, number][] => (i === 0 || i === refs.length - 1 || joints.has(node) ? [[i, node]] : [])),
  line: packLine(refs.map((ref) => { const at = pack.at(ref); if (!at) throw new Error(`way/${id} 缺节点 ${ref}`); return encodeGeo(at) })),
}))
const bytes = readFileSync(file), text = sourceText({
  schema: 'itrain.shanghai-source/1', name: 'berths', attribution: ATTRIBUTION, license: LICENSE,
  snapshot: { file: basename(file), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, osmBase: dataUntil, generator: 'Geofabrik 上海提取包', query: '登记用到的地铁轨道，和经过接轨点的地铁轨道' }, elements,
})
if (process.argv.includes('--check')) { if (readFileSync(BERTH_EVIDENCE_URL, 'utf8') !== text) throw new Error('事实子集与提取包不同') } else writeFileSync(BERTH_EVIDENCE_URL, text)
console.log(`${elements.length} 段轨道，${Buffer.byteLength(text)} 字节`)
