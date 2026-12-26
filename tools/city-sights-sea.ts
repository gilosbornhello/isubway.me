// 从 OpenStreetMap 的海岸线拼出一块范围里的海面。海岸线的规矩：顺着点的次序走，海在右手边。
import type { OsmPack } from './street-pbf.ts'
import type { Step } from './street-encode.ts'
import { areaOf, awayFrom, boxOf, createGrid, doCross, isInRing, type Box, type Ring, type Shape } from './street-shape.ts'

type Way = { refs: readonly number[] }

/** 首尾相接串成长线；自己闭合的是岛或整圈海岸 */
export function chainsOf(ways: readonly Way[]): number[][] {
  const from = new Map<number | undefined, Way>(ways.map((way) => [way.refs[0], way])), into = new Set(ways.map((way) => way.refs.at(-1))), used = new Set<Way>(), out: number[][] = []
  for (const head of [...ways.filter((way) => !into.has(way.refs[0])), ...ways]) {
    const chain: number[] = []
    for (let way: Way | undefined = head; way && !used.has(way); way = from.get(way.refs.at(-1))) { used.add(way); chain.push(...way.refs.slice(chain.length > 0 ? 1 : 0)) }
    if (chain.length > 1) out.push(chain)
  }
  return out
}

/** 一段线落在范围里的那一截，两头正好在边上；碰不到返回 null */
function cutTo({ x0, z0, x1, z1 }: Box, [ax, az]: Step, [bx, bz]: Step): [Step, Step] | null {
  let t0 = 0, t1 = 1
  for (const [d, low, high] of [[bx - ax, x0 - ax, x1 - ax], [bz - az, z0 - az, z1 - az]] as const) {
    if (d === 0) { if (low > 0 || high < 0) return null; continue }
    t0 = Math.max(t0, Math.min(low / d, high / d)); t1 = Math.min(t1, Math.max(low / d, high / d))
  }
  const at = (t: number): Step => [ax + (bx - ax) * t, az + (bz - az) * t]
  return t0 < t1 ? [at(t0), at(t1)] : null
}

/** 折线在范围里的各截。整条都在里面又闭合的，首尾相同 */
export function runsIn(box: Box, line: readonly Step[]): Step[][] {
  const runs: Step[][] = []
  let open: Step[] | null = null
  line.forEach((b, i) => {
    const a = line[i - 1], cut = a && cutTo(box, a, b)
    if (!a) return
    if (!cut) { open = null; return }
    const last = open?.at(-1)
    if (open && last && Math.hypot(last[0] - cut[0][0], last[1] - cut[0][1]) < 1e-6) open.push(cut[1])
    else { open = [cut[0], cut[1]]; runs.push(open) }
    if (Math.hypot(cut[1][0] - b[0], cut[1][1] - b[1]) > 1e-6) open = null
  })
  // 闭合的岛从范围里起头又绕回来时，头尾两截其实是一截
  const first = runs[0], last = runs.at(-1), head = first?.[0], tail = last?.at(-1)
  if (first && last && first !== last && head && tail && Math.hypot(head[0] - tail[0], head[1] - tail[1]) < 1e-6) { first.unshift(...last.slice(0, -1)); runs.pop() }
  return runs
}

/** 沿边走一圈的里程，从西北角起，顺时针（上北右东） */
function alongEdge({ x0, z0, x1, z1 }: Box, [x, z]: Step): number {
  const w = x1 - x0, h = z1 - z0, near = [Math.abs(z - z0), Math.abs(x - x1), Math.abs(z - z1), Math.abs(x - x0)], side = near.indexOf(Math.min(...near))
  return side === 0 ? x - x0 : side === 1 ? w + z - z0 : side === 2 ? w + h + x1 - x : 2 * w + h + z1 - z
}

export function seaOf(pack: Pick<OsmPack, 'ways' | 'at'>, place: (geo: { lat: number; lon: number }) => Step, box: Box): Shape[] {
  const runs = chainsOf(pack.ways.filter(({ tags }) => tags['natural'] === 'coastline')).flatMap((chain) => {
    // 提取包范围外的点没有位置，从那里断开
    const parts: Step[][] = [[]]
    for (const id of chain) { const geo = pack.at(id); if (geo) parts.at(-1)?.push(place(geo)); else if (parts.at(-1)?.length) parts.push([]) }
    return parts.flatMap((part) => runsIn(box, part))
  })
  const isClosed = (run: readonly Step[]) => { const a = run[0], b = run.at(-1); return !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 }
  const rings = joinAlong(box, runs.filter((run) => !isClosed(run))), loops = runs.filter((run) => isClosed(run) && run.length > 3).map((run) => run.slice(0, -1))
  // 海在右手边：把海圈在里面的，地图上看是顺时针，面积为负；岛相反
  const seas = [...rings, ...loops.filter((ring) => areaOf(ring) < 0)], islands = loops.filter((ring) => areaOf(ring) > 0)
  return seas.map((outer) => ({ outer, holes: islands.filter((ring) => { const p = ring[0]; return !!p && isInRing(outer, p[0], p[1]) }) }))
}

