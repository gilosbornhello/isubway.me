import type { StationLevel, StationStyle } from '../line/station-styles.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { boardMarksOf, isTrough, PLATFORM_TOP, platformSides, reachOf, type ExteriorPath, type StopLook } from './exterior-path.ts'
import type { Range } from './frame.ts'

// 一座站的布局：站台多宽，楼梯、直梯、柱子、长椅摆在哪。只算位置，不画；几何、乘客都照它来。
// 宽度、间距全是示意。布局按站台中点前后对称，从哪个方向进站看到的都一样。

/** 一座站的造型，加上对面轨道在哪 */
export interface StopDesign {
  readonly style: StationStyle
  /** 反方向的轨道离本线中线多远，左边为负。来自全网线形，不是实测；没有就是 null */
  readonly mateM: number | null
}
export interface StopLooks { lookOf(station: string): StopLook; styleOf?(station: string, level: StationLevel): StationStyle }

const sameStation = (a: string, b: string) => a.slice(a.indexOf('/')) === b.slice(b.indexOf('/'))
/** 反方向的线停车点前后取一串点，挑和本站站台中部齐平的一个，弯道上也准 */
function mateOf(route: RouteGeometry, opposite: RouteGeometry, station: string, m: number): number | null {
  const stop = opposite.info.stops.find((own) => sameStation(own.station, station))
  if (!stop) return null
  const inside = (own: RouteGeometry, at: number) => (own.loop ? at : Math.max(0, Math.min(own.lengthM, at)))
  const { x, z, headingRad } = route.poseAt(inside(route, m - 40)), sin = Math.sin(headingRad), cos = Math.cos(headingRad)
  let best = Infinity, lateral: number | null = null
  for (let by = -240; by <= 240; by += 4) {
    const pose = opposite.poseAt(inside(opposite, stop.m + by)), along = Math.abs((pose.x - x) * sin - (pose.z - z) * cos)
    if (along < best) { best = along; lateral = (pose.x - x) * cos + (pose.z - z) * sin }
  }
  return best < 6 ? lateral : null
}
/** 各站的侧和造型。looks 里没有造型就只有侧，和原来一样 */
export function designStops(route: RouteGeometry, opposite: RouteGeometry, heightAt: (m: number) => number, looks: StopLooks): StopLook[] {
  return route.info.stops.map(({ station, m }) => {
    const look = looks.lookOf(station), style = looks.styleOf?.(station, heightAt(m) < -3.5 ? 'under' : 'open')
    return style ? { ...look, design: { style, mateM: mateOf(route, opposite, station, m) } } : look
  })
}

export type BlockKind = 'stair' | 'lift' | 'room' | 'bench' | 'post'
/** 站台上占地方的东西。nearM、farM 是离本线中线多远，不分左右 */
export interface Block extends Range { readonly kind: BlockKind; readonly nearM: number; readonly farM: number; /** 楼梯口在哪一头 */ readonly mouthM?: number }
export interface HallSide {
  readonly side: -1 | 1
  readonly nearM: number; readonly farM: number
  /** 岛式：远的一边也是轨道 */
  readonly isIsland: boolean
  readonly blocks: readonly Block[]
  /** 站棚盖哪一段。地下是整段 */
  readonly roof: Range
}
export interface Hall extends Range {
  readonly stopM: number
  readonly middleM: number
  readonly design: StopDesign
  readonly look: StopLook
  readonly isUnder: boolean
  /** 正在下坡进洞的站：挡墙夹着，只有窄站台，层次照原来的画 */
  readonly isNarrow: boolean
  /** 胶轮车的走行带 */
  readonly isGuideway: boolean
  readonly topM: number
  readonly sides: readonly HallSide[]
  /** 另一条轨道的中线，左边为负。只有画了才有 */
  readonly trackM: number | null
  /** 对面那座站台，只有露天侧式站有 */
  readonly across: { readonly side: -1 | 1; readonly nearM: number; readonly farM: number; readonly roof: Range } | null
  /** 右边再外一条越行线 */
  readonly bypassM: number | null
  /** 地面在轨面以上多高，高架为负 */
  footAt(m: number): number
}

