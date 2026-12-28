// 沿线的国铁：股道、道岔、站台，和由股道外扩出来的铁路用地。
// 只收 railway=rail。地铁、轻轨在 OpenStreetMap 里另有标签，那些股道由线网包管，这里不重复。
import type { RailOwner, RailRole, RailUsage } from '../src/line/street-tiles.ts'
import type { WholeArea } from './street-areas.ts'
import type { DraftBuilding, DraftPlatform, DraftRailPoint, DraftTrack, Step } from './street-encode.ts'
import type { Fix, SeenCount } from './street-buildings.ts'
import type { OsmWay, Tags } from './street-pbf.ts'
import { readOutlines } from './street-rings.ts'
import { trimmed } from './street-roads.ts'
import { areaOf, awayFrom, boxOf, centreOf, createGrid, gapOf, isInRing, isSimple, slimLine, withoutHoles, type Ring, type Shape } from './street-shape.ts'
import { metres, nameOf, steps, type City, type CityConfig } from './street-source.ts'
import { isYard } from './street-yards.ts'

export interface NationalRail { tracks: DraftTrack[]; points: DraftRailPoint[]; platforms: DraftPlatform[] }

const USAGES: ReadonlySet<string> = new Set<RailUsage>(['main', 'branch', 'industrial']), ROLES: ReadonlySet<string> = new Set<RailRole>(['siding', 'yard', 'spur', 'crossover'])
const POWER: Readonly<Record<string, DraftTrack['power']>> = { contact_line: 'overhead', no: 'none' }
const TOLERANCE = steps(0.25), PLATFORM_REACH = steps(10), SAME_PLATFORM = steps(2), SAME_TRACK = steps(1)

