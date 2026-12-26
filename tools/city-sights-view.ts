// 地标离哪条线最近、从哪几座露天站看得见。线路和停车点取自 OpenStreetMap 的线路关系；看不看得见是按楼高算的，全部是推定。
import type { RealBuilding } from '../src/line/street-tiles.ts'
import type { OsmPack, Tags } from './street-pbf.ts'
import type { Step } from './street-encode.ts'
import { awayFrom, boxOf, createGrid, doCross, isInRing, type Grid, type Ring } from './street-shape.ts'

export type Structure = 'underground' | 'surface' | 'elevated'
export interface Stop { name: string; line: string; at: Step; structure: Structure }
export interface Lines { stops: Stop[]; tracks: { line: string; structure: Structure; points: Step[] }[] }
type Place = (geo: { lat: number; lon: number }) => Step

const isOn = (value: string | undefined) => value !== undefined && value !== 'no'
export const structureOf = (tags: Tags): Structure => (isOn(tags['tunnel']) || Number(tags['layer'] ?? 0) < 0 ? 'underground' : isOn(tags['bridge']) || tags['embankment'] === 'yes' ? 'elevated' : 'surface')

/** lineOf 从关系的名字里取线路名。own 给了，就只收线网里有的轨道和车站：直通到别家铁路的那一段不算，站名换成游戏里的 */
export function readLines(pack: OsmPack, place: Place, lineOf: (tags: Tags) => string | null, own?: { readonly ways: ReadonlySet<number>; readonly names: ReadonlyMap<string, string> }): Lines {
  const ways = new Map(pack.ways.map((way) => [way.id, way])), named = new Map(pack.nodes.map((node) => [node.id, node])), stops = new Map<string, Stop>(), tracks = new Map<string, Lines['tracks'][number]>()
  const stations = pack.nodes.filter(({ tags }) => tags['name'] && (tags['railway'] === 'station' || tags['railway'] === 'halt')).map(({ tags, lat, lon }) => ({ name: tags['name'] ?? '', at: place({ lat, lon }) }))
  for (const { tags, members } of pack.relations) {
    const line = tags['type'] === 'route' ? lineOf(tags) : null
    if (!line) continue
    const nodeStructure = new Map<number, Structure>()
    for (const { type, ref, role } of members) {
      const way = type === 'way' && !/platform/.test(role) ? ways.get(ref) : undefined
      if (!way?.tags['railway']) continue
      const structure = structureOf(way.tags), points = way.refs.flatMap((id) => { const geo = pack.at(id); return geo ? [place(geo)] : [] })
      for (const id of way.refs) nodeStructure.set(id, structure)
      if (points.length > 1 && (!own || own.ways.has(ref))) tracks.set(`${line}/${ref}`, { line, structure, points })
    }
    for (const { type, ref, role } of members) {
      const structure = nodeStructure.get(ref), geo = type === 'node' && !/platform/.test(role) ? pack.at(ref) : null
      if (!geo || !structure) continue
      const at = place(geo), near = stations.reduce<{ name: string; m: number }>((best, one) => { const m = Math.hypot(one.at[0] - at[0], one.at[1] - at[1]); return m < best.m ? { name: one.name, m } : best }, { name: '', m: 400 })
      const written = (named.get(ref)?.tags['name'] ?? near.name).replace(/站$/, ''), name = own ? own.names.get(written) ?? '' : written
      if (name && !stops.has(`${line}/${name}`)) stops.set(`${line}/${name}`, { name, line, at, structure })
    }
  }
  return { stops: [...stops.values()].sort((a, b) => (a.line + a.name < b.line + b.name ? -1 : 1)), tracks: [...tracks.values()] }
}

