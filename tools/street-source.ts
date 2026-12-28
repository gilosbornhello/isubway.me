// 一座城的街道从哪来：城市配置、提取包、要取的范围。换城市只换配置文件，这里不写死任何地名。
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { cityProjection, type Geo } from '../src/line/shanghai-geo.ts'
import { readWidths, type WidthOf, type WidthTable } from './street-widths.ts'
import { alignmentOf, offRuns, type Alignment, type OffRun } from './street-align.ts'
import { laidLines, OPEN_FILE, openTracksOf, type OpenTracks } from './street-open.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { STEP_M } from '../src/line/street-tiles-codec.ts'
import type { Flat, RailOwner, RoadClass } from '../src/line/street-tiles.ts'
import type { StreetCredit } from '../src/line/street-tiles-load.ts'
import type { Step } from './street-encode.ts'
import { readPbf, type OsmPack, type GeoBox, type OsmWay, type Tags } from './street-pbf.ts'
import type { BeltConfig } from './street-belt.ts'
import { railMapOf, readOverture, readRails, type GeoArea, type OverturePaths, type RailMap } from './street-overture.ts'
import type { HeightArea, KnownHeight } from './street-heights.ts'
import { joinStrip } from './street-seam.ts'
import { SUPPLEMENT_PICK, supplementOf, type OwnLines } from './street-supplement.ts'
import { seaOf } from './city-sights-sea.ts'
import { awayFrom, boxOf, centreOf, createGrid, isInRing, type Box, type Grid, type Shape } from './street-shape.ts'
import { yardLines } from './street-yards.ts'
import { AIRPORT_LINE, buildAirport } from './airport-lines.ts'
import type { SourceFile } from './shanghai-source.ts'

/** 以米写的数换成步 */
export const steps = (m: number): number => Math.round(m / STEP_M)
export const metres = (own: number): number => own * STEP_M

