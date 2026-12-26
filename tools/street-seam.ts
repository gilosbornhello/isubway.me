// 提取包的四边切掉了一些露天线，缺的几条从 Overture 按范围补。两边都来自 OpenStreetMap，同一个点的坐标相同，接缝就照坐标对。
import type { Geo } from '../src/line/shanghai-geo.ts'
import type { GeoArea } from './street-overture.ts'
import type { OsmMember, OsmNode, OsmPack, OsmRelation, OsmWay } from './street-pbf.ts'

/** 补的那边的编号另排，不和提取包的撞。OpenStreetMap 的编号还差得远 */
const OWN_IDS = 2 ** 50, OWN_PIECES = 2 ** 51
const keyOf = ({ lat, lon }: Geo): string => `${Math.round(lat * 1e7)},${Math.round(lon * 1e7)}`
const kindOf = ({ tags }: OsmWay): 'highway' | 'railway' | null => (tags['highway'] && tags['area'] !== 'yes' ? 'highway' : tags['railway'] ? 'railway' : null)

/**
 * 提取包收全了 box 里的，跨出边界的路和楼也是整条、整栋的。所以：
 * 路和股道逐边看，包里已有的不收，两头都在 box 里的也不收，剩下的接到包里同一个点上；
 * 楼有一角在 box 里就不收；用地照外圈认，包里有的不收；单独的点只收 box 外、包里没有的。
 */
export function joinStrip(main: OsmPack, strip: OsmPack, box: GeoArea): OsmPack {
  const isIn = ({ lat, lon }: Geo): boolean => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east
  const edges = new Set<string>(), rings = new Set<string>(), points = { highway: new Map<string, number>(), railway: new Map<string, number>() }, spots = new Set(main.nodes.map(keyOf))
  const edgeOf = (kind: string, a: string, b: string): string => (a < b ? `${kind}${a}|${b}` : `${kind}${b}|${a}`), ringOf = (keys: readonly string[]): string => [...new Set(keys)].sort().join('|')
  for (const way of main.ways) {
    const kind = kindOf(way), geos = way.refs.map((ref) => main.at(ref))
    // 只有跨出去的才会和补的那边重
    if (geos.every((geo) => !geo || isIn(geo))) continue
    const keys = geos.map((geo) => (geo ? keyOf(geo) : ''))
    if (!kind) { rings.add(ringOf(keys)); continue }
    keys.forEach((key, i) => { const last = keys[i - 1], ref = way.refs[i]; if (last !== undefined) edges.add(edgeOf(kind, last, key)); if (ref !== undefined) points[kind].set(key, ref) })
  }
  const ownId = (id: number): number => OWN_IDS + id, geoOf = (ref: number): Geo => strip.at(ref) ?? { lat: NaN, lon: NaN }
  let pieces = 0
  const joined = new Map<number, number>(), ways: OsmWay[] = [], members = new Set(strip.relations.flatMap((own) => own.members.map(({ ref }) => ref)))
  const isKept = (way: OsmWay): boolean => { const geos = way.refs.map(geoOf); return way.tags['building'] ? !geos.some(isIn) : !geos.every(isIn) && !rings.has(ringOf(geos.map(keyOf))) }
  for (const way of strip.ways) {
    const kind = kindOf(way)
    if (!kind) {
      if (members.has(way.id) || isKept(way)) ways.push({ ...way, id: ownId(way.id), refs: way.refs.map(ownId) })
      continue
    }
    const refOf = (ref: number): number => { const own = points[kind].get(keyOf(geoOf(ref))); if (own !== undefined) joined.set(ref, own); return own ?? ownId(ref) }
    let run: number[] = []
    const flush = (): void => { if (run.length > 1) ways.push({ ...way, id: OWN_PIECES + pieces++, refs: run.map(refOf) }); run = [] }
    way.refs.forEach((ref, i) => {
      const last = way.refs[i - 1]
      if (last === undefined) return
      const a = geoOf(last), b = geoOf(ref)
      if (isIn(a) && isIn(b) || edges.has(edgeOf(kind, keyOf(a), keyOf(b)))) { flush(); return }
      if (run.length === 0) run.push(last)
      run.push(ref)
    })
    flush()
  }
  const wayAt = new Map(strip.ways.map((way) => [way.id, way]))
  const isWhole = ({ tags, members: list }: OsmRelation): boolean => {
    const kept = list.map(({ ref }) => { const way = wayAt.get(ref); return way !== undefined && isKept({ ...way, tags }) })
    return tags['building'] ? kept.every(Boolean) : kept.some(Boolean)
  }
  const relations = strip.relations.filter(isWhole).map((own): OsmRelation => ({ ...own, id: ownId(own.id), members: own.members.map((member): OsmMember => ({ ...member, ref: ownId(member.ref) })) }))
  const nodes = strip.nodes.filter((node) => !isIn(node) && !spots.has(keyOf(node))).map((node): OsmNode => ({ ...node, id: joined.get(node.id) ?? ownId(node.id) }))
  return {
    nodes: [...main.nodes, ...nodes], ways: [...main.ways, ...ways], relations: [...main.relations, ...relations],
    at: (id) => (id >= OWN_IDS ? strip.at(id - OWN_IDS) : main.at(id)),
  }
}
