// 把 OpenStreetMap 的路接成路网：在共用的点断开，把没有岔口又一样的接回去，大路口合成一个。
import type { RoadClass } from '../src/line/street-tiles.ts'
import type { DraftEnd, DraftJunction, DraftRoad, Step } from './street-encode.ts'
import { steps, metres, nameOf, numberOf, type City } from './street-source.ts'
import { slimLine } from './street-shape.ts'
import type { OsmWay } from './street-pbf.ts'

const CLASS_OF: Readonly<Record<string, RoadClass>> = {
  motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', unclassified: 'residential', residential: 'residential', living_street: 'residential', road: 'residential',
  service: 'service', track: 'service', busway: 'service', pedestrian: 'pedestrian', footway: 'footway', path: 'footway', steps: 'footway', bridleway: 'footway', cycleway: 'cycleway',
}
const WALKS: ReadonlySet<RoadClass> = new Set<RoadClass>(['pedestrian', 'footway', 'cycleway'])
export const isWalk = (own: RoadClass): boolean => WALKS.has(own)
/** 没写车道数、同名路也没写时的推定：[单行, 双向合计] */
const LANES: Readonly<Record<RoadClass, readonly [number, number]>> = {
  motorway: [3, 6], trunk: [3, 6], primary: [3, 4], secondary: [2, 4], tertiary: [2, 2], residential: [1, 2], service: [1, 1], pedestrian: [0, 0], footway: [0, 0], cycleway: [0, 0],
}
const LANE_M: Readonly<Record<RoadClass, number>> = { motorway: 3.75, trunk: 3.5, primary: 3.5, secondary: 3.5, tertiary: 3.25, residential: 3, service: 3.5, pedestrian: 0, footway: 0, cycleway: 0 }
/** 两侧路缘带或停车、骑车占的宽，合计 */
const EDGE_M: Readonly<Record<RoadClass, number>> = { motorway: 3, trunk: 1.5, primary: 1, secondary: 1, tertiary: 1, residential: 1, service: 0.5, pedestrian: 8, footway: 2, cycleway: 2.5 }
/** 公开的路宽连车道都放不下，是两份资料说的不是同一条，不用 */
const LEAST_LANE_M = 2.7
const TOLERANCE = steps(0.3)
/** 双向分开的大路口：两个岔口相隔不超过这么远，合成一个；合起来最多这么大 */
const JOIN = steps(32), JOIN_SPAN = steps(75)
const SIGNAL_REACH = steps(32), CROSSING_REACH = steps(30)

interface Edge { nodes: number[]; class: RoadClass; isLink: boolean; lanes: number | null; widthM: number | null; oneway: boolean; bridge: boolean; tunnel: boolean; layer: number; name: string | undefined; isGone: boolean }
export interface RoadNet {
  roads: DraftRoad[]; junctions: DraftJunction[]
  /** 车行路在这个点的走向，正北起顺时针 */
  headingAt(node: number): number | null
  notes: { merged: number; clusters: number }
}

export const headingOf = (a: Step, b: Step): number => (Math.atan2(b[0] - a[0], a[1] - b[1]) + 2 * Math.PI) % (2 * Math.PI)

const isYes = (value: string | undefined) => value !== undefined && value !== 'no'
function edgeOf({ tags, refs }: OsmWay): Omit<Edge, 'isGone'> | null {
  const kind = tags['highway'] ?? '', base = kind.replace(/_link$/, ''), own = CLASS_OF[base]
  if (!own || tags['area'] === 'yes' || refs.length < 2 || tags['indoor'] === 'yes' || tags['service'] === 'parking_aisle' || isYes(tags['proposed']) || tags['access'] === 'private' && isWalk(own)) return null
  const layer = Math.max(-5, Math.min(5, Math.trunc(Number(tags['layer'] ?? 0)) || 0)), tunnel = isYes(tags['tunnel']) && tags['tunnel'] !== 'building_passage'
  // 地铁站里和地下的通道不是街道
  if (isWalk(own) && (tunnel || layer < 0 || Number(tags['level'] ?? 0) < 0)) return null
  const isBack = tags['oneway'] === '-1', oneway = isBack || ['yes', '1', 'true'].includes(tags['oneway'] ?? '') || tags['junction'] === 'roundabout' || base === 'motorway' && tags['oneway'] !== 'no'
  // 车道数写成 1.5 或 2;3 的当没写
  return {
    nodes: isBack ? [...refs].reverse() : [...refs], class: own, isLink: kind !== base,
    lanes: isWalk(own) ? 0 : /^\d+$/.test(tags['lanes'] ?? '') ? numberOf(tags['lanes'], 1, 12) : null, widthM: numberOf(tags['width'], 1, 60),
    oneway: oneway && !isWalk(own), bridge: isYes(tags['bridge']), tunnel, layer, name: nameOf(tags),
  }
}
const sameWay = (a: Edge, b: Edge): boolean => a.class === b.class && a.isLink === b.isLink && a.lanes === b.lanes && a.widthM === b.widthM && a.oneway === b.oneway && a.bridge === b.bridge && a.tunnel === b.tunnel && a.layer === b.layer && a.name === b.name

