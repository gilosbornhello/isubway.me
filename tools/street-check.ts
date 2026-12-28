// 校验一座城的街道数据。只看仓库里的文件就能查完；另给出 OSM_CACHE 时，由原始包重建并逐字节比对。
// 单独用：node --import tsx tools/street-check.ts data/shanghai/streets/source.json
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, inflateRawSync } from 'node:zlib'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { decodeTile, TILE_M, tileKey } from '../src/line/street-tiles-codec.ts'
import { checkIndex, type StreetIndex } from '../src/line/street-tiles-load.ts'
import type { Flat, StreetTile } from '../src/line/street-tiles.ts'
import { buildCity } from './street-city.ts'
import type { RailMap } from './street-overture.ts'
import type { Step } from './street-encode.ts'
import { alignmentOf, alignmentText, isAligned } from './street-align.ts'
import { laidLines, OPEN_FILE, type OpenTracks } from './street-open.ts'
import { areaOf, boxOf, createGrid, gapOf, isInRing, isSimple } from './street-shape.ts'
import { extractsOf, hasExtracts, networkOf, PRIVATE, readConfig, reachFrom, readOpened, steps } from './street-source.ts'

export const LIMITS = { tileBytes: 150_000, totalBytes: 5_500_000, startBytes: 300_000 } as const
/** 点一条线到能开之前要读的范围；整个目录也算在内 */
const START_REACH_M = 700
/** 归格按中心，本体会伸到邻格。路可以长一些 */
const SPILL_M = { building: 700, area: 1, spot: 0 } as const
/**
 * 只取沿线一条带子，远郊各线的路本来就互不相连，所以不要求全城一片。不到这么长的小片算零碎，合计不许超过这个份额。
 * 地下段不取的城市，每个地下站是单独一小块，本来就互不相连：被取数范围切断的小片不算零碎，只算范围里面自己断掉的
 */
const LOOSE_M = 2000, MOST_LOOSE = 0.05, /** 路口上偶有几米重的，再多就是同一条路收了两遍 */ MOST_DOUBLED = 0.001

type Tracks = { readonly tracks: readonly Pick<ShanghaiNetwork['tracks'][number], 'points' | 'structure'>[]; /** 没写的轨道哪几段露天 */ readonly opened?: OpenTracks | null }
export interface StreetFiles { readonly index: StreetIndex; readonly tiles: ReadonlyMap<string, Uint8Array> }
export function readStreetFiles(dir: string): StreetFiles {
  const names = readdirSync(join(dir, 'tiles')).sort()
  return { index: checkIndex(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))), tiles: new Map(names.map((name) => [name.replace(/\.bin$/, ''), readFileSync(join(dir, 'tiles', name))])) }
}

export function decodeAll({ index, tiles }: StreetFiles, problems: string[]): StreetTile[] {
  const known = new Set(index.tiles.map(([i, j]) => tileKey(i, j)))
  for (const key of tiles.keys()) if (!known.has(key)) problems.push(`${key}：目录里没有这一格`)
  return index.tiles.flatMap(([i, j, bytes, hash]) => {
    const key = tileKey(i, j), data = tiles.get(key)
    if (!data) { problems.push(`${key}：缺文件`); return [] }
    if (data.length !== bytes || createHash('sha256').update(data).digest('hex').slice(0, 16) !== hash) { problems.push(`${key}：内容与哈希不符`); return [] }
    try {
      const reader = decodeTile(inflateRawSync(data), i, j)
      for (;;) { const step = reader.next(); if (step.done) return [step.value] }
    } catch (cause) { problems.push(`${key}：${cause instanceof Error ? cause.message : String(cause)}`); return [] }
  })
}

const toSteps = (points: readonly Flat[]): Step[] => points.map(({ x, z }) => [steps(x), steps(z)])