interface Edge extends Omit<DraftTrack, 'points' | 'ends'> { nodes: number[]; isGone: boolean }
const isYes = (value: string | undefined) => value !== undefined && value !== 'no'
const layerOf = (tags: Tags): number => Math.max(-5, Math.min(5, Math.trunc(Number(tags['layer'] ?? 0)) || 0))
const refOf = (value: string | undefined): string | undefined => { const own = value?.replace(/\//g, ';').replace(/\s/g, ''); return own && /^[\w;-]{1,9}$/.test(own) ? own : undefined }

export function edgeOf({ tags, refs }: OsmWay, withYards = false, /** 点名收的联络线，见 metroYards 的 links */ isLink = false): Edge | null {
  const isMetro = withYards && (isYard(tags) || isLink)
  // 军用专线不收
  if (tags['railway'] !== 'rail' && !isMetro || tags['usage'] === 'military' || refs.length < 2) return null
  const usage = tags['usage'] ?? '', role = tags['service'] ?? '', isBack = tags['oneway'] === '-1'
  return {
    nodes: isBack ? [...refs].reverse() : [...refs], isGone: false,
    usage: USAGES.has(usage) ? usage as RailUsage : 'unknown', role: isLink ? 'spur' : role === '' ? 'through' : ROLES.has(role) ? role as RailRole : 'unknown', // 刚查过在不在表里
    // 第三轨供电的，头上就没有接触网
    power: isMetro && tags['electrified'] === 'rail' ? 'none' : POWER[tags['electrified'] ?? ''] ?? 'unknown', direction: isBack || isYes(tags['oneway']) ? 'forward' : 'unknown',
    bridge: isYes(tags['bridge']), tunnel: isYes(tags['tunnel']) && tags['tunnel'] !== 'building_passage', layer: layerOf(tags),
    name: nameOf(tags), ref: refOf(tags['railway:track_ref']), ...(isMetro && { owner: 'metro' as const }),
  }
}
const looks = ({ usage, role, power, direction, bridge, tunnel, layer, name, ref, owner }: Edge): string => [usage, role, power, direction, bridge, tunnel, layer, name, ref, owner].join('|')

/** 点的位置和股道的两头，按点归拢 */
function endsOf(edges: readonly Edge[]): Map<number, Edge[]> {
  const out = new Map<number, Edge[]>()
  for (const edge of edges) for (const node of [edge.nodes[0], edge.nodes.at(-1)]) if (node !== undefined) { const own = out.get(node); if (own) own.push(edge); else out.set(node, [edge]) }
  return out
}
/** 在共用的点断开，把没有岔又一样的接回去 */
function linked(whole: readonly Edge[]): Edge[] {
  const uses = new Map<number, number>()
  for (const { nodes } of whole) for (const node of nodes) uses.set(node, (uses.get(node) ?? 0) + 1)
  const edges = whole.flatMap((edge) => {
    const out: Edge[] = []
    let from = 0
    edge.nodes.forEach((node, i) => { if (i > 0 && (i === edge.nodes.length - 1 || (uses.get(node) ?? 0) > 1)) { out.push({ ...edge, nodes: edge.nodes.slice(from, i + 1) }); from = i } })
    return out
  })
  const table = endsOf(edges)
  for (const [node, list] of table) {
    const [a, b] = list
    if (list.length !== 2 || !a || !b || a === b || looks(a) !== looks(b)) continue
    const [head, tail] = a.nodes.at(-1) === node ? [a, b] : [b, a], isTurned = head.nodes.at(-1) !== node || tail.nodes[0] !== node
    if (isTurned && a.direction === 'forward') continue
    const front = head.nodes.at(-1) === node ? head.nodes : [...head.nodes].reverse(), back = tail.nodes[0] === node ? tail.nodes : [...tail.nodes].reverse(), far = back.at(-1)
    if (far === undefined || front[0] === far) continue // 接成圈就没有头尾了
    head.nodes = [...front, ...back.slice(1)]
    tail.isGone = true
    const ends = table.get(far), i = ends?.indexOf(tail) ?? -1
    if (ends && i >= 0) ends[i] = head
  }
  return edges.filter(({ isGone }) => !isGone)
}

type Owners = NonNullable<CityConfig['railOwners']>
/** 股道归谁。先看写明的经营者；没写的照同名的股道，同名的不止一家就不认 */
export function ownersOf(ways: readonly OsmWay[], owners: Owners): (tags: Tags) => RailOwner | undefined {
  const told = ({ operator = '' }: Tags): RailOwner | undefined => {
    const own = (['national', 'private', 'regional'] as const).filter((key) => owners[key]?.some((word) => operator.includes(word)))
    return own.length === 1 ? own[0] : undefined
  }
  const byName = new Map<string, Set<RailOwner>>()
  for (const { tags } of ways) {
    const { railway, name } = tags, own = railway === 'rail' ? told(tags) : undefined
    if (name && own) byName.set(name, (byName.get(name) ?? new Set<RailOwner>()).add(own))
  }
  return (tags) => {
    const same = tags['operator'] === undefined ? byName.get(tags['name'] ?? '') : undefined
    return told(tags) ?? (same?.size === 1 ? [...same][0] : undefined)
  }
}

export function readRail(city: City): NationalRail {
  const { pack, place, reach, openTracks } = city, places = new Map<number, Step>()
  const at = (node: number): Step => {
    let own = places.get(node)
    if (!own) { const geo = pack.at(node); if (!geo) throw new Error(`股道上的点没有坐标：${node}`); places.set(node, own = place(geo)) }
    return own
  }
  // 直通运转的地方，地铁自己的线有的也标作 rail，线网包里已经有了
  const mine = new Set(city.network?.tracks.map(({ way }) => way)), ownerOf = city.config.railOwners && ownersOf(pack.ways, city.config.railOwners)
  const links = new Set(city.config.metroYards?.links?.ways)
  const whole = pack.ways.flatMap((way) => { const own = mine.has(way.id) ? null : edgeOf(way, city.config.metroYards !== undefined, links.has(way.id)), nodes = own?.nodes.filter((node, i, all) => pack.at(node) && node !== all[i - 1]) ?? []; return own && nodes.length >= 2 && reach.touches(nodes.map(at)) ? [{ ...own, nodes, owner: own.owner ?? ownerOf?.(way.tags) }] : [] })
  // 直通线上的短渡线也标作 rail，每个点都落在地铁自己的轨道上，那是地铁的
  const isMetro = (p: Step): boolean => openTracks.near(boxOf([p]), SAME_TRACK).some(([a, b]) => gapOf(a, b, p, p) <= SAME_TRACK)
  const edges = linked(whole).flatMap((edge) => trimmed(edge, at, reach.touches)).filter(({ nodes }) => { const line = slimLine(nodes.map(at), TOLERANCE); return line.length >= 2 && !line.every(isMetro) })
  const table = endsOf(edges)
  const tracks = edges.map(({ nodes, isGone: _, ...own }): DraftTrack => {
    const isShared = (node: number | undefined) => node !== undefined && (table.get(node)?.length ?? 0) > 1
    return { ...own, points: slimLine(nodes.map(at), TOLERANCE), ends: [isShared(nodes[0]), isShared(nodes.at(-1))] }
  })
  return { tracks, points: pointsOf(city, table, at), platforms: platformsOf(city, tracks.filter(({ owner }) => owner !== 'metro')) }
}

/** 场线从里面过的楼就是库房。没写层高的推这么高：停车库、检修库常见 9 到 12 m；只有一股穿过的小库是洗车、镟轮的，矮一些 */
const HALL_M = 10, SMALL_HALL_M = 7, SMALL_HALL_M2 = 1500
/**
 * 场线进库：库里看不见，截到墙上，墙上记一个门洞。没写用途的库原来当成住宅、棚子推，改成厂房。站房不动。
 * 截断的一头记作到此为止，不算和里面接着。
 */
export function housed({ tracks, points }: NationalRail, buildings: readonly DraftBuilding[], /** 人画的铁路用地 */ yards: readonly Shape[] = []): { tracks: DraftTrack[]; points: DraftRailPoint[]; halls: number } {
  const grid = createGrid<DraftBuilding>(steps(200)), halls = new Set<DraftBuilding>(), doors: DraftRailPoint[] = []
  for (const own of buildings) if (own.use !== 'station') grid.add(own, boxOf(own.ring))
  const holding = (p: Step): DraftBuilding | undefined => grid.near(boxOf([p])).find(({ ring }) => isInRing(ring, p[0], p[1]))
  const out = tracks.flatMap((track): DraftTrack[] => {
    if (track.owner !== 'metro' || !isGround(track)) return [track]
    let own: Step[] = [], isCut = [false, false], before: Step | undefined, wasIn: DraftBuilding | undefined
    const done: { points: Step[]; cut: boolean[] }[] = []
    const close = (at?: Step): void => { if (at) { own.push(at); isCut[1] = true } if (own.length > 1) done.push({ points: own, cut: isCut }); own = []; isCut = [false, false] }
    for (const p of track.points) {
      const from = before
      if (!from) { wasIn = holding(p); if (!wasIn) own = [p]; before = p; continue }
      // 一格一格找进出的地方，门洞才贴着墙
      const n = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1])))
      for (let k = 1; k <= n; k++) {
        const at: Step = [Math.round(from[0] + (p[0] - from[0]) * k / n), Math.round(from[1] + (p[1] - from[1]) * k / n)], isIn = holding(at)
        if (isIn && !wasIn) { halls.add(isIn); doors.push({ kind: 'door', level: 'inferred', at }); close(at) }
        if (!isIn && wasIn) { halls.add(wasIn); doors.push({ kind: 'door', level: 'inferred', at }); own = [at]; isCut = [true, false] }
        wasIn = isIn
      }
      if (!wasIn) { const [x, z] = own.at(-1) ?? []; if (x !== p[0] || z !== p[1]) own.push(p) }
      before = p
    }
    close()
    return done.map(({ points: line, cut }, i) => ({ ...track, points: line, ends: [track.ends[0] && i === 0 && !cut[0], track.ends[1] && i === done.length - 1 && !cut[1]] }))
  })
  for (const own of halls) if (own.useLevel === 'inferred' || own.use === 'shed') {
    own.use = 'works'; own.useLevel = 'inferred'
    if (own.heightLevel === 'inferred') own.heightM = metres(metres(Math.abs(areaOf(own.ring)))) < SMALL_HALL_M2 ? SMALL_HALL_M : HALL_M
  }
  // 场子里别的楼没写用途的，原来照大小猜成住宅；车场里没有住宅，当成厂房
  for (const { outer } of yards) {
    if (!tracks.some(({ owner, points: line }) => owner === 'metro' && line.some(([x, z]) => isInRing(outer, x, z)))) continue
    for (const own of grid.near(boxOf(outer))) if (own.useLevel === 'inferred' && own.use !== 'works' && own.ring.every(([x, z]) => isInRing(outer, x, z))) {
      own.use = 'works'
      if (own.heightLevel === 'inferred') own.heightM = Math.min(own.heightM, HALL_M)
    }
  }
  // 库里的道岔也看不见了
  const isOut = ({ at }: DraftRailPoint): boolean => { const own = holding(at); return !own || !halls.has(own) }
  return { tracks: out, points: [...points.filter(isOut), ...doors], halls: halls.size }
}

