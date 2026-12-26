import type { Cut } from '../core/metro-traffic.ts'
import type { DoorSide } from '../line/metro-doors.ts'
import type { LimitMark } from './rail-signs.ts'
import type { PowerKind } from '../line/metro-power.ts'
import type { PierMoves } from '../line/pier-plan.ts'
import { createSampleLink } from '../line/shanghai-sample.ts'
import type { RouteGeometry, ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Line } from '../line/schema.ts'
import { HEIGHT_M } from './city-heights.ts'
import { createTrackFrame, type Range, type Section, type TrackFrame, type Vec3 } from './frame.ts'
import type { Besides } from './rail-beside.ts'
import { createMate, type Mate } from './rail-mate.ts'
import { hallsOf, ISLAND } from './station.ts'
import type { StopDesign } from './station-hall.ts'

// 车外要用的线路：驾驶段照驾驶线形，其余照全网线形；路面在哪、哪里是站、剖口开多宽。

export interface ExteriorPath {
  readonly frame: TrackFrame
  /** 路面在这条线的坐标里多高。埋深没有资料，是示意 */
  readonly groundY: number
  /** 驾驶画面自己画了站厅的范围，剖口要让出整个大厅 */
  readonly halls: readonly Range[]
  /** 只知道停在哪里的站，画示意站台 */
  readonly stopsM: readonly number[]
  /** 这一段的隧道和钢轨已经由驾驶画面画了，不重复画 */
  readonly drawn: Range | null
  /** 这里的轨道另有大桥托着，不画普通的桥面和桥墩 */
  readonly carries?: (at: { readonly x: number; readonly z: number }) => boolean
  /** 那座桥的桁架隔多远一根竖杆。给了，车在里面时才一明一暗 */
  readonly trussPanelM?: number
  /** 哪几根桥墩要让开街道和国铁，见 line/pier-plan.ts。不给就都照等距立 */
  readonly piers?: PierMoves
  /** 轨道跨过水面的几段。贴着地的画成小桥，不给就照路基铺过去 */
  readonly waters?: readonly Range[]
  /** 环线一圈多长 */
  readonly lapM?: number
  /** 站台、走行面跟着哪列车。不给就是原来那列 8 节示意车 */
  readonly berth?: Berth
  /** 与 stopsM 一一对应。不给就两侧都画一样的示意站台 */
  readonly looks?: readonly StopLook[]
  /** 怎么供电。不给就不画接触网、第三轨，车上也没有受电弓、集电靴 */
  readonly supply?: PowerKind
  /** 对向轨道。不给就只画自己这一股 */
  readonly mate?: Mate
  /** 站里没有车走的其余几股。没有这样的站就不给 */
  readonly besides?: Besides
  /** 共用对向轨道的另一条线：它自己的中线，和换到反方向交路上的里程。3、4 号线才有 */
  readonly beside?: { readonly frame: TrackFrame; thereOf(m: number): number }
  /** 露天支柱立在这条中线的哪一侧、哪里立不下。不给就立在右边，站台边不立 */
  readonly masts?: { sideAt(m: number): -1 | 1; isFree?(m: number): boolean }
  /** 限速从哪里变成多少，立限速牌用。不给就不立 */
  readonly limits?: readonly LimitMark[]
  /** 列车从不开门：右侧车门和车身画在一起，少一次绘制 */
  readonly isShut?: boolean
}
/** 一座站画成什么样 */
export interface StopLook {
  /** 站台在行车方向的哪一侧。null 是没有资料，两侧都画 */
  readonly side: DoorSide | null
  /** 本线的颜色，如 0xd98a1f。给了才有色带、柱子、长椅和灯 */
  readonly colour?: number
  /** same-level 是同层对面还有一条线的轨道；fan-roof 是折扇屋顶。只用在露天的站 */
  readonly form?: 'same-level' | 'fan-roof'
  /** 停的是岛式还是侧式站台，照站台形式资料。没有就按开门侧画示意：开左画岛，开右画侧 */
  readonly berth?: 'island' | 'side'
  /** 对面那条线的颜色 */
  readonly mateColour?: number
  /** 这座站的造型。给了就由 exterior-halls.ts 画站厅、站棚和站楼 */
  readonly design?: StopDesign
}
/** 示意站台：没有指定列车时的边，站台面高度。地下的剖切面正好和站台齐平，抬高一点，免得两层抢着画 */
export const PLATFORM_TOP = { nearM: 1.65, topM: 1.05, deepM: 0.1 } as const
/** 第 index 座站哪几侧有站台，-1 是左 */
export function platformSides({ looks }: Pick<ExteriorPath, 'looks'>, index: number): readonly (-1 | 1)[] {
  const side = looks?.[index]?.side
  return side === 'left' ? [-1] : side === 'right' ? [1] : [-1, 1]
}
/** 一列车停靠要的地方 */
export interface Berth {
  readonly lengthM: number
  /** 示意站台从停车点往后、往前多长 */
  readonly behindM: number; readonly aheadM: number
  /** 站台边离轨道中线 */
  readonly nearM: number
  /** 胶轮车：两条混凝土带加中间的导向梁，没有钢轨 */
  readonly isGuideway: boolean
}
/** 车身到站台边的空，与原来的示意站台相同 */
const PLATFORM_GAP_M = 0.15
/** 前面至少留这么长。站牌立在站台前头，车再短也不能贴到眼前，不然字出了车窗，或被左边的窗柱挡住 */
const LEAST_AHEAD_M = 10
export const berthOf = ({ lengthM, widthM, isTyred }: { readonly lengthM: number; readonly widthM: number; readonly isTyred: boolean }): Berth =>
  ({ lengthM, behindM: Math.ceil(lengthM) + 4, aheadM: Math.max(LEAST_AHEAD_M, Math.min(18, Math.round(lengthM / 10))), nearM: widthM / 2 + PLATFORM_GAP_M, isGuideway: isTyred })

