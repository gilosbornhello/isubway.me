import { isShanghai } from '../line/city-facts.ts'
import type { GateRowId } from '../line/gate-gaps.ts'
import type { PlatformGate } from '../line/metro-gates.ts'
import type { StationLevel, StationStyle } from '../line/station-styles.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { boardMarksOf, isIslandLook, isTrough, PLATFORM_TOP, platformSides, reachOf, type ExteriorPath, type StopLook } from './exterior-path.ts'
import { clearOf } from './rail-clear.ts'
import type { Range } from './frame.ts'
import { railAtOf } from './rail-gauge.ts'
import { clearAt } from './rail-mouths.ts'
import { mateEdgeM, type Mate } from './rail-mate.ts'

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
  const inside = (own: RouteGeometry, at: number) => (own.loop ? at : Math.max(0, Math.min(own.endM, at)))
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

/** stand 是立在柱子之间的灯箱、线路图和消防柜，只有身后没有实墙的站台才放 */
export type BlockKind = 'stair' | 'lift' | 'room' | 'bench' | 'post' | 'stand'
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
  /** 岛的远边从哪里起才铺满：尾端有场线插进来的，那一小截窄一条 */
  readonly tailM: number
  readonly stopM: number
  readonly middleM: number
  readonly design: StopDesign
  readonly look: StopLook
  readonly isUnder: boolean
  /** 正在下坡进洞的站：挡墙夹着，只有窄站台，层次照原来的画 */
  readonly isNarrow: boolean
  /** 站台门，没有就不画 */
  readonly gate: PlatformGate | null
  /** 先不画的几排站台门，见 gate-gaps.ts */
  readonly bare: readonly GateRowId[]
  /** 胶轮车的走行带 */
  readonly isGuideway: boolean
  /** 钢轨中心离轨道中线多远，跟轨距走 */
  readonly railAtM: number
  readonly topM: number
  readonly sides: readonly HallSide[]
  /** 对向轨道，或者站里挨着站台的另一股，照资料的中线画，站台边、对面的站台跟着它弯。没有就是示意的直轨 */
  readonly mate: Pick<Mate, 'frame' | 'offsetAt'> | null
  /** 另一条轨道的中线，左边为负。只有画了才有 */
  readonly trackM: number | null
  /** 对面那座站台，只有露天侧式站有 */
  readonly across: { readonly side: -1 | 1; readonly nearM: number; readonly farM: number; readonly toM: number; readonly roof: Range } | null
  /** 站里其余几股各在哪，站房让到它们外面 */
  readonly idleM: readonly number[]
  /** 右边再外一条越行线 */
  readonly bypassM: number | null
  /** 地下站轨道正上方的顶离轨面，照这条线的接触线留 */
  readonly trackRoofM: number
  /** 地面在轨面以上多高，高架为负 */
  footAt(m: number): number
}

/** 站台多宽：地下岛、地下侧、露天侧、坡道上的窄站台；露天岛没有合适的轨道位置时用 openIsland */
const FAR_M = { underIsland: 9.4, underSide: 7.2, openSide: 6.6, narrow: 5.6, openIsland: 9.6 } as const
const MATE_M = { islandFrom: 9.5, islandTo: 15.8, sideFrom: 3.7, sideTo: 5 } as const
/** 一岛两侧的侧式站台宽 7 m（公开二手，见 research/maglev.json 的龙阳路站台尺寸）。岛的两边照本站台的边距让开，比资料的 8.28 m 略窄 */
const TWIN_SIDE_M = 7
/** 对面那座站台多宽 */
const ACROSS_M = 4.8
/** 黄线后面留给候车和走路的地方，任何东西都在它外面 */
const CLEAR_M = 4.45
/** 岛的尾端让场线的那一截窄多少 */
export const TAIL_M = 2.2
/** 场线从站台边那股岔开这么多，才算占着站台 */
const CLOSE_M = 0.2
/** 柱子落在这个间距上 */
export const BAY_M = 4.8
const POST_BAYS = 2
const STAND_M = { longM: 1.5, halfM: 0.16 } as const
/** 右边的站棚给跟车镜头让开车头两节 */
const CHASE = { mostM: 48, share: 0.42 } as const