const POINT_KIND: Readonly<Record<string, DraftRailPoint['kind']>> = { switch: 'switch', railway_crossing: 'crossing', buffer_stop: 'buffer' }
/** 道岔、菱形交叉、车挡。三股以上相接却没标道岔的，按道岔算，标推定 */
function pointsOf({ pack }: City, table: ReadonlyMap<number, Edge[]>, at: (node: number) => Step): DraftRailPoint[] {
  const told = new Map(pack.nodes.flatMap(({ id, tags }) => { const kind = POINT_KIND[tags['railway'] ?? '']; return kind ? [[id, kind] as const] : [] }))
  return [...table].flatMap(([node, list]): DraftRailPoint[] => {
    const kind = told.get(node)
    if (kind) return [{ kind, level: 'public', at: at(node) }]
    return list.length >= 3 ? [{ kind: 'switch', level: 'inferred', at: at(node) }] : []
  })
}

const METRO = /^(subway|light_rail|monorail|tram)$/, OTHERS = ['subway', 'light_rail', 'monorail', 'tram', 'bus', 'ferry']
const isPlatform = (tags: Tags): boolean => (tags['railway'] === 'platform' || tags['public_transport'] === 'platform') && (tags['train'] === 'yes' || !OTHERS.some((key) => isYes(tags[key])))
/** 没写给谁用的站台，看挨着谁的股道 */
function platformsOf({ pack, place, reach }: City, tracks: readonly DraftTrack[]): DraftPlatform[] {
  type Side = readonly [Step, Step]
  const lineOf = ({ refs }: OsmWay): Step[] => refs.flatMap((node) => { const geo = pack.at(node); return geo ? [place(geo)] : [] })
  const gridOf = (lines: readonly (readonly Step[])[]) => { const out = createGrid<Side>(steps(100)); for (const line of lines) line.forEach((b, i) => { const a = line[i - 1]; if (a) out.add([a, b], boxOf([a, b])) }); return out }
  const national = gridOf(tracks.map(({ points }) => points)), metro = gridOf(pack.ways.filter(({ tags }) => METRO.test(tags['railway'] ?? '')).map(lineOf))
  const away = (points: readonly Step[], grid: typeof national): number => points.reduce((best, [x, z]) => grid.near({ x0: x, z0: z, x1: x, z1: z }, PLATFORM_REACH).reduce((own, [a, b]) => Math.min(own, awayFrom(x, z, a, b)), best), Infinity)
  const isOurs = (points: readonly Step[]): boolean => { const own = away(points, national); return own <= PLATFORM_REACH && own < away(points, metro) }
  const rest = (tags: Tags) => ({ layer: layerOf(tags), ref: refOf(tags['ref'] ?? tags['railway:track_ref']) })
  const rings = readOutlines(pack, place, isPlatform, (points) => reach.touches(points) && isOurs(points), []).flatMap(({ tags, shapes }) => shapes.flatMap((shape) => withoutHoles(shape)).flatMap((ring): DraftPlatform[] => {
    // 细长的站台化简后边会碰到边，那就用原来的；原来的就碰着，不要
    const slim = slimLine([...ring, ...ring.slice(0, 1)], TOLERANCE).slice(0, -1), own = isSimple(slim) ? slim : [...ring]
    return own.length >= 3 && isSimple(own) ? [{ isArea: true, points: areaOf(own) < 0 ? own.reverse() : own, ...rest(tags) }] : []
  }))
  // 有的站台既画了面又画了边线，留面
  const isTwice = ([x, z]: Step) => rings.some(({ points }) => isInRing(points, x, z) || points.some((a, i) => awayFrom(x, z, a, points[(i + 1) % points.length] ?? a) <= SAME_PLATFORM))
  const lines = pack.ways.flatMap((way): DraftPlatform[] => {
    if (!isPlatform(way.tags) || way.refs[0] === way.refs.at(-1)) return []
    const points = slimLine(lineOf(way), TOLERANCE)
    return points.length < 2 || !reach.touches(points) || !isOurs(points) || points.every(isTwice) ? [] : [{ isArea: false, points, ...rest(way.tags) }]
  })
  return [...rings, ...lines]
}