export function buildRoads({ pack, place, reach, widthOf, config: { roads: guess } }: City, crossings: readonly Step[], signals: ReadonlySet<number>): RoadNet {
  const places = new Map<number, Step>()
  const at = (node: number): Step => {
    let own = places.get(node)
    if (!own) { const geo = pack.at(node); if (!geo) throw new Error(`路上的点没有坐标：${node}`); places.set(node, own = place(geo)) }
    return own
  }
  const whole = pack.ways.flatMap((way): Edge[] => {
    if (way.tags['highway'] === undefined) return []
    const own = edgeOf(way)
    if (!own) return []
    // 提取包边上有的点不在包里，从那里断开，留最长的一段
    let best: number[] = [], run: number[] = []
    for (const node of own.nodes) { if (pack.at(node)) run.push(node); else run = []; if (run.length > best.length) best = [...run] }
    const nodes = best.filter((node, i) => i === 0 || node !== best[i - 1])
    return nodes.length >= 2 && reach.touches(nodes.map(at)) ? [{ ...own, nodes, isGone: false }] : []
  })
  const uses = new Map<number, number>(), driveUses = new Map<number, number>()
  for (const edge of whole) for (const node of edge.nodes) { uses.set(node, (uses.get(node) ?? 0) + 1); if (!isWalk(edge.class)) driveUses.set(node, (driveUses.get(node) ?? 0) + 1) }
  // 人行道搭在车行路中间，不把车行路切断
  let edges = whole.flatMap((edge) => {
    const counts = isWalk(edge.class) ? uses : driveUses, out: Edge[] = []
    let from = 0
    edge.nodes.forEach((node, i) => {
      if (i === 0 || i < edge.nodes.length - 1 && (counts.get(node) ?? 0) < 2) return
      out.push({ ...edge, nodes: edge.nodes.slice(from, i + 1) })
      from = i
    })
    return out
  })

  const { arms, merged } = joinChains(edges)
  edges = edges.filter((edge) => !edge.isGone)
  // 离轨道太远的部分不要。切口两边各多留一个点
  edges = edges.flatMap((edge) => trimmed(edge, at, reach.touches))
  // 短得化简后只剩一个点的不要，得在数谁和谁相接之前去掉
  edges = edges.filter(({ nodes }) => slimLine(nodes.map(at), TOLERANCE).length >= 2)

  const ends = new Map<number, number>()
  for (const { nodes } of edges) for (const node of [nodes[0], nodes.at(-1)]) if (node !== undefined) ends.set(node, (ends.get(node) ?? 0) + 1)
  const left = new Map<number, number>()
  for (const { nodes } of edges) for (const node of nodes) left.set(node, (left.get(node) ?? 0) + 1)
  const shared = new Set([...left].filter(([, count]) => count > 1).map(([node]) => node))

  const { junctionOf, junctions, clusters } = findJunctions(edges, arms, at)
  const signalAt = [...signals].filter((node) => places.has(node)).map(at)
  for (const { junction, radius, major } of junctions) {
    const near = (reachOwn: number) => (p: Step) => Math.hypot(p[0] - junction.at[0], p[1] - junction.at[1]) <= radius + reachOwn
    junction.signals = major && signalAt.some(near(SIGNAL_REACH))
    junction.crossings = crossings.filter(near(CROSSING_REACH)).length
  }

  const lanesOf = createLaneGuess(whole, { ...LANES, ...guess?.lanes }), laneM = { ...LANE_M, ...guess?.laneM }, edgeM = { ...EDGE_M, ...guess?.edgeM }
  const endOf = (node: number): DraftEnd => junctionOf.get(node) ?? (shared.has(node) ? 'point' : null)
  const roads = edges.flatMap((edge): DraftRoad[] => {
    const first = edge.nodes[0], last = edge.nodes.at(-1), points = slimLine(edge.nodes.map(at), TOLERANCE, (i) => ends.has(edge.nodes[i] ?? -1))
    if (first === undefined || last === undefined || points.length < 2) return []
    const { lanes, level } = lanesOf(edge), known = widthOf?.(edge.name, points, edge.oneway) ?? null
    return [{
      points, class: edge.class, lanes, lanesLevel: level, widthM: (known !== null && known >= lanes * LEAST_LANE_M ? known : null) ?? edge.widthM ?? lanes * laneM[edge.class] + edgeM[edge.class],
      oneway: edge.oneway, bridge: edge.bridge, tunnel: edge.tunnel, layer: edge.layer, name: edge.name, ends: [endOf(first), endOf(last)],
    }]
  })
  const headings = new Map<number, number>()
  for (const { nodes, class: own } of whole) if (!isWalk(own)) nodes.forEach((node, i) => {
    const a = nodes[Math.max(0, i - 1)], b = nodes[Math.min(nodes.length - 1, i + 1)]
    if (a !== undefined && b !== undefined && !headings.has(node)) headings.set(node, headingOf(at(a), at(b)))
  })
  return { roads, junctions: junctions.map(({ junction }) => junction), headingAt: (node) => headings.get(node) ?? null, notes: { merged, clusters } }
}

