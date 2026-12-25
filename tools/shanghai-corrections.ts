// 停靠站的纠错：登记在 data/shanghai/corrections.json，构建时套用，原始事实子集不改。对不上就抛错。
import type { Pair } from '../src/line/shanghai-geo.ts'
import type { Amendment, MetroRoute } from '../src/line/shanghai-schema.ts'
import type { Name, Sources } from '../src/line/schema.ts'
import type { SourceElement, SourceFile } from './shanghai-source.ts'

export const CORRECTION_NAMES = ['jinji-local', 'jinji-area'] as const

interface RecordBase { id: string; line: string; relations: number[]; name: Name; source: string; evidence: string[]; note: string; undoWhen: string }
export interface AddStop extends RecordBase {
  kind: 'stop-added'
  between: [string, string]
  /** 站中心节点，以及把它列为 station 成员的站区关系 */
  centre: { file: string; node: number; areaFile: string; area: number }
  /** 站中心离轨道超过这么多就不采用 */
  maxOffsetM: number
}
export interface NotServed extends RecordBase { kind: 'stop-not-served'; nodes: number[] }
export interface CorrectionFile { schema: 'itrain.shanghai-corrections/1'; sources: Sources; records: (AddStop | NotServed)[] }
export interface Corrections extends CorrectionFile { evidence: Record<string, SourceFile> }

/** 垂足离区间端点不到这个距离，说明站中心其实在邻站 */
const NEIGHBOUR_M = 200

export const NO_CORRECTIONS: Pick<Corrections, 'sources' | 'records' | 'evidence'> = { sources: {}, records: [], evidence: {} }
export type Applied = typeof NO_CORRECTIONS

/** 证据文件在 sources 里的键：jinji-local → osm-jinji */
export const evidenceKey = (record: AddStop) => `osm-${record.centre.file.replace(/-local$/, '')}`

/** 证据快照各有自己的取得时间和查询，与线路快照分开列 */
export function evidenceSources({ records, evidence }: Applied): Sources {
  return Object.fromEntries(records.flatMap((record) => {
    if (record.kind !== 'stop-added') return []
    const snapshot = evidence[record.centre.file]?.snapshot
    if (!snapshot) throw new Error(`${record.id}：没有证据文件 ${record.centre.file}`)
    const source: Sources[string] = {
      title: `OpenStreetMap：${record.name.zh}站中心（Overpass 快照）`, url: `https://www.openstreetmap.org/node/${record.centre.node}`,
      caveat: `数据截至 ${snapshot.osmBase}；查询：${snapshot.query}`, accessed: snapshot.osmBase.slice(0, 10),
    }
    return [[evidenceKey(record), source]]
  }))
}

/** 只认运营中的地铁站节点：施工节点、同名道路都不行 */
export function centreOf(record: AddStop, evidence: Applied['evidence']): Pair {
  const { file, node, areaFile, area } = record.centre
  const find = (name: string, type: SourceElement['type'], id: number) => evidence[name]?.elements.find((e) => e.type === type && e.id === id)
  const station = find(file, 'node', node)
  if (!station?.at) throw new Error(`${record.id}：证据里没有节点 ${node}`)
  if (station.tags['railway'] !== 'station' || station.tags['station'] !== 'subway') throw new Error(`${record.id}：节点 ${node} 不是运营中的地铁站`)
  if (station.tags['name'] !== record.name.zh || station.tags['name:en'] !== record.name.en) throw new Error(`${record.id}：节点 ${node} 的名称与登记不同`)
  if (!find(areaFile, 'relation', area)?.stops?.some(([id, role]) => id === node && role === 'station')) throw new Error(`${record.id}：站区 ${area} 没有把 ${node} 列为车站`)
  return station.at
}

/** 站中心到两座邻站之间那段轨道的垂足；不增加折点，也不挪动轨道 */
export function footBetween(record: AddStop, line: { points: readonly Pair[]; along: readonly number[] }, fromM: number, toM: number, centreCm: Pair): { m: number; offsetM: number } {
  let best = { m: 0, offsetM: Infinity }
  line.points.forEach((b, i) => {
    const a = line.points[i - 1], aM = line.along[i - 1], bM = line.along[i]
    if (!a || aM === undefined || bM === undefined || aM < fromM || bM > toM || bM === aM) return
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((centreCm[0] - a[0]) * dx + (centreCm[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    const offsetM = Math.hypot(centreCm[0] - a[0] - t * dx, centreCm[1] - a[1] - t * dy) / 100
    if (offsetM < best.offsetM) best = { m: aM + (bM - aM) * t, offsetM }
  })
  if (best.m < fromM + NEIGHBOUR_M || best.m > toM - NEIGHBOUR_M) throw new Error(`${record.id}：站中心不在${record.between.join('与')}之间`)
  if (best.offsetM > record.maxOffsetM) throw new Error(`${record.id}：站中心离轨道 ${best.offsetM.toFixed(1)} m，超过 ${record.maxOffsetM} m`)
  return best
}

/** 从建好的交路算出改前改后的差异，供核对和界面说明 */
export function amendmentsOf(records: Applied['records'], routes: readonly MetroRoute[]): Amendment[] {
  return records.map(({ id, kind, line, relations, name, source, evidence, note, undoWhen }) => ({
    id, kind, line, name, level: 'public', source, evidence, note, undoWhen,
    routes: relations.map((relation) => {
      const route = routes.find((r) => r.relation === relation)
      if (!route) throw new Error(`${id}：关系 ${relation} 没有用上`)
      const m = kind === 'stop-added' ? route.stops.find((s) => s.node === null)?.m : route.passes.find((p) => p.name.zh === name.zh)?.m
      if (m === undefined) throw new Error(`${id}：没有用在 ${route.id} 上`)
      const before = route.stops.filter((s) => s.m < m).at(-1), after = route.stops.find((s) => s.m > m)
      if (!before || !after) throw new Error(`${id}：${name.zh}是 ${route.id} 的首末站`)
      const gap = (from: number, to: number) => Number((to - from).toFixed(2))
      const whole = [gap(before.m, after.m)], halves = [gap(before.m, m), gap(m, after.m)]
      const fromSource = route.stops.filter((s) => s.node !== null).length + route.passes.length
      return {
        route: route.id, m, neighbours: [before.station, after.station] as [string, string],
        stopsBefore: fromSource, stopsAfter: route.stops.length,
        spacingBeforeM: kind === 'stop-added' ? whole : halves, spacingAfterM: kind === 'stop-added' ? halves : whole,
      }
    }),
  }))
}
