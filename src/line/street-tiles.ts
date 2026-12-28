// 沿线真实街道的数据形状和读法。画街道的几条线都只认这一份。
// 平面坐标与 pathPoints（shanghai-city.ts）一致：x 向东、z 向南，米。city.json 里存的是向北的厘米，差一个符号。

/** x、z 是网络坐标，米 */
export interface Flat { readonly x: number; readonly z: number }
/** public：OpenStreetMap 写明的；inferred：本项目按规则推的，规则见 data/shanghai/streets/README.md */
export type Level = 'public' | 'inferred'

export type BuildingUse = 'house' | 'lane' | 'slab' | 'tower' | 'office' | 'shop' | 'mall' | 'school' | 'hospital' | 'works' | 'station' | 'public' | 'shed' | 'other'
export interface RealBuilding {
  /** 本数据集里不重复。不是 OpenStreetMap 编号；换一版数据会变，不要存 */
  readonly id: number
  /** 外圈，首尾不重复，不自交。逆时针指在地图上看（上北右东）；因为 z 向南，直接套 x、z 的面积公式得负数 */
  readonly ring: readonly Flat[]
  /** 'inferred' 是机器从影像上认出来的外框，边角不准；没写就是人画的 */
  readonly outlineLevel?: Level
  readonly heightM: number; readonly heightLevel: Level
  readonly use: BuildingUse; readonly useLevel: Level
  readonly name?: string
}

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'pedestrian' | 'footway' | 'cycleway'
export interface RealRoad {
  readonly id: number
  /** 中线。单行路顺着车的方向 */
  readonly points: readonly Flat[]
  readonly class: RoadClass
  /** 这条线上的车道总数，双向的两边加起来；人行、骑行路为 0 */
  readonly lanes: number; readonly lanesLevel: Level
  /** 车行道宽，不含人行道 */
  readonly widthM: number
  readonly oneway: boolean; readonly bridge: boolean; readonly tunnel: boolean
  /** 上下叠放次序，不是高度 */
  readonly layer: number
  readonly name?: string
  /**
   * 首尾接到哪里。-1：断头，或者数据到此为止。两条路的编号相同就是连着的。
   * junctions 里找得到的是路口；找不到的，不是在邻格，就是同一条路换了名字、车道，或人行道搭在路边，接着画就行。
   * 首尾同号的短路是大路口里面的连接段。
   */
  readonly ends: readonly [number, number]
}
/** 三条以上车行路相接。双向分开的大路口已合成一个，at 是中心。编号全网不重复，每个路口只在它所在的一格里列一次 */
export interface RealJunction { readonly id: number; readonly at: Flat; readonly signals: boolean; readonly crossings: number }

export type SpotKind = 'crossing' | 'signal' | 'busStop' | 'tree' | 'subwayEntrance' | 'pole' | 'gate'
/**
 * headingRad：从正北起顺时针，正东是 π/2，方向向量是 (sin, -cos)。
 * crossing、signal、gate 是所在车行路的走向；busStop 是最近的路的走向；其他为 0，没有意义。
 */
export interface RealSpot { readonly kind: SpotKind; readonly at: Flat; readonly headingRad: number; readonly name?: string }

export type AreaKind = 'park' | 'grass' | 'wood' | 'garden' | 'farmland' | 'water' | 'pitch' | 'parking' | 'plaza' | 'construction' | 'railway' | 'residential' | 'industrial' | 'commercial' | 'school' | 'wetland'
/** 环的规矩同楼。大片会在格子边上切开，带洞的已切成不带洞的几块，所以边不一定是真的边界。同一格里按先后叠放，后面的在上面 */
export interface RealArea {
  readonly id: number; readonly kind: AreaKind; readonly ring: readonly Flat[]; readonly name?: string
  /** 没写就是人画的。'inferred' 是推的，叠在人画的下面，理由见 outlineReason */
  readonly outlineLevel?: Level
  /** imagery：卫星影像分出来的农田、树林和草地，边界能差几十米；tracks：铁路用地没人画，由股道外扩；belt：露天正线两旁没画东西的空地，补的绿带 */
  readonly outlineReason?: 'imagery' | 'tracks' | 'belt'
}

