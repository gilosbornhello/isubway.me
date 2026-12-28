// 一座城从提取包到文件的全过程，不写盘。构建和校验共用。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RoadClass } from '../src/line/street-tiles.ts'
import type { StreetStyle } from '../src/line/street-style.ts'
import { RANK } from '../src/world/street-net.ts'
import { COVER_M, pointId, STEP_M, STEPS, TILE_M, tileKey } from '../src/line/street-tiles-codec.ts'
import { SAME, type StreetCredit, type StreetIndex, type TileRow } from '../src/line/street-tiles-load.ts'
import { isField, readBelts } from './street-belt.ts'
import { buildSpots, crossingNodes, cutAreas, GROUND, readAirfields, readIslands, readAreas, readSeenAreas, signalNodes } from './street-areas.ts'
import { buildBuildings, fitWidths, type Fix, type SeenCount } from './street-buildings.ts'
import { coarsen } from './street-coarse.ts'
import { coverageOf, type Coverage } from './street-coverage.ts'
import { encodeTile, type DraftTile, type Step } from './street-encode.ts'
import { clearRail, housed, readRail, readStrips, type NationalRail, type RailFix, type Strip } from './street-rail.ts'
import { alignmentText, isAligned } from './street-align.ts'
import { OPEN_FILE } from './street-open.ts'
import { buildRoads, lengthOf } from './street-roads.ts'
import { boxOf, centreOf, isInRing, type Shape } from './street-shape.ts'
import { MOST_WILD, wildIn, wildShare, type WildAt } from './street-wild.ts'
import { besideSights, metres, readCity, steps, type City, type CityConfig, type Reach } from './street-source.ts'

const ATTRIBUTION = '© OpenStreetMap contributors', LICENSE = 'Open Data Commons Open Database License (ODbL 1.0)'
const LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/', COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright', OSM = 'OpenStreetMap'

/** 用到的每一家，OpenStreetMap 在最前 */
export function creditsOf({ overture, strips, footprints, landCover }: Pick<CityConfig, 'overture' | 'strips' | 'footprints' | 'landCover'>): StreetCredit[] {
  return [
    { what: '沿线的楼、路、用地、水面和街具', name: OSM, author: 'OpenStreetMap contributors', url: COPYRIGHT_URL, ...(overture && { via: `Overture Maps Foundation${overture.supplement ? ' 和 Geofabrik' : ''}` }), ...(strips && { via: 'BBBike 和 Overture Maps Foundation' }), license: LICENSE, licenseUrl: LICENSE_URL, changes: '只取沿线，化简过，补了推定的宽度、高度和用途' },
    ...[...footprints, ...landCover].map(({ title, url, credit: { what, ...credit } }) => ({ what, name: title, url, ...credit })),
  ]
}
/** 署名的一句 */
export function noticeOf({ what, name, author, via, license }: StreetCredit): string {
  const from = via === undefined ? '' : `，经 ${via}`
  return name === OSM ? `${ATTRIBUTION}${from}` : `${what}：${author}（${license}）${from}`
}

export interface Built { dir: string; files: Map<string, string | Uint8Array>; report: string; city: City; tiles: DraftTile[]; coverage: Coverage }

