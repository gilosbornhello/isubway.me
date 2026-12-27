// 贴地的轨道上面抬起来过去的路：桥面多高、坡从哪里起。哪几条路要抬，手写在 data/<城市>/source/supplements/road-overs.json。
// 高度和坡度全部是推定；放不下坡的报错，不硬放。由 tools/city-rise.ts 调用。
import { existsSync, readFileSync } from 'node:fs'
import type { CityNetwork } from '../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { Flat } from '../src/line/street-tiles.ts'
import type { TrackRise } from '../src/line/track-rise.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { milesOf, nearestOn, spotOn, type Way } from '../src/world/street-net.ts'
import { cityUrl } from './city-network.ts'

/** 桥面比轨面高多少：第三轨的线 railM，接触网的线 wireM，都含车高和梁厚；底下还有别的路过，路面以上 roadM，路边往外再留 besideM。平平地盖过轨道两边各 holdM；坡脚离路口至少 footM；坡平时 easy，最陡 most；坡顶坡脚各用 roundM 弯过去 */
const OVER = { railM: 4.9, wireM: 6.5, roadM: 5.5, besideM: 2, nearM: 6, holdM: 2, footM: 8, easy: 0.045, most: 0.08, roundM: 24, stepM: 8, reachM: 500, wallM: 0.45 } as const
/** 一幅一条。at 是路和轨道相交的地方，x 东 z 南，m；路的编号每次出图会变，所以认路名和位置 */
export interface Wanted { readonly name: string | null; readonly at: readonly [x: number, z: number] }
interface OverSource { readonly sources: Readonly<Record<string, unknown>>; readonly roads: readonly Wanted[] }
export function overSource(city: string): OverSource | null {
  const file = cityUrl(city, 'source/supplements/road-overs.json')
  if (!existsSync(file)) return null
  const { sources, roads } = JSON.parse(readFileSync(file, 'utf8')) as OverSource // 路找不到、放不下坡，overLines 会报错
  return { sources, roads }
}

interface Rail extends Flat { readonly needM: number }
/** 路离手写的位置最多这么远；同名两幅相隔不到 PAIR_M 算并排，名字不同的要近到 CLOSE_M */
const FIND_M = 6, PAIR_M = 40, CLOSE_M = 16
/** 每一处贴地的轨面要求桥面多高 */
function railsOf(network: CityNetwork, rise: TrackRise, power: unknown): Rail[] {
  const heights = createTrackHeights(network, rise), routes = createShanghaiRoutes({ ...network, hash: undefined }), { lines } = power as { readonly lines: Readonly<Record<string, { readonly value?: unknown }>> }
  return network.routes.flatMap(({ id, line }) => {
    const route = routes.route(id), at = heights.along(id), more = lines[line]?.value === 'catenary' ? OVER.wireM : OVER.railM
    return Array.from({ length: Math.floor(route.lengthM / 4) + 1 }, (_, i) => i * 4).flatMap((m): Rail[] => { const { x, z } = route.poseAt(m), y = at(m); return Math.abs(y) < 6 ? [{ x, z, needM: y + more }] : [] })
  })
}
interface Leg { readonly way: Way; readonly isBack: boolean }
/** a—b 和 c—d 相交 */
const isCrossed = (a: Flat, b: Flat, c: Flat, d: Flat): boolean => { const side = (p: Flat, q: Flat, r: Flat) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x) > 0; return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b) }
const longOf = ({ points }: Pick<Way, 'points'>): number => milesOf(points).at(-1) ?? 0
/** 从这条路往两头接，直到下一个路口 */
function chainOf(own: Way, byEnd: ReadonlyMap<number, readonly Way[]>): Leg[] {
  const grow = (isBack: boolean): Leg[] => {
    const out: Leg[] = []
    let end = own.ends[isBack ? 0 : 1], last = own, sumM = 0
    while (sumM < OVER.reachM) {
      const [next, more] = (byEnd.get(end) ?? []).filter((way) => way !== last)
      if (end < 0 || !next || more || next === own) break
      // 往后接的一头朝着这里才算顺着
      const isTurned = next.ends[isBack ? 1 : 0] !== end
      out.push({ way: next, isBack: isTurned })
      end = next.ends[isBack === isTurned ? 1 : 0]
      last = next
      sumM += longOf(next)
    }
    return out
  }
  return [...grow(true).reverse(), { way: own, isBack: false }, ...grow(false)]
}
const delta = (rows: readonly (readonly number[])[]): number[] => rows.flatMap((row, i) => row.map((v, k) => v - (rows[i - 1]?.[k] ?? 0)))