/** 车和接触网要从底下过，雨棚至少这么高，推定 */
const CANOPY_M = 9
export interface RailFix extends Fix { what: 'national-rail-dropped' | 'canopy-raised'; note: string; at: Step }
/** 压着地面股道的：机器认的外框去掉；没写高度的棚子是雨棚，抬高。人画的楼不动。返回逐个的编号、位置和理由 */
export function clearRail(tracks: readonly DraftTrack[], built: { buildings: (DraftBuilding & { osm: string })[]; seen: SeenCount }): RailFix[] {
  const sides = createGrid<readonly [Step, Step]>(steps(100))
  for (const own of tracks) if (isGround(own)) own.points.forEach((b, i) => { const a = own.points[i - 1]; if (a) sides.add([a, b], boxOf([a, b])) })
  const isOn = (ring: Ring) => sides.near(boxOf(ring)).some(([a, b]) => isInRing(ring, a[0], a[1]) || ring.some((p, i) => gapOf(a, b, p, ring[(i + 1) % ring.length] ?? p) === 0))
  const fixes: RailFix[] = []
  built.buildings = built.buildings.filter((own) => {
    const isSeen = own.outlineLevel === 'inferred', isLowShed = own.use === 'shed' && own.heightLevel === 'inferred' && own.heightM < CANOPY_M
    if (!isSeen && !isLowShed || !isOn(own.ring)) return true
    if (isSeen) { built.seen.used--; built.seen.onRail++; fixes.push({ osm: own.osm, what: 'national-rail-dropped', note: '机器认的外框压着国铁地面股道，去掉', at: centreOf(own.ring) }); return false }
    fixes.push({ osm: own.osm, what: 'canopy-raised', note: `棚子盖着国铁地面股道，没写高度，当雨棚，由 ${own.heightM} m 抬到 ${CANOPY_M} m`, at: centreOf(own.ring) })
    own.heightM = CANOPY_M
    return true
  })
  return fixes
}
/** 贴着地面的股道 */
const isGround = ({ bridge, tunnel, layer }: DraftTrack): boolean => !bridge && !tunnel && layer >= 0

