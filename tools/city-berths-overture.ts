// 渡线和存车线不在线路关系里，提取包常常没收。Overture 公开库的铁路线段带着 OpenStreetMap 的 way 编号，登记里点了名的几条从那里补。
// 它不带折点的节点编号，按坐标对回登记里写的节点，要一位不差；对不上就不标，换股道时会报接不上，不在这里凑。
import { packLine, type Pair } from '../src/line/shanghai-geo.ts'
import { encodeGeo, type SourceElement } from './shanghai-source.ts'

export interface OvertureRule { readonly value: number; readonly between: readonly number[] | null }
export interface OvertureFlag { readonly values: readonly string[]; readonly between: readonly number[] | null }
/** 取数脚本倒出来的一条线段。rec 是来源编号，写法是 w编号@版本；shape 是 GeoJSON 文本 */
export interface OvertureSegment { readonly id: string; readonly class: string; readonly rec: readonly string[]; readonly shape: string; readonly rail_flags: readonly OvertureFlag[] | null; readonly level_rules: readonly OvertureRule[] | null }
/** 登记里自己编的接点：公开库没给编号，用负数，免得和地图的节点混 */
export interface BerthNode { readonly id: number; readonly at: Pair; readonly note: string }
export interface OvertureNote { readonly title: string; readonly url: string; readonly licence: string; readonly release: string; readonly level: 'public'; readonly accessed: string; readonly dataUntil: string; readonly segments: readonly { readonly way: number; readonly version: number; readonly id: string }[] }

export function overtureNodes(nodes: readonly BerthNode[]): Map<number, Pair> {
  const made = new Map<number, Pair>()
  for (const { id, at } of nodes) {
    if (!Number.isSafeInteger(id) || id >= 0) throw new Error(`自己编的节点 ${id} 要用负整数`)
    if (made.has(id)) throw new Error(`自己编的节点 ${id} 写重了`)
    made.set(id, at)
  }
  return made
}

/** 一条 way 的线段换成事实子集里的写法。一条线段合着几条 way 的分不清哪段是哪条，不收 */
export function overtureElement(way: number, segments: readonly OvertureSegment[], placed: ReadonlyMap<number, Pair>): { element: SourceElement; note: OvertureNote['segments'][number] } {
  const own = segments.filter(({ rec }) => rec.some((text) => text.startsWith(`w${way}@`))), [segment] = own
  if (!segment) throw new Error(`提取包和 Overture 里都没有 way/${way}`)
  if (own.length > 1 || segment.rec.length > 1) throw new Error(`Overture 里 way/${way} 不是单独一条线段`)
  const { type, coordinates } = JSON.parse(segment.shape) as { type: string; coordinates: [number, number][] }
  if (type !== 'LineString' || coordinates.length < 2) throw new Error(`way/${way} 的线形不是一条折线`)
  if ([...segment.rail_flags ?? [], ...segment.level_rules ?? []].some(({ between }) => between !== null)) throw new Error(`way/${way} 的桥隧和层只写了一段，不能当整条用`)
  const line = coordinates.map(([lon, lat]) => encodeGeo({ lat, lon })), flags = new Set((segment.rail_flags ?? []).flatMap(({ values }) => values)), layer = segment.level_rules?.[0]?.value
  const tags = { railway: segment.class, ...(flags.has('is_bridge') && { bridge: 'yes' }), ...(flags.has('is_tunnel') && { tunnel: 'yes' }), ...(layer !== undefined && { layer: String(layer) }) }
  const marks = line.flatMap((point, i): [number, number][] => [...placed].filter(([, at]) => at[0] === point[0] && at[1] === point[1]).map(([node]) => [i, node]))
  return { element: { type: 'way', id: way, tags, marks, line: packLine(line) }, note: { way, version: Number(segment.rec[0]?.split('@')[1]), id: segment.id } }
}