/** main 干线、branch 支线、industrial 专用线 */
export type RailUsage = 'main' | 'branch' | 'industrial'
/** through 正线（地图上没写用途的就是正线）；siding 到发线、越行线；yard 存车线、编组线；spur 牵出线、岔线；crossover 渡线 */
export type RailRole = 'through' | 'siding' | 'yard' | 'spur' | 'crossover'
/** national 国铁（日本是 JR 各公司）；private 私铁和第三部门的铁路 */
/** regional：公营的通勤铁路，不是全国的，也不是私营的 */
/** metro：地铁自己的停车场、车辆段，正线另在线网包里 */
export type RailOwner = 'national' | 'private' | 'regional' | 'metro'
/** 国铁的一股道，画的是中线。地铁自己的正线不在这里；停车场和车辆段的股道，写了 metroYards 的城市才有。私铁和国铁并行的城市，私铁也在这里，看 owner */
export interface RealTrack {
  readonly id: number
  readonly points: readonly Flat[]
  /** 'unknown' 都是地图上没写 */
  readonly usage: RailUsage | 'unknown'; readonly role: RailRole | 'unknown'
  /** overhead 有接触网，none 写明没有 */
  readonly power: 'overhead' | 'none' | 'unknown'
  /** forward：车只顺着 points 的次序走 */
  readonly direction: 'forward' | 'unknown'
  readonly bridge: boolean; readonly tunnel: boolean
  /** 上下叠放次序，不是高度 */
  readonly layer: number
  /** 线名，地图上的原文 */
  readonly name?: string
  /** 股道号 */
  readonly ref?: string
  /** 照地图写的经营者分。没有这一项：地图上没写，或者这座城不分 */
  readonly owner?: RailOwner
  /** 首尾接到哪里。-1：尽头，或者数据到此为止。编号相同就是连着的，和 RailPoint 的 id 是同一套 */
  readonly ends: readonly [number, number]
}
/** switch 道岔，咽喉区就是道岔密的地方；crossing 菱形交叉；buffer 车挡；door 股道从这里进库，库里的一截不收。level 为 inferred：没标道岔，但有三股以上相接 */
export interface RailPoint { readonly id: number; readonly kind: 'switch' | 'crossing' | 'buffer' | 'door'; readonly at: Flat; readonly level: Level }
export interface RailPlatform {
  readonly id: number
  /** area：points 是外圈，规矩同楼。line：地图上只画了一条线，宽度不知道 */
  readonly shape: 'area' | 'line'; readonly points: readonly Flat[]
  readonly layer: number
  /** 靠着哪几股道，如 '4;5' */
  readonly ref?: string
}
/** 沿线的国铁，全部照地图，都是公开级。归格按股道的中点、站台的中心，本体会伸到邻格 */
export interface TileRail { readonly tracks: readonly RealTrack[]; readonly points: readonly RailPoint[]; readonly platforms: readonly RailPlatform[] }

export interface StreetTile {
  readonly key: string
  /** 西、北、东、南：[最小 x, 最小 z, 最大 x, 最大 z]。楼按中心、路按中点归格，会伸出去一些 */
  readonly box: readonly [number, number, number, number]
  readonly buildings: readonly RealBuilding[]
  readonly roads: readonly RealRoad[]
  readonly junctions: readonly RealJunction[]
  readonly spots: readonly RealSpot[]
  readonly areas: readonly RealArea[]
  /** 这一格没有国铁就没有这一项 */
  readonly rail?: TileRail
}

export interface StreetTiles {
  /** 已经载入、碰得到这一圈的。同一格每次给同一个对象，可以拿它当缓存的键 */
  near(x: number, z: number, reachM: number): readonly StreetTile[]
  /** 要这一圈，没有的去读；读完 resolve。没有数据的地方立刻完成 */
  want(x: number, z: number, reachM: number): Promise<void>
  /** 这里的楼有没有画全，决定要不要补示意。不用等 want。答否的地方 near 里也可能有真的路和零星的楼，示意要让开 */
  covers(x: number, z: number): boolean
  /** 水、湿地、树林和水中的小村：不等 want 读完就知道不该放示意楼，从远处看也不放。读不到这一格时仍然算 */
  isBare(x: number, z: number): boolean
  /** 等待页后面没有画面要让，解码不必一帧只用几毫秒。揭开时要关掉 */
  hurry?(isHurried: boolean): void
  dispose(): void
}
