// 用法：node --import tsx tools/city-structures.ts <城市> <地图包.osm.pbf>
// 线网不是从 OpenStreetMap 来的城市，股道资料没写在哪里进洞、上桥。这里把地图上地铁股道的隧道、桥、路堑按位置套到我们的线上，
// 写成 data/<城市>/source/supplements/track-structures.json。写完再跑 city-build。不联网。
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CityNetwork, CityPack } from '../src/line/city-pack.ts'
import { cityProjection, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import { directionsOf, refOf } from './city-map-caps.ts'
import { buildCityNetwork, cityUrl, type CitySourceFile } from './city-network.ts'
import { readCity } from './city-packs.ts'
import { isFromWest, lengthOf, type Kind, type Span, type StructureFile, type WayStructure } from './track-structures.ts'
import { readPbf, type OsmPack, type Tags } from './street-pbf.ts'

/** 横向最多差这么多米才套，协调方定的推定值 */
export const NEAR_M = 5
/** 站表也说不出是什么、照上面又没套上的，只认本车次同方向的股道，放宽到这么多，推定值。MTA 的线形在过江隧道、进洞的弯道上偏了 5 到 18 m */
export const WIDE_M = 20
/** 另有资料一起核过的站，横向放宽到这么多，只认本车次同方向的股道。L 线威尔逊大道两层：MTA 的线形在这里偏了 5 m 多，车站表又整站写地下；地图和维基百科都写往卡纳西的在上层高架，往曼哈顿的在下面一层、贴着地面 */
const CHECKED = { mostM: 8, ways: new Set([1658, 1659, 1676, 1677]), note: '两层的站，逐个方向核过：地图和维基百科都写往卡纳西的在上层高架、往曼哈顿的在下层地面；MTA 的车站表整站写地下。照前两份画，横向放宽到 8 m' } as const
const SAME_COS = Math.cos(20 * Math.PI / 180), STEP_M = 2.5, CELL_M = 50
/** 中间没套上不到这么长、两边一样，就连起来；比 LEAST_M 还短的一截多半是道岔上量错的，并进前一截。跨街的小桥有 10 m 上下，不能并 */
const BRIDGE_M = 40, LEAST_M = 7.5
/** 夹在隧道边上的露天短截，横向又差到快 5 m，多半是认到了旁边别的股道上，也当成隧道 */
const STRAY_M = 100, STRAY_OFF_M = 4.5
/** 两头都是地下、没套上的一截不到这么长，也是地下。靠着站的放宽到一个站台长 */
const DARK_M = 100, DARK_STOP_M = 150
/** 离得不到这么近的股道写法都一样，才肯套不在本车次关系里的股道 */
const AROUND_M = 10

const isSet = (value: string | undefined): boolean => value !== undefined && value !== 'no'
export function kindOf(tags: Tags): Kind {
  if (isSet(tags['tunnel']) || (tags['covered'] === 'yes' && Number(tags['layer'] ?? 0) < 0)) return 'underground'
  if (isSet(tags['bridge'])) return 'elevated'
  return isSet(tags['cutting']) ? 'cutting' : 'surface'
}

export interface Piece { readonly ax: number; readonly ay: number; readonly dx: number; readonly dy: number; readonly longM: number; readonly kind: Kind }
export type Found = { readonly kind: Kind; readonly offM: number }
/** 这一点朝这个方向，几股里认哪一股。own 是本车次同方向走的，other 是旁边所有的地铁股道 */
export function pick(x: number, y: number, dx: number, dy: number, own: readonly Piece[], other: readonly Piece[], mostM: number = NEAR_M): Found | null {
  const near = (list: readonly Piece[], mostM: number, isBothWays: boolean): Found[] => list.flatMap((p) => {
    const cos = p.dx * dx + p.dy * dy
    if ((isBothWays ? Math.abs(cos) : cos) < SAME_COS) return []
    const s = Math.min(p.longM, Math.max(0, (x - p.ax) * p.dx + (y - p.ay) * p.dy)), offM = Math.hypot(p.ax + p.dx * s - x, p.ay + p.dy * s - y)
    return offM <= mostM ? [{ kind: p.kind, offM }] : []
  }).sort((a, b) => a.offM - b.offM)
  const [mine] = near(own, mostM, false)
  if (mine) return mine
  // 上下叠着两层的地方，旁边几股写的不一样，就不猜
  const around = near(other, AROUND_M, true), [first] = around
  return first && first.offM <= NEAR_M && around.every(({ kind }) => kind === first.kind) ? first : null
}

/** 一格一格的结果合成几段。isUnder 是这段轨道原来就写着地下，没套上的也是地下 */
export function spansOf(cells: readonly (Found | null)[], lengthM: number, isUnder = false): Span[] {
  const runs: { kind: Kind | null; count: number; offM: number }[] = []
  const add = (kind: Kind | null, count: number, offM: number): void => { const last = runs.at(-1); if (last && last.kind === kind) { last.count += count; last.offM = Math.max(last.offM, offM) } else runs.push({ kind, count, offM }) }
  for (const own of cells) add(own?.kind ?? null, 1, own?.offM ?? 0)
  const stepM = lengthM / cells.length, joined = runs.splice(0), isDark = (own: { readonly kind: Kind | null } | undefined): boolean => own?.kind === 'underground' || (own?.kind === null && isUnder)
  joined.forEach((own, i) => {
    const before = runs.at(-1), after = joined[i + 1]
    const isGap = own.kind === null && before && (after === undefined || after.kind === before.kind) && own.count * stepM < (after?.kind === 'underground' ? DARK_M : BRIDGE_M), isBlip = own.kind !== null && before && before.kind !== null && after && own.count * stepM < LEAST_M
    if (own.kind !== null && own.kind !== 'underground' && own.offM > STRAY_OFF_M && own.count * stepM < STRAY_M && isDark(before ?? after) && isDark(after ?? before)) { add(isUnder ? null : 'underground', own.count, isUnder ? 0 : own.offM); return }
    if (before && (isGap || isBlip)) before.count += own.count; else add(own.kind, own.count, own.offM)
  })
  // 开头一小截没套上的，跟着后面那一段
  const [head, next] = runs
  if (head?.kind === null && next && next.kind !== null && head.count * stepM < BRIDGE_M) { next.count += head.count; runs.shift() }
  let done = 0
  return runs.map(({ kind, count, offM }): Span => { done += count; return [Math.round(done === cells.length ? lengthM * 100 : done * stepM * 10) / (done === cells.length ? 100 : 10), kind, kind === null ? null : Math.round(offM * 10) / 10] })
}

type Grid = Map<string, Piece[]>
const cellOf = (v: number): number => Math.floor(v / CELL_M), listAt = (grid: Grid | undefined, x: number, y: number): Piece[] => {
  const out: Piece[] = []
  for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) out.push(...grid?.get(`${cellOf(x) + i},${cellOf(y) + k}`) ?? [])
  return out
}
function put(grid: Grid, points: readonly { x: number; y: number }[], kind: Kind): void {
  points.forEach((b, i) => {
    const a = points[i - 1], longM = a ? Math.hypot(b.x - a.x, b.y - a.y) : 0
    if (!a || longM < 0.01) return
    const piece: Piece = { ax: a.x, ay: a.y, dx: (b.x - a.x) / longM, dy: (b.y - a.y) / longM, longM, kind }, keys = new Set<string>()
    for (let s = 0; s <= longM + CELL_M; s += CELL_M / 2) { const at = Math.min(s, longM); keys.add(`${cellOf(a.x + piece.dx * at)},${cellOf(a.y + piece.dy * at)}`) }
    for (const key of keys) { const list = grid.get(key); if (list) list.push(piece); else grid.set(key, [piece]) }
  })
}

