// 用法：OSM_CACHE=<目录> node --import tsx tools/city-sights.ts <城市>
// 由手写的 data/<城市>/source/sights.json 和本机的 OpenStreetMap 提取包，生成 city-sights.json 和 city-sights.md。不联网，重跑结果相同。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { cityProjection, packLine, unpackLine } from '../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork, Track } from '../src/line/shanghai-schema.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'
import type { Step } from './street-encode.ts'
import { OPEN_FILE, type OpenTracks } from './street-open.ts'
import { readPbf, type OsmPack } from './street-pbf.ts'
import { readOutlines } from './street-rings.ts'
import { areaOf, boxOf, centreOf, hullOf, isInRing, tidyRing, type Ring, type Shape } from './street-shape.ts'
import { seaOf, slimRing, type Slack } from './city-sights-sea.ts'
import { describe } from './city-sights-md.ts'
import type { Facts, HillFoot, OutBridge, OutHill, OutPart, OutPlaza, OutSight, OutWater, Sights } from './city-sights-schema.ts'
import { blocksOf, readLines, ringToLineM, seenFrom, toRingM, type Hump, type Lines } from './city-sights-view.ts'

/** 压缩后不超过这么多，和街道、线网分开算 */
export const MOST_BYTES = 40_000
/** 各处的外框化简到这么细，米 */
const OUTLINE_M = 0.8, MOST_SEEN = 8
const cm = ([x, z]: Step): [number, number] => [Math.round(x * 100), Math.round(-z * 100) + 0]
const pack = (points: readonly Step[]): number[] => packLine(points.map(cm))
const ringOf = (flat: readonly number[]): Step[] => unpackLine(flat).map(([x, y]): Step => [x / 100, -y / 100])
const round = (own: number, digits = 1): number => Number(own.toFixed(digits))
const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0)

/** 最窄外接矩形：宽的一边由东向南转了多少度、宽、深 */
export function frameOf(ring: Ring): Pick<OutPart, 'at' | 'turnDeg' | 'wideM' | 'deepM'> {
  const hull = hullOf(ring)
  let best = { area: Infinity, deg: 0, wide: 0, deep: 0, at: [0, 0] as Step }
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length] ?? a, turn = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(turn), s = Math.sin(turn)
    const us = hull.map(([x, z]) => x * c + z * s), vs = hull.map(([x, z]) => z * c - x * s), u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs)
    if ((u1 - u0) * (v1 - v0) >= best.area) return
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2, isWide = u1 - u0 >= v1 - v0
    best = { area: (u1 - u0) * (v1 - v0), deg: (turn * 180 / Math.PI + (isWide ? 0 : 90) + 540) % 180, wide: Math.max(u1 - u0, v1 - v0), deep: Math.min(u1 - u0, v1 - v0), at: [u * c - v * s, u * s + v * c] }
  })
  return { at: cm(best.at), turnDeg: round(best.deg > 90 ? best.deg - 180 : best.deg), wideM: round(best.wide), deepM: round(best.deep) }
}

/** 两个外框叠了多少，各占自己的几成。在小的那个里撒点数 */
function shareOf(a: Ring, b: Ring): number {
  const [small, large] = Math.abs(areaOf(a)) <= Math.abs(areaOf(b)) ? [a, b] : [b, a], box = boxOf(small), step = Math.max(0.5, Math.max(box.x1 - box.x0, box.z1 - box.z0) / 24)
  let all = 0, both = 0
  for (let x = box.x0 + step / 2; x < box.x1; x += step) for (let z = box.z0 + step / 2; z < box.z1; z += step) if (isInRing(small, x, z)) { all++; if (isInRing(large, x, z)) both++ }
  return all > 0 ? both / all : 0
}