const SLOPE_REACH_M = 10
const wrap = (rad: number) => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI))

function sectionAt(x: number, y: number, z: number, heading: number, slope: number): Section {
  const east = Math.cos(heading), south = Math.sin(heading)
  const place = (lateral: number, height: number): Vec3 => [x + east * lateral, y + height, z + south * lateral]
  return { x, y, z, heading, slope, cant: 0, place, placeOnTrack: place }
}

/** 全网的一条交路。超出起终点时照端点的方向直着延伸，折返时整列车才摆得开 */
export function createRoutePath(route: RouteGeometry, heightAt: (m: number) => number, berth?: Berth, looks?: readonly StopLook[]): ExteriorPath {
  const { lengthM, loop, info } = route
  const yAt = (m: number) => heightAt(loop ? m - Math.floor(m / lengthM) * lengthM : Math.max(0, Math.min(lengthM, m)))
  return {
    groundY: 0, halls: [], stopsM: info.stops.map(({ m }) => m), drawn: null, ...(loop && { lapM: lengthM }), ...(berth && { berth }), ...(looks && { looks }),
    frame: {
      fromM: loop ? -Infinity : -400, toM: loop ? Infinity : lengthM + 400,
      at(m) {
        const inside = loop ? m : Math.max(0, Math.min(lengthM, m)), { x, z, headingRad } = route.poseAt(inside), pastM = m - inside
        return sectionAt(x + Math.sin(headingRad) * pastM, yAt(m), z - Math.cos(headingRad) * pastM, headingRad, Math.atan((yAt(m + SLOPE_REACH_M) - yAt(m - SLOPE_REACH_M)) / (2 * SLOPE_REACH_M)))
      },
    },
  }
}