export interface Extract { title: string; publisher: string; file: string; url: string; accessed: string; dataUntil: string; license: string; bytes: number; sha256: string; caveat?: string
  /** 以下照 docs/07 第 3 节。licence 和 license 是同一句，前者是各城统一的字段名 */
  date: string; scope: string; licence: string; level: 'public' | 'inferred'; hand?: 'first' | 'second'; note?: string; reuse: 'open'
}
/** 补在 OpenStreetMap 没画楼的地方的外框，由 tools/street-overture.py 取得。许可要能和 ODbL 1.0 放在一起 */
export interface Footprints extends Extract { query: string; /** 署名。名称和网址用上面的 title、url */ credit: Omit<StreetCredit, 'name' | 'url'> }
export interface CityConfig {
  city: string; name: string; version: string
  /** 线网包，相对配置文件。格式同 data/shanghai/network.json。从 Overture 取轨道的城市是构建时写出来的 rails.json */
  network: string
  /** 线网包以外另加的线，写事实子集的文件，相对配置文件。只取地面、高架的一段和那里的站：洞里的一段地面上看不见，太长，放不下。basis 是理由 */
  added?: { readonly basis: string; readonly source: string }
  /** 路上写的是当地文字的城市写 local：名字用原文，不挑中文译名 */
  names?: 'local'
  /** 没写用途的小楼怎么猜，不写就照上海。dense：密集的当什么，上海是里弄；leastM2：小于这么大的当棚子，上海是 45，note 是理由 */
  /** 没写高度也没写层数的楼，各片区按几层推 */
  heights?: readonly HeightArea[]
  /** 单独查到公开高度的大楼 */
  known?: readonly KnownHeight[]
  homes?: { readonly note: string; readonly dense: 'house'; readonly leastM2: number }
  /** 没写车道数和路宽时怎么推，只写和上海不同的。note 是理由 */
  roads?: { readonly note: string; readonly lanes: Partial<Record<RoadClass, readonly [oneway: number, both: number]>>; readonly laneM: Partial<Record<RoadClass, number>>; readonly edgeM: Partial<Record<RoadClass, number>> }
  /** 查得到公开路宽的街，比照车道数推的优先 */
  widths?: WidthTable
  /** 沿线一带以外，离轨道这么近的大片水面、公园、花园和广场也画，和水中的岛一起算作画全，免得游戏在上面立示意楼；够不着中心、但有一角在沿线的大楼也整栋收下。不写就不做 */
  open?: { readonly note: string; readonly reachM: number }
  /** 沿线一带以外还要照样取的几片，沿边各点写纬度、经度。basis 说为什么要 */
  more?: readonly { readonly name: string; readonly basis: string; /** 机器认的外框，小于这么大的不要：整片老城的小房太密，手机上画不动 */ readonly leastSeenM2?: number; readonly ring: readonly (readonly [lat: number, lon: number])[] }[]
  /** 地标、车站周围照样取的一圈。地标离车站远，照沿线取就取不到，四周会立起示意的高楼 */
  around?: { readonly basis: string; /** 离这几处这么近的地方一律不放示意楼：资料里没有楼就是没有，山林和湖边不能立起高楼 */ readonly clearM?: number; readonly places: readonly { readonly name: string; readonly at: readonly [lat: number, lon: number]; readonly reachM: number }[] }
  /** 资料里塔楼和裙房各画一栋、裙房的外框又把塔楼包进去的：从裙房里切掉塔楼占的地方。塔楼有自己外形的地标才要写，不然两样叠着画 */
  towers?: { readonly basis: string; readonly places: readonly { readonly name: string; readonly at: readonly [lat: number, lon: number] }[] }
  /** more 里挖掉的几片：不收楼，也不放示意楼，水面和绿地照画。车站周围照旧 */
  bare?: { readonly basis: string; readonly ring: readonly (readonly [lat: number, lon: number])[] }[]
  /** 这次没做、以后可以补的，写进 coverage.md */
  later?: readonly string[]
  /** 国铁和私铁并行的城市：经营者里有哪几个字算哪一边。不写就不分 */
  railOwners?: Readonly<Partial<Record<RailOwner, readonly string[]>>>
  /** 地铁停车场、车辆段里的股道也收，和国铁股道放在一起。basis 写来源和推定。不写就不收 */
  metroYards?: { readonly basis: string; /** 场线和正线之间的联络线，地图上没标用途，线网包里也没有，逐条点名；一律当牵出线 */ readonly links?: { readonly basis: string; readonly ways: readonly number[] } }
  /** 露天正线两旁地图没画的空地补一条防护绿带，见 street-belt.ts。不写就不补 */
  belts?: BeltConfig
  /** 各类在这座城怎么称呼，写进 rail.md。不写就照日本 */
  ownerNames?: Readonly<Partial<Record<RailOwner, string>>>
  /** 线网里没写地下还是地上的轨道，照地图认，结果写在 open-tracks.json。不写就当露天 */
  unknownTracks?: 'map'
  /** 地图把楼分了裙房、塔楼几段的，照段画，见 street-pieces.ts。不写就整块拉到最高一段那么高 */
  pieces?: { readonly note: string }
  /** 放不下的城市：离露天轨道超过 keepM 的楼，外框改用 0.5 m 一格，见 street-coarse.ts；同样远的绿地、水面和广场，边线收到 1.2 m。不写就都是 0.25 m */
  coarse?: { readonly note: string; readonly keepM: number }
  /** 路堑边上的楼裁到离轨道中线多远。不写就和别处一样，是 RAIL_CLEAR_M。画面里不足 5 m 的整栋不画（building-yield.ts），收到 0.25 m 一格又会差一点，所以要比 5 m 多留些 */
  cutClear?: { readonly note: string; readonly clearM: number }
  /** 地面和高架段、地下段两侧，车站周围，各取多远 */
  reachM: { open: number; underground: number; station: number; /** 地下站周围，不写就同 station */ undergroundStation?: number }
  extracts: Extract[]
  /** 提取包的边切掉了露天线的城市，缺的几条从 Overture 补。box 是提取包收全了的范围 */
  strips?: { box: GeoArea; parts: { segment: Extract; base: Extract; mapped: Extract }[] }
  footprints: Footprints[]
  /** 卫星影像分出来的地表，只补没人画用地的地方 */
  landCover: Footprints[]
  /** 市区里没有农田的城：影像分成农田的那几块其实是草地。写理由 */
  noFarms?: { readonly note: string }
  /** 没有提取包和线网包的城市，几层都从 Overture 取。without：别处的轨道，不算这座城 */
  overture?: { origin: Geo; segment: Extract; base: Extract; mapped: Extract; without: GeoArea[]
    /** 头一次取的范围没包住的地方，同一版本另取的 */
    more?: { segment: Extract; base: Extract; mapped: Extract }[]
    /** Overture 不带的车道数、环岛和地铁出入口，从提取包补 */
    supplement?: Extract[]
    /** 照提取包里的线路关系认正线。不写就用 Overture 的客运标记 */
    lines?: OwnLines }
}
export interface City {
  config: CityConfig; dir: string; /** 二者有一个 */ network: ShanghaiNetwork | null; /** 没写的轨道哪几段露天 */ opened: OpenTracks | null; rails: RailMap | null; origin: Geo; pack: OsmPack
  place(geo: Geo): Step
  /** 线网的轨道和提取包里的轨道差多远。几层从 Overture 取的城市在 street-check.ts 里比 */
  alignment: Alignment | null; /** 露天的股道和地图错开的各段 */ offRuns: readonly OffRun[]
  /** 地面和高架轨道的中线段 */
  openTracks: Grid<readonly [Step, Step]>
  /** 同样这些轨道，一条条的 */
  openLines: readonly (readonly Step[])[]
  /** 其中走在路堑里的 */
  cutTracks: Grid<readonly [Step, Step]>
  /** 站名和停车点。lineName 是给人看的线名 */
  stops: { name: string; line: string; lineName: string; at: Step; isOpen: boolean }[]
  reach: Reach
  /** 顺着停车场的股道多取的不算，只有沿线一带。没多取就是 null */
  along: Reach | null
  /** 要管的范围连边上一圈 */
  wideBox: Box
  /** 大片空地取到这么远。没配 open 是 null */
  far: Reach | null
  /** 机器认的外框在这一点至少要多大才收。沿线一带没有另外的要求 */
  leastSeenM2(ring: readonly Step[]): number
  /** 只因为 more 才取到的地方，不在沿线一带里 */
  isExtra(ring: readonly Step[]): boolean
  /** 公开的路宽。没配 widths 是 null */
  widthOf: WidthOf | null
  /** 配置里写明空着的几片 */
  bare: readonly (readonly Step[])[]
  /** 补充外框，已筛到范围内 */
  footprints: { id: string; rings: Step[][] }[]
  /** 地图上的海面，由海岸线拼出。没有海岸线的城是空的。全城图另有海面，这里只用来判断那里没有楼 */
  sea: readonly Shape[]
  landCover: { id: string; kind: string; rings: Step[][] }[]
}
export interface Reach {
  has(x: number, z: number): boolean
  /** 线段上有没有一点在范围内 */
  touches(points: readonly Step[]): boolean
  /** 方框里有没有一处在范围内 */
  meets(box: Box): boolean
}

