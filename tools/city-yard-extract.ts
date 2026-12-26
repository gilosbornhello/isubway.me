// 用法：node --import tsx tools/city-yard-extract.ts <城市> <提取包.osm.pbf> [--check | --list]
// 从地图提取包里找地面和高架站的其余股道，写成 data/<城市>/source/station-tracks.json。提取包只读，不联网。--check 只比对，--list 只打印。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { cityProjection, packLine, type Pair } from '../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { Structure } from '../src/line/shanghai-schema.ts'
import type { CityNetwork, CityPack } from '../src/line/city-pack.ts'
import { cityUrl } from './city-network.ts'
import { isAlwaysDrawn, linksOf, routeLinks, usersOf, YARD_NAME, type YardFile, type YardPiece } from './city-yard.ts'
import { ATTRIBUTION, decodeGeo, encodeGeo, LICENSE, type SourceElement } from './shanghai-source.ts'
import { readPbf, type OsmWay } from './street-pbf.ts'

/** 停车点前后这么长当作站台范围，隔多远量一次 */
const REACH_M = 60, STEP_M = 10
/** 离停靠股道近过 SAME_M 是同一股；远过 FAR_M 不算这座站的。两座岛式站台夹四股道，隔着的两股约 15 m */
const SAME_M = 0.5, FAR_M = 16
/** 站台范围里至少有这么大一部分是并排的。渡线斜着穿过去，够不上 */
const LEAST_SHARE = 0.6, PARALLEL = 0.98
/** 从停车点往两头最多留这么长，再远就是区间了 */
const KEEP_M = 300
/** 国铁由 main-rail 那一套画，不在这里收 */
const METRO = new Set(['subway', 'light_rail', 'monorail'])
/** 有轨电车在地图上也标轻轨。它在旁边自己的桥上，不是这座站的股道 */
const isTram = (name: string | undefined): boolean => name?.includes('有轨电车') ?? false

const [city, file, mode] = process.argv.slice(2)
if (!city || !file) throw new Error('请给出城市名和提取包')
const read = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8'))
const pack = read('pack') as CityPack, network = read('network') as CityNetwork // 两份都由 data:check 核对过
const bytes = readFileSync(file), sha256 = createHash('sha256').update(bytes).digest('hex')
if (sha256 !== pack.extract.sha256) throw new Error('提取包和 pack.json 登记的不是同一份')
const { toLocal } = cityProjection(pack.origin), routes = createShanghaiRoutes(network as never), links = routeLinks(network) // 只用轨道和停靠点，和上海同一种写法
const must = <T>(value: T | null | undefined, message: string): T => { if (value === null || value === undefined) throw new Error(message); return value }

const near = 1.2, { lat, lon } = pack.origin
const map = readPbf(file, { node: () => false, way: ({ railway, name }) => METRO.has(railway ?? '') && !isTram(name), relation: () => false }, { south: lat - near, north: lat + near, west: lon - near, east: lon + near })
/** 提取包边上的路可能缺点，缺了就不能照抄 */
const ways = new Map(map.ways.filter(({ refs }) => refs.length > 1 && refs.every((ref) => map.at(ref))).map((way) => [way.id, way]))
const geoOf = (ref: number) => must(map.at(ref), `缺节点 ${ref}`)
/** 先取整到写进仓库的精度再换算，量出来的才和线网里的点相同 */
const cmOf = (ref: number): Pair => { const { x, y } = toLocal(decodeGeo(encodeGeo(geoOf(ref)))); return [Math.round(x * 100), Math.round(y * 100)] }