const nameOf = (station: string) => station.slice(station.indexOf('/'))
/** 给一条交路配上对向轨道：中线用反方向交路自己的，不是把本线平移过去 */
export function withMate(path: ExteriorPath, route: RouteGeometry, opposite: RouteGeometry, oppositeHeightAt: (m: number) => number): ExteriorPath {
  const there = new Map(opposite.info.stops.map(({ station, m }) => [nameOf(station), m])), { looks, lapM } = path
  const mate = createMate(path, createRoutePath(opposite, oppositeHeightAt).frame, {
    lengthM: route.lengthM, oppositeM: opposite.lengthM, reach: reachOf(path), nearM: path.berth?.nearM ?? PLATFORM_TOP.nearM,
    pairs: route.info.stops.flatMap(({ station, m }) => { const at = there.get(nameOf(station)); return at === undefined || (lapM !== undefined && m >= lapM) ? [] : [[m, at] as const] }),
    platformsOf: (index) => { const sides = platformSides(path, index), look = looks?.[index]; return { sides, isIsland: isIslandLook(look, sides) } },
  })
  // 本线的支柱立在右边；对向轨道若在右边（靠左行车的城市），就换到左边
  return { ...path, mate, masts: { sideAt: (m) => ((mate.offsetAt(m) ?? -1) > 0 ? -1 : 1) } }
}
/** 另一条线在对向轨道上的里程：两条线都停的站当作对照点，中间按比例，两头照直往外数 */
export function besideOf(route: RouteGeometry, heightAt: (m: number) => number, opposite: RouteGeometry): NonNullable<ExteriorPath['beside']> {
  const there = new Map(opposite.info.stops.map(({ station, m }) => [nameOf(station), m])), marks = route.info.stops.flatMap(({ station, m }) => { const at = there.get(nameOf(station)); return at === undefined ? [] : [[m, at] as const] })
  return {
    frame: createRoutePath(route, heightAt).frame,
    thereOf(anyM) {
      const [first = [0, 0] as const] = marks, last = marks.at(-1) ?? first, m = route.loop ? anyM - Math.floor(anyM / route.lengthM) * route.lengthM : anyM, next = marks.findIndex(([own]) => own >= m), a = marks[next - 1], b = marks[next]
      return a && b ? a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0]) : b ? first[1] + m - first[0] : last[1] + m - last[0]
    },
  }
}
/**
 * 对向的车走不过去的几段：站台上没有画轨道的，和两股道是同一股的（单线终点、上下叠着的）。车在断口前收住，过了断口再接着开。
 * 键是反方向交路的第几站。洞里看不到对向的车，不用管。trainM 是对向的车多长
 */
export function mateBreaks({ mate, stopsM, frame, groundY, lapM }: ExteriorPath, route: RouteGeometry, opposite: RouteGeometry, trainM: number): ReadonlyMap<number, Cut> {
  const out = new Map<number, Cut>(), stops = opposite.info.stops, holes: Range[] = []
  if (!mate) return out
  const depthAt = (m: number): number => groundY - frame.at(m).y
  stopsM.forEach((stopM, index) => { const stop = mate.stopAt(index, stopM); if (stop?.kind === 'blocked' && depthAt(stopM) <= TROUGH.deepM) holes.push(stop) })
  // 环线没有共用一股的地方
  for (let m = 0; lapM === undefined && m <= route.lengthM; m += ONE_STEP_M) {
    const one = mate.oneAt(m)
    if (!one) continue
    let fromM = Infinity, toM = -Infinity
    for (let at = Math.max(0, one.fromM); at <= Math.min(route.lengthM, one.toM); at += 6) if (depthAt(at) <= SIGHT_M) { fromM = Math.min(fromM, at); toM = at }
    if (fromM <= toM) holes.push({ fromM: fromM - ONE_ROOM_M, toM: toM + 6 + ONE_ROOM_M })
    m = one.toM
  }
  // 由远到近，正是对向开过来的次序。挨得太近、站不下一列车的并成一段
  const wide = holes.sort((a, b) => b.toM - a.toM).reduce<Range[]>((all, hole) => { const last = all.at(-1); return last && last.fromM - hole.toM < trainM + 2 * BREAK_ROOM_M ? [...all.slice(0, -1), { fromM: Math.min(last.fromM, hole.fromM), toM: last.toM }] : [...all, hole] }, [])
  for (const { fromM, toM } of wide) {
    const inM = mate.thereOf(toM + BREAK_ROOM_M) ?? 0, outM = (mate.thereOf(fromM - BREAK_ROOM_M) ?? opposite.lengthM) + trainM, inside = stops.flatMap(({ m }, i) => (m > inM && m < outM ? [i] : []))
    // 一座站都不在里面，就借旁边最近的一站停着等
    const awayM = (m: number) => (m <= inM ? inM - m : m - outM), nearest = stops.reduce((best, { m }, i) => (awayM(m) < awayM(stops[best]?.m ?? Infinity) ? i : best), 0)
    const own = { first: inside[0] ?? nearest, last: inside.at(-1) ?? nearest }
    let cut = { inM: Math.min(inM, stops[own.first]?.m ?? inM), outM: Math.max(outM, stops[own.last]?.m ?? outM) }
    // 两处断口用到同一座站，就从前一处收住，到后一处以外再开
    for (const [first, { toStop: last = first, ...known }] of [...out]) {
      if (last < own.first || first > own.last) continue
      out.delete(first)
      own.first = Math.min(own.first, first)
      own.last = Math.max(own.last, last)
      cut = { inM: Math.min(cut.inM, known.inM), outM: Math.max(cut.outM, known.outM) }
    }
    out.set(own.first, own.last > own.first ? { ...cut, toStop: own.last } : cut)
  }
  return out
}
/** 同一股的一段最短也有几十米，隔这么远看一眼不会漏 */
const ONE_STEP_M = 24
/** 两股交叉的地方里程换算不准，同一股的一段两头再多让这么远 */
const ONE_ROOM_M = 10
/** 比路面低这么多以内的车还看得见，见 exterior-others.ts */
export const SIGHT_M = 6.2
/** 离轨道尽头再留这么远 */
const BREAK_ROOM_M = 4
/** 按岛式画：资料说是岛式；没有资料时开左门的画岛，同层对面还有一条线的也是岛 */
export const isIslandLook = (look: StopLook | undefined, sides: readonly (-1 | 1)[]): boolean =>
  sides.length === 1 && (look?.berth ? look.berth === 'island' : sides[0] === -1 || look?.form === 'same-level')