const MARGIN_M = 15_000
/** 补充用的包整个读：轨道在哪里要先靠它才知道 */
const WORLD: GeoBox = { south: -90, west: -180, north: 90, east: 180 }
const TRACK_CELL = steps(200), REACH_CELL = steps(50), WALK = steps(25)

export function readConfig(path: string): { config: CityConfig; dir: string } {
  return { config: JSON.parse(readFileSync(path, 'utf8')) as CityConfig, dir: dirname(resolve(path)) }
}
/** 这座城用到的全部原始文件 */
export const extractsOf = ({ extracts, strips, footprints, landCover, overture }: CityConfig): Extract[] => [...extracts, ...(strips?.parts ?? []).flatMap(({ segment, base, mapped }) => [segment, base, mapped]), ...footprints, ...landCover, ...(overture ? [overture, ...(overture.more ?? [])].flatMap(({ segment, base, mapped }) => [segment, base, mapped]).concat(overture.supplement ?? []) : [])]
export const hasExtracts = (config: CityConfig, cache: string): boolean => extractsOf(config).every(({ file }) => existsSync(join(cache, file)))

const WANTED = ['building', 'building:part', 'highway', 'landuse', 'leisure', 'natural', 'amenity', 'waterway', 'place', 'railway', 'barrier', 'public_transport', 'power', 'aeroway']
const isWanted = (tags: Tags): boolean => WANTED.some((key) => tags[key] !== undefined)