export const buildCity = async (configPath: string, cache: string): Promise<Built> => buildFrom(readCity(configPath, cache))
/** 原始包已经读好，只算。试不同的宽度时不用每次重读 */
export async function buildFrom(city: City): Promise<Built> {
  // 从 Overture 取的城市没有股道的用途和道岔，先不出国铁
  const { config, dir, origin, rails, pack, reach } = city, broken: string[] = [], droppedAreas: string[] = []
  const areas = readAreas(city, broken), lands = areas.map(({ kind, ring, m2 }) => ({ kind, ring, m2 }))
  const crossings = crossingNodes(city)
  const crossingSteps = [...crossings].flatMap((id): Step[] => { const geo = pack.at(id); return geo ? [city.place(geo)] : [] }).filter(([x, z]) => reach.has(x, z))
  const net = buildRoads(city, crossingSteps, signalNodes(city)), built = buildBuildings(city, lands, net.roads), rail = config.overture ? null : readRail(city), railFixes = rail ? clearRail(rail.tracks.filter(({ owner }) => owner !== 'metro'), built) : [], yards = rail && config.metroYards ? housed(rail, built.buildings, areas.filter(({ kind }) => kind === 'railway').map(({ shape }) => shape)) : null, narrowed = fitWidths(net.roads, built.buildings), spots = buildSpots(city, net.roads, built.buildings, crossings, net.headingAt)

  if (rail && yards) { rail.tracks = yards.tracks; rail.points = yards.points }
  const coarse = config.coarse ? coarsen(built.buildings, city.openTracks, steps(config.coarse.keepM), net.roads, walkWidths(dir)) : 0

  /** 一格里取了的地方有一成以上，并且这片水盖到了取了的地方 */
  const isWet = (ring: readonly Step[], i: number, j: number): boolean => {
    const spots = Array.from({ length: 400 }, (_, k): Step => [Math.round((i + (k % 20 + 0.5) / 20) * STEPS), Math.round((j + (Math.floor(k / 20) + 0.5) / 20) * STEPS)]).filter(([x, z]) => reach.has(x, z))
    return spots.length >= 40 && spots.some(([x, z]) => isInRing(ring, x, z))
  }
  const tiles = new Map<string, DraftTile>()
  const tileAt = ([x, z]: Step): DraftTile => {
    const i = Math.floor(x / STEPS), j = Math.floor(z / STEPS), key = tileKey(i, j)
    let own = tiles.get(key)
    if (!own) tiles.set(key, own = { i, j, buildings: [], roads: [], junctions: [], spots: [], areas: [] })
    return own
  }
  for (const own of built.buildings) tileAt(centreOf(own.was ?? own.ring)).buildings.push(own)
  for (const own of net.roads) tileAt(middleOf(own.points)).roads.push(own)
  const ids = new Set<number>()
  for (const own of net.junctions) {
    const id = pointId(own.at[0], own.at[1])
    if (ids.has(id)) throw new Error('两个路口落在同一点')
    ids.add(id)
    tileAt(own.at).junctions.push(own)
  }
  for (const own of spots) tileAt(own.at).spots.push(own)
  // 跨湖跨海的线，中间几格没有楼也没有路。不出这些格子，游戏就当没有数据，会在水上画示意的街道
  for (const { kind, ring } of areas) if (kind === 'water') {
    const { x0, z0, x1, z1 } = boxOf(ring)
    for (let i = Math.floor(x0 / STEPS); i <= Math.floor(x1 / STEPS); i++) for (let j = Math.floor(z0 / STEPS); j <= Math.floor(z1 / STEPS); j++) if (!tiles.has(tileKey(i, j)) && isWet(ring, i, j)) tileAt([i * STEPS, j * STEPS])
  }
  // 地标旁边什么都没有也要出格子，不然游戏当没有数据，照放示意楼
  const isBeside = besideSights(city), beside = (config.around?.places ?? []).map(({ at: [lat, lon] }) => city.place({ lat, lon }))
  for (const [x, z] of beside) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const i = Math.floor(x / STEPS) + a, j = Math.floor(z / STEPS) + b
    if (isBeside({ x0: i * STEPS, z0: j * STEPS, x1: (i + 1) * STEPS, z1: (j + 1) * STEPS })) tileAt([i * STEPS, j * STEPS])
  }
  // 沿线一带以外的大片空地也出格子：至少有一个小格的中心在里面，并且在要管的范围内
  const { far } = city, cell = steps(COVER_M)
  if (far) for (const { kind, shape: { outer, holes } } of areas) if (GROUND.has(kind)) {
    const { x0, z0, x1, z1 } = boxOf(outer), isIn = (x: number, z: number) => isInRing(outer, x, z) && !holes.some((hole) => isInRing(hole, x, z))
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
      const x = i * cell, z = j * cell
      if (!tiles.has(tileKey(Math.floor(x / STEPS), Math.floor(z / STEPS))) && far.has(x + cell / 2, z + cell / 2) && isIn(x + cell / 2, z + cell / 2)) tileAt([x, z])
    }
  }
  // 沿线一带以外的水、湿地滩涂和树林也出格子，里面多半是空的，只带“这里画全了”的标记
  const wildAt: WildAt = far ? wildIn(city) : () => null
  if (far) for (let i = Math.floor(city.wideBox.x0 / cell); i * cell < city.wideBox.x1; i++) for (let j = Math.floor(city.wideBox.z0 / cell); j * cell < city.wideBox.z1; j++) {
    const x = i * cell, z = j * cell
    if (far.has(x + cell / 2, z + cell / 2) && !tiles.has(tileKey(Math.floor(x / STEPS), Math.floor(z / STEPS))) && wildShare(wildAt, x, z) >= MOST_WILD) tileAt([x, z])
  }
  const { coarse: thrift } = config, isAway = (ring: readonly Step[]): boolean => thrift !== undefined && city.openTracks.near(boxOf(ring), steps(thrift.keepM)).length === 0
  for (const [key, own] of cutAreas(areas, (i, j) => tiles.has(tileKey(i, j)), droppedAreas, undefined, isAway)) {
    const [i = 0, j = 0] = key.split(',').map(Number), tile = tiles.get(tileKey(i, j))
    if (tile) tile.areas = own
  }

  const strips = rail && readStrips(rail.tracks, areas)
  if (rail && strips) {
    const railAt = (at: Step) => { const tile = tileAt(at); return tile.rail ??= { tracks: [], points: [], platforms: [] } }
    for (const own of rail.tracks) railAt(middleOf(own.points)).tracks.push(own)
    for (const own of rail.points) railAt(own.at).points.push(own)
    for (const own of rail.platforms) railAt(own.isArea ? centreOf(own.points) : middleOf(own.points)).platforms.push(own)
    // 垫在人画的下面
    for (const [key, own] of cutAreas(strips.areas, (i, j) => tiles.has(tileKey(i, j)), droppedAreas)) {
      const [i = 0, j = 0] = key.split(',').map(Number), tile = tiles.get(tileKey(i, j))
      if (tile) tile.areas = [...own, ...tile.areas]
    }
  }

  const list = [...tiles.values()].sort((a, b) => a.i - b.i || a.j - b.j), airfields = readAirfields(city), islands = readIslands(city, areas), before = coverageOf(city, list, airfields, islands), first = city.along && coverageOf({ ...city, reach: city.along }, alongOnly(list, city.along), airfields, islands)
  // 补地表时先不管哪里是水和树林，不然该补的树林反而不补了
  // 有人画过、已经算有数据的地方不用影像分的地表，省体积，也免得和人画的打架
  // 为补全停车场多取的库房和路，会让旁边的小格变成有数据。那里的农田按多取以前的算：地还是那块地，一格算不算田不因为多收了几栋楼就变
  const isBlank = (ring: readonly Step[]): boolean => before.isBlank(ring) || (first?.isBlank(ring) ?? false)
  let seenAreas = 0
  const sown: { shape: Shape }[] = []
  for (const [key, own] of cutAreas(readSeenAreas(city), (i, j) => tiles.has(tileKey(i, j)), [], isBlank)) {
    const [i = 0, j = 0] = key.split(',').map(Number), tile = tiles.get(tileKey(i, j))
    if (tile) { tile.areas = [...own, ...tile.areas]; seenAreas += own.length; for (const { kind, ring } of own) if (kind !== 'grass') sown.push({ shape: { outer: ring, holes: [] } }) }
  }
  // 影像从来不分“花园”，推的花园就是绿带。排在影像后面：分出来的农田和树林照旧，绿带只占剩下的。
  // 大半是田的格子，画面把没画的地都当田画，那里不补：线从田里过，旁边就是田
  const belts = config.belts ? readBelts(city, city.openLines, config.belts, { roads: net.roads, buildings: built.buildings, areas: [...areas, ...strips?.areas ?? [], ...sown], tracks: rail?.tracks ?? [] }) : []
  for (const [key, own] of cutAreas(belts, (i, j) => tiles.has(tileKey(i, j)), droppedAreas)) {
    const [i = 0, j = 0] = key.split(',').map(Number), tile = tiles.get(tileKey(i, j))
    if (tile && !isField(tile)) tile.areas = [...own, ...tile.areas]
  }
  const coverage = coverageOf(city, list, airfields, islands, wildAt), files = new Map<string, string | Uint8Array>()
  const rows = list.map((tile): TileRow => {
    const data = encodeTile(tile), key = tileKey(tile.i, tile.j)
    files.set(`tiles/${key}.bin`, data)
    const cover = coverage.coverOf(tile.i, tile.j), bare = coverage.bareOf(tile.i, tile.j), row = [tile.i, tile.j, data.length, createHash('sha256').update(data).digest('hex').slice(0, 16), cover] as const
    return /^0*$/.test(bare) ? row : [...row, bare === cover ? SAME : bare]
  })
  const credits = creditsOf(config)
  const index: StreetIndex = {
    schema: 'itrain.streets/1', city: config.city, version: config.version, credits, attribution: credits.map(noticeOf).join('；'), license: LICENSE, licenseUrl: LICENSE_URL, dataUrl: COPYRIGHT_URL,
    origin, tileM: TILE_M, stepM: STEP_M, coverM: COVER_M, tiles: rows,
  }
  const { tiles: _, ...head } = index
  files.set('index.json', `${JSON.stringify(head).slice(0, -1)},"tiles":[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]}\n`)
  files.set('cleanup.json', cleanupText([...built.fixes, ...railFixes.map(({ at: _, ...fix }) => fix)], built.seen, [...new Set([...broken, ...built.broken])].sort(), [...new Set(droppedAreas)].sort()))
  files.set('coverage.md', coverage.text)
  if (rail && strips) files.set('rail.md', railText(config, rail, strips.strips, railFixes, city.stops))
  if (city.alignment && !isAligned(city.alignment)) throw new Error(`街道和线网对不上：${alignmentText(city.alignment)}`)
  if (city.opened) files.set(OPEN_FILE, `${JSON.stringify(city.opened)}\n`)
  if (rails) { const { tracks, stops, ...own } = rails; files.set(config.network, `${JSON.stringify(own).slice(0, -1)},"stops":[\n${stops.map((row) => JSON.stringify(row)).join(',\n')}\n],"tracks":[\n${tracks.map((row) => JSON.stringify(row)).join(',\n')}\n]}\n`) }
  const bytes = rows.map(([, , own]) => own), kinds = (what: Fix['what']) => built.fixes.filter((fix) => fix.what === what).length
  const report = [
    `${config.name}：${list.length} 格，合计 ${(bytes.reduce((sum, own) => sum + own, 0) / 1000).toFixed(0)} KB，最大一格 ${(Math.max(...bytes) / 1000).toFixed(1)} KB`,
    `楼 ${built.buildings.length}（高度公开 ${built.buildings.filter((b) => b.heightLevel === 'public').length}），路 ${net.roads.length} 段 ${(net.roads.reduce((sum, r) => sum + lengthOf(r.points), 0) / 1000).toFixed(0)} km，路口 ${net.junctions.length}（合并 ${net.notes.clusters}，有信号灯 ${net.junctions.filter((j) => j.signals).length}），为让开楼收窄 ${narrowed} 段，点 ${spots.length}，面 ${list.reduce((sum, t) => sum + t.areas.length, 0)}（影像分的 ${seenAreas}）`,
    ...(config.coarse ? [`外框改用 0.5 m 一格的楼 ${coarse}，离露天轨道 ${config.coarse.keepM} m 以内和连着的 ${built.buildings.length - coarse} 栋照旧`] : []),
    `清理：站房留 ${kinds('station')}，裁开 ${kinds('cut')}，压轨去掉 ${kinds('rail-dropped')}，自交修好 ${kinds('crossed-fixed')}、去掉 ${kinds('crossed-dropped')}，重复 ${kinds('duplicate')}；面丢掉的小块 ${droppedAreas.length}，拼不起来的轮廓 ${broken.length + built.broken.length}`,
    ...(rail && strips ? [`国铁：${railLine(rail)}；由股道外扩的用地 ${strips.strips.length} 处，压着股道去掉的外框 ${railFixes.filter(({ what }) => what === 'national-rail-dropped').length} 个，抬高的雨棚 ${railFixes.filter(({ what }) => what === 'canopy-raised').length} 个`] : []),
    ...(belts.length ? [`沿线绿带 ${belts.length} 段，${(belts.reduce((sum, { m2 }) => sum + m2, 0) / 10_000).toFixed(0)} 公顷，推定`] : []),
    ...(rails ? [] : [city.alignment ? alignmentText(city.alignment) : '']),
    `机器认出来的外框：${JSON.stringify(built.seen)}`,
    `${before.summary}，没补地表时`,
    coverage.summary,
  ].join('\n')
  return { dir, files, report, city, tiles: list, coverage }
}