export function overLines(network: CityNetwork, rise: TrackRise, power: unknown, ways: readonly Way[], raised: ReadonlySet<number>, wanted: readonly Wanted[]): [number[], number[]][] {
  const rails = railsOf(network, rise, power), byEnd = new Map<number, Way[]>()
  for (const way of ways) if (way.paint === 'street') for (const end of way.ends) if (end >= 0) byEnd.set(end, [...(byEnd.get(end) ?? []), way])
  const chains = wanted.map(({ name, at: [x, z] }) => {
    const awayM = (way: Way): number => { const line = { points: way.points, at: milesOf(way.points) }, p = spotOn(line, nearestOn(line, { x, z })); return Math.hypot(p.x - x, p.z - z) }, id = name ?? `${x},${z}`
    const [own] = ways.filter((way) => raised.has(way.id) && way.paint === 'street' && way.name === name && awayM(way) < FIND_M).sort((a, b) => awayM(a) - awayM(b))
    if (!own) throw new Error(`街道里 ${x},${z} 没有在上面过的路 ${id}`)
    const legs = chainOf(own, byEnd), spots: { m: number; x: number; z: number; halfM: number; way: number; isJoint: boolean }[] = []
    let sumM = 0
    for (const { way, isBack } of legs) {
      const points = isBack ? [...way.points].reverse() : way.points, line = { points, at: milesOf(points) }, longM = longOf(way), [left, right] = isBack ? [way.walkR, way.walkL] : [way.walkL, way.walkR]
      const miles = [...new Set([...Array.from({ length: Math.ceil(longM / 2) }, (_, i) => i * 2), ...line.at])].filter((m) => m <= longM).sort((a, b) => a - b)
      for (const m of miles) { const p = spotOn(line, m, (right - left) / 2); spots.push({ m: sumM + m, x: p.x, z: p.z, halfM: way.halfM + (left + right) / 2 + OVER.wallM, way: way.id, isJoint: line.at.includes(m) }) }
      sumM += longM
    }
    // 不接这条路、又和它交叉的，是从桥底下过去的
    const joints = new Set(legs.flatMap(({ way }) => way.ends)), xs = spots.map((p) => p.x), zs = spots.map((p) => p.z), [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], isBy = ({ points }: Way) => { const px = points.map((p) => p.x), pz = points.map((p) => p.z); return Math.min(...px) < east && Math.max(...px) > west && Math.min(...pz) < south && Math.max(...pz) > north }
    const low = ways.filter((way) => way.paint === 'street' && isBy(way) && !raised.has(way.id) && !legs.some((leg) => leg.way === way) && !way.ends.some((end) => end >= 0 && joints.has(end))).flatMap((way) => {
      const crossed = spots.filter((p, i) => { const q = spots[i - 1]; return q && way.points.some((b, k) => { const a = way.points[k - 1]; return a && isCrossed(q, p, a, b) }) })
      return crossed.map((p) => ({ x: p.x, z: p.z, reachM: way.halfM + OVER.besideM, needM: OVER.roadM }))
    })
    const close = rails.filter(({ x: rx, z: rz }) => rx > west - 40 && rx < east + 40 && rz > north - 40 && rz < south + 40), over = spots.flatMap((p) => { const near = [...close.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < p.halfM + OVER.nearM), ...low.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < q.reachM)]; return near.length > 0 ? [{ m: p.m, needM: Math.max(...near.map(({ needM }) => needM)) }] : [] })
    if (!spots.some((p) => close.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < p.halfM))) throw new Error(`路 ${id} 底下没有贴地的轨道`)
    return { id, name, x, z, spots, sumM, over, topM: Math.max(...over.map(({ needM }) => needM)) }
  })
  type Chain = (typeof chains)[number]
  const near = ({ spots }: Chain, m: number) => spots.reduce((a, b) => (Math.abs(b.m - m) < Math.abs(a.m - m) ? b : a)), footOn = ({ spots }: Chain, p: Flat) => spots.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a)).m
  const half = OVER.roundM / 2
  /** 同一条路并排的几幅平顶一样长、坡一样陡，两幅之间不错开 */
  const flat = chains.map((own) => {
    const pair = chains.filter((other) => Math.hypot(other.x - own.x, other.z - own.z) < (other.name === own.name ? PAIR_M : CLOSE_M)), topM = Math.max(...pair.map((other) => other.topM))
    // 要得比桥顶低的地方可以落在坡上，按最陡的坡算，坡缓了只会更高
    const endsOf = (over: Chain['over']) => { const spare = over.map(({ m, needM }) => ({ m, easyM: (topM - needM) / OVER.most })); return [Math.min(...spare.map(({ m, easyM }) => m + easyM)), Math.max(...spare.map(({ m, easyM }) => m - easyM))] }
    const ends = pair.flatMap((other) => endsOf(other.over).map((m) => footOn(own, near(other, m))))
    return { ...own, pair, topM, fromM: Math.min(...ends) - OVER.holdM - half, toM: Math.max(...ends) + OVER.holdM + half }
  })
  const freeOf = ({ fromM, toM, sumM }: (typeof flat)[number]) => [fromM, sumM - toM].map((freeM) => freeM - half - OVER.footM)
  return flat.map(({ id, spots, pair, topM, fromM, toM }): [number[], number[]] => {
    const frees = flat.filter((other) => pair.some((own) => own.spots === other.spots)).map((other) => { const own = freeOf(other), isBack = footOn({ ...other, spots }, near(other, other.fromM)) > (fromM + toM) / 2; return isBack ? own.reverse() : own })
    // 坡能放缓就放缓，放不下的一头陡一点
    const runs = [0, 1].map((k) => { const mostM = Math.min(...frees.map((own) => own[k] ?? 0)), runM = Math.min(topM / OVER.easy, mostM); if (runM <= 0 || topM / runM > OVER.most) throw new Error(`路 ${id} 放不下坡：要升 ${topM.toFixed(1)} m，只有 ${mostM.toFixed(0)} m`); return runM }), [upM = 1, downM = 1] = runs
    const straight = (m: number) => topM * Math.max(0, Math.min(1, (m - fromM + upM) / upM, (toM + downM - m) / downM)), high = (m: number) => Array.from({ length: 25 }, (_, i) => straight(m + (i / 24 - 0.5) * OVER.roundM)).reduce((a, b) => a + b, 0) / 25
    const footA = fromM - upM - half, footB = toM + downM + half, kept: typeof spots = []
    for (const p of spots) if (p.m >= footA && p.m <= footB && (p.isJoint || p.m - (kept.at(-1)?.m ?? -99) >= OVER.stepM)) { if (p.m - (kept.at(-1)?.m ?? -99) > 0.5) kept.push(p) }
    const rows = kept.map((p, i) => [Math.round(p.x * 10), Math.round(p.z * 10), i === 0 || i === kept.length - 1 ? 0 : Math.round(high(p.m) * 10), Math.round(p.halfM * 10), 0])
    return [[...new Set(kept.map(({ way }) => way))], delta(rows)]
  })
}