function checked(cache: string, { file, sha256 }: Extract): string {
  const path = join(cache, file)
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha256) throw new Error(`原始包与登记的 SHA-256 不符：${file}`)
  return path
}
/** 一行一行读。大城市的文件有五六百兆，一整个字符串放不下。里面只有编号和数字，所以按单字节读 */
function* linesIn(path: string): Generator<string> {
  const file = openSync(path, 'r'), part = Buffer.alloc(1 << 26)
  let rest = ''
  try {
    for (let size = readSync(file, part); size > 0; size = readSync(file, part)) {
      const text = rest + part.toString('latin1', 0, size)
      let from = 0
      for (let to = text.indexOf('\n'); to >= 0; from = to + 1, to = text.indexOf('\n', from)) yield text.slice(from, to)
      rest = text.slice(from)
    }
    if (rest !== '') throw new Error('补充外框的文件不完整')
  } finally { closeSync(file) }
}
function readFootprints(config: CityConfig, cache: string, place: (geo: Geo) => Step, reach: Reach): City['footprints'] {
  const out: City['footprints'] = [], at = (flat: readonly number[], i: number): Step => place({ lat: (flat[i] ?? 0) / 1e7, lon: (flat[i + 1] ?? 0) / 1e7 })
  for (const own of config.footprints) {
    const before = new Set(out.map(({ id }) => id))
    for (const line of linesIn(checked(cache, own))) {
      // 一百多万行，多数不在沿线：先只看头一个点
      const head = line.indexOf('"rings":[[') + 10, comma = line.indexOf(',', head), first = place({ lat: Number(line.slice(head, comma)) / 1e7, lon: Number.parseInt(line.slice(comma + 1, comma + 12), 10) / 1e7 })
      if (!reach.has(first[0], first[1])) continue
      const row = JSON.parse(line) as { id: string; rings: number[][] }
      if (!isUuid(row.id) || !row.rings.every((ring) => ring.length % 2 === 0 && ring.every(Number.isSafeInteger))) throw new Error('补充外框的格式不对')
      if (before.has(row.id)) continue
      out.push({ id: row.id, rings: row.rings.map((ring) => ring.flatMap((_, i) => (i % 2 === 0 ? [at(ring, i)] : []))) })
    }
  }
  return out
}

const isUuid = (id: string): boolean => /^[0-9a-f-]{36}$/.test(id)
function readLandCover(config: CityConfig, cache: string, place: (geo: Geo) => Step): City['landCover'] {
  const seen = new Map<string, Extract>()
  return config.landCover.flatMap((own) => readFileSync(checked(cache, own), 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    const { id, kind, rings } = JSON.parse(line) as { id: string; kind: string; rings: number[][] }
    if (!isUuid(id) || !/^[a-z_]+$/.test(kind) || !rings.every((ring) => ring.length % 2 === 0 && ring.every(Number.isSafeInteger))) throw new Error('地表数据的格式不对')
    if ((seen.get(id) ?? own) !== own) return []
    seen.set(id, own)
    return [{ id, kind, rings: rings.map((ring) => ring.flatMap((lat, i) => (i % 2 === 0 ? [place({ lat: lat / 1e7, lon: (ring[i + 1] ?? 0) / 1e7 })] : []))) }]
  }))
}

/** 名字要原文的城市，把中文译名拿掉，nameOf 就只看得到 name */
function inLocal(pack: OsmPack, { names }: CityConfig): OsmPack {
  if (names !== 'local') return pack
  const own = <T extends { readonly tags: Tags }>(list: readonly T[]): T[] => list.map((item) => { if (item.tags['name:zh'] === undefined) return item; const { 'name:zh': _, ...tags } = item.tags; return { ...item, tags } })
  return { ...pack, nodes: own(pack.nodes), ways: own(pack.ways), relations: own(pack.relations) }
}
type Layers = readonly Record<'segment' | 'base' | 'mapped', Extract>[]
const pathsOf = (cache: string, parts: Layers): OverturePaths => { const fileOf = (layer: 'segment' | 'base' | 'mapped') => parts.map((own) => checked(cache, own[layer])); return { segment: fileOf('segment'), base: fileOf('base'), mapped: fileOf('mapped') } }
function readExtracts(config: CityConfig, cache: string, box: GeoBox): OsmPack {
  const packs = config.extracts.map((own) => inLocal(readPbf(checked(cache, own), { node: isWanted, way: isWanted, relation: (tags) => tags['type'] === 'multipolygon' && isWanted(tags) }, box), config))
  // 相邻的提取包在交界处会重复，同一编号留先读到的
  const once = <T extends { id: number }>(lists: readonly (readonly T[])[]): T[] => [...new Map(lists.flat().reverse().map((item) => [item.id, item])).values()].sort((a, b) => a.id - b.id)
  const whole: OsmPack = {
    nodes: once(packs.map((p) => p.nodes)), ways: once<OsmWay>(packs.map((p) => p.ways)), relations: once(packs.map((p) => p.relations)),
    at(id) { for (const pack of packs) { const own = pack.at(id); if (own) return own } return null },
  }
  return config.strips ? joinStrip(whole, readOverture(pathsOf(cache, config.strips.parts), () => true, null, true), config.strips.box) : whole
}

