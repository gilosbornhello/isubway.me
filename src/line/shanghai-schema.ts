// 上海全网与城市参考数据的格式。平面坐标 x 东、y 北（厘米整数，packLine 压缩），原点同三站样板。
import type { Geo } from './shanghai-geo.ts'
import type { Name, Provenance, Sourced, Sources } from './schema.ts'

/** 只由隧道、桥梁标签判断；OpenStreetMap 的 layer 只表示上下叠放次序，不是深度 */
export type Structure = 'underground' | 'elevated' | 'surface' | 'unknown'

export interface PackHead {
  version: string
  attribution: string; license: string; licenseUrl: string; dataUrl: string
  origin: Geo
  sources: Sources
  hash: string
}

export interface Track extends Provenance {
  way: number; structure: Structure
  /** 原始叠放标签，只供核对 */
  layerTag: string | null
  /** 只走这段轨道的一部分：从第几个折点到第几个，倒着写就是逆着地图的方向走。整段的不写 */
  part?: [from: number, to: number]
  /** 路堑：露天，但在街面以下，横路从上面过。只在地图这么写时才有 */
  isCutting?: true
  points: number[]
}

export interface MetroStation {
  /** 线路/英文名，如 1/xujiahui。不同线路的同名站各是一个实体 */
  id: string; line: string; name: Name
  /** 英文名的等级：快照里有写为 public，按同类站名推定为 inferred */
  nameEnLevel: 'public' | 'inferred'
  /** 资料里出现过的别名和旧名 */
  aliases: string[]
}

/** 快照没有停靠点、由站中心或旁边那一股的停靠点推定出来的停靠位置 */
export interface PlacedStop extends Provenance {
  /** 站中心或旁边那一股停靠点在 OpenStreetMap 的编号；它不在这条轨道上 */
  centre: string
  /** 它到轨道的距离 */
  offsetM: number
  /** 位置没有定论，这条线先只能看。由工具标，不手写 */
  unsettled?: true
}
export interface RouteStop {
  station: string
  /** 停靠点的节点编号；推定位置没有节点，为 null，说明在 placed */
  node: number | null
  m: number; placed?: PlacedStop
}
/** 列车经过但不停的站：不在 stations 和 stops 里，不能选作起点或终点 */
export interface RoutePass extends Provenance { name: Name; node: number; m: number }
export interface RouteChecks {
  spacingMinM: number; spacingMaxM: number
  longestSegmentM: number; sharpestTurnDeg: number
  /** 同一站两个方向停靠点的最大距离 */
  oppositeStopMaxM: number
}
/** 大站车、直达车在几座站走的股道和站站停的车不同，另有一条中线。车站次序相同，里程各算各的 */
export interface ThroughPath { services: ('express' | 'direct')[]; tracks: number[]; stops: RouteStop[]; lengthM: number }
/** 停在线路关系没有画的那一股。登记在 berths.json，里程照这种走法的中线算 */
export interface Berth extends Provenance {
  id: string; route: string; station: string
  /** main 是默认的中线，through 是大站车、直达车的 */
  path: 'main' | 'through'
  /** 侧向过岔的几段和限速，推定 */
  turnouts: Provenance & { kmh: number; spans: [fromM: number, toM: number][] }
  evidence: string[]; undoWhen: string
}
/** 换过股道的车站里，道岔之间的每一股。车停一股，另外几股也得看得见。只有中线，道岔和尖轨没有资料 */
export interface StationTrack extends Provenance {
  station: string; way: number; structure: Structure
  /** 起止节点。折点下标见 part，一律照地图的方向 */
  nodes: [from: number, to: number]; part: [from: number, to: number]
  points: number[]
  /** 哪些交路的中线走这一股。空的是没有交路走，股道照样在 */
  usedBy: { route: string; path: 'main' | 'through' }[]
}
export interface MetroRoute {
  id: string; line: string; relation: number; name: Name
  loop: 'inner' | 'outer' | null
  opposite: string
  /** tracks 的下标，按行车顺序，全部顺着点的方向走 */
  tracks: number[]
  /** 环线不重复首站，回到起点的里程就是 lengthM */
  stops: RouteStop[]
  passes: RoutePass[]
  /** 从多少米到多少米只有两头的点，真是直的还是地图没画，未知。画面按连线走，资料条不说是直线 */
  unshaped?: [fromM: number, toM: number][]
  /** 从多少米到多少米，地图把两个方向画在同一条轨道上，实际有两股。第二股在哪里不知道，不要拿这一股去推 */
  drawnAsOne?: [fromM: number, toM: number][]
  /** 本线只有对向停、这个方向开过不停或不经过的站 */
  skips?: string[]
  lengthM: number
  through?: ThroughPath
  checks: RouteChecks
}

export interface MetroLine {
  id: string; name: Name; mode: 'subway' | 'light_rail' | 'maglev' | 'suburban'
  /** 地图上区分线路用的颜色，不是涂装 */
  colour: Sourced<string>
  stations: string[]; routes: string[]
}

/** 名称相同的几座站。near 为真只说明相距近、可以在此换线；站内能否直接换乘未知 */
export interface NameGroup extends Provenance { name: string; stations: string[]; spreadM: number; near: boolean }
export interface OtherService { relation: number; line: string; kind: 'short' | 'express'; name: string; stops: string[]; note: string }
export interface Correction { node: number; station: string; raw: string; used: string; evidence: string }
/** 与原始地图事实不同的停靠安排。登记在 corrections.json，source 和 evidence 都是 sources 的键 */
export interface Amendment extends Provenance {
  id: string; kind: 'stop-added' | 'stop-not-served'; line: string; name: Name
  evidence: string[]
  /** 出现什么情况就该撤掉这条 */
  undoWhen: string
  /** 每个方向一条；neighbours 是两侧的邻站，站距是邻站之间改前、改后的样子 */
  routes: { route: string; m: number; neighbours: [string, string]; stopsBefore: number; stopsAfter: number; spacingBeforeM: number[]; spacingAfterM: number[] }[]
}
export interface Finding { route: string | null; line: string; kind: string; note: string }

