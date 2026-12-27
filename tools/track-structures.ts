// 轨道在哪里进洞、上桥、落到地面，另有依据的写在 data/<城市>/source/supplements/track-structures.json。
// 线网拼好以后照它把轨道切开。只切，不挪：点还在原来的线上，站序和里程一处不变。生成纽约那一份的是 tools/city-structures.ts。
import { existsSync, readFileSync } from 'node:fs'
import { packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import type { Sources } from '../src/line/schema.ts'
import type { MetroRoute, Structure, Track } from '../src/line/shanghai-schema.ts'
import { cityUrl } from './city-network.ts'

/** cutting 是路堑：轨道露天，在街面以下，横路从上面过 */
export type Kind = Exclude<Structure, 'unknown'> | 'cutting'
/** 到这段轨道多少米为止是什么；offM 是地图上那股道离我们的线最远多少米。null 是没套上，照原来的写法 */
export type Span = readonly [toM: number, kind: Kind | null, offM: number | null, /** 另有资料改过的，是哪座站 */ station?: string]
export interface WayStructure { readonly way: number; readonly lengthM: number; readonly spans: readonly Span[]; /** 整段一种，不用切。小交路只走这段的一截，长度不一样也照用 */ readonly isWhole?: true; readonly note?: string; /** 依据和整份的 source 不同时写 */ readonly source?: string }
export interface StructureFile {
  readonly schema: 'itrain.track-structures/1'
  readonly note: string
  readonly sources: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly source: string
  readonly ways: readonly WayStructure[]
  /** 另有资料改过的几截，照站名找依据 */
  readonly checked?: Readonly<Record<string, { readonly source: string; readonly note: string }>>
}
type Rails = { readonly sources: Sources; readonly tracks: Track[]; readonly routes: MetroRoute[] }

const apartM = ([a, b]: Readonly<Pair>, [c, d]: Readonly<Pair>): number => Math.hypot(c - a, d - b) / 100
export const lengthOf = (line: readonly Pair[]): number => line.reduce((sum, p, i) => { const q = line[i - 1]; return q ? sum + apartM(q, p) : 0 }, 0)
/** 里程从靠西的一头量起，一样靠西就从靠南的一头。同一段轨道两个方向各存一份、点的次序相反，这样写一份就够 */
export function isFromWest(line: readonly Pair[]): boolean {
  const a = line[0], b = line.at(-1)
  return !a || !b || a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1])
}
/** 离折点不到这么近就在折点上切，不另加点 */
const NEAR_M = 1

/** 坐标只存到整厘米。切点在前后 2 m 里挪到离原线最近的整厘米点上，线长才一分不变 */
const NUDGE_M = 2
function cutPoint(q: Pair, p: Pair, at: number, longM: number): Pair {
  let best: Pair = q, bestOff = Infinity
  for (let k = 0; k <= NUDGE_M * 20; k++) for (const m of [at + k / 20, at - k / 20]) {
    if (m <= NEAR_M || m >= longM - NEAR_M) continue
    const x = q[0] + (p[0] - q[0]) * m / longM, y = q[1] + (p[1] - q[1]) * m / longM, off = Math.hypot(x - Math.round(x), y - Math.round(y)) + k * 1e-6
    if (off < bestOff) { best = [Math.round(x), Math.round(y)]; bestOff = off }
  }
  return best
}

/** 一条折线在 atM 这几处切开 */
function cutLine(line: readonly Pair[], atM: readonly number[]): Pair[][] {
  const out: Pair[][] = [], left = [...atM]
  let run: Pair[] = [], m = 0
  line.forEach((p, i) => {
    const q = line[i - 1], longM = q ? apartM(q, p) : 0
    if (q) while (left[0] !== undefined && left[0] < m + longM - NEAR_M) {
      const at = (left.shift() ?? 0) - m, cut: Pair = at <= NEAR_M ? q : cutPoint(q, p, at, longM)
      if (cut !== q) run.push(cut)
      if (run.length > 1) { out.push(run); run = [cut] }
    }
    m += longM
    run.push(p)
    if (left[0] !== undefined && left[0] <= m + NEAR_M && i < line.length - 1) { left.shift(); if (run.length > 1) { out.push(run); run = [p] } }
  })
  if (run.length > 1) out.push(run)
  return out
}