/** 外扩：最外一股中线往外 8 m；股道之间的空当不到 30 m 的填满 */
const CELL = steps(4), OUT_M = 8, GAP_M = 30, TUCK_M = 8, LEAST_M2 = 200
/** 斜着挨的也算一片，不然贴着地块斜边的窄条会碎成一格一格 */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const
export interface Strip { at: Step; m2: number }
/**
 * 地面股道旁边没人画用地的地方，补一条铁路用地。用 4 m 小格算：外扩、填空当、去掉已有地块盖着的，再描出边来。
 * 边上往已有地块底下多伸 8 m，叠起来就没有缝。
 */
export function readStrips(tracks: readonly DraftTrack[], areas: readonly WholeArea[]): { areas: WholeArea[]; strips: Strip[] } {
  const keyOf = (i: number, j: number) => (i + 2 ** 20) * 2 ** 21 + j + 2 ** 20, iOf = (key: number) => Math.floor(key / 2 ** 21) - 2 ** 20, jOf = (key: number) => key % 2 ** 21 - 2 ** 20
  const disc = (m: number): [number, number][] => { const n = Math.ceil(m / metres(CELL)), out: [number, number][] = []; for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (Math.hypot(i, j) * metres(CELL) <= m) out.push([i, j]); return out }
  const reached = (m: number): Set<number> => {
    const out = new Set<number>(), wide = steps(m)
    for (const own of tracks) if (isGround(own)) own.points.forEach((b, n) => {
      const a = own.points[n - 1]
      if (!a) return
      const box = boxOf([a, b])
      for (let i = Math.floor((box.x0 - wide) / CELL); i <= (box.x1 + wide) / CELL; i++) for (let j = Math.floor((box.z0 - wide) / CELL); j <= (box.z1 + wide) / CELL; j++) if (awayFrom((i + 0.5) * CELL, (j + 0.5) * CELL, a, b) <= wide) out.add(keyOf(i, j))
    })
    return out
  }
  const beside = reached(OUT_M), wide = reached(GAP_M / 2), shrink = disc(GAP_M / 2 - OUT_M)
  const ground = [...wide].filter((key) => beside.has(key) || shrink.every(([i, j]) => wide.has(keyOf(iOf(key) + i, jOf(key) + j))))
  const drawn = createGrid<Shape>(steps(200))
  for (const { shape } of areas) drawn.add(shape, boxOf(shape.outer))
  const isBare = (key: number): boolean => {
    const x = (iOf(key) + 0.5) * CELL, z = (jOf(key) + 0.5) * CELL
    return !drawn.near({ x0: x, z0: z, x1: x, z1: z }).some(({ outer, holes }) => isInRing(outer, x, z) && !holes.some((hole) => isInRing(hole, x, z)))
  }
  const bare = new Set(ground.filter(isBare)), all = new Set(ground), tuck = disc(TUCK_M), out: WholeArea[] = [], strips: Strip[] = [], left = new Set(bare)
  for (const first of [...bare].sort((a, b) => a - b)) {
    if (!left.delete(first)) continue
    const own = [first]
    for (let n = 0; n < own.length; n++) { const key = own[n] ?? first; for (const [i, j] of AROUND) { const next = keyOf(iOf(key) + i, jOf(key) + j); if (left.delete(next)) own.push(next) } }
    const m2 = own.length * metres(CELL) ** 2
    if (m2 < LEAST_M2) continue
    const grown = new Set(own)
    for (const key of own) for (const [i, j] of tuck) { const next = keyOf(iOf(key) + i, jOf(key) + j); if (all.has(next) && !bare.has(next)) grown.add(next) }
    const middle = own[own.length >> 1] ?? first
    strips.push({ at: [(iOf(middle) + 0.5) * CELL, (jOf(middle) + 0.5) * CELL], m2 })
    for (const shape of outlinesOf(grown, iOf, jOf, keyOf)) out.push({ osm: `strip/${strips.length}`, kind: 'railway', isStrip: true, name: undefined, shape, ring: shape.outer, m2 })
  }
  return { areas: out, strips }
}

