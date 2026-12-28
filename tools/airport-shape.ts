// 市域机场线的形状：停车点往前挪多少、站台放平多长、桥下的路和水、圆顺以后的线。算法全用全网那几个工具的，这里只把这条线单独交给它们算。
import { fileURLToPath } from 'node:url'
import type { AddedLine } from '../src/line/added-lines.ts'
import { packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import type { MetroRoute, ShanghaiNetwork, Track } from '../src/line/shanghai-schema.ts'
import { slimMarks } from '../src/line/stop-marks.ts'
import type { RealRoad, StreetTile } from '../src/line/street-tiles.ts'
import { AIRPORT_LINE, AIRPORT_TAILS, type AirportNetwork } from './airport-lines.ts'
import { keepStops, lowOf, riseOf, toppedOf } from './city-rise.ts'
import { buildPack } from './round-tracks.ts'
import type { SourceFile } from './shanghai-source.ts'
import { buildMarks, type MarkRow } from './stop-marks.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'

export interface Ground { readonly roads: readonly RealRoad[]; readonly ponds: Parameters<typeof riseOf>[3]; readonly tiles: readonly StreetTile[] }
/** 上海已有的街道资料，只读 */
export function readGround(): Ground {
  const problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../data/shanghai/streets', import.meta.url))), problems)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return { tiles, roads: [...new Map(tiles.flatMap(({ roads }) => roads.map((road) => [road.id, road] as const))).values()], ponds: tiles.flatMap(({ areas }) => areas.flatMap(({ kind, ring }) => (kind === 'water' ? [ring] : []))) }
}

export interface AirportShape { readonly marks: ReturnType<typeof slimMarks>; readonly rows: readonly MarkRow[]; readonly round: NonNullable<AddedLine['round']>; readonly rise: NonNullable<AddedLine['rise']> }

export function shapeAirport(own: AirportNetwork, base: ShanghaiNetwork, source: Pick<SourceFile, 'elements'>, lengthM: number, platformM: number, { roads, ponds }: Ground): AirportShape {
  const lines = [{ id: AIRPORT_LINE, name: { zh: '', en: '' }, mode: 'suburban' as const, colour: { value: '', level: 'inferred' as const, source: '' }, stations: own.stations.map(({ id }) => id), routes: own.routes.map(({ id }) => id) }]
  const network: ShanghaiNetwork = { ...base, lines, separateLines: [], stations: own.stations, routes: own.routes, tracks: own.tracks, nameGroups: [] }
  // 站台外形和尾轨才要，走过的轨道不要
  const tails = new Set(Object.values(AIRPORT_TAILS).flat()), shapes = { elements: source.elements.filter(({ type, id, tags }) => type === 'way' && (tails.has(id) || tags['railway'] !== 'rail')) }
  const { pack, rows } = buildMarks({ network, shapes, tailWays: AIRPORT_TAILS, trainM: () => lengthM })
  // 虹桥的尾轨在地面，地图上没写隧道
  const marked = { ...pack, tails: Object.fromEntries(Object.entries(pack.tails).map(([id, tail]) => [id, { ...tail, points: [...tail.points], structure: network.tracks[network.routes.find((route) => route.id === id)?.tracks.at(-1) ?? -1]?.structure ?? 'unknown' }])) }
  // 停车点照站台外形的正中算过了，车停在站台正中，前后各多出一半。停车点不动
  const aheadM = Math.round((platformM - lengthM) / 2), platforms = { [AIRPORT_LINE]: [platformM - aheadM, aheadM] as const }
  const { roads: under, waters } = riseOf(network, { classes: {}, fleets: { own: { type: { value: 'D' }, lengthM: { value: lengthM } } }, routes: Object.fromEntries(own.routes.map(({ id }) => [id, 'own'])) }, roads, ponds)
  const plain = { schema: 'itrain.city-track-rise/1' as const, network: base.hash, platforms, roads: under, waters }, topped = keepStops(network, plain, toppedOf(network, roads, lowOf(network, plain)))
  const { tracks, tails: ends } = buildPack({ ...network, tracks: spreadApart(own.tracks, own.routes) }, platforms, marked)
  return { marks: slimMarks(marked), rows, round: { tracks, tails: ends }, rise: { platforms, roads: under, waters, topped } }
}
/** 两股道中线至少隔这么远：4.0 m 是推定，借南汇支线的批复值（同为 160 km/h，见资料 line.trackSpacingM），留 1 cm 给取整。中春路北边高架上地图只画了 2.9 到 3.9 m，两车会碰上，对着推开 */
export const LEAST_GAP_M = 4.01
const SPREAD = { stepM: 20, spanM: 120 } as const
function spreadApart(tracks: readonly Track[], [out, back]: readonly Pick<MetroRoute, 'tracks'>[]): Track[] {
  const flat = tracks.map(({ points }) => unpackLine(points).map(([x, y]) => [x / 100, y / 100] as const)), near = (own: readonly (readonly [number, number])[], [x, y]: readonly [number, number]): readonly [number, number] => own.slice(1).reduce<readonly [number, number]>((best, b, i) => {
    const a = own[i] ?? b, dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))), ex = x - a[0] - dx * t, ey = y - a[1] - dy * t
    return Math.hypot(ex, ey) < Math.hypot(...best) ? [ex, ey] : best
  }, [Infinity, Infinity])
  return tracks.map((track, index) => {
    const own = flat[index] ?? [], facing = (out?.tracks.includes(index) ? back : out)?.tracks.flatMap((i) => flat[i] ?? []) ?? []
    // 洞里的股道地图上隔得够远；先粗看一遍，用不着推开的一个字不动
    const fine = own.flatMap((b, i) => { const a = own[i - 1]; if (!a) return [b]; const count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / SPREAD.stepM)); return Array.from({ length: count }, (_, k) => [a[0] + (b[0] - a[0]) * (k + 1) / count, a[1] + (b[1] - a[1]) * (k + 1) / count] as const) })
    const away = fine.map((p) => near(facing, p)), lack = away.map((own_) => Math.max(0, LEAST_GAP_M - Math.hypot(...own_)) / 2)
    if (lack.every((m) => m === 0)) return track
    // 先取附近最缺的，再前后抹平，推开的地方才不起折
    const wide = Math.round(SPREAD.spanM / SPREAD.stepM), around = (list: readonly number[], i: number): readonly number[] => list.slice(Math.max(0, i - wide), i + wide + 1), most = lack.map((_, i) => Math.max(...around(lack, i))), push = most.map((_, i) => { const part = around(most, i); return part.reduce((a, b) => a + b, 0) / part.length })
    if ((push[0] ?? 0) > 0 || (push.at(-1) ?? 0) > 0) throw new Error(`way/${track.way} 推开的地方到了接头`)
    return { ...track, points: packLine(fine.map(([x, y], i): Pair => { const [ex, ey] = away[i] ?? [0, 0], m = (push[i] ?? 0) / (Math.hypot(ex, ey) || 1); return [Math.round((x + ex * m) * 100), Math.round((y + ey * m) * 100)] })) }
  })
}
/** 查坡度、弯道的用例要原线的长度 */
export const lengthOf = (points: readonly number[]): number => unpackLine(points).reduce((m, p, i, all) => { const q = all[i - 1]; return q ? m + Math.hypot(p[0] - q[0], p[1] - q[1]) / 100 : 0 }, 0)
