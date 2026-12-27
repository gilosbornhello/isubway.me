// 楼：清理外框，让开轨道，判断用途，推定高度。算法说明在 data/shanghai/streets/README.md，改这里要一起改。
import { USES } from '../src/line/street-tiles-codec.ts'
import type { AreaKind, BuildingUse, Level } from '../src/line/street-tiles.ts'
import type { DraftBuilding, DraftRoad, Step } from './street-encode.ts'
import { createHeights } from './street-heights.ts'
import { readQuiet } from './street-areas.ts'
import { publicNameOf } from './street-names.ts'
import type { Tags } from './street-pbf.ts'
import { readOutlines } from './street-rings.ts'
import { piecesOf, type Part } from './street-pieces.ts'
import { areaOf, awayFrom, boxOf, centreOf, clip, createGrid, gapOf, hullOf, isInRing, isSimple, sidesOf, split, tidyRing, withoutHoles, type Box, type Cut, type Ring } from './street-shape.ts'
import { isWalk } from './street-roads.ts'
import { metres, numberOf, steps, type City } from './street-source.ts'

const TOLERANCE = steps(0.35), LEAST_M2 = 12, LEAST_PIECE_M2 = 25
/** 轨道中线到楼的最小距离：双线高架的桥面每侧约 4.5 m，推定。路堑段可以在 source.json 的 cutClear 里另写 */
export const RAIL_CLEAR_M = 4.5
/** 补充外框：小于这么大的多半是车棚、集装箱；车行路中线在里面超过这么长就不用 */
const LEAST_SEEN_M2 = 25, ROAD_INSIDE_M = 3, SEEN_TOLERANCE = steps(0.6)
/** 车行道边到墙至少留这么多 */
const WALL_GAP_M = 0.5
const SAMPLES = 6
/** 裙房离塔楼留一条缝，墙不贴在一起闪；零头让切线不会正好穿过顶点 */
const TOWER_GAP = steps(0.3) + 0.237

export interface Fix { osm: string; what: 'station' | 'cut' | 'rail-dropped' | 'crossed-fixed' | 'crossed-dropped' | 'duplicate' | 'national-rail-dropped' | 'canopy-raised'; note?: string }
interface Work { osm: string; tags: Tags; ring: Ring; m2: number; box: Box; use: BuildingUse; useLevel: Level; heightM: number | null; isStation: boolean; isSeen?: boolean; /** 分段画的，用途跟整栋走 */ whole?: Work; /** 裙房没写高度，最多推到这么高 */ mostM?: number; /** 塔楼的外框是推的 */ isGuessed?: boolean; /** 高度是由层数换算的 */ isReckoned?: boolean }
export interface LandUse { kind: AreaKind; ring: Ring; m2: number }

const m2Of = (ring: readonly Step[]): number => metres(metres(Math.abs(areaOf(ring))))
const LANDS: ReadonlySet<string> = new Set(['residential', 'industrial', 'commercial', 'school'])
/** 外接方框这么大的算大楼 */
const LARGE_M2 = 2500
const SKIP = new Set(['no', 'construction', 'ruins', 'collapsed', 'demolished', 'bridge'])

