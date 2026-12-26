import { unpackLine } from '../line/shanghai-geo.ts'
import type { ShanghaiNetwork, Structure } from '../line/shanghai-schema.ts'
import type { TrackRise } from '../line/track-rise.ts'
import type { Range } from './frame.ts'
import { OVER_M, settle, type Link } from './track-settle.ts'

// 轨道画在多高。资料只说地下、高架还是地面，没有埋深和桥高，这里的数全是示意，界面上要写明。
// 做法：每段轨道按结构给一个高度，再在整张轨道网上反复取平均。共用轨道和岔口的点是同一个，所以各条交路自然接得上。
// 给了 rise 的城不取平均，按坡度上限铺坡，见 track-settle.ts。

/** 轨面相对路面，m，推定。地下取浅埋车站的常见值，剖开后才看得见车 */
export const HEIGHT_M: Readonly<Record<Structure, number>> = { underground: -11, elevated: 11, surface: 0.8, unknown: 0.8 }
const NODE_EVERY_M = 50
/** 每一轮把起伏往两边摊开约 35 m；这么多轮之后，地下到高架约 1 km 走完，坡度大约 3% */
const ROUNDS = 100

export interface TrackHeights {
  /** 沿这条交路，里程对轨面高度 */
  /** service 是开法：走法不同的大站车、直达车有自己的里程 */
  along(route: string, service?: string): (m: number) => number
  /** 这段轨道在交路上从哪里开始 */
  startOf(route: string, track: number): number
  /** 沿这条交路，露天轨道跨过水面的几段 */
  waters(route: string, service?: string): readonly Range[]
}
type Network = Pick<ShanghaiNetwork, 'tracks' | 'routes'>
/** 按坡度铺的取密一点；坡顶坡脚前后各取这么远抹圆；两股道的点隔这么近算并排 */
const RISE = { everyM: 25, roundM: 20, pairM: 30 } as const

