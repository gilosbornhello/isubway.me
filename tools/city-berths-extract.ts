// 用法：node --import tsx tools/city-berths-extract.ts <城市> <提取包.osm.pbf> [--check] [--overture 线段.json]
// 按 data/<城市>/berths.json 的登记，从地图提取包取出要用的股道、渡线和被接上的正线，写成 data/<城市>/source/berths.json。提取包只读，不联网。
// 提取包没收的渡线，给了 --overture 才从那份线段里补；线段用取数脚本从 Overture 公开库按小块取，格式见 city-berths-overture.ts。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import type { CityPack } from '../src/line/city-pack.ts'
import { packLine } from '../src/line/shanghai-geo.ts'
import { overtureElement, overtureNodes, type OvertureNote, type OvertureSegment } from './city-berths-overture.ts'
import { BERTH_NAME, readCityBerthFile, type BerthEvidence } from './city-berths.ts'
import { cityUrl } from './city-network.ts'
import { ATTRIBUTION, encodeGeo, LICENSE, type SourceElement } from './shanghai-source.ts'
import { readPbf } from './street-pbf.ts'

const { positionals: [city, file], values: { check = false, overture: extra } } = parseArgs({ allowPositionals: true, options: { check: { type: 'boolean' }, overture: { type: 'string' } } })
if (!city || !file) throw new Error('请给出城市名和提取包')
const pack = JSON.parse(readFileSync(cityUrl(city, 'pack.json'), 'utf8')) as CityPack, berths = readCityBerthFile(city)
if (!berths) throw new Error(`${city} 没有换股道登记`)
if (createHash('sha256').update(readFileSync(file)).digest('hex') !== pack.extract.sha256) throw new Error('提取包和 pack.json 登记的不是同一份')
const ids = new Set(berths.records.flatMap(({ path }) => path.map(({ way }) => way)))
const joints = new Set(berths.records.flatMap(({ after, before, path }) => [after, before, ...path.flatMap(({ from, to }) => [from, to])]).filter((node) => node !== null))
const near = 1.2, { lat, lon } = pack.origin, map = readPbf(file, { node: () => false, way: ({ railway }) => railway === 'subway' || railway === 'light_rail' || railway === 'monorail', relation: () => false }, { south: lat - near, north: lat + near, west: lon - near, east: lon + near })
const elements = map.ways.filter(({ id, refs }) => ids.has(id) || refs.some((ref) => joints.has(ref))).sort((a, b) => a.id - b.id).map(({ id, tags, refs }): SourceElement => ({
  type: 'way', id, tags: Object.fromEntries(['name', 'railway', 'service', 'bridge', 'tunnel', 'layer', 'oneway'].flatMap((key) => (tags[key] === undefined ? [] : [[key, tags[key]]]))),
  marks: refs.flatMap((node, i): [number, number][] => (i === 0 || i === refs.length - 1 || joints.has(node) ? [[i, node]] : [])),
  line: packLine(refs.map((ref) => { const at = map.at(ref); if (!at) throw new Error(`way/${id} 缺节点 ${ref}`); return encodeGeo(at) })),
}))
const missing = [...ids].filter((id) => !elements.some((own) => own.id === id)).sort((a, b) => a - b), given = extra === undefined ? null : JSON.parse(readFileSync(extra, 'utf8')) as Omit<OvertureNote, 'segments'> & { segments: OvertureSegment[] }
if (missing.length > 0 && !given) throw new Error(`提取包里没有 ${missing.map((id) => `way/${id}`).join('、')}`)
let overture: OvertureNote | undefined
if (given && missing.length > 0) {
  const { segments, ...about } = given, placed = overtureNodes(berths.nodes ?? [])
  for (const node of joints) { const at = map.at(node); if (at) placed.set(node, encodeGeo(at)) }
  const found = missing.map((way) => overtureElement(way, segments, placed))
  elements.push(...found.map(({ element }) => element))
  elements.sort((a, b) => a.id - b.id)
  overture = { ...about, segments: found.map(({ note }) => note) }
}
const { file: _file, relations: _relations, joins: _joins, stops: _stops, strays: _strays, straights: _straights, ...snapshot } = pack.extract
const head: Omit<BerthEvidence, 'elements'> = { schema: 'itrain.city-berth-tracks/1', name: 'berths', attribution: ATTRIBUTION, license: LICENSE, snapshot, note: '换股道登记用到的股道和渡线，和经过接轨点的正线，由 tools/city-berths-extract.ts 照 berths.json 写', ...(overture && { overture }) }
const text = `${JSON.stringify(head, null, 1).replace(/\n\}$/, '')},\n "elements": [\n${elements.map((own) => JSON.stringify(own)).join(',\n')}\n ]\n}\n`, url = cityUrl(city, `${BERTH_NAME}.json`)
if (check) { if (readFileSync(url, 'utf8') !== text) throw new Error('事实子集与提取包不同') } else writeFileSync(url, text)
console.log(`${city}：${elements.length} 段轨道，${Buffer.byteLength(text)} 字节`)
