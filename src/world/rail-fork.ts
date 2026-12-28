import type { Range, TrackFrame, Vec3 } from './frame.ts'
import type { Mate } from './rail-mate.ts'
import type { Besides } from './rail-beside.ts'

// 折返站前的岔口：对向从本线上分出去的那几十米。对向轨道离本线不到 1.5 m 就不另画，剩下的一截钢轨和接触网在这里补到并拢为止。

/** 站里的股道两头以外再找多远；从收住的地方往里最多找多远 */
const LOOK = { outM: 90, inM: 120, stepM: 1 } as const
/** 离本线这么近，两股的钢轨就合上了；接触网在下一个支点并到本线的线上 */
const MEET_M = 0.04, WIRE_MEET_M = 0.35
/** 两股的道床叠在一起，低一点点不抢着画；到收住的地方慢慢抬平 */
const SUNK_M = 0.02, LEVEL_M = 9

export interface Fork {
  /** 对向另画的轨道收在哪里；往里走到哪里和本线合上；接触网并到本线的支点在哪里 */
  readonly edgeM: number
  readonly meetM: number
  readonly wireM: number
}
const lateralOf = (frame: TrackFrame, mate: Mate, m: number): number => { const own = frame.at(m), at = mate.frame.at(m); return (at.x - own.x) * Math.cos(own.heading) + (at.z - own.z) * Math.sin(own.heading) }

/** 只看有股道资料的站。别的城市也有这种站，那边先不画，由 exterior-way.ts 挡住。spanM 是接触网一跨 */
export function forksOf(frame: TrackFrame, mate: Mate, besides: Besides, spanM: number): Fork[] {
  const out = new Map<number, Fork>()
  for (const { fromM, toM } of besides.list) for (let m = fromM - LOOK.outM; m < toM + LOOK.outM; m += LOOK.stepM) {
    const isHere = mate.offsetAt(m) !== null, isNext = mate.offsetAt(m + LOOK.stepM) !== null
    if (isHere === isNext) continue
    const way = isHere ? 1 : -1, edgeM = isHere ? m : m + LOOK.stepM
    if (!mate.oneAt(edgeM + way * LOOK.stepM) || out.has(edgeM)) continue
    let inM = 0
    while (inM < LOOK.inM && Math.abs(lateralOf(frame, mate, edgeM + way * inM)) > MEET_M) inM += LOOK.stepM
    let k = way > 0 ? Math.ceil(edgeM / spanM) : Math.floor(edgeM / spanM)
    while (Math.abs(lateralOf(frame, mate, k * spanM)) > WIRE_MEET_M && Math.abs(k * spanM - edgeM) < LOOK.inM) k += way
    if (inM < LOOK.inM) out.set(edgeM, { edgeM, meetM: edgeM + way * inM, wireM: k * spanM })
  }
  return [...out.values()]
}
export const between = (a: number, b: number): Range => ({ fromM: Math.min(a, b), toM: Math.max(a, b) })
/** 接触网的支点落在岔口里、两股已经合上的，就用本线的线，两根线才接得上 */
export const joinOf = (forks: readonly Fork[], frame: TrackFrame, mate: Mate, wireAt: (m: number) => Vec3) => (m: number): Vec3 | null => (
  forks.some(({ edgeM, wireM }) => { const { fromM, toM } = between(edgeM, wireM); return m >= fromM && m <= toM }) && Math.abs(lateralOf(frame, mate, m)) <= WIRE_MEET_M ? wireAt(m) : null)
/** 岔口里那一截轨道的线：照对向的，低一点点 */
export function forkFrame(frame: TrackFrame, { edgeM, meetM }: Fork): TrackFrame {
  return {
    ...between(edgeM, meetM),
    at(m) {
      const own = frame.at(m), byM = SUNK_M * Math.min(1, Math.abs(m - edgeM) / LEVEL_M), low = ([x, y, z]: Vec3): Vec3 => [x, y - byM, z]
      return { ...own, y: own.y - byM, place: (across, height) => low(own.place(across, height)), placeOnTrack: (across, height) => low(own.placeOnTrack(across, height)) }
    },
  }
}
