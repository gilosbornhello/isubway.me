// 用地、绿地、水面和街上的点。
import type { AreaKind, SpotKind } from '../src/line/street-tiles.ts'
import { STEPS } from '../src/line/street-tiles-codec.ts'
import type { DraftArea, DraftRoad, DraftSpot, Step } from './street-encode.ts'
import { publicNameOf } from './street-names.ts'
import type { Tags } from './street-pbf.ts'
import { readOutlines } from './street-rings.ts'
import { headingOf, isWalk } from './street-roads.ts'
import { areaOf, awayFrom, boxOf, createGrid, isInRing, isSimple, split, tidyRing, withoutHoles, type Ring, type Shape } from './street-shape.ts'
import { metres, nameOf, numberOf, steps, type City } from './street-source.ts'

const LEAST_M2 = 20
const LEISURE: Readonly<Record<string, AreaKind>> = { park: 'park', garden: 'garden', pitch: 'pitch', track: 'pitch', golf_course: 'grass', playground: 'plaza' }
const LANDUSE: Readonly<Record<string, AreaKind>> = {
  grass: 'grass', village_green: 'grass', recreation_ground: 'grass', meadow: 'grass', flowerbed: 'garden', forest: 'wood', farmland: 'farmland', farmyard: 'farmland', orchard: 'farmland', vineyard: 'farmland', allotments: 'farmland', plant_nursery: 'farmland', greenhouse_horticulture: 'farmland',
  reservoir: 'water', basin: 'water', construction: 'construction', brownfield: 'construction', railway: 'railway', residential: 'residential', industrial: 'industrial', port: 'industrial', commercial: 'commercial', retail: 'commercial', education: 'school',
  aquaculture: 'water', cemetery: 'grass', greenfield: 'grass', logistics: 'industrial',
}
const NATURAL: Readonly<Record<string, AreaKind>> = { water: 'water', wood: 'wood', grassland: 'grass', scrub: 'grass', heath: 'grass' }
/** 湿地里长树的当树林；光是泥滩的不画，只当没有楼，见 readFlats */
const WOODED: ReadonlySet<string> = new Set(['mangrove', 'swamp']), BARE_FLATS: ReadonlySet<string> = new Set(['tidalflat', 'mud'])
/** 从下往上叠 */
const ORDER: readonly AreaKind[] = ['residential', 'industrial', 'commercial', 'school', 'railway', 'construction', 'farmland', 'park', 'wood', 'grass', 'wetland', 'garden', 'water', 'plaza', 'pitch', 'parking']
/** 只有中线的河沟按这个宽度画，推定 */
const STREAM_M: Readonly<Record<string, number>> = { river: 20, canal: 12, stream: 5, ditch: 2.5, drain: 2.5 }
const TREE_ROW_M = 7

export function areaKind(tags: Tags): AreaKind | null {
  if (tags['building'] !== undefined && tags['building'] !== 'no') return null
  if (Number(tags['layer'] ?? 0) < 0 || tags['location'] === 'underground' || tags['tunnel'] === 'culvert') return null
  const amenity = tags['amenity'] ?? ''
  if (['school', 'university', 'college', 'kindergarten'].includes(amenity)) return 'school'
  if (amenity === 'grave_yard') return 'grass'
  if (amenity === 'parking') return ['underground', 'multi-storey', 'rooftop', 'street_side'].includes(tags['parking'] ?? '') ? null : 'parking'
  if (tags['waterway'] === 'riverbank' || tags['waterway'] === 'dock') return 'water'
  if (tags['place'] === 'square' || tags['highway'] === 'pedestrian' || tags['highway'] === 'footway' && tags['area'] === 'yes') return 'plaza'
  if (tags['natural'] === 'wetland') return BARE_FLATS.has(tags['wetland'] ?? '') ? null : WOODED.has(tags['wetland'] ?? '') ? 'wood' : 'wetland'
  return LEISURE[tags['leisure'] ?? ''] ?? NATURAL[tags['natural'] ?? ''] ?? LANDUSE[tags['landuse'] ?? ''] ?? null
}
const m2Of = (ring: readonly Step[]): number => metres(metres(Math.abs(areaOf(ring))))