/** 站的一边已经是地下，另一边靠站的一小截没套上、再过去又是地下：这一截也是地下，不然地下站有半个画到地面上 */
function darken(tracks: CityNetwork['tracks'], done: Map<number, WayStructure>, a: number, b: number): void {
  const sideOf = (index: number, isExit: boolean) => {
    const track = tracks[index], own = track && done.get(track.way)
    if (!track || !own) return null
    const isLast = isFromWest(unpackLine(track.points)) === isExit, spans = [...own.spans], at = isLast ? spans.length - 1 : 0, span = spans[at], inner = spans[isLast ? at - 1 : 1]
    if (!span) return null
    return { track, own, spans, at, span, inner, longM: span[0] - (spans[at - 1]?.[0] ?? 0), isDark: span[1] === 'underground' || (span[1] === null && track.structure === 'underground') }
  }
  const from = sideOf(a, true), to = sideOf(b, false)
  for (const [own, other] of [[from, to], [to, from]] as const) {
    if (!own || !other?.isDark || own.isDark || own.span[1] !== null || own.inner?.[1] !== 'underground' || own.longM >= DARK_STOP_M) continue
    // 并进里面那一段
    if (own.at === 0) own.spans.shift(); else { own.spans.pop(); own.spans[own.at - 1] = [own.span[0], 'underground', own.inner[2]] }
    done.set(own.track.way, { ...own.own, spans: own.spans })
  }
}