/** 提取包里的轨道，已经用街道的换算放好 */
const railsOf = (pack: OsmPack, place: (geo: Geo) => Step): Flat[][] => pack.ways.filter(({ tags }) => /^(subway|rail|light_rail|monorail)$/.test(tags['railway'] ?? '')).map(({ refs }) => refs.flatMap((ref) => { const geo = pack.at(ref); if (!geo) return []; const [x, z] = place(geo); return [{ x: metres(x), z: metres(z) }] }))

/** 后面每一步都要把全部的路过一遍，大包里九成多离轨道很远，先去掉。关系的成员都留着，不然面拼不起来 */
const SPARE = steps(100)
/** 可能是大片空地或岛的 */
const isGround = (tags: Tags): boolean => ['landuse', 'leisure', 'natural', 'waterway', 'place'].some((key) => tags[key] !== undefined) || tags['highway'] === 'pedestrian'
function nearby(pack: OsmPack, place: (geo: Geo) => Step, reach: Reach, far: Reach | null): OsmPack {
  const members = new Set(pack.relations.flatMap((own) => own.members.flatMap(({ type, ref }) => (type === 'way' ? [ref] : []))))
  return { ...pack, ways: pack.ways.filter(({ id, refs, tags }) => {
    if (members.has(id)) return true
    const points = refs.flatMap((ref) => { const geo = pack.at(ref); return geo ? [place(geo)] : [] })
    return points.length > 0 && (reach.meets(grown(boxOf(points), SPARE)) || far !== null && isGround(tags) && far.meets(boxOf(points)))
  }) }
}

/** 线网包，加上另加的线。reachFrom 只用得到地上的，所以洞里的轨道和站在 laidNetwork 里去掉 */
export function networkOf(dir: string, { network, added }: CityConfig): { readonly network: ShanghaiNetwork; readonly fromTrack: number } {
  const read = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8')), base = read(network) as ShanghaiNetwork
  if (!added) return { network: base, fromTrack: Infinity }
  const { tracks, routes, stations } = buildAirport(read(added.source) as SourceFile, base.origin, base), fromTrack = base.tracks.length
  const line = { id: AIRPORT_LINE, name: { zh: '市域机场线', en: 'Airport Link Line' }, mode: 'suburban' as const, colour: { value: '', level: 'unknown' as const, source: '' }, stations: stations.map(({ id }) => id), routes: routes.map(({ id }) => id) }
  return { network: { ...base, lines: [...base.lines, line], tracks: [...base.tracks, ...tracks], stations: [...base.stations, ...stations], routes: [...base.routes, ...routes.map((route) => ({ ...route, tracks: route.tracks.map((track) => track + fromTrack) }))] }, fromTrack }
}
interface Laid { origin: Geo; tracks: { points: { x: number; z: number }[]; isOpen: boolean; isMain: boolean }[]; stops: City['stops'] }
const toStep = ({ x, z }: { x: number; z: number }): Step => [steps(x), steps(z)]
/** 停在没写地下还是地上的一段时，这么近有露天的轨道就算地上站 */
const STOP_OPEN_M = 60
function laidNetwork(network: ShanghaiNetwork, opened: OpenTracks | null, fromTrack = Infinity): Laid {
  const laid = laidLines(network, opened), open = laid.filter(({ isOpen }) => isOpen).flatMap(({ points }) => points)
  // 街道和楼照站的位置收，不照车头停在哪；取多大一片照地图原线，名单才不变
  const { drawn: routes } = createShanghaiRoutes({ ...network, hash: undefined }), names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), lines = new Map(network.lines.map(({ id, name }) => [id, name.zh]))
  return {
    origin: network.origin, tracks: laid.flatMap((own, i) => (i >= fromTrack && !own.isOpen ? [] : [{ ...own, isMain: true }])),
    stops: network.routes.flatMap((info) => info.stops.flatMap((stop) => {
      // 末站的里程取了两位小数，会比轨道长几毫米
      const path = routes.route(info.id), pose = path.poseAt(Math.min(stop.m, path.lengthM))
      if (pose.structure === 'underground' && (info.tracks[0] ?? 0) >= fromTrack) return []
      return { name: names.get(stop.station) ?? '', line: info.line, lineName: lines.get(info.line) ?? '', at: toStep(pose), isOpen: opened && pose.structure === 'unknown' ? open.some(({ x, z }) => Math.hypot(x - pose.x, z - pose.z) <= STOP_OPEN_M) : pose.structure !== 'underground' }
    })),
  }
}
const laidRails = ({ origin, tracks, stops }: RailMap): Laid => ({
  origin, tracks: tracks.map(({ points, structure, isMain }) => ({ points: pathPoints(points), isOpen: structure !== 'underground', isMain })), stops: stops.map(({ name, x, z, isOpen }) => ({ name, line: '', lineName: '', at: toStep({ x, z }), isOpen })),
})