/** 没切开的整块，给楼判断用途 */
export interface WholeArea { osm: string; kind: AreaKind; isSeen?: boolean; /** 由股道外扩的 */ isStrip?: boolean; name: string | undefined; shape: Shape; ring: Ring; m2: number }

/** 大片空地：上面没有成排的楼。岛和宫殿院落另算 */
export const GROUND: ReadonlySet<AreaKind> = new Set<AreaKind>(['water', 'park', 'garden', 'plaza', 'wetland'])
const LEAST_GROUND_M2 = 1000
export function readAreas({ pack, place, reach, far }: City, broken: string[]): WholeArea[] {
  const near = (points: readonly Step[]): boolean => {
    const { x0, z0, x1, z1 } = boxOf(points)
    return reach.touches([...points, ...points.slice(0, 1)]) || x1 - x0 > steps(400) && hasReachInside(points, x0, z0, x1, z1)
  }
  /** 边都在外面、中间却有轨道的大片 */
  const hasReachInside = (ring: readonly Step[], x0: number, z0: number, x1: number, z1: number): boolean => {
    for (let x = x0; x < x1; x += steps(150)) for (let z = z0; z < z1; z += steps(150)) if (reach.has(x, z) && isInRing(ring, x, z)) return true
    return false
  }
  const isAnywhere = (points: readonly Step[]): boolean => near(points) || far !== null && far.touches([...points, ...points.slice(0, 1)])
  /** 体育场围起来的那一片，看台外面多是铺装。上海没配 open，照旧不收 */
  const kindOf = (tags: Tags): AreaKind | null => areaKind(tags) ?? (far && tags['building'] === undefined && tags['leisure'] === 'stadium' ? 'plaza' : null)
  const out = readOutlines(pack, place, (tags) => kindOf(tags) !== null, isAnywhere, broken).flatMap(({ osm, tags, shapes }) => shapes.flatMap((shape): WholeArea[] => {
    const kind = kindOf(tags), m2 = m2Of(shape.outer)
    // 沿线一带以外只收大片空地
    if (far && kind && !near(shape.outer) && !(GROUND.has(kind) && m2 >= LEAST_GROUND_M2)) return []
    return kind && m2 >= LEAST_M2 ? [{ osm, kind, name: publicNameOf(tags), shape, ring: shape.outer, m2 }] : []
  }))
  const water = createGrid<Ring>(steps(300))
  for (const { kind, ring } of out) if (kind === 'water') water.add(ring, boxOf(ring))
  for (const { id, tags, refs } of pack.ways) {
    const wide = numberOf(tags['width'], 1, 300) ?? STREAM_M[tags['waterway'] ?? '']
    if (wide === undefined || STREAM_M[tags['waterway'] ?? ''] === undefined || tags['tunnel'] !== undefined && tags['tunnel'] !== 'no' || tags['covered'] === 'yes') continue
    const line = refs.flatMap((node) => { const geo = pack.at(node); return geo ? [place(geo)] : [] }).filter((p, i, all) => i === 0 || p[0] !== all[i - 1]?.[0] || p[1] !== all[i - 1]?.[1])
    if (line.length < 2 || !reach.touches(line)) continue
    let run: Step[] = []
    const flush = () => { for (const ring of ribbon(run, steps(wide) / 2)) out.push({ osm: `way/${id}`, kind: 'water', name: publicNameOf(tags), shape: { outer: ring, holes: [] }, ring, m2: m2Of(ring) }); run = [] }
    line.forEach((b, i) => {
      const a = line[i - 1]
      if (!a) return
      const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, isCovered = water.near({ x0: x, z0: z, x1: x, z1: z }).some((ring) => isInRing(ring, x, z))
      if (isCovered || !reach.touches([a, b])) return flush()
      if (run.length === 0) run.push(a)
      run.push(b)
    })
    flush()
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.m2 - a.m2 || (a.osm < b.osm ? -1 : 1))
}

