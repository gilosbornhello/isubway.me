// 原始快照 → 仓库内事实子集。只删无关标签和站台面，不改坐标，不改顺序。
import { packLine, type Geo, type Pair } from '../src/line/shanghai-geo.ts'

export interface RawElement {
  type: 'node' | 'way' | 'relation'; id: number
  lat?: number; lon?: number; center?: Geo
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number }
  tags?: Record<string, string>
  nodes?: number[]; geometry?: Geo[]
  members?: { type: string; ref: number; role: string; geometry?: Geo[] }[]
}

/** 坐标一律是 1e-7 度的整数，即 OpenStreetMap 的原始精度；先纬度后经度 */
export interface SourceElement {
  type: RawElement['type']; id: number; tags: Record<string, string>
  at?: Pair
  /** 南、西、北、东 */
  box?: [south: number, west: number, north: number, east: number]
  line?: number[]
  /** 折线上需要认得的节点：[下标, 节点编号]，含首尾和停靠点 */
  marks?: [index: number, node: number][]
  stops?: [node: number, role: string][]
  ways?: number[]
  /** 多重轮廓的各个环，只有要求输出成员坐标的查询才有 */
  rings?: { way: number; role: string; line: number[] }[]
}

export interface Snapshot { file: string; sha256: string; bytes: number; osmBase: string; generator: string; query: string }
export interface SourceFile {
  schema: 'itrain.shanghai-source/1'; name: string
  attribution: string; license: string; snapshot: Snapshot
  elements: SourceElement[]
}

export const SOURCE_NAMES = ['metro', 'water', 'arteries', 'corridor', 'blocks', 'anchors'] as const
export type SourceName = (typeof SOURCE_NAMES)[number]
export const ATTRIBUTION = '© OpenStreetMap contributors'
export const LICENSE = 'Open Data Commons Open Database License (ODbL 1.0)'

const DEGREE_SCALE = 1e7
const KEPT_TAGS = new Set([
  'name', 'name:zh', 'name:en', 'alt_name', 'old_name', 'ref', 'type', 'note', 'fixme', 'start_date', 'source',
  'route', 'from', 'to', 'via', 'service', 'roundtrip', 'colour',
  'railway', 'station', 'public_transport', 'bus', 'tunnel', 'bridge', 'layer', 'level', 'oneway', 'maxspeed',
  'waterway', 'natural', 'water', 'highway', 'lanes', 'width', 'leisure', 'landuse', 'amenity', 'tourism', 'shop', 'aeroway', 'historic', 'heritage',
  'building', 'building:levels', 'height',
])

export const encodeGeo = ({ lat, lon }: Geo): Pair => [Math.round(lat * DEGREE_SCALE), Math.round(lon * DEGREE_SCALE)]
export const decodeGeo = ([lat, lon]: Readonly<Pair>): Geo => ({ lat: lat / DEGREE_SCALE, lon: lon / DEGREE_SCALE })

export function compactElement(raw: RawElement, stopNodes: ReadonlySet<number>): SourceElement {
  const tags = Object.fromEntries(Object.entries(raw.tags ?? {}).filter(([key, value]) => KEPT_TAGS.has(key) && !/https?:/.test(value)))
  const element: SourceElement = { type: raw.type, id: raw.id, tags }
  const at = raw.center ?? (raw.lat !== undefined && raw.lon !== undefined ? { lat: raw.lat, lon: raw.lon } : null)
  if (at) element.at = encodeGeo(at)
  if (raw.geometry) {
    const nodes = raw.nodes ?? []
    if (nodes.length !== raw.geometry.length) throw new Error(`${raw.type}/${raw.id} 节点数与坐标数不同`)
    element.marks = nodes.flatMap((node, i): [number, number][] => (i === 0 || i === nodes.length - 1 || stopNodes.has(node) ? [[i, node]] : []))
    element.line = packLine(raw.geometry.map(encodeGeo))
  } else if (raw.bounds) {
    const { minlat, minlon, maxlat, maxlon } = raw.bounds
    element.box = [...encodeGeo({ lat: minlat, lon: minlon }), ...encodeGeo({ lat: maxlat, lon: maxlon })]
  }
  if (raw.type === 'relation' && raw.tags?.['type'] === 'route') {
    const members = raw.members ?? []
    element.stops = members.filter((m) => m.type === 'node').map((m) => [m.ref, m.role])
    element.ways = members.filter((m) => m.type === 'way' && m.role !== 'platform').map((m) => m.ref)
  }
  // 站区：记下哪个节点被列为车站，用来核对站中心
  if (raw.type === 'relation' && raw.tags?.['public_transport'] === 'stop_area' && raw.members) {
    element.stops = raw.members.filter((m) => m.type === 'node').map((m) => [m.ref, m.role])
  }
  if (raw.type === 'relation' && raw.tags?.['type'] === 'multipolygon' && raw.members) {
    element.rings = raw.members.flatMap(({ ref, role, geometry }) => (geometry ? [{ way: ref, role, line: packLine(geometry.map(encodeGeo)) }] : []))
  }
  return element
}

export function compactElements(raw: readonly RawElement[]): SourceElement[] {
  const stopNodes = new Set(raw.flatMap((e) => (e.members ?? []).filter((m) => m.type === 'node').map((m) => m.ref)))
  // 站台面只有零星几座站有，覆盖不全，不收
  return raw.filter((e) => e.tags?.['railway'] !== 'platform' && e.tags?.['public_transport'] !== 'platform' || e.type !== 'way')
    .map((e) => compactElement(e, stopNodes))
}

/** 每个要素一行，便于看差异 */
export function sourceText({ elements, ...head }: SourceFile): string {
  const start = JSON.stringify(head, null, 1).replace(/\n\}$/, '')
  return `${start},\n "elements": [\n${elements.map((e) => JSON.stringify(e)).join(',\n')}\n ]\n}\n`
}