/** 只留沿线一带里的，和没有多取停车场时一样 */
const alongOnly = (tiles: readonly DraftTile[], along: Reach): DraftTile[] => tiles.map((tile) => ({ ...tile, buildings: tile.buildings.filter(({ ring }) => along.touches(ring)), roads: tile.roads.filter(({ points }) => along.touches(points)), areas: tile.areas.filter(({ ring }) => along.touches(ring) || along.meets(boxOf(ring))) }))

/** 这座城街道样子里各级路的人行道多宽，和 src/world/street-net.ts 画的一致。没有这份资料的当没有人行道 */
function walkWidths(dir: string): (road: { readonly class: RoadClass }) => number {
  const file = join(dir, '../street-style.json'), style = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Partial<StreetStyle> : null // 格式由 street-style.test.ts 查
  return ({ class: kind }) => style?.roads?.sides[RANK[kind]]?.walkM ?? 0
}

const kmOf = (list: NationalRail['tracks']): string => (list.reduce((sum, { points }) => sum + lengthOf(points), 0) / 1000).toFixed(1)
const railLine = ({ tracks, points, platforms }: NationalRail): string => `股道 ${tracks.length} 段 ${kmOf(tracks)} km，道岔 ${points.filter(({ kind }) => kind === 'switch').length}，菱形交叉 ${points.filter(({ kind }) => kind === 'crossing').length}，车挡 ${points.filter(({ kind }) => kind === 'buffer').length}，站台 ${platforms.length}`
function railText({ name, railOwners, ownerNames }: CityConfig, rail: NationalRail, strips: readonly Strip[], fixes: readonly RailFix[], stops: City['stops']): string {
  const placeOf = (at: Step): string => {
    const near = stops.map((stop) => ({ stop, away: Math.hypot(stop.at[0] - at[0], stop.at[1] - at[1]) })).sort((a, b) => a.away - b.away)[0]
    return near ? `${near.stop.lineName ? `${near.stop.lineName} ` : ''}${near.stop.name} | ${Math.round(metres(at[0] - near.stop.at[0]))}，${Math.round(metres(at[1] - near.stop.at[1]))}` : ' | '
  }
  const rows = strips.map(({ at, m2 }) => ({ m2, text: `| ${placeOf(at)} | ${Math.round(m2)} |` })).sort((a, b) => b.m2 - a.m2 || (a.text < b.text ? -1 : 1))
  const roles = ([['through', '正线'], ['siding', '到发线、越行线'], ['yard', '存车线、编组线'], ['spur', '牵出线、岔线'], ['crossover', '渡线'], ['unknown', '写法认不出']] as const).map(([role, label]) => `| ${label} | ${kmOf(rail.tracks.filter((own) => own.role === role))} |`)
  // 归属只写字，不带任何一家的标志和颜色
  const hasPrivate = railOwners?.private !== undefined
  const owners = railOwners ? ['', '| 归谁 | km |', '|---|---:|', ...([['national', ownerNames?.national ?? '国铁（日本是 JR 各公司）'], ...(railOwners.regional ? [['regional', ownerNames?.regional ?? '公营通勤铁路'] as const] : []), ...(hasPrivate ? [['private', ownerNames?.private ?? '私铁和第三部门'] as const] : []), [undefined, '地图上没写，认不出']] as const).map(([owner, label]) => `| ${label} | ${kmOf(rail.tracks.filter((own) => own.owner === owner))} |`)] : []
  return [`# ${name}：沿线${hasPrivate ? '国铁和私铁' : '国铁'}`, '', '由 `tools/street-build.ts` 生成，不要手改。', '', `${railLine(rail)}。`, '', '| 股道 | km |', '|---|---:|', ...roles, ...owners, '', '## 由股道外扩的铁路用地', '',
    `挨着地面股道、却没有人画用地的地方，共 ${strips.length} 处，合计 ${Math.round(strips.reduce((sum, { m2 }) => sum + m2, 0) / 10_000)} 公顷。边界是推的。位置从最近的地铁站算，向东、向南，米，取的是这一片里的一点。`, '', '| 最近的站 | 东，南 | m² |', '|---|---:|---:|', ...rows.map(({ text }) => text), '',
    '## 因为国铁动过的楼', '', '位置算法同上，取楼的中心。编号是原始数据里的；`cleanup.json` 里也有。', '', '| 编号 | 最近的站 | 东，南 | 做了什么，为什么 |', '|---|---|---:|---|', ...[...fixes].sort((a, b) => (a.osm < b.osm ? -1 : 1)).map(({ osm, note, at }) => `| ${osm} | ${placeOf(at)} | ${note} |`), ''].join('\n')
}

