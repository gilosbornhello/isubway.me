// 各城地标、水面和山的字段。上海那份先有，见 src/world/city-sights-data.ts；这里同名的字段意思相同，多出来的都另加，不改原来的。

import type { CityOrigin } from '../src/line/shanghai-geo.ts'

export interface Fact {
  readonly value: number; readonly level: 'public' | 'inferred'
  /** 公开的必有来源，推定的必有理由 */
  readonly source?: string; readonly why?: string
  /** 别处查到的不同的数，一并列着 */
  readonly other?: readonly { readonly value: number; readonly source: string; readonly note?: string }[]
}
/** 字段照 docs/07 第 3 节。checked 就是 accessed，沿用上海那份的名字，读的人不用分两种 */
export interface Source {
  readonly publisher: string; readonly title: string; readonly url: string; readonly checked: string
  readonly date: string; readonly accessed: string; readonly scope: string; readonly licence: string; readonly level: 'public' | 'inferred'; readonly hand?: 'first' | 'second'; readonly reuse: 'open' | 'facts'
}
/** 外形要点，都是文字描述：平面、往上怎么收、顶部 */
export interface Shape { readonly plan: string; readonly taper: string; readonly crown: string; readonly level: 'public' | 'inferred'; readonly source?: string; readonly why?: string }
interface Own { readonly id: string; readonly name: string; readonly look: string; readonly shape: Shape
  /** 地上层数。不是楼的，或没查到的，写 unknown 和原因 */
  readonly floors: Fact | Unknown
  /** 建成年份；other 里可以是启用、封顶的年份 */
  readonly built: Fact | Unknown }
export interface Unknown { readonly value: 'unknown'; readonly why: string }

/** 手写的那一份：data/<城市>/source/sights.json */
export interface Facts {
  readonly city: string; readonly name: string; readonly origin: CityOrigin
  /** 相对 OSM_CACHE */
  readonly extract: string
  /** 西、南、东、北，读提取包的范围 */
  readonly box: readonly [number, number, number, number]
  /** 线路关系的名字怎么认：[正则, 线路名]，$1 是第一个括号 */
  readonly lineNames: readonly (readonly [string, string])[]
  readonly sources: Readonly<Record<string, Source>>
  readonly sights: readonly (Own & { /** 紧挨着的广场，地图上画成一块的 */ readonly plazas?: readonly string[]; /** 本来就跨在水上的桥 */ readonly overWater?: true; /** 立在山上的：塔脚海拔，和哪座山 */ readonly baseM?: Fact; readonly onHill?: string; readonly parts: readonly { readonly osm: string; readonly name?: string; readonly topM: Fact; /** 地图上只有一个点时：宽、深、由东向南转几度 */ readonly padM?: readonly [number, number, number] }[] })[]
  readonly bridges: readonly (Omit<OutBridge, 'at' | 'axisDeg' | 'towersAt' | 'near'> & { /** 每座塔的 OSM 编号，塔柱分开画的写几个。塔没有画的写桥面，配 spread */ readonly towers: readonly (readonly string[])[]
    /** 独塔桥、没画塔的桥，顺着哪条路 */ readonly along?: string
    /** 没画塔的：各塔离桥面中心多远，米，顺着 along 为正。塔的位置因此是推定，要写 towersWhy */ readonly spread?: readonly number[] })[]
  readonly hills: readonly { readonly id: string; readonly name: string; readonly osm: string; readonly topM?: Fact }[]
  /** names：每一片海用里面的一个点认 */
  readonly sea?: { readonly names: readonly { readonly name: string; readonly lat: number; readonly lon: number }[]; readonly box: readonly [number, number, number, number]; readonly slimM: number; readonly islandM2: number
    /** 提取包盖不到海边时，另取的海岸线，相对 OSM_CACHE */
    readonly coast?: string
    /** 全城图边上的海：画到多远，偏多少、多小的岛不画。box 以内照旧画细 */
    readonly far?: { readonly box: readonly [number, number, number, number]; readonly slimM: number; readonly islandM2: number } }
  readonly waters: readonly { readonly id: string; readonly name: string; readonly kind: 'river' | 'reservoir' | 'lake'; readonly osm: string; readonly slimM?: number }[]
  /** 许可要求照原句写出来的话，画出来时署名页也要有 */
  readonly notices?: readonly string[]
  /** 写进说明的几条：没收什么、哪里不准 */
  readonly remarks: readonly string[]
}

