// 一座城种什么树、地里长什么。数在 data/<城市>/city-trees.json，画法在 src/world/green-*.ts，都是通用的，不给哪座城单写。

/** 冠形：round 圆，high 圆而高，oval 蛋形，spread 大伞，umbrella 矮伞，weep 垂枝，column 窄柱，cone 塔，tiered 分层平伸，palm 单干顶冠 */
export const CROWNS = ['round', 'high', 'oval', 'spread', 'umbrella', 'weep', 'column', 'cone', 'tiered', 'palm'] as const
export type Crown = (typeof CROWNS)[number]
/** 叶簇用贴图里的哪一格 */
export const LEAF_KINDS = ['plane', 'camphor', 'ginkgo', 'metasequoia', 'goldenrain', 'magnolia', 'cherry', 'willow'] as const
export type LeafKind = (typeof LEAF_KINDS)[number]
type Rgb = readonly [number, number, number]
/** 一种颜色的两头：背光的老叶和迎光的新叶 */
export type Tint = readonly [dark: Rgb, bright: Rgb]

export interface TreeKind {
  readonly id: string; readonly crown: Crown; readonly leaf: LeafKind
  /** 照这么大建模，种的时候再整棵放大缩小 */
  readonly heightM: number; readonly crownM: number
  /** 主干到多高开始分叉，占全高几成 */
  readonly forkAt: number
  readonly trunkM: number
  /** 一片叶簇多大。palm 是一片大叶上小叶垂下来多长 */
  readonly leafM: number
  readonly tint: Tint; readonly bark: Rgb
  /** 冬天的颜色和叶子多密：1 是满树，0 是光枝 */
  readonly winter?: { readonly tint: Tint; readonly full: number }
}
/** 树种和各占几成，合起来是 1 */
export type Shares = readonly (readonly [id: string, share: number])[]
/** 每座城都是这么多种，贴图和表的大小才不变 */
export const KIND_COUNT = 8
export const MIXES = ['street', 'park', 'water', 'village'] as const
export interface FieldLook { /** 占几成，田垄上的颜色 */ readonly crops: readonly (readonly [share: number, color: Rgb])[]; /** 几成田块蓄着水 */ readonly wetShare: number; readonly turf: Tint }
/** 冬天地上的样子。bare 是雪没盖住、露出枯草和土的地方占几成 */
export interface WinterLook { readonly crops: FieldLook['crops']; readonly turf: Tint; readonly bare: number }
/** 文件里的样子。查过的城 status 是 ready，没查的是 unknown，只有城市名和说明 */
export interface CityTrees {
  readonly schema: 'itrain.city-trees/1'; readonly city: string; readonly status: 'ready'; readonly season: 'summer'
  readonly kinds: readonly TreeKind[]; readonly mixes: Readonly<Record<(typeof MIXES)[number], { readonly shares: Shares }>>; readonly ground: FieldLook
  /** 有这一项，八种树也都写了冬天，才画得出冬天 */
  readonly winter?: WinterLook
}