const least = (list: readonly number[]) => list.reduce((a, b) => Math.min(a, b)), most = (list: readonly number[]) => list.reduce((a, b) => Math.max(a, b))
/** 停车场的股道两旁收这么宽，够得着它进的库房 */
const YARD_REACH_M = 40
function reachOf({ origin, tracks, stops }: Laid, { reachM, open, around, more = [], bare = [] }: CityConfig, yards: readonly (readonly [Step, Step])[] = []): Pick<City, 'reach' | 'far' | 'bare' | 'leastSeenM2' | 'isExtra'> {
  const reaches: ReachPart[] = []
  for (const { points, isOpen, isMain } of tracks) {
    const path = points.map(toStep), reach = steps(isOpen ? reachM.open : reachM.underground)
    if (isMain && reach > 0) path.forEach((b, i) => { const a = path[i - 1]; if (a) reaches.push({ a, b, reach }) })
  }
  for (const { at, isOpen } of stops) reaches.push({ a: at, b: at, reach: steps(isOpen ? reachM.station : reachM.undergroundStation ?? reachM.station) })
  for (const [a, b] of yards) reaches.push({ a, b, reach: steps(YARD_REACH_M) })
  const { toLocal } = cityProjection(origin)
  for (const { at: [lat, lon], reachM: own } of around?.places ?? []) { const { x, y } = toLocal({ lat, lon }), at: Step = [steps(x), steps(-y)]; reaches.push({ a: at, b: at, reach: steps(own) }) }
  const corners = tracks.flatMap(({ points }) => points), xs = corners.map(({ x }) => x), zs = corners.map(({ z }) => z)
  const bounds: Box = { x0: steps(least(xs)), z0: steps(least(zs)), x1: steps(most(xs)), z1: steps(most(zs)) }
  const ringsOf = (list: readonly { readonly ring: readonly (readonly [number, number])[] }[]) => list.map(({ ring }) => ring.map(([lat, lon]): Step => { const { x, y } = toLocal({ lat, lon }); return [steps(x), steps(-y)] })), rings = ringsOf(more), out = ringsOf(bare)
  const wide = open && tracks.flatMap(({ points }) => { const path = points.map(toStep); return path.flatMap((b, i): ReachPart[] => { const a = path[i - 1]; return a ? [{ a, b, reach: steps(open.reachM) }] : [] }) })
  const beside = createReach(reaches, grown(bounds, steps(1000)))
  // 有一角在沿线一带的，本来就收，不另加要求
  const isExtra = (ring: readonly Step[]): boolean => more.length > 0 && !ring.some(([x, z]) => beside.has(x, z))
  return { isExtra, leastSeenM2: (ring) => { const [x, z] = centreOf(ring); return isExtra(ring) ? Math.max(0, ...more.map(({ leastSeenM2 = 0 }, i) => (isInRing(rings[i] ?? [], x, z) ? leastSeenM2 : 0))) : 0 }, reach: createReach(reaches, grown(bounds, steps(1000)), rings, out), bare: out, far: open && wide ? createReach(wide, grown(bounds, steps(open.reachM)), rings) : null }
}
/** 只由入库的线网算出取数的范围，校验用 */
export const reachFrom = (network: ShanghaiNetwork | RailMap, config: CityConfig, opened: OpenTracks | null = null, fromTrack = Infinity): Reach => reachOf('stops' in network ? laidRails(network) : laidNetwork(network, opened, fromTrack), config).reach
export const readOpened = (dir: string, config: CityConfig): OpenTracks | null => (config.unknownTracks === 'map' ? JSON.parse(readFileSync(join(dir, OPEN_FILE), 'utf8')) as OpenTracks : null)