/** 桥套到一半，后面因为线形偏开没套上的，顺着同一股桥接着认到桥头。不然站表写地下的会在桥上就进洞 */
export function alongBridge(cells: (Found | null)[], bridged: readonly (Found | null)[]): void {
  const reach = (order: readonly number[]): void => order.forEach((i, k) => { const before = order[k - 1]; if (cells[i] === null && before !== undefined && cells[before]?.kind === 'elevated') cells[i] = bridged[i] ?? null })
  const order = cells.map((_, i) => i)
  reach(order)
  reach([...order].reverse())
}

export function structuresOf({ tracks, routes }: Pick<CityNetwork, 'tracks' | 'routes'>, osm: OsmPack, toLocal: (at: { lat: number; lon: number }) => { x: number; y: number }): WayStructure[] {
  const ways = new Map(osm.ways.map((way) => [way.id, way])), pointsOf = (refs: readonly number[]) => refs.flatMap((ref) => { const at = osm.at(ref); return at ? [toLocal(at)] : [] }), all: Grid = new Map(), grids = new Map<string, Grid>()
  for (const { tags, refs } of osm.ways) put(all, pointsOf(refs), kindOf(tags))
  /** 这个车次在地图上走的股道，顺着行车方向 */
  const gridOf = (line: string): Grid => {
    const known = grids.get(line)
    if (known) return known
    const grid: Grid = new Map(), wanted = refOf(line)
    for (const { tags, members } of osm.relations) {
      if (!wanted.test(tags['ref'] ?? '')) continue
      const own = members.flatMap(({ type, ref, role }) => { const way = type === 'way' && !role.startsWith('platform') ? ways.get(ref) : undefined; return way ? [way] : [] }), directions = directionsOf(own)
      own.forEach((way, i) => { const isForward = directions[i]; if (isForward === null || isForward === undefined) return; const points = pointsOf(way.refs); put(grid, isForward ? points : points.reverse(), kindOf(way.tags)) })
    }
    grids.set(line, grid)
    return grid
  }
  const linesOf = new Map<number, Set<string>>()
  for (const { line, tracks: own } of routes) for (const index of own) linesOf.set(index, (linesOf.get(index) ?? new Set()).add(line))
  const done = new Map<number, WayStructure>()
  tracks.forEach(({ way, structure, points }, index) => {
    if (done.has(way)) return
    const line = unpackLine(points), lengthM = lengthOf(line), lines = [...linesOf.get(index) ?? []], count = Math.max(1, Math.round(lengthM / STEP_M)), cells: (Found | null)[] = [], bridged: (Found | null)[] = []
    let k = 1, before = 0
    const longOf = (i: number): number => lengthOf(line.slice(i - 1, i + 1))
    for (let c = 0; c < count; c++) {
      const m = (c + 0.5) * lengthM / count
      while (k < line.length - 1 && before + longOf(k) < m) { before += longOf(k); k++ }
      const a: Pair = line[k - 1] ?? [0, 0], b: Pair = line[k] ?? a, longM = Math.max(1e-6, longOf(k)), dx = (b[0] - a[0]) / 100 / longM, dy = (b[1] - a[1]) / 100 / longM, x = a[0] / 100 + dx * (m - before), y = a[1] / 100 + dy * (m - before)
      const mine = lines.flatMap((id) => listAt(gridOf(id), x, y))
      const wide = pick(x, y, dx, dy, mine, [], WIDE_M)
      cells.push(pick(x, y, dx, dy, mine, listAt(all, x, y), CHECKED.ways.has(way) ? CHECKED.mostM : NEAR_M) ?? (structure === 'unknown' ? wide : null))
      bridged.push(wide?.kind === 'elevated' ? wide : null)
    }
    alongBridge(cells, bridged)
    const spans = spansOf(isFromWest(line) ? cells : cells.reverse(), lengthM, structure === 'underground')
    done.set(way, { way, lengthM: Math.round(lengthM * 100) / 100, spans, ...(CHECKED.ways.has(way) && { note: CHECKED.note }) })
  })
  for (const { tracks: own } of routes) own.forEach((index, i) => { const next = own[i + 1]; if (next !== undefined) darken(tracks, done, index, next) })
  // 整段都没套上的不用写
  return [...done.values()].filter(({ spans }) => spans.some(([, kind]) => kind !== null)).sort((a, b) => a.way - b.way)
}