/** 街道资料带的轨道：data/<城市>/streets/rails.json */
interface Piece { readonly structure: string; readonly points: readonly number[] }
/** own 只在没有站场股道的城市有：线网收了哪些轨道，车站在地图上的原名对游戏里的中文名 */
export interface RailPieces { readonly tracks: readonly Piece[]; readonly own?: { readonly ways: ReadonlySet<number>; readonly names: ReadonlyMap<string, string> }; /** 资料里没写线路名怎么认的（线网不是照地图做的，或者有的线在地图上算铁路），线路和车站直接从线网取 */ readonly lines?: Lines }
export function readRailPieces(dir: string): RailPieces {
  const file = join(dir, 'streets/rails.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as RailPieces // 由 street-build 写出，它自己有用例
  const network = JSON.parse(readFileSync(join(dir, 'network.json'), 'utf8')) as ShanghaiNetwork, { tracks, stations } = network // 由 city-build 写出，它自己有用例
  if (readFacts(dir).lineNames.length === 0) return { tracks, lines: linesIn(network, dir) }
  return { tracks, own: { ways: new Set(tracks.map(({ way }) => way)), names: new Map(stations.map(({ name: { zh, local } }) => [local ?? zh, zh])) } }
}

/** 线网里的轨道和车站，写成和地图上读出来的一样 */
function linesIn(network: ShanghaiNetwork, dir: string): Lines {
  const file = join(dir, 'streets', OPEN_FILE), open = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as OpenTracks).tracks : {} // 由 street-build 写出
  // 不知道在地上还是地下的，当看不见
  const known = (own: Track['structure']): Lines['tracks'][number]['structure'] => (own === 'unknown' ? 'underground' : own)
  const routes = createShanghaiRoutes(network), nameOf = new Map([...network.lines, ...network.stations].map(({ id, name }) => [id, name.zh])), tracks = new Map<string, Lines['tracks'][number]>(), stops = new Map<string, Lines['stops'][number]>()
  for (const { id, line: own, tracks: list, stops: calls } of network.routes) {
    const line = nameOf.get(own) ?? own
    for (const i of list) {
      const track = network.tracks[i]
      if (track) tracks.set(`${line}/${i}`, { line, structure: known(track.structure), points: ringOf(track.points) })
      // 线网里没写的，露天的几段照街道资料认
      if (track?.structure === 'unknown') open[i]?.forEach((points, k) => tracks.set(`${line}/${i}/${k}`, { line, structure: 'surface', points: ringOf(points) }))
    }
    for (const { station, m } of calls) { const { x, z, structure } = routes.route(id).poseAt(m); if (!stops.has(`${own}/${station}`)) stops.set(`${own}/${station}`, { name: nameOf.get(station) ?? station, line, at: [x, z], structure: known(structure) }) }
  }
  return { tracks: [...tracks.values()], stops: [...stops.values()] }
}