export function tileProblems(tiles: readonly StreetTile[], { tracks, opened = null }: Tracks, isInside?: (x: number, z: number) => boolean): { problems: string[]; largest: number; loose: number } {
  const problems: string[] = [], rails = createGrid<readonly [Step, Step]>(steps(200)), junctions = new Set<number>(), ends = new Map<number, number>()
  for (const { points: own, isOpen } of laidLines({ tracks }, opened)) if (isOpen) toSteps(own).forEach((b, i, all) => { const a = all[i - 1]; if (a) rails.add([a, b], boxOf([a, b])) })
  const isIn = ({ x, z }: Flat, [x0, z0, x1, z1]: StreetTile['box'], spill: number) => x >= x0 - spill && x <= x1 + spill && z >= z0 - spill && z <= z1 + spill
  const ringOk = (what: string, ring: readonly Flat[], box: StreetTile['box'], spill: number): Step[] | null => {
    const own = toSteps(ring)
    if (!ring.every((p) => isIn(p, box, spill))) problems.push(`${what}：坐标跑出这一格`)
    if (!isSimple(own)) { problems.push(`${what}：外圈自交`); return null }
    if (areaOf(own) <= 0) problems.push(`${what}：外圈不是逆时针`)
    return own
  }
  const nameOk = (what: string, name: string | undefined) => { if (name !== undefined && (PRIVATE.test(name) || name.length > 40)) problems.push(`${what}：名字里有网址、联系方式或太长（${name.slice(0, 60)}）`) }
  for (const { key, box, ...tile } of tiles) {
    for (const own of tile.buildings) {
      const what = `${key} 楼 ${own.id}`, ring = ringOk(what, own.ring, box, SPILL_M.building)
      nameOk(what, own.name)
      if (!(own.heightM >= 2 && own.heightM <= 650)) problems.push(`${what}：高度 ${own.heightM} 不合理`)
      if (own.outlineLevel === 'inferred' && own.useLevel === 'public') problems.push(`${what}：机器认的外框，用途却标公开`)
      if (ring && own.use !== 'station' && rails.near(boxOf(ring)).some(([a, b]) => crosses(ring, a, b))) problems.push(`${what}：压在地面或高架轨道上`)
    }
    for (const own of tile.areas) { ringOk(`${key} 面 ${own.id}`, own.ring, box, SPILL_M.area); nameOk(`${key} 面 ${own.id}`, own.name) }
    for (const own of tile.spots) { if (!isIn(own.at, box, SPILL_M.spot)) problems.push(`${key} ${own.kind}：坐标跑出这一格`); nameOk(`${key} ${own.kind}`, own.name) }
    for (const { id, at } of tile.junctions) {
      if (!isIn(at, box, 0)) problems.push(`${key} 路口 ${id}：坐标跑出这一格`)
      if (junctions.has(id)) problems.push(`${key} 路口 ${id}：编号重复`)
      junctions.add(id)
    }
    for (const own of tile.roads) {
      nameOk(`${key} 路 ${own.id}`, own.name)
      if (own.points.length < 2 || !own.points.some((p) => isIn(p, box, TILE_M))) problems.push(`${key} 路 ${own.id}：太短或跑远了`)
      if (!(own.widthM > 0 && own.widthM <= 60)) problems.push(`${key} 路 ${own.id}：宽度 ${own.widthM} 不合理`)
      for (const end of own.ends) if (end >= 0) ends.set(end, (ends.get(end) ?? 0) + 1)
    }
  }
  problems.push(...railProblems(tiles, rails))
  // 每一头都要接得上：接到列出来的路口，或接在别的路上
  const shared = sharedPoints(tiles)
  for (const { key, roads } of tiles) for (const own of roads) own.ends.forEach((end, n) => {
    if (end < 0 || junctions.has(end) || (ends.get(end) ?? 0) > 1) return
    const p = n === 0 ? own.points[0] : own.points.at(-1)
    if (!p || !shared.get(`${p.x},${p.z}`)) problems.push(`${key} 路 ${own.id}：接到不存在的点`)
  })
  const doubled = doubledShare(tiles)
  if (tiles.length > 50 && doubled > MOST_DOUBLED) problems.push(`路有 ${(doubled * 100).toFixed(1)}% 叠着画了两遍`)
  const net = joinedShare(tiles, isInside)
  if (tiles.length > 50 && net.loose > MOST_LOOSE) problems.push(`车行路有 ${(net.loose * 100).toFixed(1)}% 是接不上的零碎小片`)
  return { problems, ...net }
}
/** 国铁：不和地铁自己的轨道重复，两头接得上，名字干净 */
function railProblems(tiles: readonly StreetTile[], own: { near(box: ReturnType<typeof boxOf>, reach?: number): (readonly [Step, Step])[] }): string[] {
  const problems: string[] = [], ends = new Map<number, number>(), same = steps(1)
  for (const { rail } of tiles) for (const track of rail?.tracks ?? []) for (const end of track.ends) if (end >= 0) ends.set(end, (ends.get(end) ?? 0) + 1)
  for (const { key, box: [x0, z0, x1, z1], rail } of tiles) if (rail) {
    for (const { id, points, name, ref, ends: both } of rail.tracks) {
      const what = `${key} 股道 ${id}`, path = toSteps(points)
      if (points.length < 2) problems.push(`${what}：太短`)
      if ([name, ref].some((text) => text !== undefined && (PRIVATE.test(text) || text.length > 40))) problems.push(`${what}：名字里有网址、联系方式或太长`)
      if (both.some((end) => end >= 0 && (ends.get(end) ?? 0) < 2)) problems.push(`${what}：接到不存在的股道`)
      if (path.length > 0 && path.every((p) => own.near(boxOf([p]), same).some(([a, b]) => gapOf(a, b, p, p) <= same))) problems.push(`${what}：和地铁自己的轨道重复`)
    }
    for (const { kind, at: { x, z } } of rail.points) if (x < x0 || x > x1 || z < z0 || z > z1) problems.push(`${key} ${kind}：坐标跑出这一格`)
    for (const { id, shape, points } of rail.platforms) if (shape === 'area' ? !isSimple(toSteps(points)) || areaOf(toSteps(points)) <= 0 : points.length < 2) problems.push(`${key} 站台 ${id}：外圈不对`)
  }
  return problems
}
/** 有两条以上的路经过的点 */
function sharedPoints(tiles: readonly StreetTile[]): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const { roads } of tiles) for (const { points } of roads) for (const { x, z } of points) { const key = `${x},${z}`; out.set(key, out.has(key)) }
  return out
}
function crosses(ring: readonly Step[], a: Step, b: Step): boolean {
  return isInRing(ring, a[0], a[1]) || isInRing(ring, b[0], b[1]) || ring.some((p, i) => gapOf(a, b, p, ring[(i + 1) % ring.length] ?? p) === 0)
}
/** 路的总长里，两头一模一样的小段重了多少 */
export function doubledShare(tiles: readonly StreetTile[]): number {
  const seen = new Set<string>()
  let all = 0, twice = 0
  for (const { roads } of tiles) for (const { points } of roads) points.forEach((b, i) => {
    const a = points[i - 1]
    if (!a) return
    const key = [`${a.x},${a.z}`, `${b.x},${b.z}`].sort().join(' '), m = Math.hypot(b.x - a.x, b.z - a.z)
    all += m
    if (seen.has(key)) twice += m
    else seen.add(key)
  })
  return all === 0 ? 0 : twice / all
}
/** 车行路总长里，最大一片和零碎小片各占多少 */
function joinedShare(tiles: readonly StreetTile[], isInside: (x: number, z: number) => boolean = () => true): { largest: number; loose: number } {
  const parent = new Map<number, number>(), rootOf = (own: number): number => { let at = own; while ((parent.get(at) ?? at) !== at) at = parent.get(at) ?? at; parent.set(own, at); return at }
  const drives = tiles.flatMap(({ roads }) => roads.filter(({ class: own }) => own !== 'footway' && own !== 'cycleway' && own !== 'pedestrian'))
  let next = -2
  const rows = drives.map(({ ends, points }) => {
    const [a, b] = ends.map((end) => (end < 0 ? next-- : end)) as [number, number] // 两头
    const p = rootOf(a), q = rootOf(b)
    if (p !== q) parent.set(p, q)
    return { a, isCut: points.some(({ x, z }) => !isInside(x, z)), m: points.reduce((sum, own, i) => { const last = points[i - 1]; return last ? sum + Math.hypot(own.x - last.x, own.z - last.z) : 0 }, 0) }
  })
  const sums = new Map<number, number>()
  let all = 0
  const cut = new Set(rows.flatMap(({ a, isCut }) => (isCut ? [rootOf(a)] : [])))
  for (const { a, m } of rows) { const root = rootOf(a); sums.set(root, (sums.get(root) ?? 0) + m); all += m }
  const own = [...sums.values()], whole = Math.max(1, all)
  return { largest: own.reduce((a, b) => Math.max(a, b), 0) / whole, loose: [...sums].flatMap(([root, m]) => (cut.has(root) ? [] : [m])).filter((m) => m < LOOSE_M).reduce((a, b) => a + b, 0) / whole }
}