/** 只有两条一样的路相接的点，接成一条 */
function joinChains(edges: Edge[]): { arms: Map<number, number>; merged: number } {
  const count = (list: readonly Edge[]) => {
    const out = new Map<number, Edge[]>()
    for (const edge of list) for (const node of [edge.nodes[0], edge.nodes.at(-1)]) if (node !== undefined) { const own = out.get(node); if (own) own.push(edge); else out.set(node, [edge]) }
    return out
  }
  let merged = 0
  const drives = count(edges.filter((edge) => !isWalk(edge.class))), all = count(edges)
  const join = (table: Map<number, Edge[]>, isMine: (edge: Edge) => boolean) => {
    for (const [node, list] of table) {
      const [a, b] = list
      if (list.length !== 2 || !a || !b || a === b || a.isGone || b.isGone || !isMine(a) || !isMine(b) || !sameWay(a, b)) continue
      const aEnds = a.nodes.at(-1) === node, bStarts = b.nodes[0] === node
      if (a.oneway && aEnds !== bStarts) continue
      let [head, tail] = aEnds ? [a, b] : [b, a]
      const front = head.nodes.at(-1) === node ? head.nodes : [...head.nodes].reverse(), back = tail.nodes[0] === node ? tail.nodes : [...tail.nodes].reverse()
      if (front[0] === back.at(-1)) continue // 接成圈就没有头尾了
      head.nodes = [...front, ...back.slice(1)]
      tail.isGone = true
      const far = back.at(-1)
      if (far !== undefined) for (const own of [table, all]) { const ends = own.get(far); const i = ends?.indexOf(tail) ?? -1; if (ends && i >= 0) ends[i] = head }
      merged++
    }
  }
  join(drives, (edge) => !isWalk(edge.class))
  join(all, (edge) => isWalk(edge.class))
  return { arms: new Map([...drives].map(([node, list]) => [node, list.length])), merged }
}

export function trimmed<T extends { nodes: number[] }>(edge: T, at: (node: number) => Step, touches: (points: readonly Step[]) => boolean): T[] {
  const isIn = edge.nodes.slice(1).map((node, i) => touches([at(edge.nodes[i] ?? node), at(node)]))
  const out: T[] = []
  for (let i = 0; i < isIn.length; i++) {
    if (!isIn[i]) continue
    let to = i
    // 中间断开不到三段的，不切
    for (let k = i; k < isIn.length && k - to <= 3; k++) if (isIn[k]) to = k
    out.push({ ...edge, nodes: edge.nodes.slice(i, to + 2) })
    i = to
  }
  return out
}