/** 一个点接着几小段轨道。不等于 2 的是道岔、交叉或者尽头 */
const degree = new Map<number, number>()
for (const { refs } of ways.values()) refs.forEach((ref, i) => { degree.set(ref, (degree.get(ref) ?? 0) + (i > 0 ? 1 : 0) + (i < refs.length - 1 ? 1 : 0)) })
interface Piece { readonly way: OsmWay; readonly from: number; readonly to: number }
const pieces: Piece[] = [...ways.values()].flatMap((way) => {
  const cuts = way.refs.flatMap((ref, i) => (i === 0 || i === way.refs.length - 1 || degree.get(ref) !== 2 ? [i] : []))
  return cuts.slice(1).map((to, i) => ({ way, from: must(cuts[i], ''), to }))
})
/** 同一股常按桥、按限速拆成几条路，道岔之间的接回一串再量 */
const atNode = new Map<number, Piece[]>()
for (const piece of pieces) for (const index of [piece.from, piece.to]) { const ref = must(piece.way.refs[index], ''); atNode.set(ref, [...atNode.get(ref) ?? [], piece]) }
const seen = new Set<Piece>(), strands: Piece[][] = []
for (const first of pieces) {
  if (seen.has(first)) continue
  const strand: Piece[] = [], queue = [first]
  for (let piece = queue.pop(); piece; piece = queue.pop()) {
    if (seen.has(piece)) continue
    seen.add(piece); strand.push(piece)
    for (const index of [piece.from, piece.to]) { const ref = must(piece.way.refs[index], ''); if (degree.get(ref) === 2) queue.push(...atNode.get(ref) ?? []) }
  }
  strands.push(strand)
}

/** 有一小段是哪条交路走的，整股就算它的：地图上的交路只画到停车点，前面那截还是同一股，不是另一股 */
const walkers = strands.map((strand) => { const own = new Set(strand.flatMap(({ way, from, to }) => linksOf(way.refs.slice(from, to + 1).map(cmOf)))); return [...links].filter(([, walked]) => [...own].some((link) => walked.has(link))).map(([id]) => id) })
const strandAt = new Map(strands.flatMap((strand, i) => strand.map((piece) => [piece, i] as const)))
/** 过了道岔最多偏这么多度，才算顺着接下去的同一股 */
const STRAIGHT_DEG = 12
/** 中间有渡线道岔的一股，地图上断成几段。从 first 往两头顺着直的接，碰到 isDrawn 的就停 */
function runOf(first: number, isDrawn: (strand: number) => boolean): number[] {
  const run = [first], queue = [first]
  for (let own = queue.pop(); own !== undefined; own = queue.pop()) for (const piece of must(strands[own], '')) for (const [index, inner] of [[piece.from, piece.from + 1], [piece.to, piece.to - 1]] as const) {
    const ref = must(piece.way.refs[index], ''), here = cmOf(ref), back = cmOf(must(piece.way.refs[inner], '')), next = (atNode.get(ref) ?? []).filter((other) => strandAt.get(other) !== own && other.way.tags['service'] !== 'yard') // 段内线不往里接
    if (degree.get(ref) === 2 || next.length === 0 || next.some((other) => isDrawn(must(strandAt.get(other), '')))) continue
    const turns = next.map((other) => {
      const at = other.way.refs[other.from] === ref ? other.from + 1 : other.to - 1, on = cmOf(must(other.way.refs[at], '')), turn = Math.atan2(on[1] - here[1], on[0] - here[0]) - Math.atan2(here[1] - back[1], here[0] - back[0])
      return { strand: must(strandAt.get(other), ''), deg: Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI }
    }).sort((a, b) => a.deg - b.deg)[0]
    if (turns && turns.deg <= STRAIGHT_DEG && !run.includes(turns.strand)) { run.push(turns.strand); queue.push(turns.strand) }
  }
  return run
}

interface Leg { readonly a: Pair; readonly b: Pair; readonly strand: number }
const CELL_CM = 5000, grid = new Map<string, Leg[]>()
strands.forEach((strand, i) => { for (const { way, from, to } of strand) for (let k = from; k < to; k++) {
  const a = cmOf(must(way.refs[k], '')), b = cmOf(must(way.refs[k + 1], '')), steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2000) + 1, leg = { a, b, strand: i }
  const cells = new Set(Array.from({ length: steps + 1 }, (_, s) => `${Math.floor((a[0] + (b[0] - a[0]) * s / steps) / CELL_CM)},${Math.floor((a[1] + (b[1] - a[1]) * s / steps) / CELL_CM)}`))
  for (const cell of cells) grid.set(cell, [...grid.get(cell) ?? [], leg])
} })