/** 正在开的三站：里面就是驾驶室看到的那条线，里程也相同；两头用对照表接到全网的 1 号线上 */
export function createDrivePath(line: Line, network: ShanghaiNetwork, routes: ShanghaiRoutes): ExteriorPath {
  const frame = createTrackFrame(line), link = createSampleLink(line, network, routes), { fromM, toM } = frame
  let highest = -Infinity
  for (let m = fromM; m <= toM; m += 20) highest = Math.max(highest, frame.at(m).y)
  const outside = (m: number): Section => {
    const endM = m < fromM ? fromM : toM, end = frame.at(endM), base = link.poseAt(link.toRouteM(endM)), { x, z, headingRad } = link.poseAt(Math.max(0, Math.min(link.route.lengthM, link.toRouteM(endM) + m - endM)))
    return sectionAt(x, end.y, z, end.heading + wrap(headingRad - base.headingRad), 0)
  }
  return {
    groundY: highest - HEIGHT_M.underground, halls: hallsOf(line).map(({ fromM: from, toM: to }) => ({ fromM: from, toM: to })), stopsM: [], drawn: { fromM, toM },
    frame: { fromM: fromM - 2000, toM: toM + 2000, at: (m) => (m >= fromM && m <= toM ? frame.at(m) : outside(m)) },
  }
}

// ---- 剖口 ----

/** 剖口上宽下窄：斜着看下去，视线才够得到钢轨 */
const SLOT = { topM: 13.5, footM: 5.5 } as const
/** 站厅外墙再让开一点 */
const HALL = { leftM: ISLAND.farWallM - 0.5, rightM: 3.5, batterM: 5.5, blendM: 24 } as const