/** 对向轨道挨得近，岛只剩一条的站 */
export const isSlimIsland = ({ nearM, farM, isIsland }: Pick<HallSide, 'nearM' | 'farM' | 'isIsland'>): boolean => isIsland && farM - nearM < 6
const apart = (a: Range, b: Range, gapM: number) => a.toM + gapM <= b.fromM || b.toM + gapM <= a.fromM

/** 中间一段是直梯或候车室，两边对称各一座楼梯，柱子和长椅填进剩下的地方 */
function blocksFor(hall: Range & { readonly middleM: number; readonly stopM: number }, side: Pick<HallSide, 'side' | 'nearM' | 'farM' | 'isIsland' | 'roof'>, style: StationStyle, boardsM: readonly number[], isUnder: boolean, isNarrow: boolean): Block[] {
  const lengthM = hall.toM - hall.fromM, { farM, nearM, isIsland } = side, middleM = hall.middleM, blocks: Block[] = [], isSlim = isSlimIsland(side)
  const width = isIsland ? Math.min(2.6, farM - nearM - 5.5) : Math.min(2, farM - 0.1 - CLEAR_M - (isNarrow ? 0 : 0.6)), centre = isIsland ? (nearM + farM) / 2 : farM - 0.1 - width / 2
  const across = { nearM: Math.max(CLEAR_M, centre - width / 2), farM: centre + width / 2 }
  const stairM = Math.min(11, lengthM * 0.2), offM = lengthM * (0.24 + 0.04 * style.seed)
  // 窄岛上只摆得下一排柱子
  if (!isSlim) for (const sign of [-1, 1]) {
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
  if (isSlim) { /* 没有地方 */ } else if (isRoomy) put('room', middleM - 6, 12, across.nearM, across.farM)
  else put('lift', middleM - 1.1, 2.2, Math.max(5.1, centre - 1), Math.min(farM - 0.1, Math.max(5.1, centre - 1) + 2))
  const postAt = isIsland ? centre : CLEAR_M + 0.25, half = style.post === 'round' ? 0.3 : 0.25, covered = isUnder ? hall : side.roof
  if (style.post !== 'none') for (let k = -20; k <= 20; k++) {
    const at = middleM + (k + 0.5) * BAY_M * POST_BAYS
    if (at - half > covered.fromM && at + half < covered.toM) put('post', at - half, half * 2, postAt - Math.min(half, 0.25), postAt + half)
  }
  if (isSlim) return blocks
  // 上海站台窄的，长椅也窄一点，让出黄线后的通道
  const benchAt = isIsland ? centre : farM - 0.65, benchM = isShanghai() ? Math.max(0.3, Math.min(0.42, benchAt - 4.41)) : 0.42
  for (let k = -20; k <= 20; k++) {
    put('bench', middleM + k * BAY_M * POST_BAYS * 1.5 + 6.2 * Math.sign(k || 1) - 0.9, 1.8, benchAt - benchM, benchAt + benchM)
  }
  // 停稳后驾驶室前面那一小截站台上也放一条，坐在车里才看得见站台上有什么
  if (!isUnder && !isNarrow) put('bench', hall.stopM + 6.4, 1.8, benchAt - benchM, benchAt + benchM)
  if (isIsland || (!isUnder && style.wall === 'rail')) for (let k = -20; k <= 20; k++) {
    const standAt = isIsland ? centre : farM - 0.28, long = STAND_M.longM
    put('stand', middleM + k * BAY_M - long / 2, long, standAt - STAND_M.halfM, standAt + STAND_M.halfM)
  }
  return blocks
}

/** 地下站的顶：站台上方的垂板底，和垂板在站台边里多远 */
export const SOFFIT = { lowM: 4.6, aheadM: 0.6 } as const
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
  const { behindM, aheadM } = reachOf(path, index), fromM = stopM - behindM, toM = stopM + aheadM, middleM = (fromM + toM) / 2, { style, mateM } = design
  const footAt = (m: number) => path.groundY - path.frame.at(m).y, nearM = path.berth?.nearM ?? PLATFORM_TOP.nearM, lengthM = (look.longest ?? path.berth)?.lengthM ?? behindM
  const samples = Array.from({ length: Math.ceil((toM - fromM) / 3) + 1 }, (_, i) => Math.min(toM, fromM + i * 3))
  const deep = samples.filter((m) => footAt(m) > 1.2), isNarrow = samples.some((m) => isTrough(path, m)), isUnder = !isNarrow && deep.length === samples.length
  const own = platformSides(path, index), isMate = look.form === 'same-level', at = own[0] ?? -1
  // 站里有好几股的，站台挨着的是最近的一股，不一定是对向
  const idle = isUnder ? null : path.besides?.stopAt({ fromM, toM }, { sides: own, isIsland: isIslandLook(look, own) }, nearM) ?? null, facing = isUnder ? null : path.mate?.stopAt(index, stopM) ?? null
  const isIdle = idle !== null && (!facing || facing.kind === 'clear' || idle.stop.leastM < facing.leastM), mated = isIdle ? idle.stop : facing, isAcross = !isNarrow && mated?.kind === 'across', isBetween = !isNarrow && mated?.kind === 'island'
  const isIsland = isBetween || (!isNarrow && isIslandLook(look, own))
  const awayM = mateM === null ? 0 : mateM * at, islandM = awayM >= MATE_M.islandFrom && awayM <= MATE_M.islandTo ? awayM - nearM : FAR_M.openIsland
  const farM = isNarrow ? FAR_M.narrow : isIsland ? (isUnder ? FAR_M.underIsland : isBetween ? mated.leastM - mateEdgeM(nearM) : isMate ? FAR_M.openIsland : islandM) : isUnder ? FAR_M.underSide : FAR_M.openSide
  // 一岛两侧：除了停靠的这座，岛或者外侧那座也在，对向轨道外面还有一座
  const twin = look.isTwin && !isUnder && !isNarrow ? facing : null
  const boardsM = boardMarksOf(path).map((mark) => stopM + mark), clearM = Math.min(CHASE.mostM, lengthM * CHASE.share)
  // 一岛两侧的龙阳路有整座大顶盖着（city-sights.json），站台上不另搭棚
  const roofOn = (side: -1 | 1): Range => (twin ? { fromM: stopM, toM: stopM } : { fromM: fromM + 2, toM: side > 0 ? stopM - clearM : toM - 2 })
  // 对向轨道从本站台外侧不远处过，站台收到它里面
  const fits = (side: number) => (mated && mated.kind !== 'blocked' && mated.offM * side > 0 ? Math.min(farM, mated.leastM - mateEdgeM(nearM)) : farM)
  const sideOf = (side: -1 | 1, isIsland: boolean, farM: number): HallSide => {
    const base = { side, nearM, farM, isIsland, roof: isUnder ? { fromM, toM } : roofOn(side) }
    return { ...base, blocks: blocksFor({ fromM, toM, middleM, stopM }, base, style, boardsM, isUnder, isNarrow) }
  }
  const sides = own.map((side) => sideOf(side, isIsland, twin && !isIsland ? nearM + TWIN_SIDE_M : fits(side)))
  if (twin) sides.push(sideOf(at === 1 ? -1 : 1, !isIsland, isIsland ? nearM + TWIN_SIDE_M : twin.leastM - mateEdgeM(nearM)))
  // 侧式站的两条轨道挨着，对面还有一座站台，都在开门的另一边。两侧都开门或者不清楚的，不替它编对面
  const isSide = own.length === 1 && !isIsland && !isUnder && !isNarrow && (!mated || isAcross), sideM = isAcross ? Math.abs(mated.offM) + mateEdgeM(nearM) - nearM : Math.max(MATE_M.sideFrom, Math.min(MATE_M.sideTo, Math.abs(mateM ?? MATE_M.sideFrom)))
  /** 对面的站台：场线从对向轨道上岔出来的地方收住 */
  const acrossOf = (side: -1 | 1, nearM: number, wideM: number): NonNullable<Hall['across']> => {
    const endM = clearAt(path.mouths, toM, -1, side, [nearM + CLOSE_M, nearM + wideM]), { fromM, toM: roofM } = roofOn(side)
    return { side, nearM, farM: nearM + wideM, toM: endM, roof: { fromM, toM: Math.min(roofM, endM) } }
  }
  /** 示意的对面站台会压到真的股道上，就不编它 */
  const isAcrossFree = isAcross || !((path.besides?.gapM(middleM, 0, at === 1 ? -1 : 1) ?? Infinity) < sideM + nearM + ACROSS_M + 2)
  // 对向轨道画不进站的，也不另外示意一条假的。岛的另一边是别的线、别的股道的，照旧示意；那边已经有一股照资料画了的，就不再示意
  const isMade = isIsland && mated?.kind !== 'blocked' && !(path.besides && path.besides.gapM(middleM, 0, at) < farM + nearM + 5)
  const hall: Hall = {
    fromM, toM, tailM: isIsland ? clearAt(path.mouths, fromM, 1, at, [farM - 1, farM - CLOSE_M]) : fromM, middleM, stopM, design, look, isUnder, isNarrow, gate: look.gate ?? null, bare: look.bareGates ?? [], isGuideway: path.berth?.isGuideway ?? false, railAtM: railAtOf(path), trackRoofM: clearOf(path).roofM, topM: PLATFORM_TOP.topM + (deep.length > 0 ? PLATFORM_TOP.deepM : 0), sides, footAt,
    mate: isAcross || isBetween ? (isIdle ? idle.beside : path.mate ?? null) : null, trackM: isBetween ? mated.offM : isMade ? at * (farM + nearM) : isAcross ? mated.offM : isSide && isAcrossFree ? -at * sideM : null, across: isSide && isAcrossFree ? acrossOf(at === 1 ? -1 : 1, sideM + nearM, ACROSS_M) : null,
    idleM: isUnder ? [] : path.besides?.list.flatMap((own) => own.offsetAt(middleM) ?? []) ?? [],
    bypassM: !isUnder && !idle && style.sights.includes('bypass') && isIsland && at === -1 ? 6.3 : null,
  }
  if (!twin) return hall
  return { ...hall, mate: path.mate ?? null, trackM: twin.offM, across: acrossOf(Math.sign(twin.offM) < 0 ? -1 : 1, Math.abs(twin.offM) + mateEdgeM(nearM), TWIN_SIDE_M) }
}

/** 环线上每圈各有一个停车点，取和这一段沾边的 */
export function hallsIn(path: ExteriorPath, { fromM, toM }: Range): Hall[] {
  const { lapM } = path
  return path.stopsM.flatMap((own, index) => {
    if (!path.looks?.[index]?.design) return []
    const { behindM, aheadM } = reachOf(path, index), firstLap = lapM ? Math.ceil((fromM - aheadM - own) / lapM) : 0, lastLap = lapM ? Math.floor((toM + behindM - own) / lapM) : 0, out: Hall[] = []
    for (let lap = firstLap; lap <= lastLap; lap++) {
      const stopM = own + lap * (lapM ?? 0)
      if (stopM + aheadM > fromM && stopM - behindM < toM) out.push(hallOf(path, index, stopM))
    }
    return out
  })
}