export const UNKNOWN_FIELDS = [
  'doorSide', 'platformType', 'platformLengthM', 'depthM', 'elevationM', 'gradient', 'speedLimitKmh', 'signalling', 'vehicle', 'timetable', 'inStationTransfer',
] as const

/** 一座城的线网，各城相同 */
export interface MetroNetwork extends PackHead {
  schema: 'itrain.shanghai-network/1' | 'itrain.city-network/1'
  /** 能开、能看的线。上海是首版的 19 条 */
  lines: MetroLine[]
  /** 单列，不计入上面的条数 */
  separateLines: MetroLine[]
  stations: MetroStation[]
  routes: MetroRoute[]
  tracks: Track[]
  nameGroups: NameGroup[]
  otherServices: OtherService[]
  /** 站名更正 */
  corrections: Correction[]
  /** 停靠站更正 */
  amendments: Amendment[]
  /** 换了股道的停靠。没有登记的城市不写 */
  berths?: Berth[]
  /** 换过股道的车站里的全部股道。画本线和对向以外的几股用 */
  stationTracks?: StationTrack[]
  findings: Finding[]
  /** 对全部交路都成立的缺项。有它们在，交路只能漫游，不能当完整驾驶 */
  unknowns: Record<(typeof UNKNOWN_FIELDS)[number], Sourced<null>>
  /** 已有驾驶资料包的区段 */
  drivable: { route: string; line: string; pack: string; fromStation: string; toStation: string }[]
  /**
   * pairs 为 [驾驶里程, 交路里程]，取自同一批地图折点，站对站。
   * 驾驶线形是另行拟合的：maxLateralM 为它离地图线的最大横向距离，maxAlongM 为同一里程沿线方向的最大错位。
   */
  sampleLink?: { route: string; pack: string; pairs: [lineM: number, routeM: number][]; maxLateralM: number; maxAlongM: number }
}
/** 三站样板只在上海，对照表一定有 */
export interface ShanghaiNetwork extends MetroNetwork {
  schema: 'itrain.shanghai-network/1'
  sampleLink: NonNullable<MetroNetwork['sampleLink']>
}

export const hasSampleLink = (network: MetroNetwork): network is ShanghaiNetwork => network.sampleLink !== undefined

/** 折线，点为厘米整数，packLine 压缩；用 shanghai-city.ts 的 pathPoints 展开成三维坐标 */
export interface River {
  id: 'huangpu' | 'suzhou-creek'; name: Name; aliases: string[]
  /** 从上游到下游 */
  points: number[]; ways: number[]
  widthM: Sourced<number>
}
/** 沿点的方向走，左手是陆地、右手是水 */
export interface Coast { closed: boolean; points: number[]; ways: number[] }
export interface RoadPath extends Provenance { name: string; ref: string | null; structure: Structure; points: number[] }
export interface StreetPath extends RoadPath { roadClass: string; lanes: number | null }
export interface Area {
  name: string | null; way: number; points: number[]
  /** 多重轮廓才有：关系编号和挖掉的内环 */
  relation?: number; holes?: number[][]
}
export interface Landmark extends Provenance {
  id: string; name: Name; kind: string
  /** 外框或轮廓的中心，厘米；没有可靠位置时为 null，不要画 */
  at: [xCm: number, yCm: number] | null
  osm: string | null
  heightM: Sourced<number | null>; levels: Sourced<number | null>
}
/** 原始快照里缺、后来补查到的。source 是 sources 的键 */
export interface Supplement { id: string; source: string; before: string; after: string }
export interface Coverage { what: string; status: 'complete' | 'partial' | 'missing'; note: string }

export interface ShanghaiCity extends PackHead {
  schema: 'itrain.shanghai-city/1'
  /** 抽稀允许的最大偏差（m） */
  toleranceM: { river: number; coast: number; road: number; park: number }
  rivers: River[]; coast: Coast[]; expressways: RoadPath[]; parks: Area[]
  landmarks: Landmark[]; coverage: Coverage[]
  supplements?: Supplement[]
}

export const BUILDING_FIELDS = ['way', 'xCm', 'yCm', 'eastWestCm', 'northSouthCm', 'kind', 'levels', 'heightM'] as const
export type BuildingRow = [way: number, xCm: number, yCm: number, eastWestCm: number, northSouthCm: number, kind: number, levels: number | null, heightM: number | null]
export interface ShanghaiCorridor extends PackHead {
  schema: 'itrain.shanghai-corridor/1'
  toleranceM: number
  /** 建筑资料覆盖的范围（m）；范围外没有建筑不等于空地 */
  buildingBounds: { westM: number; southM: number; eastM: number; northM: number }
  roads: StreetPath[]; parks: Area[]; water: Area[]
  buildings: {
    fields: string[]; kinds: string[]
    /** 每类建筑已知层数的中位数，缺层数时用；序号与 kinds 对应 */
    typicalLevels: number[]
    /** 推定高度时每层算几米 */
    storeyM: number
    names: Record<string, string>
    rows: BuildingRow[]; note: string
  }
  coverage: Coverage[]
}