export function createTrackHeights({ tracks, routes }: Network, rise?: TrackRise): TrackHeights {
  const nodeOf = new Map<string, number>(), start: number[] = [], neighbours: number[][] = [], kinds: Structure[][] = [], everyM = rise ? RISE.everyM : NODE_EVERY_M, held = new Map(rise?.held)
  const addNode = (structure: Structure): number => {
    neighbours.push([])
    kinds.push([structure])
    return start.push(HEIGHT_M[structure]) - 1
  }
  /** 两段轨道首尾共用同一个点 */
  const endNode = ([x, y]: readonly [number, number], structure: Structure): number => {
    const key = `${x},${y}`, known = nodeOf.get(key)
    if (known !== undefined) { kinds[known]?.push(structure); return known }
    const node = addNode(structure)
    nodeOf.set(key, node)
    return node
  }
  /** 每个点在哪里，m。只有认两股并排的道时才用 */
  const spots: (readonly [x: number, z: number])[] = []
  const spotsOf = (line: readonly (readonly [number, number])[], nodes: readonly number[]): void => {
    const run = [0]
    line.forEach((p, i) => { const q = line[i - 1]; if (q) run.push((run.at(-1) ?? 0) + Math.hypot(p[0] - q[0], p[1] - q[1])) })
    let k = 1
    nodes.forEach((node, i) => {
      const at = (run.at(-1) ?? 0) * i / (nodes.length - 1)
      while (k < line.length - 1 && (run[k] ?? 0) < at) k++
      const a = line[k - 1] ?? [0, 0], b = line[k] ?? a, from = run[k - 1] ?? 0, t = (at - from) / Math.max(1e-9, (run[k] ?? 0) - from)
      spots[node] = [(a[0] + (b[0] - a[0]) * t) / 100, (a[1] + (b[1] - a[1]) * t) / 100]
    })
  }
  const lines = tracks.map(({ points, structure: own }, track) => {
    const structure = held.has(track) ? 'surface' : own
    const line = unpackLine(points), first = line[0], last = line.at(-1)
    if (!first || !last) throw new Error('轨道没有坐标')
    const lengthM = line.reduce((sum, p, i) => { const q = line[i - 1]; return q ? sum + Math.hypot(p[0] - q[0], p[1] - q[1]) / 100 : 0 }, 0)
    const count = Math.max(1, Math.round(lengthM / everyM))
    const nodes = [endNode(first, structure), ...Array.from({ length: count - 1 }, () => addNode(structure)), endNode(last, structure)]
    if (rise) spotsOf(line, nodes)
    nodes.forEach((node, i) => {
      const before = nodes[i - 1]
      if (before === undefined) return
      neighbours[node]?.push(before)
      neighbours[before]?.push(node)
    })
    return { lengthM, nodes }
  })
  const layOut = (tracksOf: readonly number[]) => {
    let fromM = 0
    return tracksOf.map((track) => {
      const line = lines[track]
      if (!line) throw new Error(`没有轨道 ${track}`)
      const span = { track, fromM, ...line }
      fromM += line.lengthM
      return span
    })
  }
  const spansOf = new Map(routes.map((route) => [route.id, layOut(route.tracks)])), throughOf = new Map(routes.flatMap(({ id, through }) => (through ? [[id, { services: through.services as readonly string[], spans: layOut(through.tracks) }] as const] : [])))
  const heights = rise ? settled(rise) : averaged()
  const spansBy = (route: string, service?: string) => { const through = throughOf.get(route); return through && service !== undefined && through.services.includes(service) ? through.spans : spans(route) }
  const spans = (route: string) => spansOf.get(route) ?? (() => { throw new Error(`没有交路 ${route}`) })()
  function averaged(): ArrayLike<number> {
    let heights = Float64Array.from(start)
    for (let round = 0; round < ROUNDS; round++) {
      heights = heights.map((own, i) => {
        const around = neighbours[i] ?? []
        return around.length === 0 ? own : own / 2 + around.reduce((sum, j) => sum + (heights[j] ?? 0), 0) / around.length / 2
      })
    }
    return heights
  }
  /** 同一条线并排的两股露天道，资料常常一股写了桥、一股没写。并成一个点，两股才一样高。返回每个点归到哪一个 */
  function paired(): number[] {
    const root = start.map((_, i) => i), rootOf = (i: number): number => { let k = i; while (root[k] !== k) k = root[k] ?? k; return k }
    const nodesOf = (id: string) => [...new Set((spansOf.get(id) ?? []).flatMap(({ nodes }) => nodes))].filter((i) => !kinds[i]?.includes('underground')), cell = (v: number) => Math.floor(v / RISE.pairM)
    for (const { id, opposite } of routes) {
      if (id > opposite) continue
      const grid = new Map<string, number[]>()
      for (const i of nodesOf(opposite)) { const [x, z] = spots[i] ?? [0, 0], key = `${cell(x)},${cell(z)}`, list = grid.get(key); if (list) list.push(i); else grid.set(key, [i]) }
      for (const i of nodesOf(id)) {
        const [x, z] = spots[i] ?? [0, 0]
        let best = -1, bestM: number = RISE.pairM
        for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) for (const k of grid.get(`${cell(x) + dx},${cell(z) + dz}`) ?? []) { const [u, w] = spots[k] ?? [0, 0], awayM = Math.hypot(u - x, w - z); if (awayM < bestM) { best = k; bestM = awayM } }
        if (best >= 0) root[rootOf(i)] = rootOf(best)
      }
    }
    return root.map((_, i) => rootOf(i))
  }
  function settled({ platforms, roads }: TrackRise): ArrayLike<number> {
    const flats = lines.map((): (readonly [fromM: number, toM: number])[] => []), over = start.map(() => -Infinity), root = paired(), isStop = start.map(() => false)
    for (const { id, line, stops } of routes) {
      const own = spansOf.get(id) ?? [], [behindM, aheadM] = platforms[line] ?? [0, 0]
      for (const { m } of stops) {
        const isOpen = tracks[own.filter(({ fromM }) => fromM <= m).at(-1)?.track ?? -1]?.structure !== 'underground'
        for (const { track, fromM, lengthM, nodes } of own) {
          if (m - behindM >= fromM + lengthM || m + aheadM <= fromM) continue
          flats[track]?.push([m - behindM - fromM, m + aheadM - fromM])
          if (isOpen) nodes.forEach((node, i) => { const at = fromM + lengthM * i / (nodes.length - 1); if (at >= m - behindM && at <= m + aheadM && !kinds[node]?.includes('underground')) isStop[node] = true })
        }
      }
    }
    for (const [track, atM, road] of roads) {
      const own = lines[track]
      if (!own) continue
      const at = atM / own.lengthM * (own.nodes.length - 1)
      for (const i of [Math.floor(at), Math.ceil(at)]) { const node = own.nodes[i]; if (node !== undefined) over[node] = Math.max(over[node] ?? 0, OVER_M[road]) }
    }
    held.forEach((heightM, track) => { for (const node of lines[track]?.nodes ?? []) over[node] = heightM })
    const links = lines.flatMap(({ lengthM, nodes }, track) => nodes.slice(1).map((b, i): Link => {
      // 一小段分五份，落在站台里的不许有坡
      const partM = lengthM / (nodes.length - 1) / 5, open = [0, 1, 2, 3, 4].filter((k) => { const m = (i * 5 + k + 0.5) * partM; return !flats[track]?.some(([fromM, toM]) => m > fromM && m < toM) })
      return { a: root[nodes[i] ?? b] ?? b, b: root[b] ?? b, longM: open.length * partM }
    }))
    const both = kinds.map((): { structures: Structure[]; overM: number; isStop: boolean } => ({ structures: [], overM: -Infinity, isStop: false }))
    root.forEach((to, i) => { const own = both[to]; if (own) { own.structures.push(...kinds[i] ?? []); own.overM = Math.max(own.overM, over[i] ?? -Infinity); own.isStop ||= isStop[i] ?? false } })
    const settledAt = settle(both, links.filter(({ a, b }) => a !== b), HEIGHT_M)
    return root.map((to) => settledAt[to] ?? 0)
  }

  return {
    startOf(route, track) {
      const span = spans(route).find((s) => s.track === track)
      if (!span) throw new Error(`${route} 不经过轨道 ${track}`)
      return span.fromM
    },
    waters: (route, service) => spansBy(route, service).flatMap(({ track, fromM }) => (rise?.waters ?? []).flatMap(([own, from, to]) => (own === track ? [{ fromM: fromM + from, toM: fromM + to }] : []))),
    along(route, service) {
      const own = spansBy(route, service), lengthM = own.reduce((sum, s) => sum + s.lengthM, 0)
      const isLoop = rise !== undefined && (routes.find(({ id }) => id === route)?.loop ?? null) !== null
      const at = (anyM: number): number => {
        const m = isLoop ? anyM - Math.floor(anyM / lengthM) * lengthM : Math.max(0, Math.min(lengthM, anyM))
        let low = 0, high = own.length - 1
        while (low < high) {
          const middle = (low + high + 1) >> 1
          if ((own[middle]?.fromM ?? Infinity) <= m) low = middle
          else high = middle - 1
        }
        const span = own[low]
        if (!span) return 0
        const part = Math.max(0, Math.min(1, (m - span.fromM) / span.lengthM)) * (span.nodes.length - 1), i = Math.min(span.nodes.length - 2, Math.floor(part))
        const a = heights[span.nodes[i] ?? 0] ?? 0, b = heights[span.nodes[i + 1] ?? 0] ?? 0
        return a + (b - a) * (part - i)
      }
      return rise ? (m) => (at(m - RISE.roundM) + 2 * at(m) + at(m + RISE.roundM)) / 4 : at
    },
  }
}