/** 有线网包的城市照线网取范围，没有的才从 Overture 认轨道、写成这个文件 */
const OWN_RAILS = 'rails.json'
export function readCity(configPath: string, cache: string, /** 普查时临时换几项配置，不写盘 */ change: Partial<CityConfig> = {}): City {
  const { config: written, dir } = readConfig(configPath), config = { ...written, ...change }, { overture } = config
  const paths = overture && pathsOf(cache, [overture, ...(overture.more ?? [])])
  const extra = overture?.supplement && supplementOf(overture.supplement.map((own) => readPbf(checked(cache, own), SUPPLEMENT_PICK, WORLD)), overture.lines)
  const seen = overture && paths ? readRails(paths, overture.without, overture.lines ? extra : null) : null
  const rails = overture && seen && config.network === OWN_RAILS ? railMapOf(seen, overture.origin, '© OpenStreetMap contributors，经 Overture Maps Foundation', overture.segment.license) : null
  const joined = rails ? null : networkOf(dir, config), network = joined?.network ?? null, first = rails ? laidRails(rails) : joined ? laidNetwork(joined.network, null, joined.fromTrack) : null
  if (!first) throw new Error('没有线网')
  const { origin } = first, projection = cityProjection(origin)
  const place = (geo: Geo): Step => { const { x, y } = projection.toLocal(geo); return [steps(x), steps(-y)] }
  const corners = first.tracks.flatMap(({ points }) => points), xs = corners.map(({ x }) => x), zs = corners.map(({ z }) => z)
  // 大片水面和绿地会伸出去，多留十几公里
  const low = projection.toGeo({ x: least(xs) - MARGIN_M, y: -most(zs) - MARGIN_M }), high = projection.toGeo({ x: most(xs) + MARGIN_M, y: -least(zs) + MARGIN_M })
  const extracted = paths ? null : readExtracts(config, cache, { south: low.lat, west: low.lon, north: high.lat, east: high.lon })
  const opened = network && extracted && config.unknownTracks === 'map' ? openTracksOf(network, extracted, (geo) => { const { x, y } = projection.toLocal(geo); return [x * 100, y * 100] }) : null
  const laid = network && opened ? laidNetwork(network, opened, joined?.fromTrack) : first, { tracks, stops } = laid
  const mapped = extracted ? railsOf(extracted, place) : rails || !seen ? [] : seen.pieces.map(({ points }) => points.map((geo) => { const { x, y } = projection.toLocal(geo); return { x, z: -y } })), alignment = rails ? null : alignmentOf(first.tracks.map(({ points }) => points), mapped)
  const openTracks = createGrid<readonly [Step, Step]>(TRACK_CELL), cutTracks = createGrid<readonly [Step, Step]>(TRACK_CELL)
  for (const { points, isCutting } of network?.tracks ?? []) if (isCutting) pathPoints(points).map(toStep).forEach((b, i, all) => { const a = all[i - 1]; if (a) cutTracks.add([a, b], boxOf([a, b])) })
  for (const { points, isOpen } of tracks) if (isOpen) points.map(toStep).forEach((b, i, all) => { const a = all[i - 1]; if (a) openTracks.add([a, b], boxOf([a, b])) })
  const wideBox = grown(boxOf(corners.map(toStep)), steps(config.open?.reachM ?? 0) + steps(500)), sea = extracted && config.open ? seaOf(extracted, place, wideBox) : []
  const along = reachOf(laid, config), yards = config.metroYards && extracted ? yardLines(extracted, place, along.reach, along.far ?? along.reach) : [], { reach, far, bare, leastSeenM2, isExtra } = yards.length ? reachOf(laid, config, yards) : along, pack = extracted ? nearby(extracted, place, reach, far) : (paths ? readOverture(paths, (geos) => geos.length > 0 && reach.meets(boxOf(geos.map(place))), extra, false, far ? (geos, tags) => geos.length > 0 && isGround(tags) && far.meets(boxOf(geos.map(place))) : undefined) : null)
  if (!pack) throw new Error('没有原始包')
  return { config, dir, network, opened, alignment, offRuns: offRuns(alignment ? tracks.filter(({ isOpen }) => isOpen).map(({ points }) => points) : [], mapped), rails, origin, pack, place, openTracks, openLines: tracks.filter(({ isOpen }) => isOpen).map(({ points }) => points.map(toStep)), cutTracks, stops, reach, along: yards.length ? along.reach : null, far, bare, leastSeenM2, isExtra, widthOf: config.widths ? readWidths(checked(cache, config.widths), config.widths.streets, place) : null, footprints: readFootprints(config, cache, place, reach), sea, wideBox, landCover: readLandCover(config, cache, place) }
}
const grown = (box: Box, by: number): Box => ({ x0: box.x0 - by, z0: box.z0 - by, x1: box.x1 + by, z1: box.z1 + by })