/** 小格连成的片描出外圈和洞，点在格角上。两格只碰一个角时拐回自己这边，圈就不会碰到自己 */
export function outlinesOf(cells: ReadonlySet<number>, iOf: (key: number) => number, jOf: (key: number) => number, keyOf: (i: number, j: number) => number): Shape[] {
  const has = (i: number, j: number) => cells.has(keyOf(i, j)), next = new Map<string, [number, number][]>()
  const side = (a: [number, number], b: [number, number]) => { const key = `${a}`, own = next.get(key); if (own) own.push(b); else next.set(key, [b]) }
  for (const key of cells) {
    const i = iOf(key), j = jOf(key)
    if (!has(i, j - 1)) side([i + 1, j], [i, j])
    if (!has(i - 1, j)) side([i, j], [i, j + 1])
    if (!has(i, j + 1)) side([i, j + 1], [i + 1, j + 1])
    if (!has(i + 1, j)) side([i + 1, j + 1], [i + 1, j])
  }
  const rings: Ring[] = []
  for (const [key, list] of next) while (list.length > 0) {
    const start = key.split(',').map(Number) as [number, number], ring: [number, number][] = [start] // 键就是两个数拼的
    let at = list.pop(), before = start
    while (at && `${at}` !== key) {
      ring.push(at)
      const here: [number, number] = at, ways: [number, number][] = next.get(`${here}`) ?? [], dx = here[0] - before[0], dz = here[1] - before[1]
      const n = ways.length < 2 ? 0 : ways.findIndex(([x, z]) => dx * (z - here[1]) - dz * (x - here[0]) < 0)
      before = here
      at = ways.splice(Math.max(0, n), 1)[0]
    }
    const corners = ring.filter((p, i) => { const a = ring[(i + ring.length - 1) % ring.length] ?? p, b = ring[(i + 1) % ring.length] ?? p; return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]) })
    rings.push(corners.map(([i, j]): Step => [i * CELL, j * CELL]))
  }
  const outers = rings.filter((ring) => areaOf(ring) > 0), holes = rings.filter((ring) => areaOf(ring) < 0)
  return outers.map((outer) => ({ outer, holes: holes.filter(([p]) => p !== undefined && isInRing(outer, p[0] + 0.5, p[1] + 0.5)) }))
}