/** 照资料切开。头一截留在原来的下标上，其余接在末尾，别的轨道下标不变 */
export function withStructures<T extends Rails>(network: T, file: StructureFile | null): T {
  if (!file) return network
  const tracks = [...network.tracks], pieces = new Map<number, number[]>(), used = new Set<number>(), by = new Map(file.ways.map((own) => [own.way, own]))
  network.tracks.forEach((track, index) => {
    const own = by.get(track.way)
    if (!own) return
    used.add(own.way)
    const line = unpackLine(track.points), lengthM = lengthOf(line), isWest = isFromWest(line)
    if (!(own.isWhole && own.spans.length === 1) && Math.abs(lengthM - own.lengthM) > 0.1) throw new Error(`轨道 ${own.way} 长 ${lengthM.toFixed(1)} m，结构资料写的是 ${own.lengthM} m，要重做那一份`)
    const spans = isWest ? own.spans.map(([toM, ...rest]) => [toM, ...rest] as const) : own.spans.map(([, ...rest], i) => [lengthM - (own.spans[i - 1]?.[0] ?? 0), ...rest] as const).reverse()
    const parts = cutLine(line, spans.slice(0, -1).map(([toM]) => toM))
    if (parts.length !== spans.length) throw new Error(`轨道 ${own.way} 要切成 ${spans.length} 段，切出 ${parts.length} 段`)
    pieces.set(index, parts.map((points, i): number => {
      const [, kind, offM, station] = spans[i] ?? [0, null, null], by = station === undefined ? undefined : file.checked?.[station], at = i === 0 ? index : tracks.length
      tracks[at] = { ...track, points: packLine(points), ...(kind !== null && {
        structure: kind === 'cutting' ? 'surface' : kind, level: 'inferred', source: by?.source ?? own.source ?? file.source,
        ...(kind === 'cutting' && { isCutting: true }), note: by?.note ?? own.note ?? `按位置取自公开地图的轨道${offM === null ? '' : `，横向最多差 ${offM} m`}${offM !== null && offM > 5 ? '。两份线形在这里偏得多，认的是同一车次同方向的那股' : ''}`,
      }) }
      return at
    }))
  })
  const missing = file.ways.find(({ way }) => !used.has(way))
  if (missing) throw new Error(`结构资料里的轨道 ${missing.way} 不在线网里`)
  // 每一段都顺着点的方向走，切开的几截次序照旧
  const laid = (own: readonly number[]): number[] => own.flatMap((index) => pieces.get(index) ?? [index])
  return { ...network, sources: { ...network.sources, ...file.sources } as Sources, tracks, routes: // 来源表的格式由各城自己的检查核对
    network.routes.map((route) => ({ ...route, tracks: laid(route.tracks), ...(route.through && { through: { ...route.through, tracks: laid(route.through.tracks) } }) })) }
}

/** 站台建在路堑里、地图却标成隧道或地面的几截。从靠西一头量起，从多少米到多少米改成路堑 */
export interface CuttingFile { readonly sources: StructureFile['sources']; readonly stations: readonly { readonly station: string; readonly source: string; readonly note: string; readonly pieces: readonly (readonly [way: number, fromM: number, toM: number])[] }[] }
export function withCuttings(file: StructureFile, cuttings: CuttingFile): StructureFile {
  const ways = new Map(file.ways.map((own) => [own.way, own]))
  for (const { station, pieces } of cuttings.stations) for (const [way, fromM, toM] of pieces) {
    const own = ways.get(way)
    if (!own || fromM >= toM || toM > own.lengthM + 0.1) throw new Error(`${station} 的轨道 ${way} 没有 ${fromM} 到 ${toM} m 这一截，路堑资料要重做`)
    let before = 0
    const spans = own.spans.flatMap(([end, kind, offM, by]): Span[] => {
      const start = before, a = Math.max(start, fromM), b = Math.min(end, toM)
      before = end
      if (a >= b || kind === 'cutting') return [by === undefined ? [end, kind, offM] : [end, kind, offM, by]]
      return [...(a > start ? [[a, kind, offM] as const] : []), [b, 'cutting', offM, station] as const, ...(b < end ? [[end, kind, offM] as const] : [])]
    })
    ways.set(way, { ...own, spans })
  }
  return { ...file, sources: { ...file.sources, ...cuttings.sources }, ways: [...ways.values()], checked: Object.fromEntries(cuttings.stations.map(({ station, source, note }) => [station, { source, note }])) }
}

export function readStructures(city: string): StructureFile | null {
  const read = <T>(name: string): T | null => { const at = cityUrl(city, `source/supplements/${name}.json`); return existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')) as T : null } // 切的时候逐条核对编号和长度
  const file = read<StructureFile>('track-structures'), cuttings = read<CuttingFile>('track-cuttings')
  return file && cuttings ? withCuttings(file, cuttings) : file
}
