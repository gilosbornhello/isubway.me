// Overture 不带的几样东西，从 OpenStreetMap 提取包补上：车道数和环岛、地铁出入口、轨道是哪条线的正线。
// 两边的路是同一批人画的同一批点，按“前后两个点的坐标都相同”来认，不靠远近猜；对不上的就不补。
import type { Geo } from '../src/line/shanghai-geo.ts'
import type { OsmNode, OsmPack, Tags } from './street-pbf.ts'

export interface Supplement {
  /** 从 a 点到 b 点这一小段路上要补的标签。kind 是道路等级，等级不同的不认 */
  tagsOf(a: Geo, b: Geo, kind: string): Tags | null
  readonly entrances: readonly OsmNode[]
  /** 从 a 点到 b 点的轨道是哪条线的正线。车辆段、联络线和别的城市的线是 null */
  lineOf(a: Geo, b: Geo): string | null
}
/** 哪些线路关系算这座城的 */
export interface OwnLines {
  /** 关系里 network 的写法。一座城有几家运营的都列上 */
  readonly network: string | readonly string[]
  /** ref 不是数字的，换成平常的叫法。轻轨、单轨和旅客自动输送系统只认列在这里的，有轨电车不列就不收 */
  readonly names: Readonly<Record<string, string>>
}

const pointKey = ({ lat, lon }: Geo): string => `${Math.round(lat * 1e7)},${Math.round(lon * 1e7)}`
const edgeKey = (a: Geo, b: Geo): string => { const p = pointKey(a), q = pointKey(b); return p < q ? `${p} ${q}` : `${q} ${p}` }
/** Overture 把 _link 另外记，比的时候去掉 */
const plainKind = (kind: string): string => kind.replace(/_link$/, '')

/** 提取包里要读的要素 */
export const SUPPLEMENT_PICK = {
  node: (tags: Tags): boolean => tags['railway'] === 'subway_entrance',
  way: (tags: Tags): boolean => /^(subway|light_rail|monorail)$/.test(tags['railway'] ?? '') || tags['highway'] !== undefined && (tags['lanes'] !== undefined || tags['junction'] === 'roundabout'),
  relation: (tags: Tags): boolean => tags['type'] === 'route' && /^(subway|light_rail|monorail)$/.test(tags['route'] ?? ''),
}

/** 车场线不在线路关系里，所以在关系里的就是正线 */
function linesOf(packs: readonly OsmPack[], { network, names }: OwnLines): Map<string, string> {
  const out = new Map<string, string>(), known = new Set([network].flat())
  for (const pack of packs) {
    const ways = new Map(pack.ways.map((way) => [way.id, way]))
    for (const { tags, members } of pack.relations) if (known.has(tags['network'] ?? '')) {
      const ref = tags['ref'] ?? tags['name'] ?? ''
      if (tags['route'] !== 'subway' && names[ref] === undefined) continue
      const line = names[ref] ?? (/^\d+$/.test(ref) ? `${ref} 号线` : ref)
      for (const { type, ref: id, role } of members) if (type === 'way' && !role.startsWith('platform')) eachEdge(pack, ways.get(id)?.refs ?? [], (key) => { if (!out.has(key)) out.set(key, line) })
    }
  }
  return out
}
function eachEdge(pack: OsmPack, refs: readonly number[], use: (key: string) => void): void {
  refs.forEach((ref, i) => {
    const a = i === 0 ? null : pack.at(refs[i - 1] ?? 0), b = pack.at(ref)
    if (a && b) use(edgeKey(a, b))
  })
}

export function supplementOf(packs: readonly OsmPack[], own?: OwnLines): Supplement {
  const lines = own ? linesOf(packs, own) : new Map<string, string>(), edges = new Map<string, { kind: string; tags: Tags }>()
  for (const pack of packs) for (const { tags, refs } of pack.ways) {
    const { lanes, junction, highway } = tags
    if (highway === undefined) continue
    const road = { kind: plainKind(highway), tags: { ...(lanes === undefined ? {} : { lanes }), ...(junction === 'roundabout' ? { junction } : {}) } }
    eachEdge(pack, refs, (key) => edges.set(key, road))
  }
  const entrances = new Map(packs.flatMap(({ nodes }) => nodes).map((node) => [node.id, node]))
  return {
    entrances: [...entrances.values()].sort((a, b) => a.id - b.id),
    lineOf: (a, b) => lines.get(edgeKey(a, b)) ?? null,
    tagsOf(a, b, kind) { const own = edges.get(edgeKey(a, b)); return own && own.kind === plainKind(kind) ? own.tags : null },
  }
}

interface Run { from: number; to: number }
/** 在 from 到 to 之间按 of 的结果断开，每一截里处处相同。from、to 是点的序号，两头都算 */
function split<T>(geos: readonly Geo[], from: number, to: number, of: (a: Geo, b: Geo) => T): (Run & { own: T })[] {
  const runs: (Run & { own: T; key: string })[] = []
  for (let i = from; i < to; i++) {
    const a = geos[i], b = geos[i + 1]
    if (!a || !b) break
    const own = of(a, b), key = JSON.stringify(own), last = runs.at(-1)
    if (last && last.key === key) last.to = i + 1
    else runs.push({ from: i, to: i + 1, own, key })
  }
  return runs.map(({ key: _, ...run }) => run)
}
/** 把一段路按补来的标签断开 */
export const runsOf = (geos: readonly Geo[], from: number, to: number, kind: string, supplement: Supplement | null): (Run & { tags: Tags })[] =>
  split(geos, from, to, (a, b) => supplement?.tagsOf(a, b, kind) ?? {}).map(({ own, ...run }) => ({ ...run, tags: own }))
/** 把一段轨道按哪条线断开 */
export const lineRunsOf = (geos: readonly Geo[], from: number, to: number, supplement: Supplement): (Run & { line: string | null })[] =>
  split(geos, from, to, (a, b) => supplement.lineOf(a, b)).map(({ own, ...run }) => ({ ...run, line: own }))
