import { unpackLine } from '../line/shanghai-geo.ts'
import { pathPoints } from '../line/shanghai-city.ts'
import type { ShanghaiNetwork, Structure } from '../line/shanghai-schema.ts'
import type { TrackRise } from '../line/track-rise.ts'
import type { Range } from './frame.ts'
import { milesOf, spotOn } from './street-net.ts'
import { CUTTING_M, GRADE, MOST_GRADE, OVER_M, settleSteps, type Laid, type Link } from './track-settle.ts'
import { berthsOf } from '../line/stop-marks.ts'

// 轨道画在多高。资料只说地下、高架还是地面，没有埋深和桥高，这里的数全是示意，界面上要写明。
// 做法：每段轨道按结构给一个高度，再在整张轨道网上反复取平均。共用轨道和岔口的点是同一个，所以各条交路自然接得上。
// 给了 rise 的城不取平均，按坡度上限铺坡，见 track-settle.ts。

/** 轨面相对路面，m，推定。地下取浅埋车站的常见值，剖开后才看得见车 */
export const HEIGHT_M: Readonly<Record<Structure, number>> = { underground: -11, elevated: 11, surface: 0.8, unknown: 0.8 }
const USUAL_M: Readonly<Record<Laid, number>> = { ...HEIGHT_M, cutting: CUTTING_M }
const NODE_EVERY_M = 50
/** 每一轮把起伏往两边摊开约 35 m；这么多轮之后，地下到高架约 1 km 走完，坡度大约 3% */
const ROUNDS = 100

/** 格子的行列合成一个数，一边最多这么多格 */
const PARTS = [0, 1, 2, 3, 4], CELLS = 2 ** 24

export interface TrackHeights {
  /** 有正线高低的资料，见 TrackRise 的 levels */
  readonly isLevelled?: boolean
  /** 沿这条交路，里程对轨面高度 */
  /** service 是开法：走法不同的大站车、直达车有自己的里程 */
  along(route: string, service?: string): (m: number) => number
  /** 这段轨道在交路上从哪里开始 */
  startOf(route: string, track: number): number
  /** 沿这条交路，露天轨道跨过水面的几段 */
  waters(route: string, service?: string): readonly Range[]
  /** 沿这条交路，头上有平桥的几段 */
  lids(route: string, service?: string): readonly Range[]
  /** 沿这条交路，有轨电车和路平交的地方 */
  gates(route: string, service?: string): readonly Gate[]
  /** 全城的平交道口，每股轨道一截 */
  readonly gateRoofs: readonly Roof[]
  /** 全城的平桥，街道从上面过 */
  readonly roofs: readonly Roof[]
  /** 沿这条交路，走在路堑里的几段 */
  cuttings(route: string, service?: string): readonly Range[]
}
/** 平交道口：中心在哪，车行道半宽，人行道宽；skew 是路往列车右手走 1 m，沿轨道往前几米 */
export interface Gate { readonly m: number; readonly halfM: number; readonly walkM: number; readonly skew: number }
/** 平桥底下的一截轨道，两头各一点 */
export interface Roof { readonly a: { readonly x: number; readonly z: number }; readonly b: { readonly x: number; readonly z: number }; /** 当中的弯，长桥照轨道的走向算，不是两头连直线 */ readonly via?: readonly { readonly x: number; readonly z: number }[] }
type Network = Pick<ShanghaiNetwork, 'tracks' | 'routes'>
/** 按坡度铺的取密一点；坡顶坡脚前后各取这么远抹圆；两股道的点隔这么近算并排；横向不到 stackM、一股写高架一股写地面的是上下两层，不并；桥长过 riverBridgeM、底下水面宽过 riverM 算过河的长桥 */
const RISE = { everyM: 25, roundM: 20, pairM: 30, stackM: 2, riverM: 20, riverBridgeM: 100 } as const