/** 机器认出来的外框，各因为什么没用 */
export interface SeenCount { given: number; used: number; overlapsMapped: number; onRoad: number; onRail: number; onWater: number; tooSmall: number }
export function buildBuildings(city: City, lands: readonly LandUse[], roads: readonly DraftRoad[]): { buildings: (DraftBuilding & { osm: string })[]; fixes: Fix[]; broken: string[]; seen: SeenCount } {
  const { pack, place, reach, openTracks, cutTracks, stops } = city, denseHome: BuildingUse = city.config.homes?.dense ?? 'lane', shedM2 = city.config.homes?.leastM2 ?? 45, fixes: Fix[] = [], broken: string[] = []
  /** 剧院、会堂一类两三百米宽的，中心常在取数范围外。只看中心就整栋丢掉，原地会立起示意楼 */
  const isLarge = (points: readonly Step[]) => { const { x0, z0, x1, z1 } = boxOf(points); return metres(x1 - x0) * metres(z1 - z0) >= LARGE_M2 }
  const near = (points: readonly Step[]) => { const c = centreOf(points); return reach.has(c[0], c[1]) || city.config.open !== undefined && isLarge(points) && reach.touches([...points, ...points.slice(0, 1)]) }
  const isAboveGround = (tags: Tags) => tags['location'] !== 'underground' && !(Number(tags['layer'] ?? 0) < 0)
  const outlines = readOutlines(pack, place, (tags) => tags['building'] !== undefined && !SKIP.has(tags['building']) && isAboveGround(tags), near, broken)

  const quiet = readQuiet(city), isQuiet = (points: readonly Step[]) => { const [x, z] = centreOf(points); return city.isExtra(points) && quiet.some((ring) => isInRing(ring, x, z)) }
  let works = outlines.flatMap(({ osm, tags, shapes }) => shapes.flatMap((shape) => withoutHoles(shape)).flatMap((raw): Work[] => {
    const ring = repaired(raw, osm)
    if (!ring || m2Of(ring) < LEAST_M2 || isQuiet(ring)) return []
    return [{ osm, tags, ring, m2: m2Of(ring), box: boxOf(ring), use: 'other', useLevel: 'inferred', heightM: heightTag(tags), isStation: false }]
  }))
  function repaired(raw: Ring, osm: string): Ring | null {
    const ring = tidyRing(raw, TOLERANCE)
    if (ring.length < 3) return null
    if (isSimple(ring)) return ring
    const hull = tidyRing(hullOf(ring), TOLERANCE)
    // 只是画错一两个点的，凸包和原面积差不多；差得多就不猜
    const isClose = isSimple(hull) && Math.abs(areaOf(ring)) > 0.75 * Math.abs(areaOf(hull))
    fixes.push({ osm, what: isClose ? 'crossed-fixed' : 'crossed-dropped' })
    return isClose ? hull : null
  }

  // 整栋没写高度、分段写了的，用分段里最高的
  const parts = createGrid<Part & { at: Step }>(steps(200))
  for (const { tags, shapes } of readOutlines(pack, place, (own) => own['building:part'] !== undefined && own['building:part'] !== 'no' && heightTag(own) !== null, near, [])) {
    const ring = shapes[0]?.outer, heightM = heightTag(tags)
    if (ring && heightM) { const at = centreOf(ring); parts.add({ at, heightM, tags, ring }, boxOf([at])) }
  }
  if (city.config.pieces) works = works.flatMap(byPieces)
  for (const own of works) if (own.heightM === null && own.mostM === undefined) for (const part of parts.near(own.box)) if (isInRing(own.ring, part.at[0], part.at[1])) own.heightM = Math.max(own.heightM ?? 0, part.heightM)

  const known = new Map<string, BuildingUse | undefined>()
  for (const { name, at: [lat, lon], heightM, use, towerM2, isTowerAt, isReckoned } of city.config.known ?? []) {
    const [x, z] = place({ lat, lon }), own = works.filter(({ ring }) => isInRing(ring, x, z)).sort((a, b) => b.m2 - a.m2)[0]
    if (!own) throw new Error(`${name}：写了公开高度，那里却没有楼`)
    known.set(own.osm, use)
    if (towerM2 === undefined) { for (const part of works) if (part.osm === own.osm) { part.heightM = heightM; if (isReckoned) part.isReckoned = true }; continue }
    const ring = towerIn(own.ring, towerM2, isTowerAt ? [x, z] : undefined), osm = `${own.osm}#1`
    known.set(osm, use)
    works.push({ ...own, osm, ring, m2: m2Of(ring), box: boxOf(ring), heightM, whole: own, isGuessed: true, ...(isReckoned && { isReckoned }) })
    own.mostM = 24
  }
  works = withoutDoubles(works)
  works = works.flatMap(offRails)
  for (const { name, at: [lat, lon] } of city.config.towers?.places ?? []) works = offTower(works, name, place({ lat, lon }))
  const seen: SeenCount = { given: city.footprints.length, used: 0, overlapsMapped: 0, onRoad: 0, onRail: 0, onWater: 0, tooSmall: 0 }
  works = works.concat(readSeen())
  const landGrid = createGrid<LandUse>(steps(500))
  for (const land of lands) if (LANDS.has(land.kind)) landGrid.add(land, boxOf(land.ring))
  const grid = createGrid<Work>(steps(200))
  for (const own of works) grid.add(own, own.box)
  for (const own of works) {
    if (!own.whole) { judge(own); continue }
    judge(own.whole)
    const { use, useLevel } = own.whole, isTall = (own.heightM ?? 0) > 40
    // 商场上面的塔楼是写字楼或酒店，画商场的墙就没有窗了；住宅底下的裙房是店面
    if (isTall && ['mall', 'shop', 'works', 'other', 'slab', 'house', 'lane', 'shed'].includes(use)) { own.use = use === 'slab' || use === 'house' || use === 'lane' ? 'tower' : 'office'; own.useLevel = 'inferred' } else if (!isTall && use === 'tower') { own.use = own.heightM !== null && own.heightM > 15 ? 'slab' : 'shop'; own.useLevel = 'inferred' } else { own.use = use; own.useLevel = useLevel }
  }
  // 单独查了高度的都是对外开放的大建筑，画成公共建筑，不写名字
  for (const own of works) if (known.has(own.osm)) { own.use = known.get(own.osm) ?? 'public'; own.useLevel = 'inferred' }
  // 旁边的楼照写明了的推，一栋算一栋：分段的按整栋最高处算，裙房不另算，不然别的楼跟着变。单独查来的写字楼都特别高，不拿来推别的
  const heights = createHeights([...new Set(works.filter(({ osm }) => known.get(osm) === undefined).map((own) => own.whole ?? own))], city.config.heights ?? [], place)
  return {
    fixes, broken, seen,
    buildings: works.flatMap(inPieces).map((own) => {
      const { osm, ring, use, useLevel, tags } = own, name = ['station', 'school', 'hospital', 'public'].includes(use) && !known.has(osm) ? publicNameOf(tags) : undefined
      const guess = own.heightM === null ? heights(own) : null, heightM = own.heightM ?? Math.min(guess?.heightM ?? 0, own.mostM ?? Infinity)
      return { osm, ring, use: guess?.use ?? use, useLevel: guess && guess.use !== use ? 'inferred' : useLevel, outlineLevel: own.isSeen || own.isGuessed ? 'inferred' : undefined, heightM: Math.max(2.5, Math.round(heightM * 4) / 4), heightLevel: own.heightM === null || own.isReckoned ? 'inferred' : 'public', name }
    }),
  }

  /** 外框的凸包缩到这么大，放在正中，或者挪到 at */
  function towerIn(ring: Ring, m2: number, at?: Step): Ring {
    const hull = hullOf(ring), [x, z] = centreOf(hull), [toX, toZ] = at ?? [x, z], by = Math.min(0.95, Math.sqrt(m2 / m2Of(hull)))
    return tidyRing(hull.map(([px, pz]): Step => [Math.round(toX + (px - x) * by), Math.round(toZ + (pz - z) * by)]), TOLERANCE)
  }

  /** 分了段的照段画。车站和压着轨道的另有办法，不拆 */
  function byPieces(own: Work): Work[] {
    const inside = parts.near(own.box).filter(({ at }) => isInRing(own.ring, at[0], at[1]))
    if (inside.length === 0 || openTracks.near(own.box, steps(RAIL_CLEAR_M)).some(([a, b]) => gapTo(own.ring, a, b) < steps(RAIL_CLEAR_M)) || ['train_station', 'station', 'transportation'].includes(own.tags['building'] ?? '')) return [own]
    const pieces = piecesOf(own.ring, inside, own.heightM)?.flatMap(({ ring: raw, heightM, mostM }, i): Work[] => {
      const ring = tidyRing(raw, TOLERANCE)
      return ring.length >= 3 && isSimple(ring) ? [{ ...own, osm: `${own.osm}#${i + 1}`, ring, m2: m2Of(ring), box: boxOf(ring), heightM, whole: own, ...(mostM !== undefined && { mostM }) }] : []
    }) ?? []
    if (pieces.length < 2) return [own]
    own.heightM ??= Math.max(...inside.map(({ heightM }) => heightM))
    return pieces
  }

  /** 补充外框只填空：和画好的楼碰上就不用，压着路和轨道的也不用 */
  function readSeen(): Work[] {
    const mapped = createGrid<Work>(steps(200)), lanes = createGrid<{ a: Step; b: Step; half: number }>(steps(100)), water = createGrid<Ring>(steps(300)), clear = steps(RAIL_CLEAR_M), out: Work[] = []
    for (const own of works) mapped.add(own, own.box)
    for (const { points, class: own, tunnel, widthM } of roads) if (!isWalk(own) && !tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) lanes.add({ a, b, half: steps(widthM / 2) }, boxOf([a, b])) })
    for (const { kind, ring } of lands) if (kind === 'water') water.add(ring, boxOf(ring))
    for (const { id, rings } of city.footprints) {
      const [outer, ...holes] = rings
      if (!outer) continue
      for (const raw of withoutHoles({ outer, holes })) {
        const ring = tidyRing(raw, SEEN_TOLERANCE), m2 = m2Of(ring), box = boxOf(ring)
        if (m2 < Math.max(LEAST_SEEN_M2, city.leastSeenM2(ring)) || !isSimple(ring) || isQuiet(ring)) { seen.tooSmall++; continue }
        const own: Work = { osm: `overture/${id}`, tags: {}, ring, m2, box, use: 'other', useLevel: 'inferred', heightM: null, isStation: false, isSeen: true }
        if (mapped.near(box).some((other) => shareInside(own, other) > (other.isSeen ? 0.4 : 0.05) || shareInside(other, own) > (other.isSeen ? 0.4 : 0.05))) { seen.overlapsMapped++; continue }
        if (openTracks.near(box, clear).some(([a, b]) => gapTo(ring, a, b) < clear)) { seen.onRail++; continue }
        const at = centreOf(ring), spot = boxOf([at]) // 路面上的多半是车、龙门架，水池上的是池盖
        if (water.near(spot).some((own) => isInRing(own, at[0], at[1]))) { seen.onWater++; continue }
        if (lanes.near(spot, steps(30)).some(({ a, b, half }) => awayFrom(at[0], at[1], a, b) < half) || lanes.near(box).reduce((sum, { a, b }) => sum + lengthInside(ring, a, b), 0) > ROAD_INSIDE_M) { seen.onRoad++; continue }
        mapped.add(own, box)
        out.push(own)
        seen.used++
      }
    }
    return out
  }

  /** 同一栋画了两遍：小的大半在大的里面。更高的小楼是裙房上的塔楼，留着 */
  function withoutDoubles(list: readonly Work[]): Work[] {
    const all = createGrid<Work>(steps(200)), gone = new Set<Work>()
    for (const own of list) all.add(own, own.box)
    for (const own of [...list].sort((a, b) => a.m2 - b.m2 || (a.osm < b.osm ? 1 : -1))) for (const other of all.near(own.box)) {
      if (other === own || gone.has(other) || other.m2 < own.m2 || other.osm === own.osm) continue
      if ((own.heightM ?? 0) > (other.heightM ?? 0) + 3 || shareInside(own, other) < 0.5) continue
      gone.add(own)
      if (!own.whole) fixes.push({ osm: own.osm, what: 'duplicate', note: `与 ${other.osm} 重叠` })
      break
    }
    return list.filter((own) => !gone.has(own))
  }

  /** 矮的那栋把塔楼包进去了，切掉塔楼占的一块 */
  function offTower(list: readonly Work[], name: string, [x, z]: Step): Work[] {
    const tower = list.filter(({ ring }) => isInRing(ring, x, z)).sort((a, b) => (b.heightM ?? 0) - (a.heightM ?? 0))[0]
    if (!tower) throw new Error(`${name}：写了要从裙房里切掉，那里却没有楼`)
    return list.flatMap((own) => {
      if (own === tower || (own.heightM ?? 0) >= (tower.heightM ?? 0) || shareInside(tower, own) < 0.5) return [own]
      const pieces = cutOut(own.ring, tower.ring).filter((ring) => m2Of(ring) >= LEAST_PIECE_M2 && isSimple(ring))
      fixes.push({ osm: own.osm, what: 'cut', note: `让开${name}，剩 ${Math.round(pieces.reduce((sum, ring) => sum + m2Of(ring), 0) / own.m2 * 100)}%` })
      return pieces.map((ring) => ({ ...own, ring, m2: m2Of(ring), box: boxOf(ring) }))
    })
  }

  function offRails(own: Work): Work[] {
    const clear = steps(RAIL_CLEAR_M), tracks = openTracks.near(own.box, clear).filter(([a, b]) => gapTo(own.ring, a, b) < clear)
    const cutClear = steps(city.config.cutClear?.clearM ?? 0), cuts = cutTracks.near(own.box, cutClear).filter(([a, b]) => gapTo(own.ring, a, b) < cutClear)
    if (tracks.length + cuts.length === 0) return [own]
    const centre = centreOf(own.ring), stop = stops.find(({ at, isOpen }) => isOpen && Math.hypot(at[0] - centre[0], at[1] - centre[1]) < steps(160))
    const isTagged = ['train_station', 'station', 'transportation'].includes(own.tags['building'] ?? '') || own.tags['railway'] === 'station' || own.tags['public_transport'] === 'station' || /(站|駅|Station)$/.test(own.tags['name'] ?? '')
    // 没写是车站的，要停车点就在里面才认
    if (stop && (isTagged || isInRing(own.ring, stop.at[0], stop.at[1]))) {
      fixes.push({ osm: own.osm, what: 'station', note: `${stop.lineName} ${stop.name}`.trim() })
      return [{ ...own, isStation: true }]
    }
    if (isTagged) { fixes.push({ osm: own.osm, what: 'station', note: '国铁或其他站房' }); return [{ ...own, isStation: true }] }
    const pieces = ([[tracks, clear], [cuts, cutClear]] as const).reduce<Ring[]>((rings, [near, far]) => (near.length > 0 ? rings.flatMap((ring) => cutAway(ring, near, far)) : rings), [own.ring]).filter((ring) => m2Of(ring) >= LEAST_PIECE_M2 && isSimple(ring) && !openTracks.near(boxOf(ring), clear).some(([a, b]) => gapTo(ring, a, b) < clear - 3))
    fixes.push({ osm: own.osm, what: pieces.length > 0 ? 'cut' : 'rail-dropped', ...(pieces.length > 0 ? { note: `剩 ${Math.round(pieces.reduce((sum, ring) => sum + m2Of(ring), 0) / own.m2 * 100)}%` } : {}) })
    return pieces.map((ring) => ({ ...own, ring, m2: m2Of(ring), box: boxOf(ring) }))
  }

  function judge(own: Work): void {
    const { tags, m2, ring } = own, [short, long] = sidesOf(ring).map(metres) as [number, number], kind = tags['building'] ?? 'yes', amenity = tags['amenity'] ?? '', levels = own.heightM === null ? null : own.heightM / 3
    const set = (use: BuildingUse, useLevel: Level = 'public') => { own.use = use; own.useLevel = useLevel }
    const home = (isTagged: boolean): void => {
      const isLong = long >= short * 1.7
      if (levels !== null) return levels >= 10 ? set('tower', isTagged ? 'public' : 'inferred') : levels <= 3.6 && m2 < 260 ? set(denseHere() ? denseHome : 'house', 'inferred') : set('slab', isTagged ? 'public' : 'inferred')
      if (m2 < 130 || short < 7.5) return set(denseHere() ? denseHome : 'house', 'inferred')
      return set(isLong || m2 < 280 ? 'slab' : 'tower', 'inferred')
    }
    /** 周围 60 m 小房子密集，当作里弄；没有里弄的城市还是独栋 */
    const denseHere = (): boolean => {
      const c = centreOf(ring), reachOwn = steps(60), around = grid.near({ x0: c[0], z0: c[1], x1: c[0], z1: c[1] }, reachOwn)
      return around.filter((other) => other.m2 < 700).length >= 9 && around.reduce((sum, other) => sum + other.m2, 0) > 0.3 * 120 * 120
    }
    if (own.isStation || ['train_station', 'station', 'transportation'].includes(kind) || tags['railway'] === 'station' || tags['public_transport'] === 'station') return set('station', own.isStation && kind === 'yes' ? 'inferred' : 'public')
    if (['house', 'detached', 'terrace', 'semidetached_house', 'bungalow', 'villa', 'farm', 'cabin'].includes(kind)) return set('house')
    if (['school', 'kindergarten', 'university', 'college'].includes(kind) || ['school', 'kindergarten', 'university', 'college'].includes(amenity)) return set('school')
    if (kind === 'hospital' || kind === 'clinic' || amenity === 'hospital') return set('hospital')
    if (['industrial', 'warehouse', 'manufacture', 'factory', 'hangar'].includes(kind)) return set('works')
    if (['garage', 'garages', 'shed', 'roof', 'hut', 'service', 'carport', 'parking', 'greenhouse', 'guardhouse', 'toilets', 'kiosk', 'container'].includes(kind)) return set('shed')
    if (tags['shop'] === 'mall' || kind === 'mall') return set('mall')
    if (kind === 'retail' || kind === 'supermarket' || kind === 'shop' || tags['shop'] !== undefined) return set(m2 > 4000 ? 'mall' : 'shop', m2 > 4000 ? 'inferred' : 'public')
    if (kind === 'office' || kind === 'commercial' || kind === 'hotel' || tags['office'] !== undefined || tags['tourism'] === 'hotel') return set('office', kind === 'office' ? 'public' : 'inferred')
    if (tags['aeroway'] === 'terminal' || ['public', 'civic', 'government', 'church', 'temple', 'mosque', 'museum', 'stadium', 'sports_hall', 'sports_centre', 'grandstand', 'religious', 'chapel', 'pavilion', 'pagoda', 'cathedral', 'theatre', 'library'].includes(kind) || ['place_of_worship', 'library', 'theatre', 'townhall', 'police', 'fire_station', 'community_centre', 'courthouse'].includes(amenity) || tags['tourism'] === 'museum') return set('public')
    if (['apartments', 'residential', 'dormitory'].includes(kind)) return home(true)
    const at = centreOf(ring), land = landGrid.near(boxOf([at])).filter((area) => isInRing(area.ring, at[0], at[1])).sort((a, b) => a.m2 - b.m2)[0]
    if (m2 < shedM2) return set('shed', 'inferred')
    if (land?.kind === 'school') return set('school', 'inferred')
    if (land?.kind === 'industrial') return set('works', 'inferred')
    if (land?.kind === 'commercial') return set(m2 < 500 ? 'shop' : 'office', 'inferred')
    if (land?.kind === 'residential') return home(false)
    // 不在任何用地里：窄长的当板楼，大块的当厂房，其余不猜
    if (m2 > 3500) return set(levels !== null && levels > 5 ? 'office' : 'works', 'inferred')
    if (long >= short * 2 && short >= 8 && short <= 18 && long <= 90) return home(false)
    if (m2 < 130) return home(false)
    if (levels !== null && levels >= 10) return set('tower', 'inferred')
  }
}