/** 站台多宽：地下岛、地下侧、露天侧、坡道上的窄站台；露天岛没有合适的轨道位置时用 openIsland */
const FAR_M = { underIsland: 9.4, underSide: 7.2, openSide: 6.6, narrow: 5.6, openIsland: 9.6 } as const
const MATE_M = { islandFrom: 9.5, islandTo: 15.8, sideFrom: 3.7, sideTo: 5 } as const
/** 黄线后面留给候车和走路的地方，任何东西都在它外面 */
const CLEAR_M = 4.45
/** 柱子落在这个间距上 */
export const BAY_M = 4.8
const POST_BAYS = 2
/** 右边的站棚给跟车镜头让开车头两节 */
const CHASE = { mostM: 48, share: 0.42 } as const

const apart = (a: Range, b: Range, gapM: number) => a.toM + gapM <= b.fromM || b.toM + gapM <= a.fromM

/** 中间一段是直梯或候车室，两边对称各一座楼梯，柱子和长椅填进剩下的地方 */
function blocksFor(hall: Range & { readonly middleM: number; readonly stopM: number }, side: Pick<HallSide, 'side' | 'nearM' | 'farM' | 'isIsland' | 'roof'>, style: StationStyle, boardsM: readonly number[], isUnder: boolean, isNarrow: boolean): Block[] {
  const lengthM = hall.toM - hall.fromM, { farM, nearM, isIsland } = side, middleM = hall.middleM, blocks: Block[] = []
  const width = isIsland ? Math.min(2.6, farM - nearM - 5.5) : Math.min(2, farM - 0.1 - CLEAR_M - (isNarrow ? 0 : 0.6)), centre = isIsland ? (nearM + farM) / 2 : farM - 0.1 - width / 2
  const across = { nearM: Math.max(CLEAR_M, centre - width / 2), farM: centre + width / 2 }
  const stairM = Math.min(11, lengthM * 0.2), offM = lengthM * (0.24 + 0.04 * style.seed)
  for (const sign of [-1, 1]) {
    const at = middleM + sign * offM, range = { fromM: at - stairM / 2, toM: at + stairM / 2 }
    blocks.push({ kind: 'stair', ...range, ...across, mouthM: sign > 0 ? range.fromM : range.toM })
  }
  if (isNarrow) return blocks
  const put = (kind: BlockKind, fromM: number, long: number, near: number, far: number) => {
    const next = { kind, fromM, toM: fromM + long, nearM: near, farM: far }
    // 高的东西不顶着站牌
    if (fromM < hall.fromM + 1 || next.toM > hall.toM - 1 || (near < 5.1 && kind !== 'bench' && boardsM.some((m) => !apart(next, { fromM: m, toM: m + 0.1 }, 0.5)))) return
    // 楼梯口前面留一块空地，人从通道拐进来不碰东西
    if (blocks.some(({ mouthM }) => mouthM !== undefined && !apart(next, { fromM: mouthM, toM: mouthM }, 0.9))) return
    if (blocks.every((own) => apart(next, own, 0.6) || own.farM <= near || far <= own.nearM)) blocks.push(next)
  }
  const isRoomy = style.sights.includes('waiting') || style.sights.includes('glasshouse')
  if (isRoomy) put('room', middleM - 6, 12, across.nearM, across.farM)
  else put('lift', middleM - 1.1, 2.2, Math.max(5.1, centre - 1), Math.min(farM - 0.1, Math.max(5.1, centre - 1) + 2))
  const postAt = isIsland ? centre : CLEAR_M + 0.25, half = style.post === 'round' ? 0.3 : 0.25, covered = isUnder ? hall : side.roof
  if (style.post !== 'none') for (let k = -20; k <= 20; k++) {
    const at = middleM + (k + 0.5) * BAY_M * POST_BAYS
    if (at - half > covered.fromM && at + half < covered.toM) put('post', at - half, half * 2, postAt - Math.min(half, 0.25), postAt + half)
  }
  for (let k = -20; k <= 20; k++) {
    const benchAt = isIsland ? centre : farM - 0.65
    put('bench', middleM + k * BAY_M * POST_BAYS * 1.5 + 6.2 * Math.sign(k || 1) - 0.9, 1.8, benchAt - 0.42, benchAt + 0.42)
  }
  return blocks
}