const NOTE = '股道线形是 MTA 开放数据，没有写在哪里进洞、上桥。这里按位置取自 OpenStreetMap 上同一股道的 tunnel、bridge、cutting 标签，按 ODbL 1.0 提供。先认本车次关系里同方向的股道，横向差超过 5 m（推定）的不套；上下叠着两层、旁边写的不一样的也不套。这样还没有着落、站表也说不出的，只认本车次同方向的股道，放宽到 20 m（推定），再没有才写未知。桥套到一半、线形偏开没套上的，也这样顺着同一股桥认到桥头。spans 是 [到多少米为止, 什么, 横向最多差多少米]，里程从这段轨道靠西的一头量起。等级全部是推定。'
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [city, file] = process.argv.slice(2)
  if (!city || !file) throw new Error('要给城市和地图包')
  const pack = readCity(city, 'pack') as CityPack, network = buildCityNetwork(readCity(city, 'source/metro') as CitySourceFile, pack) as CityNetwork, { origin } = network, { toLocal } = cityProjection(origin) // 只用轨道和交路，用不到校验值
  const osm = readPbf(file, { node: () => false, way: ({ railway, name = '', operator = '' }) => railway === 'subway' || (railway === 'rail' && /Staten Island/.test(name + operator)), relation: ({ route }) => route === 'subway' }, { south: origin.lat - 1, north: origin.lat + 1, west: origin.lon - 1, east: origin.lon + 1 })
  const ways = structuresOf(network, osm, toLocal), sum: Record<string, number> = {}
  const out: StructureFile = {
    schema: 'itrain.track-structures/1', note: NOTE, source: 'osm-structure',
    sources: { 'osm-structure': { title: 'OpenStreetMap 上地铁股道的隧道、桥、路堑标签（BBBike 纽约城市包）', publisher: 'OpenStreetMap contributors', url: 'https://download.bbbike.org/osm/bbbike/NewYork/NewYork.osm.pbf', date: '2026-12-25', accessed: '2026-12-25', scope: '每股道哪一截在隧道里、桥上、路堑里，按位置套到 MTA 的股道上', licence: 'ODbL 1.0，© OpenStreetMap contributors', level: 'inferred' } },
    ways,
  }
  writeFileSync(cityUrl(city, 'source/supplements/track-structures.json'), `{\n${Object.entries(out).map(([key, value]) => `${JSON.stringify(key)}:${key === 'ways' ? `[\n${ways.map((own) => JSON.stringify(own)).join(',\n')}\n]` : JSON.stringify(value)}`).join(',\n')}\n}\n`)
  for (const { spans } of ways) spans.forEach(([toM, kind], i) => { sum[kind ?? '没套上'] = (sum[kind ?? '没套上'] ?? 0) + (toM - (spans[i - 1]?.[0] ?? 0)) / 1000 })
  console.log(`${ways.length} 段轨道，切成 ${ways.reduce((n, { spans }) => n + spans.length, 0)} 截；km：`, Object.fromEntries(Object.entries(sum).map(([key, km]) => [key, Math.round(km * 10) / 10])))
}