/** 水中的岛：水面里的洞，和写明是岛的。再大的多半住着人，不算 */
const ISLAND_M2 = { least: 100, most: 300_000 } as const
export function readIslands({ pack, place, far }: City, areas: readonly WholeArea[]): Ring[] {
  if (!far) return []
  const holes = areas.flatMap(({ kind, shape }) => (kind === 'water' ? shape.holes : []))
  const marked = readOutlines(pack, place, (tags) => tags['place'] === 'island' || tags['place'] === 'islet', (points) => far.touches(points), []).flatMap(({ shapes }) => shapes.map(({ outer }) => outer))
  return [...holes, ...marked].filter((ring) => { const m2 = m2Of(ring); return m2 >= ISLAND_M2.least && m2 <= ISLAND_M2.most })
}

/** 中线加宽成面。弯得太急会自交，就一分为二 */
function ribbon(line: readonly Step[], half: number): Ring[] {
  if (line.length < 2) return []
  const sideOf = (sign: number): Step[] => line.map((p, i) => {
    const a = line[i - 1] ?? p, b = line[i + 1] ?? p, unit = (u: Step, v: Step) => { const length = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / length, (v[1] - u[1]) / length] as const }
    const [ax, az] = unit(a === p ? p : a, a === p ? b : p), [bx, bz] = unit(b === p ? a : p, b === p ? p : b), mx = -(az + bz), mz = ax + bx, size = Math.hypot(mx, mz) || 1, stretch = Math.min(1.6, 2 / size)
    return [Math.round(p[0] + mx / size * half * stretch * sign), Math.round(p[1] + mz / size * half * stretch * sign)]
  })
  const ring = tidyRing([...sideOf(1), ...sideOf(-1).reverse()], 1)
  if (ring.length >= 3 && isSimple(ring)) return [ring]
  if (line.length === 2) return []
  const middle = Math.floor(line.length / 2)
  return [...ribbon(line.slice(0, middle + 1), half), ...ribbon(line.slice(middle), half)]
}

/** 影像地表只补空白：切成 250 m 见方，碰不到空白小格的不要。整片都留的话，有数据的地方会叠上双份的树 */
const PATCH = steps(250)
function patches(shape: Shape, isBlank: (ring: readonly Step[]) => boolean): Shape[] {
  const { x0, z0, x1, z1 } = boxOf(shape.outer), cut = (list: Shape[], axis: 0 | 1, from: number, to: number): Shape[] => {
    const out: Shape[] = []
    let rest = list
    for (let at = (Math.floor(from / PATCH) + 1) * PATCH; at < to; at += PATCH) { const halves = rest.map((own) => split(own, axis, at)); out.push(...halves.flatMap(([low]) => low)); rest = halves.flatMap(([, high]) => high) }
    return [...out, ...rest]
  }
  return cut(cut([shape], 0, x0, x1), 1, z0, z1).filter(({ outer }) => isBlank(outer))
}