const known = new WeakMap<ExteriorPath, Map<string, Hall>>()
/** 第 index 座站，停车点在 stopM（环线上每圈各有一个）。没有造型的站不能问 */
export function hallOf(path: ExteriorPath, index: number, stopM: number): Hall {
  const all = known.get(path) ?? new Map<string, Hall>(), key = `${index} ${stopM}`, own = all.get(key) ?? layOut(path, index, stopM)
  known.set(path, all)
  all.set(key, own)
  return own
}
function layOut(path: ExteriorPath, index: number, stopM: number): Hall {
  const look = path.looks?.[index], design = look?.design
  if (!look || !design) throw new Error(`第 ${index} 座站没有造型`)
  const { behindM, aheadM } = reachOf(path), fromM = stopM - behindM, toM = stopM + aheadM, middleM = (fromM + toM) / 2, { style, mateM } = design
  const footAt = (m: number) => path.groundY - path.frame.at(m).y, nearM = path.berth?.nearM ?? PLATFORM_TOP.nearM, lengthM = path.berth?.lengthM ?? behindM
  const samples = Array.from({ length: Math.ceil((toM - fromM) / 3) + 1 }, (_, i) => Math.min(toM, fromM + i * 3))
  const deep = samples.filter((m) => footAt(m) > 1.2), isNarrow = samples.some((m) => isTrough(path, m)), isUnder = !isNarrow && deep.length === samples.length
  const own = platformSides(path, index), isMate = look.form === 'same-level', at = own[0] ?? -1
  const isIsland = own.length === 1 && !isNarrow && (look.berth ? look.berth === 'island' : at === -1 || isMate)
  const awayM = mateM === null ? 0 : mateM * at, islandM = awayM >= MATE_M.islandFrom && awayM <= MATE_M.islandTo ? awayM - nearM : FAR_M.openIsland
  const farM = isNarrow ? FAR_M.narrow : isIsland ? (isUnder ? FAR_M.underIsland : isMate ? FAR_M.openIsland : islandM) : isUnder ? FAR_M.underSide : FAR_M.openSide
  const boardsM = boardMarksOf(path).map((mark) => stopM + mark), clearM = Math.min(CHASE.mostM, lengthM * CHASE.share)
  const roofOn = (side: -1 | 1): Range => ({ fromM: fromM + 2, toM: side > 0 ? stopM - clearM : toM - 2 })
  const sides = own.map((side): HallSide => {
    const base = { side, nearM, farM, isIsland, roof: isUnder ? { fromM, toM } : roofOn(side) }
    return { ...base, blocks: blocksFor({ fromM, toM, middleM, stopM }, base, style, boardsM, isUnder, isNarrow) }
  })
  // 侧式站的两条轨道挨着，对面还有一座站台，都在开门的另一边。两侧都开门或者不清楚的，不替它编对面
  const isSide = own.length === 1 && !isIsland && !isUnder && !isNarrow, sideM = Math.max(MATE_M.sideFrom, Math.min(MATE_M.sideTo, Math.abs(mateM ?? MATE_M.sideFrom)))
  return {
    fromM, toM, middleM, stopM, design, look, isUnder, isNarrow, isGuideway: path.berth?.isGuideway ?? false, topM: PLATFORM_TOP.topM + (deep.length > 0 ? PLATFORM_TOP.deepM : 0), sides, footAt,
    trackM: isIsland ? at * (farM + nearM) : isSide ? -at * sideM : null, across: isSide ? { side: at === 1 ? -1 : 1, nearM: sideM + nearM, farM: sideM + nearM + 4.8, roof: roofOn(at === 1 ? -1 : 1) } : null,
    bypassM: !isUnder && style.sights.includes('bypass') && isIsland && at === -1 ? 6.3 : null,
  }
}

/** 环线上每圈各有一个停车点，取和这一段沾边的 */
export function hallsIn(path: ExteriorPath, { fromM, toM }: Range): Hall[] {
  const { behindM, aheadM } = reachOf(path), { lapM } = path
  return path.stopsM.flatMap((own, index) => {
    if (!path.looks?.[index]?.design) return []
    const firstLap = lapM ? Math.ceil((fromM - aheadM - own) / lapM) : 0, lastLap = lapM ? Math.floor((toM + behindM - own) / lapM) : 0, out: Hall[] = []
    for (let lap = firstLap; lap <= lastLap; lap++) {
      const stopM = own + lap * (lapM ?? 0)
      if (stopM + aheadM > fromM && stopM - behindM < toM) out.push(hallOf(path, index, stopM))
    }
    return out
  })
}