interface ReachPart { a: Step; b: Step; reach: number }
/** 一块地方是不是挨着 around 里的哪一处，近到不许放示意楼 */
export function besideSights({ config: { around }, place }: Pick<City, 'config' | 'place'>): (box: Box) => boolean {
  const clear = steps(around?.clearM ?? 0), centres = clear > 0 ? (around?.places ?? []).map(({ at: [lat, lon] }) => place({ lat, lon })) : []
  return ({ x0, z0, x1, z1 }) => centres.some(([x, z]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) <= clear)
}
/** 按 50 m 一格先算好。边界因此有几十米出入，对“取多远”没有影响 */
function createReach(parts: readonly ReachPart[], { x0, z0, x1, z1 }: Box, rings: readonly (readonly Step[])[] = [], out: readonly (readonly Step[])[] = []): Reach {
  const wide = Math.ceil((x1 - x0) / REACH_CELL), deep = Math.ceil((z1 - z0) / REACH_CELL), cells = new Uint8Array(wide * deep)
  for (const { a, b, reach } of parts) {
    const box = grown(boxOf([a, b]), reach), at = (own: number, from: number) => Math.max(0, Math.floor((own - from) / REACH_CELL))
    for (let j = at(box.z0, z0); j <= Math.min(deep - 1, at(box.z1, z0)); j++) for (let i = at(box.x0, x0); i <= Math.min(wide - 1, at(box.x1, x0)); i++) {
      if (cells[j * wide + i] === 0 && awayFrom(x0 + (i + 0.5) * REACH_CELL, z0 + (j + 0.5) * REACH_CELL, a, b) <= reach) cells[j * wide + i] = 1
    }
  }
  for (const ring of rings) for (let j = 0; j < deep; j++) for (let i = 0; i < wide; i++) {
    const x = x0 + (i + 0.5) * REACH_CELL, z = z0 + (j + 0.5) * REACH_CELL
    if (isInRing(ring, x, z) && !out.some((own) => isInRing(own, x, z))) cells[j * wide + i] = 1
  }
  const has = (x: number, z: number): boolean => {
    const i = Math.floor((x - x0) / REACH_CELL), j = Math.floor((z - z0) / REACH_CELL)
    return i >= 0 && i < wide && j >= 0 && j < deep && cells[j * wide + i] === 1
  }
  const meets = (box: Box): boolean => {
    for (let z = box.z0; z <= box.z1 + REACH_CELL; z += REACH_CELL) for (let x = box.x0; x <= box.x1 + REACH_CELL; x += REACH_CELL) if (has(Math.min(x, box.x1), Math.min(z, box.z1))) return true
    return false
  }
  return {
    has, meets,
    touches: (points) => points.some((b, i) => {
      const a = points[i - 1] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / WALK))
      for (let k = 0; k <= count; k++) if (has(a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count)) return true
      return false
    }),
  }
}

/** 名字里不收的：网址、邮箱、电话。校验也照这个查 */
export const PRIVATE = /https?:|www\.|\.(?:com|cn|org|net)\b|@|\d{7,}|微信|电话|QQ/i
/** 军用地和看守所只当普通的楼和地，不带名字。对外看病、上学的医院和学校照常 */
const isQuiet = (tags: Tags): boolean => tags['amenity'] === 'prison' || (tags['military'] !== undefined || tags['landuse'] === 'military') && !/^(hospital|clinic|school|college|university)$/.test(tags['amenity'] ?? '')
/** 太长的多半是备注 */
export function nameOf(tags: Tags): string | undefined {
  if (isQuiet(tags)) return undefined
  const name = (tags['name:zh'] ?? tags['name'] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
  return name === '' || name.length > 40 || PRIVATE.test(name) || /[\u0000-\u001f<>]/.test(name) ? undefined : name
}
/** 写成 30'0" 或 30 ft 的是英尺，美国的路宽和楼高常这样写 */
const FEET = /^\s*(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in)?)?\s*$/i, FOOT_M = 0.3048
export function numberOf(value: string | undefined, least: number, most: number): number | null {
  const feet = value === undefined ? null : FEET.exec(value)
  const own = value === undefined ? NaN : feet ? Math.round((Number(feet[1]) + Number(feet[2] ?? 0) / 12) * FOOT_M * 100) / 100 : Number(/^\s*(\d+(?:\.\d+)?)\s*m?\s*$/i.exec(value)?.[1] ?? NaN)
  return own >= least && own <= most ? own : null
}