export interface Near {
  /** 最近的线，不分地上地下 */
  readonly line: string; readonly distanceM: number
  /** 最近的地面或高架段 */
  readonly openLine: string; readonly openDistanceM: number
  readonly station: string; readonly stationM: number
}
export interface OutPart { readonly osm: string; readonly name?: string; readonly at: readonly number[]; readonly turnDeg: number; readonly wideM: number; readonly deepM: number; readonly topM: Fact; readonly outline: readonly number[]; readonly padWhy?: string }
/** 广场的外框，孔是里面的楼、水池和草地 */
export interface OutPlaza { readonly osm: string; readonly outline: readonly number[]; readonly holes?: readonly (readonly number[])[] }
export interface OutSight extends Own {
  readonly plazas?: readonly OutPlaza[]
  readonly overWater?: true
  /** 立在山上的：塔脚海拔 */
  readonly baseM?: Fact
  /** 立在山上的：画的时候塔脚离地面多高，已减去那座山的山脚海拔 */
  readonly baseRiseM?: number
  readonly parts: readonly OutPart[]; readonly near: Near
  /** 上面三分之一露得出来的露天站，由近到远，最多列八座；count 是总数。按街道数据里的楼高和这里的山算的，推定 */
  readonly seenFrom: { readonly stations: readonly string[]; readonly count: number }
  /** 露天轨道从外框里穿过 */
  readonly overOpenTrack: boolean
  /** 街道格子里和它重叠的楼，画的时候让开。编号只对 streetsVersion 那一版 */
  readonly streets: readonly { readonly tile: string; readonly id: number }[]
}
export interface OutBridge {
  readonly id: string; readonly name: string; readonly osm: string; readonly kind: 'cable' | 'suspension' | 'arch'; readonly look: string; readonly built: Fact | Unknown
  /** 双塔桥是主跨正中，独塔桥是塔脚 */
  readonly at: readonly number[]; readonly axisDeg: number; readonly towersAt: readonly (readonly number[])[]
  /** 塔的位置不是地图上画的，而是推的 */
  readonly towersWhy?: string
  readonly mainSpanM: Fact; readonly topM: Fact; readonly tower: string; readonly cablesPerSide?: Fact; readonly deckNote?: string; readonly near: Near
}
/** 测高点：m 是它写的海拔，gridM 是高程数据在同一处的数 */
export interface FootMark { readonly osm: string; readonly m: number; readonly gridM: number; readonly awayM: number }
/** 推出来的山脚海拔，data/<城市>/source/hill-feet.json。survey 是用上的测高点，apart 是和高程数据差过 15 m 的测高点 */
export interface HillFoot { readonly id: string; readonly footM: Fact; readonly gridM: number; readonly survey?: FootMark; readonly apart: readonly FootMark[] }
/** topM 是海拔，介绍文字用它；riseM 是画的高度，海拔减山脚海拔 footM */
export interface OutHill { readonly id: string; readonly name: string; readonly osm: string; readonly at: readonly number[]; readonly topM: Fact; readonly footM: Fact; readonly riseM: number; readonly radiusM: Fact; readonly near: Near }
export interface OutWater { readonly id: string; readonly name: string; readonly kind: 'sea' | 'river' | 'reservoir' | 'lake'; readonly osm: string; readonly at: readonly number[]; readonly areaKm2: number; readonly outline: readonly number[]; readonly holes: readonly (readonly number[])[] }
export interface Sights {
  readonly schema: string; readonly city: string; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly notices?: readonly string[]; readonly note: string; readonly origin: { readonly lat: number; readonly lon: number }
  readonly streetsVersion: string; readonly sources: Readonly<Record<string, Source>>
  readonly sights: readonly OutSight[]; readonly bridges: readonly OutBridge[]; readonly hills: readonly OutHill[]; readonly lakes: readonly OutWater[]
}