export function heightTag(tags: Tags): number | null {
  const height = numberOf(tags['height'] ?? tags['building:height'], 2, 650)
  if (height !== null) return height
  const levels = numberOf(tags['building:levels'], 1, 130)
  return levels === null ? null : levels * 3.2 + 0.6
}
/** 会展中心一类一公里多长的，从中间切开。不然归到一格里会伸出去太远，走到跟前还没载入 */
const LONGEST_M = 1200
function inPieces(own: Work): Work[] {
  const { x0, z0, x1, z1 } = own.box, axis = x1 - x0 > z1 - z0 ? 0 : 1, long = axis === 0 ? x1 - x0 : z1 - z0
  if (metres(long) <= LONGEST_M) return [own]
  const rings = split({ outer: own.ring, holes: [] }, axis, Math.round(axis === 0 ? (x0 + x1) / 2 : (z0 + z1) / 2)).flat().map(({ outer }) => tidyRing(outer, 0)).filter((ring) => m2Of(ring) >= LEAST_M2 && isSimple(ring))
  return rings.flatMap((ring) => inPieces({ ...own, ring, m2: m2Of(ring), box: boxOf(ring) }))
}

/** 线段在环里面有多长，米 */
export function lengthInside(ring: readonly Step[], a: Step, b: Step): number {
  const length = metres(Math.hypot(b[0] - a[0], b[1] - a[1])), count = Math.ceil(length)
  let inside = 0
  for (let k = 0; k < count; k++) { const t = (k + 0.5) / count; if (isInRing(ring, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) inside++ }
  return count === 0 ? 0 : inside / count * length
}
/** 路宽多半是推的。推宽了会伸进两边的楼，就收到刚好放得下，最多收到六成 */
export function fitWidths(roads: readonly DraftRoad[], buildings: readonly { ring: Step[] }[]): number {
  const walls = createGrid<Ring>(steps(100))
  let count = 0
  for (const { ring } of buildings) walls.add(ring, boxOf(ring))
  for (const road of roads) {
    if (road.tunnel || road.bridge || road.layer > 0) continue
    const half = steps(road.widthM / 2 + WALL_GAP_M)
    let least = half
    road.points.forEach((b, i) => {
      const a = road.points[i - 1]
      // 直接穿过去的是门洞或雨棚，不靠收窄解决
      if (a) for (const ring of walls.near(boxOf([a, b]), half)) { const gap = gapTo(ring, a, b); if (gap > 0) least = Math.min(least, gap) }
    })
    if (least >= half) continue
    road.widthM = Math.max(road.widthM * 0.6, Math.floor((metres(least) - WALL_GAP_M) * 8) / 4)
    count++
  }
  return count
}
export function gapTo(ring: readonly Step[], a: Step, b: Step): number {
  if (isInRing(ring, a[0], a[1]) || isInRing(ring, b[0], b[1])) return 0
  let least = Infinity, p = ring.at(-1)
  for (const q of ring) { if (p) { least = Math.min(least, gapOf(a, b, p, q)); if (least === 0) return 0 } p = q }
  return least
}
function shareInside(own: Work, other: Work): number {
  const { x0, z0, x1, z1 } = own.box
  let all = 0, inside = 0
  for (let i = 0; i < SAMPLES; i++) for (let j = 0; j < SAMPLES; j++) {
    const x = x0 + (x1 - x0) * (i + 0.5) / SAMPLES, z = z0 + (z1 - z0) * (j + 0.5) / SAMPLES
    if (!isInRing(own.ring, x, z)) continue
    all++
    if (isInRing(other.ring, x, z)) inside++
  }
  return all === 0 ? 0 : inside / all
}
/** 沿塔楼的每条边切一刀：边外的留下，边里的接着切，最后剩的就是塔楼占的 */
function cutOut(ring: Ring, tower: Ring): Ring[] {
  const hull = hullOf(tower), [cx, cz] = centreOf(hull), out: Ring[] = []
  let rest: Ring[] = [ring]
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length] ?? a, long = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (long === 0) return
    const ux = (b[0] - a[0]) / long, uz = (b[1] - a[1]) / long, turn = Math.sign((cz - a[1]) * ux - (cx - a[0]) * uz) || 1
    const outside = (p: Step) => -turn * ((p[1] - a[1]) * ux - (p[0] - a[0]) * uz) - TOWER_GAP, t = (x: number, z: number) => x * ux + z * uz
    const cut = (own: Cut) => rest.flatMap((outer) => clip({ outer, holes: [] }, own)).map(({ outer }) => outer)
    out.push(...cut({ d: outside, t }))
    rest = cut({ d: (p) => -outside(p), t })
  })
  return out.map((own) => tidyRing(own, 0))
}
/** 顺着穿过楼的那段轨道切一条带子，留两边 */
function cutAway(ring: Ring, tracks: readonly (readonly [Step, Step])[], clear: number): Ring[] {
  const box = boxOf(ring), reach = clear * 2, inBox = (x: number, z: number) => x >= box.x0 - reach && x <= box.x1 + reach && z >= box.z0 - reach && z <= box.z1 + reach
  const samples = tracks.flatMap(([a, b]) => Array.from({ length: 41 }, (_, k) => [a[0] + (b[0] - a[0]) * k / 40, a[1] + (b[1] - a[1]) * k / 40] as const).filter(([x, z]) => inBox(x, z)))
  const main = tracks.map(([a, b]) => ({ a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) })).sort((p, q) => q.length - p.length)[0], origin = samples[0]
  if (!main || !origin || main.length === 0) return []
  const ux = (main.b[0] - main.a[0]) / main.length, uz = (main.b[1] - main.a[1]) / main.length
  const off = (x: number, z: number) => (z - origin[1]) * ux - (x - origin[0]) * uz, offs = samples.map(([x, z]) => off(x, z))
  const t = (x: number, z: number) => x * ux + z * uz, right = Math.max(...offs) + clear + 1.237, left = Math.min(...offs) - clear - 1.237 // 零头让线不会正好穿过顶点
  const sides: Cut[] = [{ d: (p) => off(p[0], p[1]) - right, t }, { d: (p) => left - off(p[0], p[1]), t }]
  return sides.flatMap((cut) => clip({ outer: ring, holes: [] }, cut)).map(({ outer }) => tidyRing(outer, 0))
}