interface Found { readonly strand: number; readonly beside: Structure; readonly offs: number[]; readonly share: number }
const chosen: YardPiece[] = [], report: string[] = [], skipped = new Set<string>()
for (const station of network.stations) {
  const best = new Map<number, Found>(), stopsAt: Pair[] = []
  for (const { id, stops } of network.routes) for (const { station: own, m } of stops) {
    if (own !== station.id) continue
    const route = routes.route(id), spots: { at: Pair; east: number; north: number }[] = []
    for (let d = -REACH_M; d <= REACH_M; d += STEP_M) {
      if (m + d < 0 || m + d > route.lengthM) continue
      const { x, z, headingRad } = route.poseAt(m + d)
      spots.push({ at: [x * 100, -z * 100], east: Math.sin(headingRad), north: Math.cos(headingRad) })
    }
    const { x, z, structure } = route.poseAt(Math.min(m, route.lengthM)) // 末站的里程取两位小数，会比全长多出一点
    if (structure !== 'surface' && structure !== 'elevated') { if (structure === 'unknown') skipped.add(`${station.id} ${station.name.zh}`); continue }
    stopsAt.push([x * 100, -z * 100])
    const hits = new Map<number, number[]>()
    for (const { at, east, north } of spots) {
      const here = new Map<number, number>(), cx = Math.floor(at[0] / CELL_CM), cy = Math.floor(at[1] / CELL_CM)
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const { a, b, strand } of grid.get(`${cx + i},${cy + k}`) ?? []) {
        const dx = b[0] - a[0], dy = b[1] - a[1], long = Math.hypot(dx, dy)
        if (long === 0 || Math.abs(dx * east + dy * north) / long < PARALLEL) continue
        const raw = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / long / long, t = Math.max(0, Math.min(1, raw)), gapX = a[0] + dx * t - at[0], gapY = a[1] + dy * t - at[1]
        const alongM = Math.abs(gapX * east + gapY * north) / 100, offM = (gapX * north - gapY * east) / 100
        // 已经到头的轨道，脚落在端点外面，不算并排
        if (alongM > STEP_M / 2 || Math.abs(offM) > FAR_M) continue
        if (Math.abs(offM) < Math.abs(here.get(strand) ?? Infinity)) here.set(strand, offM)
      }
      for (const [strand, offM] of here) hits.set(strand, [...hits.get(strand) ?? [], offM])
    }
    for (const [strand, offs] of hits) {
      const share = offs.length / spots.length
      if (share >= LEAST_SHARE && Math.min(...offs.map(Math.abs)) >= SAME_M && share > (best.get(strand)?.share ?? 0)) best.set(strand, { strand, beside: structure, offs, share })
    }
  }
  const isDrawn = (strand: number): boolean => isAlwaysDrawn(station.id, walkers[strand] ?? [], network.routes), taken = new Set([...best.keys()].filter(isDrawn))
  for (const { strand, beside, offs, share } of [...best.values()].sort((a, b) => a.strand - b.strand)) {
    const run = runOf(strand, isDrawn).filter((own) => !taken.has(own))
    if (taken.has(strand)) continue
    for (const own of run) taken.add(own)
    const parts = run.flatMap((own) => must(strands[own], '')).flatMap(({ way, from, to }) => {
      const line = way.refs.map(cmOf), isNear = (p: Pair) => stopsAt.some((at) => Math.hypot(p[0] - at[0], p[1] - at[1]) <= KEEP_M * 100)
      const inside = Array.from({ length: to - from }, (_, i) => from + i).filter((i) => { const a = must(line[i], ''), b = must(line[i + 1], ''); return isNear(a) || isNear(b) || isNear([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) })
      const [low, high] = [inside[0], inside.at(-1)]
      return low === undefined || high === undefined ? [] : [{ way, part: [low, high + 1] as const, points: line.slice(low, high + 2) }]
    }).filter(({ way, points }) => {
      const { tunnel } = way.tags
      return tunnel === undefined || tunnel === 'no'
    }).sort((a, b) => a.way.id - b.way.id || a.part[0] - b.part[0])
    for (const { way, part, points } of parts) {
      chosen.push({ station: station.id, way: way.id, part: [part[0], part[1]], beside })
      const { service, bridge, layer, name } = way.tags, users = usersOf(points, links), longM = points.slice(1).reduce((sum, p, i) => { const q = must(points[i], ''); return sum + Math.hypot(p[0] - q[0], p[1] - q[1]) / 100 }, 0)
      report.push(`${station.id} ${station.name.zh}（${beside}）way/${way.id} [${part.join('–')}] ${longM.toFixed(0)} m，隔 ${Math.min(...offs.map(Math.abs)).toFixed(1)}–${Math.max(...offs.map(Math.abs)).toFixed(1)} m，并排 ${(share * 100).toFixed(0)}%，${service ?? '正线'}${bridge ? ' 桥' : ''}${layer ? ` ${layer} 层` : ''} ${name ?? ''}${users.length > 0 ? ` 走它的：${users.join('、')}` : ''}`)
    }
  }
}