/** 按格子切开，去掉洞，化简。reach 外的格子不要 */
export function cutAreas(areas: readonly WholeArea[], hasTile: (i: number, j: number) => boolean, dropped: string[], isBlank: (ring: readonly Step[]) => boolean = () => true, /** 离露天轨道远，边线可以粗一倍 */ isAway: (ring: readonly Step[]) => boolean = () => false): Map<string, DraftArea[]> {
  const out = new Map<string, DraftArea[]>()
  for (const { osm, kind, name, shape, isSeen, isStrip } of areas) {
    const { x0, z0, x1, z1 } = boxOf(shape.outer), tolerance = steps(isSeen ? SEEN_TOLERANCE_M : isStrip ? STRIP_TOLERANCE_M : kind === 'wetland' ? WETLAND_TOLERANCE_M : kind === 'water' || kind === 'farmland' ? 0.9 : 0.6), leastM2 = isSeen ? SEEN_LEAST_M2 : LEAST_M2
    let columns: { i: number; shapes: Shape[] }[] = [], rest = [shape]
    for (let i = Math.floor(x0 / STEPS); i <= Math.floor(x1 / STEPS); i++) {
      if ((i + 1) * STEPS > x1) { columns.push({ i, shapes: rest }); break }
      const halves = rest.map((own) => split(own, 0, (i + 1) * STEPS))
      columns.push({ i, shapes: halves.flatMap(([low]) => low) })
      rest = halves.flatMap(([, high]) => high)
    }
    columns = columns.filter(({ shapes }) => shapes.length > 0)
    for (const { i, shapes } of columns) {
      let own = shapes
      for (let j = Math.floor(z0 / STEPS); j <= Math.floor(z1 / STEPS); j++) {
        const isLast = (j + 1) * STEPS > z1, halves = isLast ? own.map((s): [Shape[], Shape[]] => [[s], []]) : own.map((s) => split(s, 1, (j + 1) * STEPS))
        own = halves.flatMap(([, high]) => high)
        if (!hasTile(i, j)) continue
        for (const ring of halves.flatMap(([low]) => low).flatMap((s) => (isSeen ? patches(s, isBlank) : [s])).flatMap((s) => withoutHoles(s)).flatMap((r) => simpleRings(r, isAway(r) ? Math.max(tolerance, AWAY_TOLERANCE) : tolerance))) {
          if (m2Of(ring) < leastM2) continue
          const key = `${i},${j}`, list = out.get(key) ?? []
          list.push({ kind, ring, name, ...(isSeen || isStrip ? { outlineLevel: 'inferred' as const } : {}) })
          out.set(key, list)
        }
      }
    }
    function simpleRings(raw: Ring, own: number, depth = 0): Ring[] {
      const ring = tidyRing(raw, own)
      if (ring.length < 3) return []
      if (isSimple(ring)) return [ring]
      // 自交多半只在一处，切开几次就能绕过去；切不出来的小块丢掉
      if (depth > 6 || m2Of(ring) < 60) { dropped.push(osm); return [] }
      const b = boxOf(ring), axis = b.x1 - b.x0 > b.z1 - b.z0 ? 0 : 1
      return split({ outer: ring, holes: [] }, axis, axis === 0 ? Math.round((b.x0 + b.x1) / 2) : Math.round((b.z0 + b.z1) / 2)).flat().flatMap(({ outer }) => simpleRings(outer, own, depth + 1))
    }
  }
  return out
}

/** 湿地本来就没有清楚的边 */
const WETLAND_TOLERANCE_M = 3
/** 放不下的城市，离露天轨道远的用地边线 */
const AWAY_TOLERANCE = steps(1.2)
/** 外扩的带子按 4 m 小格描边，锯齿抹平 */
const STRIP_TOLERANCE_M = 3
/** 卫星影像分出来的地表。分辨率 10 m，边上的锯齿抹平；太碎的不要 */
const SEEN_TOLERANCE_M = 6, SEEN_LEAST_M2 = 900
const SEEN: Readonly<Record<string, AreaKind>> = { crop: 'farmland', forest: 'wood', shrub: 'grass', grass: 'grass', mangrove: 'wood', wetland: 'wetland' }
/** 裸地和建成区说不清是什么，不用 */
export const readSeenAreas = ({ config, landCover, reach }: City): WholeArea[] => landCover.flatMap(({ id, kind: subtype, rings: [outer, ...holes] }): WholeArea[] => {
  const kind = subtype === 'crop' && config.noFarms ? 'grass' : SEEN[subtype]
  if (!kind || !outer || outer.length < 3 || !reach.meets(boxOf(outer))) return []
  return [{ osm: `overture/${id}`, kind, isSeen: true, name: undefined, shape: { outer, holes: holes.filter((ring) => ring.length >= 3) }, ring: outer, m2: m2Of(outer) }]
}).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.m2 - a.m2 || (a.osm < b.osm ? -1 : 1))

