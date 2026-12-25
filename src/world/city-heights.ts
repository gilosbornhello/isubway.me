import { unpackLine } from '../line/shanghai-geo.ts'
import type { ShanghaiNetwork, Structure } from '../line/shanghai-schema.ts'

// 轨道画在多高。资料只说地下、高架还是地面，没有埋深和桥高，这里的数全是示意，界面上要写明。
// 做法：每段轨道按结构给一个高度，再在整张轨道网上反复取平均。共用轨道和岔口的点是同一个，所以各条交路自然接得上。

/** 轨面相对路面，m，推定。地下取浅埋车站的常见值，剖开后才看得见车 */
export const HEIGHT_M: Readonly<Record<Structure, number>> = { underground: -11, elevated: 11, surface: 0.8, unknown: 0.8 }
const NODE_EVERY_M = 50
/** 每一轮把起伏往两边摊开约 35 m；这么多轮之后，地下到高架约 1 km 走完，坡度大约 3% */
const ROUNDS = 100

export interface TrackHeights {
  /** 沿这条交路，里程对轨面高度 */
  along(route: string): (m: number) => number
  /** 这段轨道在交路上从哪里开始 */
  startOf(route: string, track: number): number
}
type Network = Pick<ShanghaiNetwork, 'tracks' | 'routes'>

export function createTrackHeights({ tracks, routes }: Network): TrackHeights {
  const nodeOf = new Map<string, number>(), start: number[] = [], neighbours: number[][] = []
  const addNode = (structure: Structure): number => {
    neighbours.push([])
    return start.push(HEIGHT_M[structure]) - 1
  }
  /** 两段轨道首尾共用同一个点 */
  const endNode = ([x, y]: readonly [number, number], structure: Structure): number => {
    const key = `${x},${y}`, known = nodeOf.get(key)
    if (known !== undefined) return known
    const node = addNode(structure)
    nodeOf.set(key, node)
    return node
  }
  const lines = tracks.map(({ points, structure }) => {
    const line = unpackLine(points), first = line[0], last = line.at(-1)
    if (!first || !last) throw new Error('轨道没有坐标')
    const lengthM = line.reduce((sum, p, i) => { const q = line[i - 1]; return q ? sum + Math.hypot(p[0] - q[0], p[1] - q[1]) / 100 : 0 }, 0)
    const count = Math.max(1, Math.round(lengthM / NODE_EVERY_M))
    const nodes = [endNode(first, structure), ...Array.from({ length: count - 1 }, () => addNode(structure)), endNode(last, structure)]
    nodes.forEach((node, i) => {
      const before = nodes[i - 1]
      if (before === undefined) return
      neighbours[node]?.push(before)
      neighbours[before]?.push(node)
    })
    return { lengthM, nodes }
  })
  let heights = Float64Array.from(start)
  for (let round = 0; round < ROUNDS; round++) {
    heights = heights.map((own, i) => {
      const around = neighbours[i] ?? []
      return around.length === 0 ? own : own / 2 + around.reduce((sum, j) => sum + (heights[j] ?? 0), 0) / around.length / 2
    })
  }

  const spansOf = new Map(routes.map((route) => {
    let fromM = 0
    return [route.id, route.tracks.map((track) => {
      const line = lines[track]
      if (!line) throw new Error(`没有轨道 ${track}`)
      const span = { track, fromM, ...line }
      fromM += line.lengthM
      return span
    })] as const
  }))
  const spans = (route: string) => spansOf.get(route) ?? (() => { throw new Error(`没有交路 ${route}`) })()
  return {
    startOf(route, track) {
      const span = spans(route).find((s) => s.track === track)
      if (!span) throw new Error(`${route} 不经过轨道 ${track}`)
      return span.fromM
    },
    along(route) {
      const own = spans(route), lengthM = own.reduce((sum, s) => sum + s.lengthM, 0)
      return (anyM) => {
        const m = Math.max(0, Math.min(lengthM, anyM))
        let low = 0, high = own.length - 1
        while (low < high) {
          const middle = (low + high + 1) >> 1
          if ((own[middle]?.fromM ?? Infinity) <= m) low = middle
          else high = middle - 1
        }
        const span = own[low]
        if (!span) return 0
        const at = Math.max(0, Math.min(1, (m - span.fromM) / span.lengthM)) * (span.nodes.length - 1), i = Math.min(span.nodes.length - 2, Math.floor(at))
        const a = heights[span.nodes[i] ?? 0] ?? 0, b = heights[span.nodes[i + 1] ?? 0] ?? 0
        return a + (b - a) * (at - i)
      }
    },
  }
}
