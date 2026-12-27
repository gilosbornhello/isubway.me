import type { GroundStyle } from './ground-style.ts'
import type { RoadClass } from './street-tiles.ts'

// 一座城的楼、路、街具和招牌长什么样。数在 data/<城市>/street-style.json，画法在 src/world/，都是通用的，不给哪座城单写。
// 上海没有这份文件，照原来的画。每一项另写着等级、来源和怎么来的，那几样只给检查和人看，见 street-style-check.ts。

/** '#rrggbb' */
export type Hex = string
/** 几成加几米：占这一格的几成，再加几米 */
export type Span = readonly [share: number, moreM: number]
/** 墙上的一种附件：消防梯的一层平台、檐口、窗式空调、门前台阶的一级 */
export interface WallPiece {
  /** 哪几面墙：0 正面、1 背面、2 侧面，可以写几个 */ readonly on: string
  /** 横着怎么分格：0 是一扇窗一格，几就是每几米一格，不写是整面墙一格 */ readonly every?: number
  /** 竖着从第几层到倒数第几层，一层一件；不写就只有一件，竖着按整面墙算 */ readonly floors?: readonly [from: number, dropTop: number]
  /** 几成的格子有。luck 相同的几件一起有、一起没有；each 是一层一层各自碰运气 */ readonly share?: number; readonly luck?: number; readonly each?: boolean
  /** 比这短的墙不装 */ readonly leastM?: number
  readonly kind?: string; readonly shape?: 'box' | 'tray' | 'drum'
  readonly x?: Span; readonly y: Span; readonly w: Span; readonly h: Span; readonly d: number; /** 离墙多远，前沿低多少 */ readonly off?: number; readonly tilt?: number
  /** 花样，同一种类里挑哪一种 */ readonly pick?: number
  /** sign 是从店招的颜色里挑 */ readonly seenM: number; readonly color: Hex | 'wall' | 'trim' | 'sign'
}
/** 平屋顶上的一套东西，几件拼成 */
export interface RoofPiece {
  /** 多大的屋顶才有，每多少平方米一套，最多几套，几成的楼有 */ readonly leastM2: number; readonly perM2: number; readonly most: number; readonly share: number
  /** 多高的楼才有 */ readonly fromM?: number
  /** 占多大地方 */ readonly w: number; readonly d: number
  readonly parts: readonly { readonly kind?: string; readonly shape?: 'box' | 'tray' | 'drum'; readonly x?: number; readonly z?: number; readonly up?: number; readonly w: number; readonly h: number; readonly d: number; readonly seenM: number; readonly color: Hex | 'wall' | 'trim' }[]
}
export interface BuildingType {
  readonly id: string
  /** 哪些用途、多高的楼可能是它，几样都合适时按 share 分 */ readonly uses: readonly string[]; readonly heightM: readonly [from: number, to: number]; readonly share: number
  /** 只有这么大一块地的楼、只在这几处的楼。不写就是都算 */ readonly planM2?: readonly [from: number, to: number]; /** 只有这么深的：窄窄一长条的是墙，不是房子 */ readonly deepM?: readonly [from: number, to: number]; readonly within?: readonly (readonly [x: number, z: number, reachM: number])[]; /** 只给靠着开店的街的楼，如骑楼 */ readonly atStreet?: boolean; /** 在它的 within 里只有它，别的类和上海的样子都不掺进来，如宫殿 */ readonly alone?: boolean; /** 进深到多少米还做坡屋顶。不写就照常见的楼，19 m 以内 */ readonly pitchDeepM?: number; /** 这一片远处示意的楼最高画多少米 */ readonly farMostM?: number
  /** 借用哪一类的画法，见 building-styles.ts 的 STYLES：lane 带砖缝，house 是抹平的墙，tower 有竖线条，office 是玻璃幕墙 */ readonly draw: string
  readonly bayM: number; readonly storeyM: number; readonly groundM: number; readonly wide: number; readonly sill: number; readonly tall: number; readonly recessM: number; readonly lit: number; readonly parapetM: number; readonly wear: number
  readonly walls: readonly Hex[]; readonly trims: readonly Hex[]; readonly roofs: readonly Hex[]
  /** 屋顶的形，从里面挑 */ readonly tops: readonly ('flat' | 'gable' | 'hip')[]
  /** 底下能不能开店 */ readonly shops: boolean
  readonly kit: readonly string[]; readonly roofKit: readonly string[]
}
/** 一种高架桥。高低都从轨面往下、往上量，米 */
export interface BridgeKind {
  /** ties 是明桥面：钢轨下面只有枕木；ballast 是实的桥面铺着道砟；slab 是整体道床 */ readonly deck: 'ties' | 'ballast' | 'slab'
  /** 桥底在轨面以下多深：跨中、柱子处。两个数不一样就是拱 */ readonly lowM: readonly [middle: number, leg: number]
  /** 桥边离最外一股道的中线；全市那一份里，每股道的桥面半宽 */ readonly sideM: number; readonly farM: number
  /** 隔多远一排柱子。一排两根，离最外一股道的中线多远，顺着桥、横着桥各多宽，上面的横梁多高 */ readonly everyM: number; readonly legs: { readonly outM: number; readonly alongM: number; readonly acrossM: number; readonly beamM: number; /** 一排只有正中一根，横梁挑到两边 */ readonly isOne?: boolean }
  /** 桥边的栏杆：多高，是不是透空的；panel 是栏板外面嵌的色块 */ readonly edge: { readonly topM: number; readonly isOpen: boolean; readonly color: Hex; readonly panel?: Hex }
  readonly color: Hex; readonly pier: Hex
  /** 只跨一孔的大梁：两头正好各立一排，中间没有；两边比桥面高出来的是梁，不是栏板 */ readonly isSingle?: boolean
  /** 列车从桁架中间穿过去的桥：轨面到上弦、下弦各多高，两片桁架离两股道正中多远，一格大约多长，一孔一孔各多长。写了它，柱子就立在各孔接头处，不看 everyM */
  readonly truss?: { readonly topM: number; readonly footM: number; readonly halfM: number; readonly panelM: number; readonly spansM: readonly number[] }
}
/** 高架压在街上面时柱子立在哪：lane 是车行道里、离两边最近的那条车道线上，kerb 是路缘里侧的人行道边上 */
export interface ColumnStreets {
  /** 没列到的街：车行道有 leastM 宽才立在路里，不然立在离路缘 kerbM 的人行道上。路里的左右大约相距 apartM，最长一跨不过 mostM */ readonly leastM: number; readonly kerbM: number; readonly apartM: number; readonly mostM: number; readonly source: string; readonly note: string
  readonly rows: readonly { readonly street: string; readonly lines: readonly string[]; readonly at: 'lane' | 'kerb'; /** 这条街一律有停车带，柱子才有线可站 */ readonly parks?: boolean; readonly level: string; readonly source: string; readonly note: string }[]
}
/** 街具的零件，和 street-kit.ts 的 box、post 一个意思。颜色是数字时，是这一件自己的第几种颜色 */
export type FixtureRow =
  | readonly ['box', x: readonly [number, number], y: readonly [number, number], z: readonly [number, number], ink: Hex | number, more?: FixtureMore]
  | readonly ['post', x: number, z: number, radiusM: number, y: readonly [number, number], ink: Hex | number, more?: FixtureMore]