interface Found { junction: DraftJunction; radius: number; major: boolean }
function findJunctions(edges: readonly Edge[], arms: ReadonlyMap<number, number>, at: (node: number) => Step): { junctionOf: Map<number, DraftJunction>; junctions: Found[]; clusters: number } {
  const majors = new Map<number, number>(), parent = new Map<number, number>()
  const drives = edges.filter((edge) => !isWalk(edge.class))
  for (const { nodes, class: own } of drives) for (const node of [nodes[0], nodes.at(-1)]) if (node !== undefined) {
    if ((arms.get(node) ?? 0) >= 3) parent.set(node, node)
    if (own !== 'service') majors.set(node, (majors.get(node) ?? 0) + 1)
  }
  const rootOf = (node: number): number => { let own = node; while (parent.get(own) !== own) own = parent.get(own) ?? own; return own }
  const groups = new Map([...parent.keys()].map((node) => [node, [node]]))
  const short = drives.flatMap(({ nodes, class: own, bridge, tunnel }) => {
    const a = nodes[0], b = nodes.at(-1)
    if (a === undefined || b === undefined || a === b || own === 'service' || bridge || tunnel || !parent.has(a) || !parent.has(b) || (majors.get(a) ?? 0) < 3 || (majors.get(b) ?? 0) < 3) return []
    const p = at(a), q = at(b), length = Math.hypot(p[0] - q[0], p[1] - q[1])
    return length <= JOIN ? [{ a, b, length }] : []
  }).sort((p, q) => p.length - q.length || p.a - q.a || p.b - q.b)
  for (const { a, b } of short) {
    const [p, q] = [rootOf(a), rootOf(b)], list = [...groups.get(p) ?? [], ...groups.get(q) ?? []]
    if (p === q || spanOf(list.map(at)) > JOIN_SPAN) continue
    parent.set(q, p); groups.set(p, list); groups.delete(q)
  }
  const junctionOf = new Map<number, DraftJunction>(), junctions: Found[] = [], taken = new Set<string>()
  for (const [, nodes] of [...groups].sort(([a], [b]) => a - b)) {
    const points = nodes.map(at), mean = (axis: 0 | 1) => Math.round(points.reduce((sum, p) => sum + p[axis], 0) / points.length), z = mean(1)
    let x = mean(0)
    while (taken.has(`${x},${z}`)) x++ // 编号由位置来，两个路口不许在同一点
    taken.add(`${x},${z}`)
    const junction: DraftJunction = { at: [x, z], signals: false, crossings: 0 }
    for (const node of nodes) junctionOf.set(node, junction)
    junctions.push({ junction, radius: Math.max(...points.map((p) => Math.hypot(p[0] - x, p[1] - z))), major: nodes.some((node) => (majors.get(node) ?? 0) >= 3) })
  }
  return { junctionOf, junctions, clusters: [...groups.values()].filter((nodes) => nodes.length > 1).length }
}
const spanOf = (points: readonly Step[]): number => Math.max(...points.map((p) => Math.max(...points.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))))

/** 同名同级同向的路写了车道数，就用按长度的多数；都没写，按等级 */
function createLaneGuess(edges: readonly Edge[], usual: typeof LANES) {
  const known = new Map<string, Map<number, number>>(), keyOf = ({ name, class: own, isLink, oneway }: Edge) => `${name}|${own}|${isLink}|${oneway}`
  for (const edge of edges) if (edge.name && edge.lanes) {
    const counts = known.get(keyOf(edge)) ?? new Map<number, number>()
    counts.set(edge.lanes, (counts.get(edge.lanes) ?? 0) + edge.nodes.length)
    known.set(keyOf(edge), counts)
  }
  return (edge: Edge): { lanes: number; level: 'public' | 'inferred' } => {
    if (edge.lanes !== null) return { lanes: edge.lanes, level: isWalk(edge.class) ? 'inferred' : 'public' }
    const best = [...known.get(keyOf(edge)) ?? []].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    if (best) return { lanes: best[0], level: 'inferred' }
    return { lanes: edge.isLink ? (edge.oneway ? 1 : 2) : usual[edge.class][edge.oneway ? 0 : 1], level: 'inferred' }
  }
}
export const lengthOf = (points: readonly Step[]): number => metres(points.reduce((sum, b, i) => { const a = points[i - 1]; return a ? sum + Math.hypot(b[0] - a[0], b[1] - a[1]) : 0 }, 0))