export function toRingM(ring: Ring, x: number, z: number): number {
  return isInRing(ring, x, z) ? 0 : ring.reduce((least, a, i) => Math.min(least, awayFrom(x, z, a, ring[(i + 1) % ring.length] ?? a)), Infinity)
}
/** 外框到一条线的最近水平距离；压着就是 0 */
export function ringToLineM(rings: readonly Ring[], line: readonly Step[]): number {
  let least = Infinity
  line.forEach((b, i) => {
    for (const ring of rings) least = Math.min(least, toRingM(ring, b[0], b[1]))
    const a = line[i - 1]
    if (a) for (const ring of rings) ring.forEach((p, k) => { least = doCross(a, b, p, ring[(k + 1) % ring.length] ?? p) ? 0 : Math.min(least, awayFrom(p[0], p[1], a, b)) })
  })
  return least
}

/** 站台上人眼离地多高：高架站台一般 10 m 上下，加人高；地面站只算人高 */
const EYE_M: Readonly<Record<Structure, number>> = { elevated: 12, surface: 3, underground: 0 }
/** 露出来的部分至少占这么大的视角（高比距离），再小就只是天边一个点 */
const LEAST_SIGHT = 0.012
/** 站旁这么近的楼不算挡：多半是车站自己和站台边的雨棚 */
const OWN_STATION_M = 40
export interface Block { ring: Ring; heightM: number }
export interface Hump { at: Step; topM: number; radiusM: number }

export const blocksOf = (buildings: readonly RealBuilding[]): Grid<Block> => {
  const grid = createGrid<Block>(200)
  for (const { ring, heightM } of buildings) { const own: Ring = ring.map(({ x, z }): Step => [x, z]); grid.add({ ring: own, heightM }, boxOf(own)) }
  return grid
}

/** 从 eye 望 target 上离地 upM 的一点，中间有没有更高的楼或山 */
function isClear(eye: Step, eyeM: number, target: Step, upM: number, blocks: Grid<Block>, humps: readonly Hump[], own: readonly Ring[]): boolean {
  const whole = Math.hypot(target[0] - eye[0], target[1] - eye[1]), sightAt = (m: number) => eyeM + (upM - eyeM) * m / whole
  for (let from = 0; from < whole; from += 200) {
    const point = (m: number): Step => [eye[0] + (target[0] - eye[0]) * m / whole, eye[1] + (target[1] - eye[1]) * m / whole], a = point(from), b = point(Math.min(whole, from + 200))
    for (const { ring, heightM } of blocks.near(boxOf([a, b]))) {
      if (heightM <= Math.min(sightAt(from), sightAt(Math.min(whole, from + 200)))) continue
      const hit = ring.findIndex((p, i) => doCross(a, b, p, ring[(i + 1) % ring.length] ?? p)), p = ring[hit]
      if (!p || own.some((outline) => toRingM(outline, p[0], p[1]) < 15)) continue
      const m = Math.hypot(p[0] - eye[0], p[1] - eye[1])
      if (m > OWN_STATION_M && m < whole && heightM > sightAt(m)) return false
    }
  }
  return humps.every(({ at, topM, radiusM }) => {
    const m = ((at[0] - eye[0]) * (target[0] - eye[0]) + (at[1] - eye[1]) * (target[1] - eye[1])) / whole
    if (m <= 0 || m >= whole) return true
    const off = awayFrom(at[0], at[1], eye, target)
    return off >= radiusM || topM * (1 - off / radiusM) <= sightAt(m)
  })
}

/** 上面三分之一露得出来的露天站，按看上去多大排 */
export function seenFrom(stops: readonly Stop[], target: { at: Step; baseM: number; topM: number; rings: readonly Ring[] }, blocks: Grid<Block>, humps: readonly Hump[]): Stop[] {
  const { at, baseM, topM, rings } = target, far = (stop: Stop) => Math.max(1, Math.hypot(stop.at[0] - at[0], stop.at[1] - at[1]))
  return stops.filter((stop) => stop.structure !== 'underground' && topM / 3 / far(stop) >= LEAST_SIGHT && isClear(stop.at, EYE_M[stop.structure], at, baseM + topM * 2 / 3, blocks, humps, rings)).sort((a, b) => far(a) - far(b))
}