/** 把断在边上的几截沿着边接成圈：从一截的出口顺时针走，碰到的第一个入口就是下一截 */
function joinAlong(box: Box, runs: Step[][]): Ring[] {
  const { x0, z0, x1, z1 } = box, w = x1 - x0, h = z1 - z0, whole = 2 * (w + h)
  const corners: [number, Step][] = [[0, [x0, z0]], [w, [x1, z0]], [w + h, [x1, z1]], [2 * w + h, [x0, z1]]]
  const left = new Set(runs), ahead = (from: number, to: number) => ((to - from) % whole + whole) % whole, out: Ring[] = []
  const entry = (run: readonly Step[]) => alongEdge(box, run[0] ?? [x0, z0])
  while (left.size > 0) {
    const [start] = left, ring: Step[] = []
    for (let run: Step[] | undefined = start; run;) {
      left.delete(run); ring.push(...run)
      const from = alongEdge(box, run.at(-1) ?? [x0, z0]), home = start ? ahead(from, entry(start)) : 0
      let next: Step[] | undefined, gap = home
      for (const other of left) { const own = ahead(from, entry(other)); if (own < gap) { gap = own; next = other } }
      ring.push(...corners.map(([at, p]): [number, Step] => [ahead(from, at), p]).filter(([own]) => own > 0 && own < gap).sort((a, b) => a[0] - b[0]).map(([, p]) => p))
      run = next
    }
    out.push(ring)
  }
  return out
}

/** 化简一处允许偏多少：到处一样，或者各处不同（全城图边上的海岸远看就够） */
export type Slack = number | ((p: Step) => number)
/**
 * 化简一圈，最多偏 tolerance，保证不自交。海岸又长又曲，照普通办法化简几乎总有两处碰上，整圈就得原样留着；
 * 这里只把碰上的那几边补细，直到不碰为止；细长的水面压成一条线了也照样补。
 */
export function slimRing(ring: readonly Step[], tolerance: Slack): Ring {
  const first = ring[0]
  if (!first || ring.length < 4) return [...ring]
  const line = [...ring, first], far = line.reduce((best, p, i) => (Math.hypot(p[0] - first[0], p[1] - first[1]) > Math.hypot((line[best]?.[0] ?? 0) - first[0], (line[best]?.[1] ?? 0) - first[1]) ? i : best), 0)
  const kept = new Set([0, far, line.length - 1]), slack = typeof tolerance === 'number' ? () => tolerance : tolerance
  const farthest = (from: number, to: number): [at: number, off: number] => {
    const a = line[from] ?? first, b = line[to] ?? first
    let at = -1, off = -1
    for (let i = from + 1; i < to; i++) { const p = line[i], own = p ? awayFrom(p[0], p[1], a, b) / slack(p) : 0; if (own > off) { off = own; at = i } }
    return [at, off]
  }
  const visit = (from: number, to: number): void => {
    const [at, off] = farthest(from, to)
    if (off <= 1) return
    kept.add(at); visit(from, at); visit(at, to)
  }
  visit(0, far); visit(far, line.length - 1)
  for (;;) {
    const marks = [...kept].sort((a, b) => a - b), bad = marks.length < 4 ? new Set(marks.keys()) : crossings(marks.map((i) => line[i] ?? first))
    const added = [...bad].flatMap((i) => { const from = marks[i], to = marks[i + 1]; if (from === undefined || to === undefined) return []; const [at] = farthest(from, to); return at < 0 ? [] : [at] })
    if (added.length === 0) return marks.slice(0, -1).map((i) => line[i] ?? first)
    for (const at of added) kept.add(at)
  }
}
/** 哪几条边和不相邻的边碰上了，返回边的次序号 */
function crossings(line: readonly Step[]): Set<number> {
  const grid = createGrid<number>(500), bad = new Set<number>(), last = line.length - 2
  for (let i = 0; i <= last; i++) {
    const a = line[i], b = line[i + 1]
    if (!a || !b) continue
    const box = boxOf([a, b])
    for (const j of grid.near(box)) {
      const c = line[j], d = line[j + 1]
      if (c && d && i - j > 1 && !(j === 0 && i === last) && doCross(a, b, c, d)) { bad.add(i); bad.add(j) }
    }
    grid.add(i, box)
  }
  return bad
}