export function createTrackHeights(network: Network, rise?: TrackRise): TrackHeights {
  const work = trackHeights(network, rise)
  for (;;) { const step = work.next(); if (step.done) return step.value }
}
/** 分几步算，进场时等待页才动得起来 */
export function* trackHeights({ tracks, routes }: Network, rise?: TrackRise): Generator<void, TrackHeights> {
  const nodeOf = new Map<string, number>(), start: number[] = [], neighbours: number[][] = [], kinds: Laid[][] = [], everyM = rise ? RISE.everyM : NODE_EVERY_M, held = new Map(rise?.held)
  const addNode = (structure: Laid): number => {
    neighbours.push([])
    kinds.push([structure])
    return start.push(USUAL_M[structure]) - 1
  }
  /** 两段轨道首尾共用同一个点 */
  const endNode = ([x, y]: readonly [number, number], structure: Laid): number => {
    const key = `${x},${y}`, known = nodeOf.get(key)
    if (known !== undefined) { kinds[known]?.push(structure); return known }
    const node = addNode(structure)
    nodeOf.set(key, node)
    return node
  }
  /** 资料定好的轨面高，没有定的空着 */
  const fixed: (number | undefined)[] = []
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
  const lines = tracks.map(({ points, structure: own, isCutting }, track) => {
    const structure = held.has(track) ? 'surface' : isCutting && rise ? 'cutting' : own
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
  yield
  const heights = rise ? yield* settled(rise) : averaged()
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
    const nodesOf = (id: string) => [...new Set((spansOf.get(id) ?? []).flatMap(({ nodes }) => nodes))].filter((i) => fixed[i] === undefined && !kinds[i]?.includes('underground')), cell = (v: number) => Math.floor(v / RISE.pairM), keyOf = (i: number, j: number) => (i + CELLS / 2) * CELLS + j + CELLS / 2
    for (const { id, opposite } of routes) {
      if (id > opposite) continue
      const grid = new Map<number, number[]>(), isRaised = (i: number) => kinds[i]?.every((kind) => kind === 'elevated') ?? false
      for (const i of nodesOf(opposite)) { const [x, z] = spots[i] ?? [0, 0], key = keyOf(cell(x), cell(z)), list = grid.get(key); if (list) list.push(i); else grid.set(key, [i]) }
      for (const i of nodesOf(id)) {
        const [x, z] = spots[i] ?? [0, 0]
        let best = -1, bestM: number = RISE.pairM
        for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) for (const k of grid.get(keyOf(cell(x) + dx, cell(z) + dz)) ?? []) { const [u, w] = spots[k] ?? [0, 0], awayM = Math.hypot(u - x, w - z); if (awayM < bestM) { best = k; bestM = awayM } }
        if (best >= 0 && !(bestM < RISE.stackM && isRaised(i) !== isRaised(best))) root[rootOf(i)] = rootOf(best)
      }
    }
    return root.map((_, i) => rootOf(i))
  }
  function hold(all: NonNullable<TrackRise['spans']>): void {
    for (const [track, line] of all) {
      const own = lines[track], first = line[0]?.[0] ?? 0, last = line.at(-1)?.[0] ?? 0
      own?.nodes.forEach((node, i) => {
        const m = own.lengthM * i / (own.nodes.length - 1), k = line.findIndex(([atM]) => atM >= m - 0.06), b = line[k], a = line[k - 1] ?? b
        if (a && b && m > first - 0.06 && m < last + 0.06) fixed[node] = Math.max(fixed[node] ?? -Infinity, a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0] || 1))
      })
    }
  }
  function* settled({ platforms, roads, waters, cuts = [], topped = [], grades = {}, spans: decked = [], levels = [] }: TrackRise): Generator<void, ArrayLike<number>> {
    hold(levels)
    const flats = lines.map((): (readonly [fromM: number, toM: number])[] => []), over = start.map(() => -Infinity), root = paired(), isStop = start.map(() => false), isCrossed = start.map(() => false), isDeep = start.map(() => false), isRiver = start.map(() => false), isTopped = start.map(() => false)
    yield
    // 几条线共用的一段照最缓的那条，没查到的线按 GRADE 算
    const gradeOf = tracks.map(() => Infinity)
    for (const { line, tracks: own, through } of routes) { const most = Math.min((grades[line] ?? GRADE * 1000) / 1000, MOST_GRADE); for (const track of [...own, ...through?.tracks ?? []]) gradeOf[track] = Math.min(gradeOf[track] ?? Infinity, most) }
    for (const { id, line, stops } of routes) {
      const own = spansOf.get(id) ?? [], [behindM, aheadM] = platforms[line] ?? [0, 0]
      for (const { stopM: m, fromM: flatFromM, toM: flatToM } of berthsOf({ id, stops }, behindM, aheadM)) {
        const isOpen = tracks[own.filter(({ fromM }) => fromM <= m).at(-1)?.track ?? -1]?.structure !== 'underground'
        for (const { track, fromM, lengthM, nodes } of own) {
          if (flatFromM >= fromM + lengthM || flatToM <= fromM) continue
          flats[track]?.push([flatFromM - fromM, flatToM - fromM])
          const isTunnel = tracks[track]?.structure === 'underground'
          if (isOpen || isTunnel) nodes.forEach((node, i) => { const at = fromM + lengthM * i / (nodes.length - 1); if (at < flatFromM || at > flatToM) return; if (isOpen && !kinds[node]?.includes('underground')) isStop[node] = true; if (!isOpen && isTunnel) isDeep[node] = true })
        }
      }
    }
    for (const [track, atM, road] of roads) {
      const own = lines[track]
      if (!own) continue
      const at = atM / own.lengthM * (own.nodes.length - 1)
      for (const i of [Math.floor(at), Math.ceil(at)]) { const node = own.nodes[i]; if (node !== undefined) over[node] = Math.max(over[node] ?? 0, OVER_M[road]) }
    }
    for (const [track, atM] of cuts) {
      const own = lines[track], at = own ? atM / own.lengthM * (own.nodes.length - 1) : 0
      for (const i of [Math.floor(at), Math.ceil(at)]) { const node = own?.nodes[i]; if (node !== undefined) isCrossed[node] = true }
    }
    for (const [track, atM] of topped) {
      const own = lines[track], at = own ? atM / own.lengthM * (own.nodes.length - 1) : 0
      for (const i of [Math.floor(at), Math.ceil(at)]) { const node = own?.nodes[i]; if (node !== undefined) isTopped[node] = true }
    }
    for (const [track, fromM, toM] of waters) if (tracks[track]?.structure === 'elevated' && toM - fromM >= RISE.riverM && (lines[track]?.lengthM ?? 0) >= RISE.riverBridgeM) for (const node of lines[track]?.nodes ?? []) isRiver[node] = true
    hold(decked)
    held.forEach((heightM, track) => { for (const node of lines[track]?.nodes ?? []) over[node] = heightM })
    yield
    const links = lines.flatMap(({ lengthM, nodes }, track) => nodes.slice(1).map((b, i): Link => {
      const grade = gradeOf[track] ?? Infinity
      // 一小段分五份，落在站台里的不许有坡
      const partM = lengthM / (nodes.length - 1) / 5, stops = flats[track] ?? [], open = stops.length === 0 ? PARTS : PARTS.filter((k) => { const m = (i * 5 + k + 0.5) * partM; return !stops.some(([fromM, toM]) => m > fromM && m < toM) })
      // 两头都定死了高低的一小段，坡就是资料里写的那么陡：缓的仍守这条线的上限（取整到厘米多出的零头不算），陡的只到资料为止
      const from = fixed[nodes[i] ?? b], to = fixed[b], laid = from !== undefined && to !== undefined && open.length > 0 ? Math.min(MOST_GRADE, Math.abs(to - from) / (open.length * partM)) : 0, most = grade === Infinity ? GRADE : grade
      return { a: root[nodes[i] ?? b] ?? b, b: root[b] ?? b, longM: open.length * partM, grade: laid > most + 0.001 ? laid : most }
    }))
    const both = kinds.map((): { structures: Laid[]; overM: number; isStop: boolean; isCrossed: boolean; isDeep: boolean; isTopped: boolean; isRiver: boolean; fixedM?: number | undefined } => ({ structures: [], overM: -Infinity, isStop: false, isCrossed: false, isDeep: false, isTopped: false, isRiver: false }))
    root.forEach((to, i) => { const own = both[to]; if (own) { own.structures.push(...kinds[i] ?? []); own.overM = Math.max(own.overM, over[i] ?? -Infinity); own.isStop ||= isStop[i] ?? false; own.isCrossed ||= isCrossed[i] ?? false; own.isDeep ||= isDeep[i] ?? false; own.isTopped ||= isTopped[i] ?? false; own.isRiver ||= isRiver[i] ?? false; const y = fixed[i]; if (y !== undefined) own.fixedM = Math.max(own.fixedM ?? y, y) } })
    yield
    const settledAt = yield* settleSteps(both, links.filter(({ a, b }) => a !== b), HEIGHT_M)
    return root.map((to) => settledAt[to] ?? 0)
  }

  const roofAt = (track: number, fromM: number, toM: number): Roof => {
    const line = pathPoints(tracks[track]?.points ?? []), at = milesOf(line), spot = (m: number) => { const { x, z } = spotOn({ points: line, at }, m); return { x, z } }
    return { a: spot(fromM), b: spot(toM), via: at.filter((m) => m > fromM + 1 && m < toM - 1).map(spot) }
  }
  return {
    isLevelled: (rise?.levels?.length ?? 0) > 0,
    startOf(route, track) {
      const span = spans(route).find((s) => s.track === track)
      if (!span) throw new Error(`${route} 不经过轨道 ${track}`)
      return span.fromM
    },
    waters: (route, service) => spansBy(route, service).flatMap(({ track, fromM }) => (rise?.waters ?? []).flatMap(([own, from, to]) => (own === track ? [{ fromM: fromM + from, toM: fromM + to }] : []))),
    lids: (route, service) => spansBy(route, service).flatMap(({ track, fromM }) => (rise?.lids ?? []).flatMap(([own, from, to]) => (own === track ? [{ fromM: fromM + from, toM: fromM + to }] : []))).sort((a, b) => a.fromM - b.fromM).reduce<Range[]>((out, own) => {
      // 跨过轨道段接头的一座桥在资料里是两截，并起来，中间才不会多出栏板
      const last = out.at(-1)
      return last && own.fromM - last.toM < 2 ? [...out.slice(0, -1), { fromM: last.fromM, toM: Math.max(last.toM, own.toM) }] : [...out, own]
    }, []),
    roofs: (rise?.lids ?? []).map(([track, fromM, toM]) => roofAt(track, fromM, toM)),
    gates: (route, service) => spansBy(route, service).flatMap(({ track, fromM }) => (rise?.gates ?? []).flatMap(([own, atM, halfM, walkM, skew]) => (own === track ? [{ m: fromM + atM, halfM, walkM, skew }] : []))),
    gateRoofs: (rise?.gates ?? []).map(([track, atM, halfM, walkM]) => roofAt(track, atM - halfM - walkM - 1.5, atM + halfM + walkM + 1.5)),
    cuttings: (route, service) => spansBy(route, service).flatMap(({ track, fromM, lengthM }) => (rise && tracks[track]?.isCutting ? [{ fromM, toM: fromM + lengthM }] : [])),
    along(route, service) {
      const own = spansBy(route, service), lengthM = own.reduce((sum, s) => sum + s.lengthM, 0)
      const isLoop = rise !== undefined && (routes.find(({ id }) => id === route)?.loop ?? null) !== null
      /** 多半是一路往前问的，先看上次那一段 */
      let last = 0
      const at = (anyM: number): number => {
        const m = isLoop ? anyM - Math.floor(anyM / lengthM) * lengthM : Math.max(0, Math.min(lengthM, anyM))
        let low = 0, high = own.length - 1
        if ((own[last]?.fromM ?? Infinity) <= m && (own[last + 1]?.fromM ?? Infinity) > m) low = last
        else while (low < high) {
          const middle = (low + high + 1) >> 1
          if ((own[middle]?.fromM ?? Infinity) <= m) low = middle
          else high = middle - 1
        }
        last = low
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