const FLATS: ReadonlySet<string> = new Set(['wetland', 'beach', 'sand', 'shingle', 'mud', 'shoal', 'reef', 'bare_rock'])
/** 地图上的湿地、滩涂和沙滩。和 landCover 一起只用来判断那里没有楼 */
export const readFlats = ({ pack, place, far }: City): Shape[] => (far ? readOutlines(pack, place, (tags) => FLATS.has(tags['natural'] ?? ''), (points) => far.meets(boxOf(points)), []).flatMap(({ shapes }) => shapes) : [])

const BUILT_UP: ReadonlySet<AreaKind | null> = new Set<AreaKind>(['residential', 'industrial', 'commercial', 'school'])
/** 地图写明是住宅、工厂、商业和学校的地方。那里影像上的“树林”是院子里的树荫，楼照样有 */
export const readTowns = ({ pack, place, far }: City): Shape[] => (far ? readOutlines(pack, place, (tags) => BUILT_UP.has(areaKind(tags)), (points) => far.meets(boxOf(points)), []).flatMap(({ shapes }) => shapes) : [])

/** 照规矩不收的几类用地。沿线一带照旧当普通的楼画，不写名字；more 多取的那几片里不收楼。都不放示意楼 */
export const readQuiet = ({ pack, place, far }: City): Ring[] => (far ? readOutlines(pack, place, (tags) => tags['landuse'] === 'military' || tags['amenity'] === 'prison', (points) => far.touches(points), []).flatMap(({ shapes }) => shapes.map(({ outer }) => outer)) : [])

/** 机场里面。跑道和停机坪没有对应的用地种类，不画，只用来判断那里本来就没有楼 */
export const readAirfields = ({ pack, place }: City): Ring[] => readOutlines(pack, place, (tags) => tags['aeroway'] === 'aerodrome' || tags['aeroway'] === 'apron', () => true, []).flatMap(({ shapes }) => shapes.map(({ outer }) => outer))

const isSignal = (tags: Tags) => tags['highway'] === 'traffic_signals' || tags['crossing'] === 'traffic_signals' && tags['highway'] === 'crossing'
export const signalNodes = ({ pack }: City): Set<number> => new Set(pack.nodes.filter(({ tags }) => isSignal(tags)).map(({ id }) => id))
/** 过街：点上写了的，加上“人行道过街段”和车行路共用的点 */
export function crossingNodes({ pack }: City): Set<number> {
  const out = new Set(pack.nodes.filter(({ tags }) => tags['highway'] === 'crossing' && tags['crossing'] !== 'no').map(({ id }) => id)), onRoad = new Set<number>()
  for (const { tags, refs } of pack.ways) if (/^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/.test(tags['highway'] ?? '')) for (const node of refs) onRoad.add(node)
  for (const { tags, refs } of pack.ways) if (tags['footway'] === 'crossing' || tags['cycleway'] === 'crossing') for (const node of refs) if (onRoad.has(node)) out.add(node)
  return out
}