/** coast 是提取包太小、另取的海岸线 */
export type SightPack = OsmPack & { readonly coast?: Pick<OsmPack, 'ways' | 'at'> }
export function buildSights(facts: Facts, pbf: SightPack, streets: ReturnType<typeof readStreetFiles>, rails: RailPieces, feet: readonly HillFoot[]): Sights {
  const projection = cityProjection(facts.origin), place = (geo: { lat: number; lon: number }): Step => { const { x, y } = projection.toLocal(geo); return [x, -y] }
  const wanted = new Set([...facts.sights.flatMap(({ parts, plazas = [] }) => [...parts.map(({ osm }) => osm), ...plazas]), ...facts.waters.map(({ osm }) => osm), ...facts.bridges.flatMap(({ towers }) => towers.flat())]), broken: string[] = []
  const outlines = new Map(readOutlines({ ...pbf, ways: pbf.ways.map((way) => (wanted.has(`way/${way.id}`) ? { ...way, tags: { ...way.tags, wanted: 'yes' } } : way)), relations: pbf.relations.map((own) => (wanted.has(`relation/${own.id}`) ? { ...own, tags: { ...own.tags, wanted: 'yes' } } : own)) }, place, (tags) => tags['wanted'] === 'yes', () => true, broken).map(({ osm, shapes }) => [osm, shapes]))
  const nodes = new Map(pbf.nodes.map((node) => [`node/${node.id}`, node]))
  const shapesOf = (osm: string): Shape[] => { const own = outlines.get(osm); if (!own) throw new Error(`提取包里没有 ${osm} 的外框`); return own }
  const spotOf = (osm: string): Step => { const node = nodes.get(osm); if (node) return place(node); return centreOf(largest(shapesOf(osm)).outer) }
  const lines = rails.lines ?? readLines(pbf, place, ({ name = '' }) => lineName(facts, name), rails.own), openTracks = lines.tracks.filter(({ structure }) => structure !== 'underground')
  // 停车场和出入段线不在线路关系里，山脚也不能压着
  const allOpen = [...openTracks.map(({ points }) => points), ...rails.tracks.filter(({ structure }) => structure !== 'underground').map(({ points }) => ringOf(points))]
  const tiles = decodeAll(streets, []), buildings = tiles.flatMap((tile) => tile.buildings), blocks = blocksOf(buildings)

  const boxAt = ([w, s, e, n]: readonly [number, number, number, number]) => { const [x0, z1] = place({ lat: s, lon: w }), [x1, z0] = place({ lat: n, lon: e }); return { x0, z0, x1, z1 } }
  const sea = facts.sea, fine = boxAt(sea?.box ?? [0, 0, 0, 0]), isFine = ([x, z]: Step) => x > fine.x0 && x < fine.x1 && z > fine.z0 && z < fine.z1
  const waters: OutWater[] = [
    ...(sea ? seaOf(pbf.coast ?? pbf, place, sea.far ? boxAt(sea.far.box) : fine).filter(({ outer }) => Math.abs(areaOf(outer)) > (isFine(centreOf(outer)) ? 2e5 : sea.far?.islandM2 ?? 2e5)).map((shape, i): OutWater => {
      const name = sea.names.find(({ lat, lon }) => isInRing(shape.outer, ...place({ lat, lon })))?.name
      if (!name) throw new Error(`第 ${i + 1} 片海没有起名，约 ${(Math.abs(areaOf(shape.outer)) / 1e6).toFixed(1)} km²，在 ${JSON.stringify(projection.toGeo({ x: centreOf(shape.outer)[0], y: -centreOf(shape.outer)[1] }))}`)
      return waterOf({ id: `sea-${i + 1}`, name, kind: 'sea', osm: 'natural=coastline' }, shape, (p) => (isFine(p) ? sea.slimM : sea.far?.slimM ?? sea.slimM), (p) => (isFine(p) ? sea.islandM2 : sea.far?.islandM2 ?? sea.islandM2))
    }) : []),
    ...facts.waters.flatMap(({ osm, slimM = 20, ...own }) => shapesOf(osm).filter(({ outer }) => Math.abs(areaOf(outer)) > 1e4).map((shape, i) => waterOf({ ...own, id: i > 0 ? `${own.id}-${i + 1}` : own.id, osm }, shape, slimM, 5e3))),
  ]

  const hills: OutHill[] = facts.hills.map(({ id, name, osm, topM }) => {
    const node = nodes.get(osm), top = topM ?? { value: Number(node?.tags['ele']), level: 'public' as const, source: 'osm' }
    if (!(top.value > 0)) throw new Error(`${name} 没有高程`)
    const footM = feet.find((own) => own.id === id)?.footM
    if (!footM) throw new Error(`${name} 没有山脚海拔，先跑 tools/city-sights-foot.ts`)
    const riseM = round(top.value - footM.value), at = spotOf(osm), trackM = Math.min(...allOpen.map((points) => ringToLineM([[at, at, at]], points)))
    // 山坡上零星几栋不管，到第六栋就算进了城
    const city = buildings.map(({ ring }) => Math.hypot((ring[0]?.x ?? 0) - at[0], (ring[0]?.z ?? 0) - at[1])).sort((a, b) => a - b)[5] ?? Infinity
    // 山不能盖住水；水库常在半山，收得太陡就不收，由画的人决定谁盖谁
    const shoreM = Math.min(...waters.map(({ outline }) => toRingM(ringOf(outline), at[0], at[1]))) - 20
    const radius = Math.floor(Math.min(riseM * 4, trackM - 20, city, shoreM < riseM * 1.5 ? Infinity : shoreM) / 10) * 10
    if (radius < 60) throw new Error(`${name} 摆不下山脚`)
    return { id, name, osm, at: cm(at), topM: top, footM, riseM, radiusM: { value: radius, level: 'inferred', why: '坡脚没有资料，按坡度约 1:4 取，碰到露天轨道、水边或成片的楼就收住' }, near: nearOf([[at, at, at]], lines) }
  })
  const humps: Hump[] = hills.map(({ at, riseM, radiusM }) => ({ at: [(at[0] ?? 0) / 100, -(at[1] ?? 0) / 100], topM: riseM, radiusM: radiusM.value }))

  const sights: OutSight[] = facts.sights.map(({ parts, plazas, baseM, onHill, ...own }) => {
    const hill = hills.find(({ id }) => id === onHill), baseRiseM = baseM && hill ? round(baseM.value - hill.footM.value) : 0
    if (baseM && !hill) throw new Error(`${own.name} 写了塔脚海拔，没写在哪座山上`)
    const rings = parts.map(({ osm, padM }) => padM ? padOf(spotOf(osm), padM) : tidyRing(largest(shapesOf(osm)).outer, OUTLINE_M))
    const out = parts.map(({ osm, name, topM, padM }, i): OutPart => ({ osm, ...(name ? { name } : {}), ...frameOf(rings[i] ?? []), topM, outline: pack(rings[i] ?? []), ...(padM ? { padWhy: '地图上只有一个点，外框按尺寸推的' } : {}) }))
    const high = out.reduce((best, part, i) => (part.topM.value > (out[best]?.topM.value ?? 0) ? i : best), 0)
    const seen = seenFrom(lines.stops, { at: centreOf(rings[high] ?? []), baseM: baseRiseM, topM: out[high]?.topM.value ?? 0, rings }, blocks, humps.filter(({ at }) => !baseM || Math.hypot(at[0] - (rings[0]?.[0]?.[0] ?? 0), at[1] - (rings[0]?.[0]?.[1] ?? 0)) > 200))
    const taken = tiles.flatMap((tile) => tile.buildings.flatMap(({ id, ring }) => { const step = ring.map(({ x, z }): Step => [x, z]), box = boxOf(step); return rings.some((outline) => { const b = boxOf(outline); return b.x0 < box.x1 && b.x1 > box.x0 && b.z0 < box.z1 && b.z1 > box.z0 && shareOf(outline, step) >= 0.4 }) ? [{ tile: tile.key, id }] : [] }))
    return { ...own, ...(baseM ? { baseM, baseRiseM } : {}), parts: out, ...(plazas ? { plazas: plazas.flatMap((osm) => plazaOf(osm, shapesOf(osm))) } : {}), near: nearOf(rings, lines), seenFrom: { stations: [...new Set(seen.map(({ name }) => name))].slice(0, MOST_SEEN), count: new Set(seen.map(({ name }) => name)).size }, overOpenTrack: openTracks.some(({ points }) => ringToLineM(rings, points) === 0), streets: taken }
  })
  const bridges: OutBridge[] = facts.bridges.map(({ towers, along, spread, ...own }) => {
    const way = along ? pbf.ways.find(({ id }) => `way/${id}` === along) : undefined, line = way?.refs.flatMap((id) => { const geo = pbf.at(id); return geo ? [place(geo)] : [] }) ?? [], start = line[0], end = line.at(-1)
    const drawn = towers.map((ids) => ids.map(spotOf)).map((spots): Step => [sum(spots.map(([x]) => x)) / spots.length, sum(spots.map(([, z]) => z)) / spots.length])
    if (along && (!start || !end)) throw new Error(`提取包里没有 ${along}`)
    const [ux, uz] = start && end ? unit(start, end) : unit(drawn[0] ?? [0, 0], drawn[1] ?? [1, 0]), middle = drawn[0] ?? [0, 0]
    const feet = spread ? spread.map((m): Step => [middle[0] + ux * m, middle[1] + uz * m]) : drawn, a = feet[0] ?? middle, b = feet[1] ?? a
    return { ...own, at: cm([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), axisDeg: round(((Math.atan2(uz, ux) * 180 / Math.PI + 270) % 180) - 90), towersAt: feet.map(cm), near: nearOf([[a, a, a]], lines) }
  })
  return { schema: 'itrain.city-sights/1', city: facts.city, attribution: '© OpenStreetMap contributors', license: 'ODbL-1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', ...(facts.notices ? { notices: facts.notices } : {}), note: '位置和外框取自 OpenStreetMap；外形是文字描述，不是实测。坐标 cm，x 东、y 北，折线首点原值、其后存差。turnDeg 由东向南为正。near 是外框到轨道的水平距离，米。山的 topM 是海拔，画的高度是 riseM，已减去山脚海拔', origin: facts.origin, streetsVersion: streets.index.version, sources: facts.sources, sights, bridges, hills, lakes: waters }
}

const unit = (a: Step, b: Step): Step => { const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / m, (b[1] - a[1]) / m] }
const largest = (shapes: readonly Shape[]): Shape => shapes.reduce((best, own) => (Math.abs(areaOf(own.outer)) > Math.abs(areaOf(best.outer)) ? own : best))
const padOf = ([x, z]: Step, [wide, deep, deg]: readonly [number, number, number]): Ring => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180)
  return tidyRing([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p = 0, q = 0]): Step => { const a = p * wide / 2, b = q * deep / 2; return [x + a * c - b * s, z + a * s + b * c] }), 0)
}
/** 一个关系里常有好几块，太小的不要；孔也只留看得出来的。取整到米 */
const PLAZA = { leastM2: 1000, holeM2: 120 } as const
export function plazaOf(osm: string, shapes: readonly Shape[]): OutPlaza[] {
  const whole = (ring: Ring): number[] => pack(tidyRing(tidyRing(ring, 1.5).map(([x, z]): Step => [Math.round(x), Math.round(z)]), 0))
  return shapes.filter(({ outer }) => Math.abs(areaOf(outer)) >= PLAZA.leastM2).map(({ outer, holes }) => { const kept = holes.filter((hole) => Math.abs(areaOf(hole)) >= PLAZA.holeM2).map(whole); return { osm, outline: whole(outer), ...(kept.length > 0 ? { holes: kept } : {}) } })
}
function waterOf(own: Pick<OutWater, 'id' | 'name' | 'kind' | 'osm'>, { outer, holes }: Shape, slimM: Slack, islandM2: number | ((p: Step) => number)): OutWater {
  // 水边化简了几十米，厘米没有意义，取整到米，文件小一截
  const whole = (points: readonly Step[]): Step[] => points.map(([x, z]): Step => [Math.round(x), Math.round(z)])
  const ring = slimRing(tidyRing(whole(outer), 0), slimM), slim = holes.filter((hole) => Math.abs(areaOf(hole)) >= (typeof islandM2 === 'number' ? islandM2 : islandM2(centreOf(hole)))).map((hole) => slimRing(tidyRing(whole(hole), 0), slimM)).filter((hole) => hole.length > 2)
  return { ...own, at: cm(centreOf(ring)), areaKm2: round((Math.abs(areaOf(outer)) - sum(holes.map((hole) => Math.abs(areaOf(hole))))) / 1e6, 2), outline: pack(ring), holes: slim.map(pack) }
}
/** 关系名里先对城市的写法，再取线路名，如“地铁 6号线支线：……”取“6号线支线” */
export function lineName({ lineNames }: Pick<Facts, 'lineNames'>, name: string): string | null {
  for (const [pattern, line] of lineNames) { const hit = new RegExp(pattern).exec(name); if (hit) return line.replace('$1', hit[1] ?? '') }
  return null
}
function nearOf(rings: readonly Ring[], { tracks, stops }: Lines): OutSight['near'] {
  const best = (list: Lines['tracks']) => list.reduce<{ line: string; m: number }>((least, { line, points }) => { const m = ringToLineM(rings, points); return m < least.m ? { line, m } : least }, { line: '', m: Infinity })
  const any = best(tracks), open = best(tracks.filter(({ structure }) => structure !== 'underground')), stop = stops.reduce<{ name: string; m: number }>((least, { name, at }) => { const m = ringToLineM(rings, [at]); return m < least.m ? { name, m } : least }, { name: '', m: Infinity })
  return { line: any.line, distanceM: Math.round(any.m), openLine: open.line, openDistanceM: Math.round(open.m), station: stop.name, stationM: Math.round(stop.m) }
}