/** 轨面刚低过路面时先走敞开的引道，两面挡墙；埋到 deepM 才进洞，那时管片顶已经在路面以下。尺寸是示意 */
export const TROUGH = { deepM: 5, wallM: 2.75, stationWallM: 5.75, thickM: 0.35, cellM: 6 } as const
/** 没有指定列车时，示意站台从停车点往后、往前多长 */
export const PLATFORM_REACH = { behindM: 190, aheadM: 18 } as const
export const reachOf = ({ berth }: ExteriorPath): Pick<Berth, 'behindM' | 'aheadM'> => berth ?? PLATFORM_REACH
/** 站牌立在停车点前后这几处，正面朝来车。字由 exterior-boards.ts 贴上去 */
export const BOARD = { marksM: [11, -45, -115], lateral: 3.7, halfM: 1.3, bottomM: 2.75, topM: 3.55 } as const
/** 有造型的站，站牌下面有人走，抬高到不碰头 */
export const boardHeightOf = ({ looks }: ExteriorPath, index: number): { readonly bottomM: number; readonly topM: number } => {
  const by = looks?.[index]?.design ? 0.32 : 0
  return { bottomM: BOARD.bottomM + by, topM: BOARD.topM + by }
}
/** 短站台上放得下的那几处 */
export function boardMarksOf(path: ExteriorPath): number[] {
  const { behindM, aheadM } = reachOf(path)
  return BOARD.marksM.map((m) => Math.min(m, aheadM - 2)).filter((m) => m > 4 - behindM)
}
/** 进洞以后，坡口用这么深的一段从引道宽度张开 */
const SPREAD_M = 2.5
/** 按 6 m 一格判断，画线路和揭路面用的是同一处分界 */
export function isTrough({ frame, groundY, drawn }: ExteriorPath, m: number): boolean {
  if (drawn) return false
  const depthM = groundY - frame.at((Math.floor(m / TROUGH.cellM) + 0.5) * TROUGH.cellM).y
  return depthM > 0 && depthM < TROUGH.deepM
}
/** 这一格挨着站台没有。有站正好在坡道上，挡墙要让到站台外面 */
export function isByPlatform(path: ExteriorPath, m: number): boolean {
  const fromM = Math.floor(m / TROUGH.cellM) * TROUGH.cellM, { stopsM, lapM } = path, { behindM, aheadM } = reachOf(path)
  return stopsM.some((stopM) => {
    const nearM = lapM === undefined ? stopM : stopM + Math.round((m - stopM) / lapM) * lapM
    return fromM + TROUGH.cellM > nearM - behindM && fromM < nearM + aheadM
  })
}
/** 引道挡墙内侧离中线多远 */
export const troughWallM = (path: ExteriorPath, m: number): number => (isByPlatform(path, m) ? TROUGH.stationWallM : TROUGH.wallM)
/** 旁边一股离挡墙这么近，就和它们同在一条引道里：中间最多隔一座岛式站台 */
const TROUGH_REACH_M = 12
/** 站里其余的股道也在引道里的，挡墙让到它们外面 */
export function pastBesides({ besides }: ExteriorPath, m: number, [leftM, rightM]: readonly [number, number]): readonly [leftM: number, rightM: number] {
  if (!besides) return [leftM, rightM]
  const past = (wallM: number, side: -1 | 1): number => besides.list.flatMap((own) => (own.offsetAt(m) ?? 0) * side).filter((offM) => offM > 0).sort((a, b) => a - b).reduce((sum, offM) => (offM < sum + TROUGH_REACH_M ? Math.max(sum, offM + TROUGH.wallM) : sum), wallM)
  return [past(leftM, -1), past(rightM, 1)]
}
/** 左右两面挡墙内侧各离本线中线多远。两股道一起进洞时，对向那一侧让到它的外面 */
export function troughSidesM(path: ExteriorPath, m: number): readonly [leftM: number, rightM: number] {
  const wallM = troughWallM(path, m), offM = path.mate?.isShared(m) ? path.mate.offsetAt(m) ?? 0 : 0
  return pastBesides(path, m, [offM < 0 ? Math.max(wallM, TROUGH.wallM - offM) : wallM, offM > 0 ? Math.max(wallM, TROUGH.wallM + offM) : wallM])
}
/** 洞里并排的那根管子让剖口往它那边多开多少。站厅的外墙照原来的位置，离站台近了就收回来 */
export const PAIR = { mostM: 14, outerM: 3.4, blendM: 60 } as const
export function pairOffsetM(path: ExteriorPath, m: number): number | null {
  const offM = path.mate?.offsetAt(m) ?? null
  return offM === null || Math.abs(offM) > PAIR.mostM ? null : offM
}
const awayFromStopsM = ({ stopsM, lapM }: ExteriorPath, { behindM, aheadM }: Pick<Berth, 'behindM' | 'aheadM'>, m: number): number =>
  Math.min(...stopsM.map((stopM) => { const by = m - stopM - (lapM === undefined ? 0 : Math.round((m - stopM) / lapM) * lapM); return Math.max(-behindM - by, by - aheadM, 0) }))

