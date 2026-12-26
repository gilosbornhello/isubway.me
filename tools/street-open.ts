// 线网里没写在地下还是地上的轨道（多半是资料只写到站，洞口在两站中间），照公开地图同一处的地铁轨道认。
// 只给街道用：定取数的范围、哪些楼要让开轨道。线网包本身不改，那里仍是未知。
import { packLine, unpackLine } from '../src/line/shanghai-geo.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import type { Step } from './street-encode.ts'
import type { OsmPack, Tags } from './street-pbf.ts'
import { awayFrom, boxOf, createGrid } from './street-shape.ts'

/** 键是线网里轨道的序号，值是露天的各段，写法同线网的 points。没列到的段落在地下 */
export interface OpenTracks { readonly schema: 'itrain.street-open/1'; readonly note: string; readonly tracks: Readonly<Record<string, readonly (readonly number[])[]>> }
export const OPEN_FILE = 'open-tracks.json'
const NOTE = '线网里没写地下还是地上的轨道，照 OpenStreetMap 同一处的地铁轨道认出来的露天部分，只给街道用。推定'
/** 每隔这么远问一次；地图上的轨道离得不超过 NEAR_CM 才认；短于 LEAST_CM 的一截当成量错，跟着前面走 */
const EVERY_CM = 2000, NEAR_CM = 3000, LEAST_CM = 6000
const RAILS = /^(subway|light_rail|rail)$/

const isUnder = (tags: Tags): boolean => tags['tunnel'] !== undefined && tags['tunnel'] !== 'no' || tags['covered'] === 'yes' && Number(tags['layer'] ?? 0) < 0

type Cm = readonly [x: number, y: number]
export function openTracksOf(network: { readonly tracks: readonly Pick<ShanghaiNetwork['tracks'][number], 'points' | 'structure'>[] }, pack: OsmPack, toCm: (geo: { lat: number; lon: number }) => Cm): OpenTracks {
  const near = createGrid<{ a: Step; b: Step; under: boolean; isSubway: boolean }>(20_000), tracks: Record<string, number[][]> = {}
  for (const { tags, refs } of pack.ways) if (RAILS.test(tags['railway'] ?? '')) refs.forEach((ref, i) => {
    const p = i === 0 ? null : pack.at(refs[i - 1] ?? 0), q = pack.at(ref)
    if (!p || !q) return
    const a: Step = [...toCm(p)], b: Step = [...toCm(q)]
    near.add({ a, b, under: isUnder(tags), isSubway: tags['railway'] === 'subway' }, boxOf([a, b]))
  })
  /** 地铁优先，没有才看别的 */
  const underAt = (x: number, y: number): boolean | null => {
    const found = near.near({ x0: x, z0: y, x1: x, z1: y }, NEAR_CM).map((own) => ({ own, away: awayFrom(x, y, own.a, own.b) + (own.isSubway ? 0 : NEAR_CM) })).filter(({ own, away }) => away <= NEAR_CM * (own.isSubway ? 1 : 2)).sort((p, q) => p.away - q.away)[0]
    return found ? found.own.under : null
  }
  network.tracks.forEach(({ points, structure }, n) => {
    if (structure !== 'unknown') return
    const line = thickened(unpackLine(points)), told = line.slice(1).map((b, i) => { const a = line[i] ?? b; return underAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) })
    const first = told.find((own) => own !== null) ?? true
    let last = first
    const under = settled(told.map((own) => (last = own ?? last)), line), pieces: number[][] = []
    let run: Cm[] = []
    const flush = () => { if (run.length > 1) pieces.push(packLine(run.map(([x, y]) => [Math.round(x), Math.round(y)]))); run = [] }
    under.forEach((own, i) => { const a = line[i], b = line[i + 1]; if (own || !a || !b) return flush(); if (run.length === 0) run.push(a); run.push(b) })
    flush()
    if (pieces.length > 0) tracks[n] = pieces
  })
  return { schema: 'itrain.street-open/1', note: NOTE, tracks }
}
function thickened(line: readonly Cm[]): Cm[] {
  return line.flatMap((b, i): Cm[] => {
    const a = line[i - 1]
    if (!a) return [b]
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / EVERY_CM))
    return Array.from({ length: count }, (_, k): Cm => [a[0] + (b[0] - a[0]) * (k + 1) / count, a[1] + (b[1] - a[1]) * (k + 1) / count])
  })
}
/** 太短的一截并到前一截 */
function settled(under: readonly boolean[], line: readonly Cm[]): boolean[] {
  const out = [...under]
  for (let from = 0; from < out.length;) {
    let to = from, length = 0
    while (to < out.length && out[to] === out[from]) { const a = line[to], b = line[to + 1]; if (a && b) length += Math.hypot(b[0] - a[0], b[1] - a[1]); to++ }
    if (from > 0 && to < out.length && length < LEAST_CM) out.fill(out[from - 1] ?? true, from, to)
    from = to
  }
  return out
}

export interface LaidLine { readonly points: { x: number; z: number }[]; readonly isOpen: boolean }
/** 线网的轨道，没写的照 opened 分开 */
export function laidLines({ tracks }: { readonly tracks: readonly Pick<ShanghaiNetwork['tracks'][number], 'points' | 'structure'>[] }, opened: OpenTracks | null): LaidLine[] {
  const flat = (points: readonly number[]) => unpackLine(points).map(([x, y]) => ({ x: x / 100, z: -y / 100 }))
  return tracks.flatMap(({ points, structure }, n): LaidLine[] => (opened && structure === 'unknown'
    ? [{ points: flat(points), isOpen: false }, ...(opened.tracks[n] ?? []).map((own) => ({ points: flat(own), isOpen: true }))]
    : [{ points: flat(points), isOpen: structure !== 'underground' }]))
}
