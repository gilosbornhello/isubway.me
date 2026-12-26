// 街道和线网对得上吗：拿街道那边的地铁轨道，去比线网的中线。两边的经纬度换算不一样时，离原点越远错得越多。
import type { Flat } from '../src/line/street-tiles.ts'
import { awayFrom, boxOf, createGrid } from './street-shape.ts'

/** 都是米。far 是离原点最远的一成点的中位数，换算不同时最先看得出来；lost 是附近根本没有轨道的点，不算在前几项里 */
export interface Alignment { readonly points: number; readonly medianM: number; readonly mostM: number; readonly farM: number; readonly lost: number }
const LOOK_M = 60, FAR_SHARE = 0.1
/** 最远一成的中位差超过这么多，就当换算错了 */
export const MOST_FAR_M = 1.5

export function alignmentOf(network: readonly (readonly Flat[])[], streets: readonly (readonly Flat[])[]): Alignment {
  type Side = readonly [readonly [number, number], readonly [number, number]]
  const sides = createGrid<Side>(200)
  for (const line of streets) line.forEach((b, i) => { const a = line[i - 1]; if (a) { const own: Side = [[a.x, a.z], [b.x, b.z]]; sides.add(own, boxOf([[a.x, a.z], [b.x, b.z]])) } })
  const all = network.flat().map(({ x, z }) => ({ fromM: Math.hypot(x, z), offM: sides.near({ x0: x, z0: z, x1: x, z1: z }, LOOK_M).reduce((best, [a, b]) => Math.min(best, awayFrom(x, z, a, b)), Infinity) }))
  const found = all.filter(({ offM }) => offM <= LOOK_M), middle = (list: readonly number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0
  const far = [...found].sort((a, b) => b.fromM - a.fromM).slice(0, Math.ceil(found.length * FAR_SHARE))
  return { points: all.length, medianM: middle(found.map(({ offM }) => offM)), mostM: found.reduce((best, { offM }) => Math.max(best, offM), 0), farM: middle(far.map(({ offM }) => offM)), lost: all.length - found.length }
}
export const alignmentText = ({ points, medianM, mostM, farM, lost }: Alignment): string => `线网轨道 ${points} 个点，和街道这边的地铁轨道比：中位差 ${medianM.toFixed(2)} m，最大差 ${mostM.toFixed(1)} m，最远一成的中位差 ${farM.toFixed(2)} m；${LOOK_M} m 内没有轨道的 ${lost} 个点`
export const isAligned = ({ points, farM, lost }: Alignment): boolean => points > 0 && farM <= MOST_FAR_M && lost < points / 2

/** 露天股道上连续错开的一段。isEnd：不是横着错开，是线网比地图多画出一截 */
export interface OffRun { readonly at: Flat; readonly lengthM: number; readonly mostM: number; readonly isEnd: boolean }
const OFF_M = 5, OFF_EVERY_M = 10
/** 露天的股道每隔十米量一点，错开超过 OFF_M 的连成段。桥面照线网画，路照地图画，这些地方会错开 */
export function offRuns(open: readonly (readonly Flat[])[], streets: readonly (readonly Flat[])[]): OffRun[] {
  interface Side { readonly a: Flat; readonly b: Flat }
  const sides = createGrid<Side>(200), uses = new Map<string, number>(), keyOf = ({ x, z }: Flat) => `${x},${z}`
  for (const line of streets) line.forEach((b, i) => {
    const a = line[i - 1]
    uses.set(keyOf(b), (uses.get(keyOf(b)) ?? 0) + (i === 0 || i === line.length - 1 ? 1 : 2))
    if (a) sides.add({ a, b }, boxOf([[a.x, a.z], [b.x, b.z]]))
  })
  const isLoose = (p: Flat): boolean => uses.get(keyOf(p)) === 1
  const look = ({ x, z }: Flat): { offM: number; isEnd: boolean } => sides.near({ x0: x, z0: z, x1: x, z1: z }, LOOK_M).reduce<{ offM: number; isEnd: boolean }>((best, { a, b }) => {
    const offM = awayFrom(x, z, [a.x, a.z], [b.x, b.z])
    if (offM >= best.offM) return best
    const isAt = (p: Flat) => isLoose(p) && Math.abs(Math.hypot(p.x - x, p.z - z) - offM) < 0.01
    return { offM, isEnd: isAt(a) || isAt(b) }
  }, { offM: LOOK_M, isEnd: false })
  // 几条交路共用的股道在线网里可能列两遍，方向也可能相反
  const nameOf = (line: readonly Flat[]) => { const [there, back] = [line, [...line].reverse()].map((own) => own.map(keyOf).join(' ')); return [there, back].sort().join('|') }
  const once = [...new Map(open.map((line) => [nameOf(line), line])).values()]
  return once.flatMap((line) => {
    const out: OffRun[] = []
    let run: { at: Flat; offM: number; isEnd: boolean }[] = []
    const flush = () => { const top = run.reduce<(typeof run)[number] | null>((best, own) => (best && best.offM >= own.offM ? best : own), null); if (top) out.push({ at: top.at, lengthM: run.length * OFF_EVERY_M, mostM: top.offM, isEnd: top.isEnd }); run = [] }
    line.forEach((b, i) => {
      const a = line[i - 1], count = a ? Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / OFF_EVERY_M)) : 0
      for (let k = 0; a && k < count; k++) { const at = { x: a.x + (b.x - a.x) * k / count, z: a.z + (b.z - a.z) * k / count }, own = look(at); if (own.offM > OFF_M) run.push({ at, ...own }); else flush() }
    })
    flush()
    return out
  })
}