/** 道床底比轨面低，轨面离路面还剩这么高时路面就得让开，不然草地从道砟里冒出来 */
const OPEN_ABOVE_M = 0.75
const smooth = (from: number, to: number, value: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }
export interface Slot {
  /** 路面上剖口的左右边，相对轨道中线 */
  readonly leftM: number; readonly rightM: number
  /** 坡脚的左右边 */
  readonly footLeftM: number; readonly footRightM: number
  /** 0 不挖，1 全开 */
  readonly open: number
}

export function slotOf(path: ExteriorPath, m: number): Slot {
  const { frame, groundY, halls } = path, depthM = groundY - frame.at(m).y, awayM = Math.min(Infinity, ...halls.map(({ fromM, toM }) => Math.max(fromM - m, m - toM, 0)))
  const hall = 1 - smooth(0, HALL.blendM, awayM - 1), mix = (tunnel: number, station: number) => tunnel + (station - tunnel) * hall
  // 挡墙厚度的一半压在路面底下，不留缝
  const wide = smooth(TROUGH.deepM, TROUGH.deepM + SPREAD_M, depthM), wallM = wide < 1 ? troughWallM(path, m) : 0, narrowM = wallM + TROUGH.thickM / 2, outerM = wallM + TROUGH.thickM
  const topM = narrowM + (SLOT.topM - narrowM) * wide, footM = outerM + (SLOT.footM - outerM) * wide
  // 对向那一侧多开出去的：引道里照挡墙，洞里照旁边那根管子
  const isOpen = depthM > (path.mate ? -OPEN_ABOVE_M : 0), pairM = path.mate && isOpen ? pairOffsetM(path, m) : null, apart = Math.abs(pairM ?? 0), sides = wide < 1 ? troughSidesM(path, m) : null
  const tubeM = pairM === null ? 0 : Math.max(0, apart + PAIR.outerM - SLOT.footM) * wide * smooth(0, PAIR.blendM, awayFromStopsM(path, reachOf(path), m)), isLeft = (pairM ?? -1) < 0
  const wallsM = sides && isOpen && (pairM !== null || path.besides) ? sides.map((own) => (own - wallM) * (1 - wide)) : [0, 0], moreLeftM = (wallsM[0] ?? 0) + (isLeft ? tubeM : 0), moreRightM = (wallsM[1] ?? 0) + (isLeft ? 0 : tubeM)
  return {
    leftM: mix(-topM - moreLeftM, HALL.leftM - HALL.batterM), rightM: mix(topM + moreRightM, HALL.rightM + HALL.batterM),
    footLeftM: mix(-footM - moreLeftM, HALL.leftM), footRightM: mix(footM + moreRightM, HALL.rightM), open: isOpen ? 1 : 0,
  }
}
/** 剖口跟着的中线。线路资料是折线，剖口比隧道宽几倍，照着折就成了硬角；这里前后各取一段抹圆。引道和站厅仍照线路本身 */
const ROUND = { reachM: 36, count: 4, mostM: 1.7, blendM: 40 } as const
const slotFrames = new WeakMap<ExteriorPath, TrackFrame>()
export function slotFrameOf(path: ExteriorPath): TrackFrame {
  const own = slotFrames.get(path)
  if (own) return own
  const { frame, groundY } = path, reach = reachOf(path), known = new Map<number, Section>()
  const roundAt = (m: number): Section => {
    const at = frame.at(m), share = path.drawn || isTrough(path, m) ? 0 : smooth(TROUGH.deepM + SPREAD_M, TROUGH.deepM + SPREAD_M + 3, groundY - at.y) * smooth(0, ROUND.blendM, awayFromStopsM(path, reach, m))
    if (share <= 0) return at
    const { reachM, count } = ROUND
    let x = 0, z = 0, turn = 0
    for (let k = -count; k <= count; k++) { const own = frame.at(m + reachM * k / count); x += own.x - at.x; z += own.z - at.z; turn += wrap(own.heading - at.heading) }
    const total = 2 * count + 1, offM = Math.hypot(x, z) / total, by = share * Math.min(1, ROUND.mostM / Math.max(offM, 1e-6)) / total
    return sectionAt(at.x + x * by, at.y, at.z + z * by, at.heading + share * turn / total, at.slope)
  }
  const made: TrackFrame = {
    fromM: frame.fromM, toM: frame.toM,
    at(m) {
      const own = known.get(m) ?? roundAt(m)
      if (known.size > 3000) known.clear()
      known.set(m, own)
      return own
    },
  }
  slotFrames.set(path, made)
  return made
}

