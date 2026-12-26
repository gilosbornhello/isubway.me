// 从 OpenStreetMap 的闭合路和多重轮廓拼出面。
import type { OsmPack, OsmRelation, OsmWay, Tags } from './street-pbf.ts'
import type { Step } from './street-encode.ts'
import { areaOf, boxOf, isInRing, type Ring, type Shape } from './street-shape.ts'

export interface Outline { osm: string; tags: Tags; shapes: Shape[] }

/** 首尾相接地把成员路串成环；串不成的返回 null */
function closeRings(lists: readonly (readonly number[])[]): number[][] | null {
  const left = lists.map((list) => [...list]), out: number[][] = []
  while (left.length > 0) {
    const ring = left.shift() ?? []
    while (ring[0] !== ring.at(-1)) {
      const tail = ring.at(-1), i = left.findIndex((list) => list[0] === tail || list.at(-1) === tail), next = left[i]
      if (!next) return null
      left.splice(i, 1)
      if (next[0] !== tail) next.reverse()
      ring.push(...next.slice(1))
    }
    if (ring.length >= 4) out.push(ring.slice(0, -1))
  }
  return out
}

/** wants 挑标签；near 先按外框筛掉远的。拼不起来的写进 broken */
export function readOutlines(pack: OsmPack, place: (geo: { lat: number; lon: number }) => Step, wants: (tags: Tags) => boolean, near: (points: readonly Step[]) => boolean, broken: string[]): Outline[] {
  const ways = new Map(pack.ways.map((way) => [way.id, way])), out: Outline[] = []
  const points = (nodes: readonly number[]): Ring | null => {
    const ring: Ring = []
    for (const node of nodes) { const geo = pack.at(node); if (!geo) return null; ring.push(place(geo)) }
    return ring
  }
  const isArea = ({ tags, refs }: OsmWay) => refs.length >= 4 && refs[0] === refs.at(-1) && tags['area'] !== 'no'
  for (const way of pack.ways) {
    if (!wants(way.tags) || !isArea(way)) continue
    const ring = points(way.refs.slice(0, -1))
    if (ring && near(ring)) out.push({ osm: `way/${way.id}`, tags: way.tags, shapes: [{ outer: ring, holes: [] }] })
  }
  for (const relation of pack.relations) if (wants(relation.tags)) {
    const shapes = shapesOf(relation)
    if (shapes === 'far') continue
    if (shapes) out.push({ osm: `relation/${relation.id}`, tags: relation.tags, shapes })
    else broken.push(`relation/${relation.id}`)
  }
  return out

  function shapesOf({ members }: OsmRelation): Shape[] | 'far' | null {
    const listOf = (isInner: boolean) => members.filter((m) => m.type === 'way' && (m.role === 'inner') === isInner).map((m) => ways.get(m.ref)?.refs)
    const outerWays = listOf(false), innerWays = listOf(true)
    const seen = outerWays.flatMap((refs) => refs ?? []).flatMap((node) => { const geo = pack.at(node); return geo ? [place(geo)] : [] })
    if (seen.length === 0 || !near(seen)) return 'far'
    if (outerWays.some((refs) => !refs)) return null
    const outers = closeRings(outerWays.flatMap((refs) => (refs ? [refs] : []))), inners = closeRings(innerWays.flatMap((refs) => (refs ? [refs] : []))) ?? []
    if (!outers || outers.length === 0) return null
    const outerRings = outers.flatMap((ring) => { const own = points(ring); return own ? [own] : [] }), innerRings = inners.flatMap((ring) => { const own = points(ring); return own ? [own] : [] })
    if (outerRings.length === 0) return null
    return outerRings.map((outer) => {
      const box = boxOf(outer), size = Math.abs(areaOf(outer))
      return { outer, holes: innerRings.filter((hole) => { const [x, z] = hole[0] ?? [Infinity, Infinity]; return x >= box.x0 && x <= box.x1 && z >= box.z0 && z <= box.z1 && Math.abs(areaOf(hole)) < size && isInRing(outer, x + 0.01, z + 0.013) }) }
    })
  }
}
