// 绕环折返的线，拿线网逐项核：进城和回程首尾相接、朝哪边绕、环上停哪些站、从哪个角出环。有一样对不上就报错。
import type { CityLoopEnd, LoopTurn } from '../src/line/loop-end.ts'

export interface LoopRun { /** 沿线各点，米，x 向东、y 向北 */ readonly points: readonly (readonly [x: number, y: number])[]; readonly stops: readonly { readonly name: string; readonly m: number }[] }
/** 首尾两点隔这么近才算接上；接上的地方方向差这么多以内才算一直往前开 */
const JOIN_M = 0.5, AHEAD_DEG = 10
/** 出环以后离进城那股轨道这么近，算接回原路 */
const BESIDE_M = 10
/** 出环的地方离环的角这么近才算对 */
const CORNER_M = 80
/** 小于这么大的不是绕了一圈 */
const RING_M2 = 10_000

type Point = readonly [number, number]
const away = ([ax, ay]: Point, [bx, by]: Point): number => Math.hypot(bx - ax, by - ay)
function toSegment(at: Point, a: Point, b: Point): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]], long = dx * dx + dy * dy, t = long === 0 ? 0 : Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / long))
  return away(at, [a[0] + t * dx, a[1] + t * dy])
}

/** 核过了返回出环处在回程多少米，和环有多大 */
export function checkLoopEnd(label: string, { turn, arrive, depart, stations, rejoin }: CityLoopEnd, inbound: LoopRun, outbound: LoopRun): { readonly rejoinM: number; readonly areaM2: number } {
  const fail = (why: string): never => { throw new Error(`${label} 绕环折返：${why}`) }
  const [end, start, next] = [inbound.points.at(-1), outbound.points[0], outbound.points[1]], before = inbound.points.at(-2)
  if (!end || !start || !next || !before) return fail('轨道没有点')
  if (inbound.stops.at(-1)?.name !== arrive) fail(`进城这一程停到 ${inbound.stops.at(-1)?.name ?? '没有站'}，写的是 ${arrive}`)
  if (outbound.stops[0]?.name !== depart) fail(`回程从 ${outbound.stops[0]?.name ?? '没有站'} 开始，写的是 ${depart}`)
  if (away(end, start) > JOIN_M) fail(`两程首尾隔 ${away(end, start).toFixed(1)} m，没有接上`)
  const headings = [Math.atan2(end[1] - before[1], end[0] - before[0]), Math.atan2(next[1] - start[1], next[0] - start[0])] as const, bend = Math.abs(((headings[1] - headings[0]) * 180 / Math.PI + 540) % 360 - 180)
  if (bend > AHEAD_DEG) fail(`两程相接的地方方向差 ${bend.toFixed(0)}°，不是一直往前开`)
  const called = outbound.stops.slice(0, stations.length + 1).map(({ name }) => name), wanted = [...stations, rejoin.station]
  if (called.join() !== wanted.join()) fail(`回程头几站是 ${called.join('、')}，写的是 ${wanted.join('、')}`)
  if (inbound.stops.at(-2)?.name !== rejoin.station) fail(`进环前最后停 ${inbound.stops.at(-2)?.name ?? '没有站'}，不是 ${rejoin.station}`)
  const lastM = outbound.stops[stations.length - 1]?.m ?? 0, outM = outbound.stops[stations.length]?.m ?? 0
  let m = 0, at = -1, rejoinM = 0
  for (let i = 1; i < outbound.points.length && at < 0; i++) {
    const [a, b] = [outbound.points[i - 1], outbound.points[i]]
    if (!a || !b) continue
    m += away(a, b)
    if (m > lastM && inbound.points.slice(1).some((point, j) => { const from = inbound.points[j]; return from !== undefined && toSegment(b, from, point) <= BESIDE_M })) { at = i; rejoinM = m }
  }
  if (at < 0 || rejoinM > outM) return fail(`在 ${stations.at(-1) ?? ''} 和 ${rejoin.station} 之间没有接回进城的路`)
  const ring = outbound.points.slice(0, at + 1), doubled = ring.reduce((sum, [x, y], i) => { const [nx, ny] = ring[(i + 1) % ring.length] ?? [x, y]; return sum + x * ny - nx * y }, 0), areaM2 = Math.abs(doubled) / 2, isTurn: LoopTurn = doubled > 0 ? 'anticlockwise' : 'clockwise'
  if (areaM2 < RING_M2) fail(`只围了 ${areaM2.toFixed(0)} 平方米，不是绕一圈`)
  if (isTurn !== turn) fail(`轨道是${isTurn === 'clockwise' ? '顺' : '逆'}时针，写的是${turn === 'clockwise' ? '顺' : '逆'}时针`)
  const xs = ring.map(([x]) => x), ys = ring.map(([, y]) => y), corner: Point = [rejoin.corner.endsWith('west') ? Math.min(...xs) : Math.max(...xs), rejoin.corner.startsWith('south') ? Math.min(...ys) : Math.max(...ys)], gapM = away(corner, ring.at(-1) ?? corner)
  if (gapM > CORNER_M) fail(`出环的地方离写的那个角 ${gapM.toFixed(0)} m`)
  return { rejoinM, areaM2 }
}