/** 从任何一站起步，能开之前要读多少：目录加附近几格 */
const stopsOf = (network: ShanghaiNetwork | RailMap): { station: string; x: number; z: number }[] => {
  if ('stops' in network) return network.stops.map(({ name, x, z }) => ({ station: name, x, z }))
  const routes = createShanghaiRoutes(network)
  return network.routes.flatMap((info) => info.stops.map(({ station, m }) => { const path = routes.route(info.id), { x, z } = path.poseAt(Math.min(m, path.lengthM)); return { station, x, z } }))
}
export function startBytes(index: StreetIndex, network: ShanghaiNetwork | RailMap): { bytes: number; station: string } {
  const own = gzipSync(JSON.stringify(index)).length
  let worst = { bytes: 0, station: '' }
  for (const { station, x, z } of stopsOf(network)) {
    const bytes = index.tiles.reduce((sum, [i, j, size]) => (Math.hypot(Math.max(i * TILE_M - x, 0, x - (i + 1) * TILE_M), Math.max(j * TILE_M - z, 0, z - (j + 1) * TILE_M)) <= START_REACH_M ? sum + size : sum), own)
    if (bytes > worst.bytes) worst = { bytes, station }
  }
  return worst
}

export async function checkStreets(configPath: string, cache = process.env['OSM_CACHE']): Promise<string> {
  const { config, dir } = readConfig(configPath), joined = config.added ? networkOf(dir, config) : null, network = joined?.network ?? JSON.parse(readFileSync(join(dir, config.network), 'utf8')) as ShanghaiNetwork | RailMap
  const files = readStreetFiles(dir), problems: string[] = [], tiles = decodeAll(files, problems), opened = readOpened(dir, config), reach = config.reachM.underground === 0 ? reachFrom(network, config, opened, joined?.fromTrack) : null
  const found = tileProblems(tiles, { tracks: network.tracks, opened }, reach ? (x, z) => reach.has(steps(x), steps(z)) : undefined), sizes = files.index.tiles.map(([, , bytes]) => bytes)
  problems.push(...found.problems)
  const total = sizes.reduce((sum, own) => sum + own, 0) + gzipSync(readFileSync(join(dir, 'index.json'))).length, start = startBytes(files.index, network), largest = sizes.reduce((a, b) => Math.max(a, b), 0)
  if (files.index.city !== config.city || files.index.version !== config.version) problems.push('目录与配置不是同一城市或版本')
  if (JSON.stringify(files.index.origin) !== JSON.stringify(network.origin)) problems.push('街道和线网的原点或换算不同')
  const ungraded = extractsOf(config).filter((own) => ![own.title, own.publisher, own.url, own.date, own.accessed, own.scope, own.licence].every(Boolean) || !['public', 'inferred'].includes(own.level) || own.level === 'inferred' && !own.note || own.reuse !== 'open')
  for (const { file } of ungraded) problems.push(`${file}：来源缺日期、等级、许可或说明`)
  if (largest > LIMITS.tileBytes) problems.push(`最大一格 ${largest} 字节，超出 ${LIMITS.tileBytes}`)
  if (total > LIMITS.totalBytes) problems.push(`合计 ${total} 字节，超出 ${LIMITS.totalBytes}`)
  if (start.bytes > LIMITS.startBytes) problems.push(`从 ${start.station} 起步要读 ${start.bytes} 字节，超出 ${LIMITS.startBytes}`)
  // 没有线网包时定的几城，街道用自己的 rails.json；和线网包比，不要原始包
  const alignment = 'stops' in network ? alignmentOf((JSON.parse(readFileSync(join(dir, '..', 'network.json'), 'utf8')) as ShanghaiNetwork).tracks.map(({ points }) => pathPoints(points)), network.tracks.map(({ points }) => pathPoints(points))) : null
  if (alignment && !isAligned(alignment)) problems.push(`街道和线网对不上：${alignmentText(alignment)}`)
  if (problems.length > 0) throw new Error(`${config.name}街道数据不合格，共 ${problems.length} 处：\n${problems.slice(0, 30).join('\n')}`)
  let rebuilt = '没给原始包，跳过重建比对', placed = alignment
  if (cache && hasExtracts(config, cache)) {
    const { files: fresh, city } = await buildCity(configPath, cache), names = new Set([...readdirSync(join(dir, 'tiles')).map((name) => `tiles/${name}`), 'index.json', 'cleanup.json', 'coverage.md', ...(opened ? [OPEN_FILE] : []), ...(config.overture ? [] : ['rail.md']), ...('stops' in network ? [config.network] : [])])
    for (const [name, data] of fresh) if (!names.delete(name) || !Buffer.from(data).equals(readFileSync(join(dir, name)))) throw new Error(`${name} 与重建结果不同，请运行 street-build.ts`)
    if (names.size > 0) throw new Error(`多出来的文件：${[...names].slice(0, 5).join('、')}`)
    placed ??= city.alignment
    rebuilt = '由原始包重建，逐字节一致'
  }
  return `街道 ${config.name}：${tiles.length} 格，合计 ${(total / 1000).toFixed(0)} KB，最大一格 ${(largest / 1000).toFixed(1)} KB，起步最多读 ${(start.bytes / 1000).toFixed(0)} KB（${start.station}），车行路最大一片占 ${(found.largest * 100).toFixed(1)}%、零碎小片占 ${(found.loose * 100).toFixed(1)}%，${rebuilt}。${placed ? alignmentText(placed) : '对位见 coverage.md'}`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await checkStreets(process.argv[2] ?? ''))
