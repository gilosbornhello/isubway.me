import type { Line, Provenance } from './schema.ts'
import type { RouteGeometry } from './shanghai-route.ts'

// 资料条上的四项：里程、限速、坡度、半径，各带等级。只算数，不写界面的话。

export type StripLevel = Provenance['level']
export type StripItem<T> = { readonly value: T; readonly level: Exclude<StripLevel, 'unknown'> } | { readonly value: null; readonly level: 'unknown' }
export interface Bend { /** null 是直线 */ readonly radiusM: number | null; readonly hand: 'left' | 'right' | null; readonly isEasing: boolean }
export interface StripReading {
  /** 从哪里量起：线路公布的里程，或沿地图轨道离这条交路的起点 */
  readonly from: 'line' | 'route'
  readonly mileageM: StripItem<number>
  readonly limitKmh: StripItem<number>
  /** 上坡为正，千分 */
  readonly gradient: StripItem<number>
  readonly bend: StripItem<Bend>
  /** 旁边画着国铁股道。unwritten：其中有地图没写接触网的。没有就不给 */
  readonly mainRail?: 'written' | 'unwritten' | null
}
/** 某个里程的限速和它的等级。没有资料就是 null */
export type LimitAt = (m: number) => { readonly kmh: number; readonly level: Exclude<StripLevel, 'unknown'> } | null

const UNKNOWN = { value: null, level: 'unknown' } as const
/** 没有写等级的不当成知道 */
const known = <T>(value: T, level: StripLevel): StripItem<T> => (level === 'unknown' ? UNKNOWN : { value, level })

/** 三站挑战：全部取自线路包。codeKmh 是现在的速度码 */
export function stripOfLine({ alignment, stations, profile, blocks, curves }: Pick<Line, 'alignment' | 'stations' | 'profile' | 'blocks' | 'curves'>, m: number, codeKmh: number): StripReading {
  const after = profile.value.findIndex(([at]) => at > m), [fromM, fromUp] = profile.value[after - 1] ?? [0, 0], [toM, toUp] = profile.value[after] ?? [0, 0]
  const curve = curves.find((own) => m >= own.fromM && m <= own.toM)
  return {
    from: 'line', mileageM: known(m, stations[0]?.centreM.level ?? 'unknown'), limitKmh: known(codeKmh, blocks.level),
    gradient: after > 0 && toM > fromM ? known((toUp - fromUp) / (toM - fromM) * 1000, profile.level) : UNKNOWN,
    bend: curve ? known({ radiusM: curve.radiusM, hand: curve.hand, isEasing: m < curve.fromM + curve.transitionM || m > curve.toM - curve.transitionM }, curve.level) : known({ radiusM: null, hand: null, isEasing: false }, alignment.level),
  }
}

/** 前后各看这么远。地图折线一节节转，看得太近会把小折角当急弯 */
const REACH_M = 60
/** 比这还大的弯当直线 */
const STRAIGHT_M = 3000
/** 折线量出来的半径误差大，取整到这么多 */
const ROUND_M = 50

/** 全网驾驶：里程和半径由地图轨道量出，都是推定。坡度没有资料；限速由 limitAt 给，不给就是未知。地图没画线形的那几段，半径也是未知 */
export function stripOfRoute({ poseAt, lengthM, loop, info }: Pick<RouteGeometry, 'poseAt' | 'lengthM' | 'loop' | 'info'>, m: number, limitAt: LimitAt | null = null): StripReading {
  const inside = (at: number): number => (loop ? at : Math.max(0, Math.min(lengthM, at))), from = inside(m - REACH_M), to = inside(m + REACH_M), startM = info.stops[0]?.m ?? 0
  const perM = to > from ? (poseAt(to).headingRad - poseAt(from).headingRad) / (to - from) : 0, radiusM = perM === 0 ? Infinity : 1 / Math.abs(perM), limit = limitAt?.(m) ?? null
  const gone = poseAt(inside(m)).m - startM
  return {
    from: 'route', mileageM: known(loop && gone < 0 ? gone + lengthM : gone, 'inferred'), limitKmh: limit ? known(limit.kmh, limit.level) : UNKNOWN, gradient: UNKNOWN,
    bend: info.unshaped?.some(([fromM, toM]) => m >= fromM && m <= toM) ? UNKNOWN : known(radiusM > STRAIGHT_M ? { radiusM: null, hand: null, isEasing: false } : { radiusM: Math.max(ROUND_M, Math.round(radiusM / ROUND_M) * ROUND_M), hand: perM > 0 ? 'right' as const : 'left' as const, isEasing: false }, 'inferred'),
  }
}