export const readFacts = (dir: string): Facts => JSON.parse(readFileSync(join(dir, 'source/sights.json'), 'utf8')) as Facts // 仓库里自己写的，字段由用例核对
export const readFeet = (dir: string): HillFoot[] => JSON.parse(readFileSync(join(dir, 'source/hill-feet.json'), 'utf8')) as HillFoot[] // 由 city-sights-foot 写出，用例核对
/** Overpass 的 JSON：只有折线和它们的点 */
function readCoast(file: string): Pick<OsmPack, 'ways' | 'at'> {
  type Element = { readonly type: 'way'; readonly id: number; readonly nodes: number[]; readonly tags: Record<string, string> } | { readonly type: 'node'; readonly id: number; readonly lat: number; readonly lon: number }
  const { elements } = JSON.parse(readFileSync(file, 'utf8')) as { elements: Element[] }, nodes = new Map(elements.flatMap((own) => (own.type === 'node' ? [[own.id, own]] : []))) // 下载来的，只取用到的几样
  return { ways: elements.flatMap((own) => (own.type === 'way' ? [{ id: own.id, refs: own.nodes, tags: own.tags }] : [])), at: (id) => nodes.get(id) ?? null }
}
export function readSightPack(facts: Facts, cache: string): SightPack {
  const isSquare = (tags: Readonly<Record<string, string>>) => tags['place'] === 'square' || tags['highway'] === 'pedestrian' || tags['highway'] === 'footway' && (tags['area'] === 'yes' || tags['type'] === 'multipolygon')
  const [w, s, e, n] = [facts.box, facts.sea?.far?.box ?? facts.box].reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]), isRail = (tags: Readonly<Record<string, string>>) => ['subway', 'light_rail', 'rail', 'monorail', 'tram'].includes(tags['railway'] ?? '')
  const pack = readPbf(join(cache, facts.extract), {
    node: (tags) => tags['natural'] === 'peak' || tags['railway'] !== undefined || tags['public_transport'] !== undefined || tags['attraction'] !== undefined || tags['tourism'] !== undefined || tags['man_made'] !== undefined || tags['bridge:support'] !== undefined,
    way: (tags) => isRail(tags) || ['building', 'building:part', 'leisure', 'natural', 'waterway', 'man_made', 'tourism', 'amenity', 'historic', 'aeroway', 'bridge:support', 'attraction'].some((key) => tags[key] !== undefined) || tags['bridge'] !== undefined && tags['highway'] !== undefined || isSquare(tags),
    relation: (tags) => tags['type'] === 'route' && /subway|light_rail|monorail|tram/.test(tags['route'] ?? '') || ['building', 'building:part', 'leisure', 'natural', 'man_made', 'historic', 'aeroway', 'tourism'].some((key) => tags[key] !== undefined) || isSquare(tags),
  }, { south: s, west: w, north: n, east: e })
  return facts.sea?.coast ? { ...pack, coast: readCoast(join(cache, facts.sea.coast)) } : pack
}

