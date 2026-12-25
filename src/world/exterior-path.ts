import type { DoorSide } from '../line/metro-doors.ts'
import type { PowerKind } from '../line/metro-power.ts'
import { createSampleLink } from '../line/shanghai-sample.ts'
import type { RouteGeometry, ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Line } from '../line/schema.ts'
import { HEIGHT_M } from './city-heights.ts'
import { createTrackFrame, type Range, type Section, type TrackFrame, type Vec3 } from './frame.ts'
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
  /** 环线一圈多长 */
  readonly lapM?: number
  /** 站台、走行面跟着哪列车。不给就是原来那列 8 节示意车 */
  readonly berth?: Berth
  /** 与 stopsM 一一对应。不给就两侧都画一样的示意站台 */
  readonly looks?: readonly StopLook[]
  /** 怎么供电。不给就不画接触网、第三轨，车上也没有受电弓、集电靴 */
  readonly supply?: PowerKind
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
export const berthOf = ({ lengthM, widthM, isTyred }: { readonly lengthM: number; readonly widthM: number; readonly isTyred: boolean }): Berth =>
  ({ lengthM, behindM: Math.ceil(lengthM) + 4, aheadM: Math.min(18, Math.round(lengthM / 10)), nearM: widthM / 2 + PLATFORM_GAP_M, isGuideway: isTyred })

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
  return {
    leftM: mix(-topM, HALL.leftM - HALL.batterM), rightM: mix(topM, HALL.rightM + HALL.batterM),
    footLeftM: mix(-footM, HALL.leftM), footRightM: mix(footM, HALL.rightM), open: depthM > 0 ? 1 : 0,
  }
}
/** 剖口的一道横线：中点、半宽、朝向。相邻两道围成一块 */
export interface SlotSpot { readonly x: number; readonly z: number; readonly halfM: number; readonly heading: number }
/** 引道两头各取紧挨着的两点，洞口处路面齐着端墙合上 */
function troughEdges(path: ExteriorPath, fromM: number, toM: number): number[] {
  const { cellM } = TROUGH, out: number[] = []
  if (path.drawn) return out
  const widthAt = (m: number) => (isTrough(path, m) ? troughWallM(path, m) : 0)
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
    const { leftM, rightM, open } = slotOf(path, m), at = path.frame.at(m), [x, , z] = at.place((leftM + rightM) / 2, 0)
    return { x, z, halfM: (rightM - leftM) / 2 * open * (isTrough(path, m) ? 1 : opened), heading: at.heading }
  })
}