const byWay = new Map<number, Set<number>>()
for (const { way, part } of chosen) byWay.set(way, new Set([...byWay.get(way) ?? [], ...part]))
const elements = [...byWay].sort(([a], [b]) => a - b).map(([id, wanted]): SourceElement => {
  const { tags, refs } = must(ways.get(id), `没有 way/${id}`)
  return {
    type: 'way', id, tags: Object.fromEntries(['name', 'railway', 'service', 'bridge', 'tunnel', 'layer', 'oneway'].flatMap((key) => (tags[key] === undefined ? [] : [[key, tags[key]]]))),
    line: packLine(refs.map((ref) => encodeGeo(geoOf(ref)))), marks: refs.flatMap((ref, i): [number, number][] => (i === 0 || i === refs.length - 1 || wanted.has(i) ? [[i, ref]] : [])),
  }
})
const { file: _file, relations: _relations, joins: _joins, stops: _stops, strays: _strays, straights: _straights, ...snapshot } = pack.extract
const out: Omit<YardFile, 'elements' | 'pieces'> = {
  schema: 'itrain.city-station-tracks/1', name: 'station-tracks', attribution: ATTRIBUTION, license: LICENSE, snapshot,
  note: `地面和高架站里，本线、对向以外的股道，由 tools/city-yard-extract.ts 写。停车点前后 ${REACH_M} m 里、离停靠股道 ${FAR_M} m 以内、并排的占 ${LEAST_SHARE * 100}% 以上才收，中间的道岔顺着直的接，两头到接上本线的道岔或离停车点约 ${KEEP_M} m 为止。只收地图里有的；算不算本站的股道是推定`,
}
const rowsOf = (rows: readonly unknown[]): string => `[\n${rows.map((own) => JSON.stringify(own)).join(',\n')}\n ]`
const text = `${JSON.stringify(out, null, 1).replace(/\n\}$/, '')},\n "pieces": ${rowsOf(chosen)},\n "elements": ${rowsOf(elements)}\n}\n`, url = cityUrl(city, `${YARD_NAME}.json`)
for (const line of report) console.log(line)
if (skipped.size > 0) console.log(`结构未知，没有找：${[...skipped].join('、')}`)
if (mode === '--check') { if (readFileSync(url, 'utf8') !== text) throw new Error('事实子集与提取包不同') } else if (mode !== '--list') writeFileSync(url, text)
console.log(`${city}：${new Set(chosen.map(({ station }) => station)).size} 座站，${chosen.length} 段，${Buffer.byteLength(text)} 字节`)