function main(city: string): void {
  const cache = process.env['OSM_CACHE']
  if (!cache) throw new Error('要设 OSM_CACHE，提取包不在仓库里')
  const dir = join(import.meta.dirname, '../data', city), facts = readFacts(dir), sights = buildSights(facts, readSightPack(facts, cache), readStreetFiles(join(dir, 'streets')), readRailPieces(dir), readFeet(dir))
  const list = (own: readonly unknown[]) => `[\n${own.map((item) => JSON.stringify(item)).join(',\n')}\n]`
  const text = `{\n${Object.entries(sights).map(([key, own]) => `${JSON.stringify(key)}: ${Array.isArray(own) ? list(own) : JSON.stringify(own)}`).join(',\n')}\n}\n`, bytes = gzipSync(text, { level: 9 }).length
  if (bytes > MOST_BYTES) throw new Error(`压缩后 ${bytes} 字节，超过 ${MOST_BYTES}`)
  writeFileSync(join(dir, 'city-sights.json'), text)
  writeFileSync(join(dir, 'city-sights.md'), describe(facts, sights, bytes, readFeet(dir)))
  console.log(`${city}：地标 ${sights.sights.length}，桥 ${sights.bridges.length}，山 ${sights.hills.length}，水面 ${sights.lakes.length}，压缩后 ${(bytes / 1000).toFixed(1)} KB`)
}
if (process.argv[1] === import.meta.filename) main(process.argv[2] ?? '')