export interface FixtureMore { readonly face?: string; readonly front?: number; readonly back?: number; readonly side?: number; readonly seenM?: number }

/** 大半和上海一样的城：只写不一样的几类楼，share 是合适的楼里有几成照它画，其余照上海 */
export interface PartStyle { readonly schema: 'itrain.street-style/1'; readonly city: string; readonly status: 'ready'; readonly base: 'shanghai'; readonly buildings: Omit<StreetStyle['buildings'], 'panes'>; readonly ground?: GroundStyle }
export interface StreetStyle {
  readonly schema: 'itrain.street-style/1'; readonly city: string; readonly status: 'ready'
  readonly buildings: { readonly types: readonly BuildingType[]; readonly wallKits: Readonly<Record<string, { readonly pieces: readonly WallPiece[] }>>; readonly roofKits: Readonly<Record<string, { readonly pieces: readonly RoofPiece[] }>>; /** 某个地方的楼另外多挂的几样，如广告牌：离这条线多近的楼 */ readonly places?: readonly { readonly from: readonly [x: number, z: number]; readonly to: readonly [x: number, z: number]; readonly reachM: number; readonly kit: readonly string[] }[]; /** 一扇窗多宽分一格，横档在窗高的几成处 */ readonly panes: { readonly wideM: number; readonly cut: number } }
  readonly shops: { /** 各类街有几成的街段开着铺面 */ readonly shares: Readonly<Partial<Record<RoadClass, number>>>; readonly awning: number; readonly signs: readonly Hex[]; readonly awnings: readonly Hex[]; /** 正好 32 个通用词 */ readonly words: readonly string[]; /** 方块字的城：挑出墙外的竖招牌上，字从上往下排 */ readonly isUpright?: boolean }
  readonly roads: {
    readonly centre: Hex; /** 双向路的中线一律画成两道 */ readonly isDouble: boolean
    /** 没有非机动车道的路，停止线前画不画导向箭头；路口里画不画待转区 */ readonly hasArrows?: boolean; readonly hasWaits?: boolean
    /** 停车带里画不画车位格，路口里画不画网格线，斑马线外面加不加两道横线 */ readonly hasStalls: boolean; readonly hasGrid: boolean; readonly hasRails: boolean
    readonly walk: { readonly tileM: readonly [number, number]; readonly color: Hex; /** 盲道的颜色，null 是没有 */ readonly guide: Hex | null; /** 行人的中线离路缘多远：门前有台阶的城走得靠外。不写就靠着房子那边 */ readonly lineM?: number }
    readonly ramp: Hex; readonly curb: Hex
    /** 按路的等级：非机动车道和人行道多宽 */ readonly sides: Readonly<Record<string, { readonly bikeM: number; readonly walkM: number }>>
    /** 两边的停车带多宽，各等级有几成的路有，停了几成满；路宽里已经含着它。一条车道最宽画多少 */ readonly parking: { readonly wideM: number; readonly shares: Readonly<Record<string, number>>; readonly full: number; readonly laneMostM: number }
  }
  readonly plates: { readonly ground: Hex; readonly ink: Hex; readonly font: string; /** 路名怎么缩写：正则和换成什么，依次做 */ readonly short: readonly (readonly [from: string, to: string])[] }
  readonly fixtures: {
    /** 每隔多少米一件，0 是没有，盖过原来的 */ readonly habits: Readonly<Record<string, number | boolean>>
    /** 路口转角立不立护桩 */ readonly hasBollards: boolean
    readonly shapes: Readonly<Record<string, readonly FixtureRow[]>>
    /** 电线杆和架空线：多远一根，离路缘多远，各等级的路有几成有，哪些地方已经埋到地下。样子是 shapes 的 wirePole、wireBox（隔几根一只变压器）和 wire（1 米长，按杆距拉长） */
    readonly wires?: { readonly everyM: number; readonly outM: number; readonly boxEvery: number; readonly shares: Readonly<Record<string, number>>; readonly bare: readonly (readonly [x: number, z: number, reachM: number])[] }
    /** 车灯的灯箱在杆子左边多远、多高，和 shapes.signalPole 一致；行人灯多高。isFlat 是三盏灯横着排，红灯在看灯的人右手 */ readonly signal: { readonly isFlat?: boolean; readonly car: readonly (readonly [asideM: number, y: number])[]; readonly walkY: number }
  }
  /** 高架桥有哪几种，平常是哪一种，哪条线哪两站之间不一样。不写就照上海的箱梁 */
  readonly bridges?: { readonly usual: string; readonly streets?: ColumnStreets; readonly kinds: Readonly<Record<string, BridgeKind>>; readonly spans: readonly { readonly line: string; readonly from: string; readonly to: string; readonly kind: string; /** 两头各再往外多少米 */ readonly moreM?: readonly [from: number, to: number] }[] }
  /** 空地上铺什么，不写就照上海 */ readonly ground?: GroundStyle
  readonly cars: { readonly paints: readonly Hex[]; readonly taxi: readonly Hex[] }
}
