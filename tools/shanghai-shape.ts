// 折线的拼接与抽稀。
import type { Pair } from '../src/line/shanghai-geo.ts'

function offset(p: Readonly<Pair>, a: Readonly<Pair>, b: Readonly<Pair>): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], square = dx * dx + dy * dy
  // 投影夹在线段内，折返和闭合环才量得对
  const t = square > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / square)) : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}

/** Douglas–Peucker。只删点不挪点，被删的点离结果不超过 tolerance，单位与坐标相同 */
export function simplify(points: readonly Pair[], tolerance: number): Pair[] {
  const keep = new Set([0, points.length - 1]), stack: [number, number][] = [[0, points.length - 1]]
  for (let range = stack.pop(); range; range = stack.pop()) {
    const [from, to] = range, a = points[from], b = points[to]
    if (!a || !b) continue
    let worst = tolerance, at = -1
    for (let i = from + 1; i < to; i++) {
      const p = points[i], d = p ? offset(p, a, b) : 0
      if (d > worst) { worst = d; at = i }
    }
    if (at < 0) continue
    keep.add(at)
    stack.push([from, at], [at, to])
  }
  return points.filter((_, i) => keep.has(i))
}

export interface Piece { way: number; first: number; last: number; points: Pair[] }
export interface Chain { ways: number[]; points: Pair[] }

/** 把首尾共用节点、方向一致的几段接成一条；遇到分岔就断开，不猜走哪边 */
export function joinPieces(pieces: readonly Piece[]): Chain[] {
  const starts = new Map<number, Piece[]>(), ends = new Map<number, number>()
  for (const piece of pieces) {
    starts.set(piece.first, [...(starts.get(piece.first) ?? []), piece])
    ends.set(piece.last, (ends.get(piece.last) ?? 0) + 1)
  }
  const next = (piece: Piece) => {
    const after = starts.get(piece.last) ?? []
    return after.length === 1 && ends.get(piece.last) === 1 ? after[0] : undefined
  }
  const followed = new Set(pieces.map(next))
  const used = new Set<Piece>(), chains: Chain[] = []
  // 先从没有上家的开始，剩下的都是闭合环
  for (const head of [...pieces.filter((p) => !followed.has(p)), ...pieces]) {
    if (used.has(head)) continue
    const chain: Chain = { ways: [], points: [] }
    for (let piece: Piece | undefined = head; piece && !used.has(piece); piece = next(piece)) {
      used.add(piece)
      chain.ways.push(piece.way)
      chain.points.push(...piece.points.slice(chain.points.length === 0 ? 0 : 1))
    }
    chains.push(chain)
  }
  return chains
}