export function buildSpots({ pack, place, reach }: City, roads: readonly DraftRoad[], buildings: readonly { ring: Step[] }[], crossings: ReadonlySet<number>, headingAt: (node: number) => number | null): DraftSpot[] {
  const drives = createGrid<{ a: Step; b: Step; half: number; isBig: boolean }>(steps(100)), walls = createGrid<readonly Step[]>(steps(100)), out: DraftSpot[] = []
  for (const { points, class: own, widthM, tunnel, bridge } of roads) if (!isWalk(own) && !tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) drives.add({ a, b, half: steps(widthM) / 2, isBig: own !== 'service' && !bridge }, boxOf([a, b])) })
  for (const { ring } of buildings) walls.add(ring, boxOf(ring))
  const placed = createGrid<DraftSpot & { readonly called: string | undefined }>(steps(50)), pointBox = (p: Step) => boxOf([p])
  const add = (kind: SpotKind, at: Step, headingRad: number, name?: string, apartM = 0, /** 地图上的名字，不写进成品，只用来认是不是同一站 */ called = name): void => {
    if (!reach.has(at[0], at[1])) return
    if (apartM > 0 && placed.near(pointBox(at), steps(apartM)).some((other) => other.kind === kind && other.called === called && Math.hypot(other.at[0] - at[0], other.at[1] - at[1]) < steps(apartM))) return
    const spot: DraftSpot = { kind, at, headingRad, name }
    placed.add({ ...spot, called }, pointBox(at))
    out.push(spot)
  }
  /** 树不长在车道上，也不长在楼里 */
  const isClear = (at: Step) => !drives.near(pointBox(at), steps(20)).some(({ a, b, half }) => awayFrom(at[0], at[1], a, b) < half) && !walls.near(pointBox(at)).some((ring) => isInRing(ring, at[0], at[1]))
  const roadHeading = (at: Step): number => {
    const best = drives.near(pointBox(at), steps(40)).map((road) => ({ road, away: awayFrom(at[0], at[1], road.a, road.b) + (road.isBig ? 0 : steps(15)) })).sort((p, q) => p.away - q.away)[0]
    return best ? headingOf(best.road.a, best.road.b) : 0
  }
  for (const { id, lat, lon, tags } of pack.nodes) {
    const at = place({ lat, lon }), heading = headingAt(id)
    if (crossings.has(id) && heading !== null) add('crossing', at, heading, undefined, 3)
    if (isSignal(tags) && heading !== null) add('signal', at, heading)
    if (tags['highway'] === 'bus_stop' || tags['public_transport'] === 'platform' && tags['railway'] === undefined && tags['subway'] !== 'yes' && tags['light_rail'] !== 'yes' && tags['ferry'] !== 'yes' && tags['train'] !== 'yes') add('busStop', at, roadHeading(at), publicNameOf(tags), 15, nameOf(tags))
    if (tags['natural'] === 'tree' && isClear(at)) add('tree', at, 0, undefined, 1.5)
    if (tags['railway'] === 'subway_entrance') add('subwayEntrance', at, 0, tags['ref'] && /^[\w-]{1,4}$/.test(tags['ref']) ? tags['ref'] : undefined, 4)
    if (tags['highway'] === 'street_lamp' || ['pole', 'tower', 'portal'].includes(tags['power'] ?? '')) add('pole', at, 0, undefined, 1)
    if (['gate', 'lift_gate', 'swing_gate', 'sliding_gate'].includes(tags['barrier'] ?? '')) add('gate', at, heading ?? roadHeading(at), undefined, 2)
  }
  // 过街点常常自己没有标签
  const tagged = new Set(pack.nodes.map(({ id }) => id))
  for (const id of [...crossings].sort((a, b) => a - b)) if (!tagged.has(id)) { const geo = pack.at(id), heading = headingAt(id); if (geo && heading !== null) add('crossing', place(geo), heading, undefined, 3) }
  for (const { tags, refs } of pack.ways) if (tags['natural'] === 'tree_row') {
    const line = refs.flatMap((node) => { const geo = pack.at(node); return geo ? [place(geo)] : [] }), every = steps(TREE_ROW_M)
    let left = 0
    line.forEach((b, i) => {
      const a = line[i - 1]
      if (!a) return
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      for (; left <= length && length > 0; left += every) { const at: Step = [Math.round(a[0] + (b[0] - a[0]) * left / length), Math.round(a[1] + (b[1] - a[1]) * left / length)]; if (isClear(at)) add('tree', at, 0, undefined, 1.5) }
      left -= length
    })
  }
  return out
}