/** 剖口的一道横线：中点、半宽、朝向。相邻两道围成一块。tracks 是旁边几股离本线多远，最多三股，没有的是 0 */
export interface SlotSpot { readonly x: number; readonly z: number; readonly halfM: number; readonly heading: number; readonly tracks: readonly number[] }
/** 引道两头各取紧挨着的两点，洞口处路面齐着端墙合上 */
function troughEdges(path: ExteriorPath, fromM: number, toM: number): number[] {
  const { cellM } = TROUGH, out: number[] = []
  if (path.drawn) return out
  /** 引道前面一小段路基，路面也让开了 */
  const isEased = (m: number) => { const upM = path.frame.at(m).y - path.groundY; return path.mate !== undefined && upM >= 0 && upM < OPEN_ABOVE_M }
  const widthAt = (m: number) => (isTrough(path, m) || isEased(m) ? troughWallM(path, m) : 0)
  let last = widthAt(fromM)
  for (let m = Math.ceil(fromM / cellM) * cellM; m < toM; m += cellM) {
    const now = widthAt(m)
    if (now !== last) out.push(...(now > last ? [m - 0.4, m] : [m - 0.01, m + 0.4]))
    last = now
  }
  return out
}
/** 站厅两头宽度变得快，这一截按土壁的 6 m 一格取点，不然两边的折线对不上 */
function slotMarks(path: ExteriorPath, fromM: number, toM: number, count: number): number[] {
  const blends = path.halls.flatMap((hall) => [hall.fromM - 1 - HALL.blendM, hall.toM + 1]).flatMap((m) => Array.from({ length: HALL.blendM / 6 + 2 }, (_, i) => (Math.floor(m / 6) + i) * 6))
  const marks = [fromM, ...[...blends, ...troughEdges(path, fromM, toM)].filter((m) => m > fromM && m < toM).sort((a, b) => a - b).slice(0, count - 2), toM]
  while (marks.length < count) {
    let widest = 1
    for (let i = 2; i < marks.length; i++) if ((marks[i] ?? 0) - (marks[i - 1] ?? 0) > (marks[widest] ?? 0) - (marks[widest - 1] ?? 0)) widest = i
    marks.splice(widest, 0, ((marks[widest - 1] ?? fromM) + (marks[widest] ?? toM)) / 2)
  }
  return marks
}
/** 给地面着色器用的一串横线，盖住 fromM 至 toM。opened 是剖面揭开多少；引道本来就敞着，不受它管 */
export function slotAlong(path: ExteriorPath, fromM: number, toM: number, opened = 1, count = 32): SlotSpot[] {
  return slotMarks(path, fromM, toM, count).map((m) => {
    const { leftM, rightM, open } = slotOf(path, m), at = slotFrameOf(path).at(m), [x, , z] = at.place((leftM + rightM) / 2, 0)
    return { x, z, halfM: (rightM - leftM) / 2 * open * (isTrough(path, m) || at.y >= path.groundY ? 1 : opened), heading: at.heading, tracks: [path.mate?.offsetAt(m) ?? 0, ...(path.besides?.list ?? []).flatMap((own) => own.offsetAt(m) ?? [])] }
  })
}