function middleOf(points: readonly Step[]): Step {
  const lengths = points.map((b, i) => { const a = points[i - 1]; return a ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0 })
  let left = lengths.reduce((sum, own) => sum + own, 0) / 2
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], own = lengths[i] ?? 0
    if (a && b && left <= own && own > 0) return [Math.round(a[0] + (b[0] - a[0]) * left / own), Math.round(a[1] + (b[1] - a[1]) * left / own)]
    left -= own
  }
  return points[0] ?? [0, 0]
}
function cleanupText(fixes: readonly Fix[], seen: SeenCount, brokenOutlines: readonly string[], droppedAreas: readonly string[]): string {
  const rows = [...fixes].sort((a, b) => (a.what < b.what ? -1 : a.what > b.what ? 1 : a.osm < b.osm ? -1 : a.osm > b.osm ? 1 : 0)).map((fix) => JSON.stringify(fix))
  return `{\n"note": "清理时动过的 OpenStreetMap 要素。station 压在轨道上但是真站房，留下；cut 裁开；rail-dropped 裁完不剩什么，去掉；duplicate 和别的楼重叠，去掉；crossed 外框自交。machineOutlines 是补充外框的数目：给了多少、用了多少、因为什么没用。只供核对，网页不读",\n"buildings": [\n${rows.join(',\n')}\n],\n"machineOutlines": ${JSON.stringify(seen)},\n"brokenOutlines": ${JSON.stringify(brokenOutlines)},\n"droppedAreaPieces": ${JSON.stringify(droppedAreas)}\n}\n`
}
