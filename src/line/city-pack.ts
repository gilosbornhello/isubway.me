import type { MetroRules } from '../core/metro.ts'
import { callsOf, doorProblems } from './metro-doors.ts'
import { fleetProblems, rulesOf, type Fleet, type FleetSource } from './metro-fleet.ts'
import { formProblems, type PlatformForm } from './metro-forms.ts'
import { limitProblems, type LimitRow, type LimitPack } from './metro-limits.ts'
import { undrawnGuideway, type GuidewayKind } from './guideway.ts'
import { calledOrders, oneWayLineProblems, type CityLoopEnd, type CityOneWayStops } from './loop-end.ts'
import { powerProblems } from './metro-power.ts'
import { LEVELS, type Name, type Provenance, type Sources } from './schema.ts'
import type { Walk } from './shanghai-route.ts'
import type { MetroNetwork, MetroRoute } from './shanghai-schema.ts'
import { validateNetwork } from './shanghai-validate.ts'

// 上海以外的城市包，格式见 docs/07。文件和字段照上海，所以核对也尽量用上海那一套，这里只补城市包自己多出来的。
// 只给工具和测试用，还没有接进游戏。

/** hand 是一手还是二手。how 为 map 是从公开地图量得的，等级只能写推定 */
export interface CityFact<T> extends Provenance { readonly value: T | null; readonly hand?: 'first' | 'second'; readonly how?: 'map'; /** 几份资料对不上，没有定论时，各种说法都列在这里 */ readonly claims?: readonly CityClaim<T>[]; readonly raw?: CityRaw }
export interface CityClaim<T> { readonly value: T; readonly source: string; readonly note?: string; readonly raw?: CityRaw }
/** 资料里原来的数和单位。value 是换算过的 */
export interface CityRaw { readonly value: number; readonly unit: keyof typeof UNITS }
/** 每种原单位换成哪种单位，乘多少。键是字段名的结尾 */
const UNITS = {
  mi: { Km: 1.609344 }, ft: { M: 0.3048, Mm: 304.8 }, in: { M: 0.0254, Mm: 25.4 }, mph: { Kmh: 1.609344 }, 'mph/s': { Ms2: 0.44704 }, 'km/h/s': { Ms2: 1 / 3.6 },
} as const
/** 哪几站是哪一天开的，如 2010-12-30。站名和 stationOrder 同一种写法 */
export interface CityOpening extends CityFact<string> { readonly stations: readonly string[] }
export interface CitySource extends FleetSource { readonly accessed: string; readonly licence: string; /** 引用它的数最高能写到哪一级 */ readonly level: 'public' | 'inferred'; /** 开放许可；只引用单条事实；禁止再分发，内容不得入库 */ readonly reuse: 'open' | 'facts' | 'none' }
export type Side = 'left' | 'right'
/** 当地不用中文的城市，逐站写三种站名。等级和来源说的是中文名 */
export interface CityStation extends Provenance { readonly local: string; readonly zh: string; readonly en: string; readonly hand?: 'first' | 'second'; /** 日文站名的读音，全用平假名或片假名 */ readonly kana?: string; /** 地图上没有写站名的停靠点，在这里认领 */ readonly nodes?: readonly number[] }
/** 真有、这里没做的：直通别家的线、快车、短程车、支线 */
export interface CityMissing {
  /** station 是线上还没开的站；one-way 是只有一个方向停、两个方向都先不停的站 */
  readonly kind: 'through' | 'express' | 'short' | 'branch' | 'station' | 'one-way'; readonly what: string; readonly source: string; readonly note?: string
  /** one-way 才写：往哪头开的车停，toward 是这条线首末站之一，写法和 stationOrder 一样；stations 是停哪几站，写中文名 */
  readonly toward?: string; readonly stations?: readonly string[]
  /** 不说玩家会当成没有的，写一句话给玩家看，partialNoteOf 一并给出 */
  readonly say?: string
}
/** 一趟车从头到尾走两次的站。写了才许在 stationOrder 里出现两次；站名对照和开通日期仍只写一条 */
export interface CityTwice { readonly station: string; readonly source: string; readonly note: string; /** 两次停的是两座站台时，另一座站台上的停靠点。写了，那座站台就另有一个编号（英文名后加 -2），站名不变，站数仍算一座 */ readonly apart?: readonly number[] }
/** 由弯道半径推限速用的数：V = ((超高 + 欠超高)·R / factor)^½。各国标准不同，每座城都要写 */
export interface CityCurve { readonly cantMm: CityFact<number>; readonly deficiencyMm: CityFact<number>; /** 两条钢轨中心相距多少 mm，除以 127 */ readonly factor: CityFact<number>; readonly note?: string; readonly sources: Readonly<Record<string, CitySource>> }
/** 除了本线从头到尾的普通车，还开的交路。through 是和别的线贯通、乘客不用换车；short 是只开其中一段的小交路。value 是两头的站名 */
export interface CityService extends CityFact<readonly string[]> { readonly kind: 'through' | 'short'; /** 贯通时依次经过的线，头一条是本线 */ readonly lines?: readonly string[]; /** 贯通时地图上写的线号，如 2;8 */ readonly ref?: string }
/** 地图上的标签写错或漏写的，逐条登记依据。from 是地图现在的写法，没有写是 null；地图改过来了就会报错，提醒撤掉 */
export interface CityCorrection extends Omit<CityClaim<string>, 'raw'> { readonly element: string; readonly tag: string; readonly from: string | null }
/** 英文站名写错、编号已经照错的定了的，只改名字，编号不动，旧存档才对得上。name 是中文站名，from 是现在的写法，对不上就报错 */
export interface CityRename { readonly name: string; readonly from: string; readonly en: string; readonly source: string; readonly page?: string; readonly note: string }
/** 几条线共用的站，另找一份资料写各线哪天开始停，和各线自己的站表对。查不到的写 null */
export interface CityTransfer { readonly name: string; readonly opened: Readonly<Record<string, string | null>>; readonly source: string; readonly page?: string; readonly note?: string }
/** 站名不同、公开资料写明能换的几座站，彼此都能换。每座站写一个编号，同名连通的线由工具带上；一座站可以写在几条里。walk：inside 是站内连通，outside 是要出站，null 是资料没有写。工具由它生成 metro-transfers.json */
export interface CityInterchange { readonly stations: readonly string[]; readonly walk: Walk; readonly source: string; readonly page?: string; readonly note: string }
/** 站名相同、其实不通的站。groups 是哪几条线算一座站，合起来正好是停这个站名的全部线，一条线自成一座也要写。拆开后每座多线的站在 transfers 里各写一条 */
export interface CitySplit { readonly name: string; readonly groups: readonly (readonly string[])[]; readonly source: string; readonly page?: string; readonly note: string }
/** 公开写明的限速，和弯道推定里低的那个算数。section 是整段都按它开；curve 说的是两站之间的弯，只套在最急的弯上；approach 是每站进站时；track 是地图轨道上写的，只套在写了编号的那几段。section 加 atM 是地图上写的、编号又对不上线网，按位置套上的几段。其余的位置从线网推，不是公开的 */
export interface CityCap extends CityFact<number> { readonly kind: 'section' | 'curve' | 'approach' | 'track'; /** 从哪站到哪站，照站表的写法 */ readonly between: readonly [string, string]; /** section 才能写：只管其中的地下段 */ readonly only?: 'underground'; /** track 才写：地图轨道编号，都要在这条线的交路里 */ readonly ways?: readonly number[]; /** track 才写：地图分方向写的，只管从 between 前一站往后一站开的车 */ readonly oneWay?: true; /** 只管开往这一头的车，是 between 里的一个。不写就是两个方向都管 */ readonly toward?: string; /** section 才能写：按位置套上的几段，里程从这趟车的轨道起点数。同一条线两个方向各写各的，要一起写 toward */ readonly atM?: readonly (readonly [number, number])[] }
/** 实体的干线。车次是车怎么走，干线是股道和车站在哪里，一条干线上常有几个车次。value 是分部：A 是窄车，B 是宽车，两种车不混跑；SIR 是不和地铁相连的斯塔滕岛铁路 */
export interface CityTrunk extends CityFact<string> { readonly name: Name }
/** 这个车次在一条干线上从哪站到哪站，停哪股道：outer 四股道或三股道的外侧，inner 四股道的里面两股，middle 三股道的中间一股，only 只有两股。back 是反方向走得不一样时写的。一段一段接起来，要盖住全部车站 */
export interface CityRun extends CityFact<string> { readonly trunk: string; readonly between: readonly [string, string]; readonly back?: string }
/** 只能看的原因：doors 是开门侧核定加推定不到一半，vehicle 是这种车的模型还开不了 */
export type CityViewReason = { readonly kind: 'doors'; readonly note: string } | { readonly kind: 'vehicle'; /** 什么车，如中低速磁浮 */ readonly vehicle: string; readonly source: string; readonly note: string }
/** 实际已经开得更远，地图没列全，这里先只收一段。between 是实际的两头，stations 是实际一共几站，uncollected 是没收的站，source 是开通公告 */
export interface CityPartial { readonly between: readonly [string, string]; readonly stations: number; /** 没收的那段叫什么，如东延 */ readonly part: string; readonly uncollected: readonly string[]; readonly source: string; readonly note: string }
export interface CityLine {
  readonly name: Name
  /** 地图上的线号和这里的线路编号不同时才写，如 25N */
  readonly ref?: string
  readonly names?: readonly CityStation[]
  readonly missing?: readonly CityMissing[]
  /** 只收了一段的线。公开里程照全线写，不和收了的这段比；玩家看到的那句话由 partialNoteOf 给 */
  readonly partial?: CityPartial
  readonly services?: readonly CityService[]
  readonly twice?: readonly CityTwice[]
  readonly caps?: readonly CityCap[]
  readonly runs?: readonly CityRun[]
  /** 自己定的线路颜色，如 #7a8290。不写就用原包里的 */
  readonly colour?: CityFact<string>
  /** 不是普通两条钢轨的才写。尺寸在 metro-power.json。画面还画不出的，viewReasonsOf 自动算作只能看 */
  readonly guideway?: GuidewayKind
  /** 地图把两个方向画在同一条轨道上，实际是两股。画在一起的是哪几段，工具写进 network.json 的 drawnAsOne。标了就只能看，等地图补齐或另有来源分得开两股道 */
  readonly drawnAsOne?: { readonly level: 'inferred'; readonly source: string; readonly note: string }
  /** 只有一个方向停的站。写了，两个方向的站序才可以不正好相反；程序还不会这样掉头和选站，viewReasonsOf 自动算作只能看 */
  readonly oneWayStops?: readonly CityOneWayStops[]
  /** 到市中心绕环一圈再开回来的 */
  readonly loopEnd?: CityLoopEnd
  /** 只能看，不能开。标了就要写 viewReason */
  readonly viewOnly?: true
  readonly viewReason?: CityViewReason
  readonly openings: readonly CityOpening[]
  readonly stationOrder: CityFact<readonly string[]>
  readonly gaugeMm: CityFact<number>; readonly runningSide: CityFact<Side>; readonly tracks: CityFact<number>
  /** 公开的线路全长。常常不说从哪里算到哪里 */ readonly lengthKm: CityFact<number>; /** 公开里程说的是首末站之间的长度，地图在站外还画了很长的尾轨，拿整条轨道比会差过头。登记了的只比首末站之间，误差限不变 */ readonly lengthBetween?: CityBetween; /** 首末两站之间，由公布的站间距加起来 */ readonly stationsKm: CityFact<number>; readonly maxSpeedKmh: CityFact<number>
  readonly block: CityFact<string>; readonly signalSystem: CityFact<string>; readonly cabSignal: CityFact<boolean>; /** 平时驾驶室里几个人 */ readonly crew: CityFact<number>
  readonly automation: CityFact<number>; readonly gradient: CityFact<number>; readonly sectionLimits: CityFact<string>
}
/** tailM 是首末站以外的轨道一共多长，和地图量得的对不上就报错 */
export interface CityBetween { readonly tailM: number; readonly source: string; readonly note: string }
/** 轨道不是从 OpenStreetMap 来的，写明署名、许可，和它在线网包里的来源编号 */
export interface CityCredit { readonly id: string; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly dataUrl: string }
/** 轨道以外还从别家开放数据里量了东西的，另写一条署名，scope 说清用在哪里 */
export interface CityExtraCredit extends Omit<CityCredit, 'id'> { readonly scope: string }
/** 两个线路关系接成一条。只许接公开资料写明一趟车直通的；first 取到 at 为止，then 从 at 之后接上，留下 relations 里登记的那个编号 */
export interface CityJoin { readonly first: number; readonly then: number; /** 接在哪座站 */ readonly at: string; readonly source: string; /** 哪天起直通 */ readonly since: string; readonly note: string }
/** 地图画着、公开资料写没开的停靠点，取资料时剔掉。它还在地图上，说明要写截至哪天，以后重查 */
export interface CityStopDrop { readonly kind: 'drop'; readonly node: number; readonly name: string; /** 落在哪条线。只能看的线多出来的登记要写，才能不算进能开的那 6 处 */ readonly line?: string; readonly sources: readonly string[]; /** 其中哪一份是运营方或政府的 */ readonly official: string; readonly note: string }
/** 资料写到的路口，位置在地图上量 */
export interface CityCrossing { readonly name: string; readonly lat: number; readonly lon: number; readonly source: string }
/** 公开写明的车站自己的坐标。from 写是车站条目写的，还是地图上的车站点；条目的坐标可能就是从地图抄的，两个都有也不算两份独立来源 */
export interface CityStopPoint { readonly from: 'article' | 'map'; readonly lat: number; readonly lon: number; readonly source: string }
/** 地图把两站之间画长或画短、两头站距合不拢时，拿不靠站距的公开位置去核：别的线上同名的站、一个路口，或公开写明的车站自己的坐标（point）。资料写明车站夹在两个路口之间的写 between，直接由路口和站长定位 */
export type CityStopNear = { readonly kind: 'station' } | CityCrossing & { readonly kind: 'crossing'; /** 站体多长，没有公开数写 null */ readonly bodyM: number | null } | { readonly kind: 'point'; readonly points: readonly CityStopPoint[] } | { readonly kind: 'between'; readonly crossings: readonly [CityCrossing, CityCrossing]; /** 站体多长，出自哪里 */ readonly bodyM: number; readonly bodySource: string }
/** 公开资料写已开通、地图漏画的停靠点。照公开站距落在轨道上，位置是推定的。只补漏画的，不挪已有的 */
export interface CityStopAdd { readonly kind: 'add'; readonly relation: number; readonly name: string; readonly nameEn: string; /** 按这条关系的行车方向，前一站和后一站 */ readonly after: string; readonly before: string; readonly afterM: number; readonly beforeM: number; /** 站距出自哪里，要是公开的数 */ readonly spacing: string; readonly near?: CityStopNear; /** 前后两站有一站在地图上画偏了，只从没画偏的那一站量 */ readonly oneEnd?: { readonly trust: 'after' | 'before'; /** 画偏了多少米：公开和地图两站之间差多少 */ readonly offM: number }; readonly sources: readonly string[]; readonly official: string; readonly note: string }
/** 停靠点画在这条关系自己的轨道上，关系却漏列了这一站：头一站、末一站，或排在哪一站后面。位置用地图的，等级是推定 */
export interface CityStopList { readonly kind: 'list'; readonly relation: number; readonly node: number; readonly name: string; readonly at: 'first' | 'last' | { readonly after: string }; /** 关系列的是同名、但离轨道太远的站名点，拿画在轨道上的停靠点顶替它 */ readonly instead?: number; readonly sources: readonly string[]; readonly note: string }
export type CityStopEdit = CityStopDrop | CityStopAdd | CityStopList
/** 地图把对面轨道上的停靠点误连进这条轨道，线在那里折回去。去掉那个点，停车位置改到地图画的站台中心 */
export interface CityStray { /** 哪个方向的关系 */ readonly relation: number; readonly way: number; readonly node: number; readonly name: string; /** 站台在地图上的编号 */ readonly platform: number; readonly source: string; readonly note: string }
/** 轨道上 railway:preferred_direction 的原文 */
export type CityDirection = 'forward' | 'backward'
/** 地图把同一段两股轨道写进了相反方向的关系，互换。ways 照现在各在哪条关系里、按行车次序写，每条附登记时的行车方向标签 */
export interface CitySwap { readonly relations: readonly [number, number]; readonly ways: readonly [CitySwapWays, CitySwapWays]; readonly sources: readonly string[]; readonly note: string }
export type CitySwapWays = readonly (readonly [way: number, direction: CityDirection])[]
/** 地图把 relation 这个方向画断了，照完整的对向 of 反着走。两个方向就画在同一条轨道上，那条线要写 drawnAsOne */
export interface CityMirror { readonly relation: number; readonly of: number; /** 自己的停靠点离照走的轨道太远，改用对向同一站停靠点的 */ readonly stopsFrom?: readonly string[]; readonly source: string; /** 断在哪里、断多长 */ readonly note: string }
/** 地图一条关系里写了不该一趟车开完的轨道，写法有：截到尽头站的写 keep，剪掉头尾一截的写 beyond，中途必须换车、截成两条线的写 change；一头的单向环先不收的写 loop，是第四种 */
export type CityTrim = CityTrimKeep | CityTrimBeyond | CityTrimChange | CityTrimLoop
/** 一头是单向环，车到 loop 这一站后接着绕一圈、再停一次才开回去，环先不收。arrive 是头一次停的停靠点（往环开的到这里为止），depart 是绕完停的（回程从这里开始），stations 是环上各站，照行车次序 */
export interface CityTrimLoop { readonly relation: number; readonly loop: string; readonly arrive: number; readonly depart: number; readonly stations: readonly string[]; /** 公开资料写明绕圈走法的原话 */ readonly quote: string; readonly source: string; readonly note: string }
/** 公开资料写明乘客必须在 change 这一站换车。在这一站的站台截成两条线，lines 和 vehicles 照这条关系的行车方向写。两头的车一样的，要写 quote；一头是绕回本站的圈，这一站停两次的，要写 at 和 ring */
export interface CityTrimChange { readonly relation: number; readonly change: string; /** 换车以前、以后各是哪条线 */ readonly lines: readonly [before: string, after: string]; /** 两头各用什么车，写到几节 */ readonly vehicles: readonly [before: string, after: string]; /** 两头的车一样时，公开资料写明要换车或换站台的原话 */ readonly quote?: string; /** 停两次时，在哪一个停靠点截 */ readonly at?: number; /** 圈的首末都停在哪一个停靠点，圈叫什么（写明内环还是外环） */ readonly ring?: { readonly stop: number; readonly name: string }; readonly source: string; readonly note: string }
/** 首站之前或末站之后的轨道折了回来，车开不过去。从 beyond 这个折点往外剪掉，cutM 是剪掉多少米 */
export interface CityTrimBeyond { readonly relation: number; readonly way: number; readonly beyond: number; readonly cutM: number; readonly source: string; readonly note: string }
/** 车进了尽头站换头再开到别处，地图写成一条关系。截到尽头站为止，keep 是留下的头末两站，照这条关系的行车方向写 */
export interface CityTrimKeep { readonly relation: number; readonly keep: readonly [first: string, last: string]; readonly source: string; /** 哪天的时刻表、哪些时段的车还要换头开出去 */ readonly note: string }
/** 地图上很长一段没有折点，有公开站距证明差不多是直的。只放行，不动线形 */
export interface CityStraight { /** 哪个方向的关系 */ readonly relation: number; /** 夹在哪两站之间，照行车方向 */ readonly from: string; readonly to: string; /** 这两站的公开站距 */ readonly publicM: number; /** 整段在这条隧道里的，长一点也放行。隧道多长要有公开来源 */ readonly tunnel?: { readonly name: string; readonly lengthM: number; readonly source: string }; readonly source: string; readonly note: string }
/** 长直段的线形没有查到，又过不了能开的那一套规则：画成直线，这条线自动算作只能看 */
export interface CityBlankStraight { readonly relation: number; readonly from: string; readonly to: string; /** 多长没有折点 */ readonly longM: number; /** 这两站的公开站距，没有查到写 null */ readonly publicM: number | null; readonly viewOnly: true; readonly source: string; readonly note: string }
/** 地图把一个不是停靠点的折点点歪了，画线时略过它 */
export interface CityKink { readonly relation: number; readonly way: number; readonly node: number; /** 略过以后，这一段短多少米 */ readonly shorterM: number; /** 单股变双股的地方错开多少米。只有画成一股、只能看的线才许写，写了放宽到 6 米；fixme 是地图在这个点上的原话 */ readonly splitM?: number; readonly fixme?: string; readonly source: string; readonly note: string }
/** 地图线形太粗，一个折点折超过 60 度。只许用在写了 drawnAsOne、只能看的线上，最多 65 度，照地图原样画。两个方向各登一条 */
export interface CityCorner { readonly relation: number; readonly node: number; /** 折多少度，记到 0.1 */ readonly turnDeg: number; readonly source: string; readonly note: string }
export interface CityExtract { readonly corners?: readonly CityCorner[]; readonly trims?: readonly CityTrim[]; readonly mirrors?: readonly CityMirror[]; readonly swaps?: readonly CitySwap[]; readonly kinks?: readonly CityKink[]; readonly straights?: readonly (CityStraight | CityBlankStraight)[]; readonly strays?: readonly CityStray[]; readonly stops?: readonly CityStopEdit[]; readonly joins?: readonly CityJoin[]; readonly credit?: CityCredit; /** 还要用到的别的原包，如车站表 */ readonly also?: readonly { readonly title: string; readonly url: string; readonly file: string; readonly bytes: number; readonly sha256: string; readonly accessed: string; readonly licence: string; readonly level: 'public' | 'inferred' }[]; readonly title: string; readonly url: string; readonly file: string; readonly bytes: number; readonly sha256: string; readonly dataUntil: string; readonly accessed: string; readonly licence: string; readonly level: 'public' | 'inferred'; readonly relations: readonly number[] }
export interface CityPack {
  readonly schema: 'itrain.city-pack/1'; readonly id: string; readonly version: string; readonly status: 'draft' | 'held' | 'open'
  readonly name: Name & { readonly local?: string; readonly lang?: string }
  readonly timeZone: string; readonly origin: { readonly lat: number; readonly lon: number; /** 原点处一度多少米。不写就用上海那套换算，离赤道越远差得越多 */ readonly metresPerDegree?: { readonly lat: number; readonly lon: number } }
  readonly roadSide: CityFact<Side>
  readonly sources: Readonly<Record<string, CitySource>>
  readonly extract: CityExtract
  readonly credits?: readonly CityExtraCredit[]
  readonly curve: CityCurve
  readonly corrections?: readonly CityCorrection[]
  readonly transfers?: readonly CityTransfer[]
  readonly renames?: readonly CityRename[]
  readonly interchanges?: readonly CityInterchange[]
  readonly splits?: readonly CitySplit[]
  /** 界面上线路按这个次序排，每条线都要写到。不写就照车站登记的先后 */
  readonly lineOrder?: readonly string[]
  /** 资料查到哪一天、有哪几段那时还没有开，写成一两句话，来源页照着显示 */
  readonly cutoff?: string
  readonly trunks?: Readonly<Record<string, CityTrunk>>
  readonly lines: Readonly<Record<string, CityLine>>
}
export type CityNetwork = Omit<MetroNetwork, 'schema' | 'sampleLink' | 'sources' | 'stations'> & { stations: (MetroNetwork['stations'][number] & { name: Name })[]; schema: 'itrain.city-network/1'; sources: Readonly<Record<string, Sources[string] & Pick<CitySource, 'licence' | 'level'>>> }

/** 一座城的全部文件，都是刚解析出来、还没核对的 */
export interface CityFiles { readonly pack: unknown; readonly network: unknown; readonly doors: unknown; readonly forms: unknown; readonly fleets: unknown; readonly power: unknown; readonly limits: unknown }

/** 量得的长度和公开里程最多差这么多。首末站外的尾轨、计里程的办法都会带来一点差别 */
const LENGTH_SHARE = 0.03
/** 站间距加起来的口径和量的一样，该更近 */
const STATIONS_SHARE = 0.01

type Fields = Record<string, unknown>
type Check = (value: unknown) => boolean
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): readonly unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [null])
const isText: Check = (value) => typeof value === 'string' && value !== ''
const isPositive: Check = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0
const isSide: Check = (value) => value === 'left' || value === 'right'
const oneOf = (...list: readonly unknown[]): Check => (value) => list.includes(value)

const LINE_FACTS: Readonly<Record<Exclude<keyof CityLine, 'name' | 'ref' | 'openings' | 'names' | 'missing' | 'partial' | 'services' | 'twice' | 'caps' | 'runs' | 'colour' | 'guideway' | 'drawnAsOne' | 'oneWayStops' | 'loopEnd' | 'viewOnly' | 'viewReason' | 'lengthBetween'>, Check>> = {
  stationOrder: (value) => Array.isArray(value) && value.length > 1 && value.every(isText) && new Set(value).size === value.length,
  gaugeMm: isPositive, runningSide: isSide, tracks: oneOf(2, 3, 4), lengthKm: isPositive, stationsKm: isPositive, maxSpeedKmh: isPositive,
  block: isText, signalSystem: isText, cabSignal: (value) => typeof value === 'boolean', crew: oneOf(0, 1, 2), automation: oneOf(0, 1, 2, 3, 4),
  gradient: (value) => typeof value === 'number' && Number.isFinite(value), sectionLimits: isText,
}

/** 换算过的数要和原来的数对得上。取整最多差千分之一 */
const RAW_SHARE = 0.001
function rawProblems(name: string, { value, raw, claims }: Fields): string[] {
  const inner = Array.isArray(claims) ? claims.filter(isRecord).flatMap((claim) => rawProblems(name, { value: claim.value, raw: claim.raw })) : []
  if (raw === undefined) return inner
  const table: Readonly<Record<string, Readonly<Record<string, number>>>> = UNITS, scale = isRecord(raw) ? Object.entries(table[String(raw.unit)] ?? {}).find(([ending]) => name.endsWith(ending))?.[1] : undefined
  if (!isRecord(raw) || scale === undefined || typeof raw.value !== 'number') return [...inner, `${name} 的原单位不对`]
  return Math.abs(Number(value) / (raw.value * scale) - 1) <= RAW_SHARE ? inner : [...inner, `${name} 和原值 ${raw.value} ${String(raw.unit)} 换算对不上`]
}

/** 等级、来源、有没有值，三样要说得通 */
function factProblems(name: string, fact: unknown, isValue: Check, sources: Fields): string[] {
  if (!isRecord(fact)) return [`${name} 没有写`]
  const { value, level, source, note, hand, how, claims } = fact, problems: string[] = []
  if (!LEVELS.some((known) => known === level)) problems.push(`${name} 的等级不对`)
  if (!isText(source) || !Object.hasOwn(sources, String(source))) problems.push(`${name} 没有来源`)
  if ((level === 'unknown') !== (value === null)) problems.push(`${name} 的等级和有没有值不符`)
  if (value !== null && !isValue(value)) problems.push(`${name} 的值不对`)
  if ((level === 'inferred' || level === 'unknown') && !isText(note)) problems.push(`${name} 没有写理由`)
  if (level === 'public' && hand !== 'first' && hand !== 'second') problems.push(`${name} 没有写一手还是二手`)
  if (level === 'public' && source === 'design') problems.push(`${name} 是本项目推定，不能写公开`)
  if (how !== undefined && (how !== 'map' || level !== 'inferred')) problems.push(`${name} 从地图量得，等级只能写推定`)
  problems.push(...rawProblems(name, fact))
  if (claims !== undefined) {
    const said = Array.isArray(claims) ? claims.filter(isRecord) : []
    if (value !== null || new Set(said.map((claim) => JSON.stringify(claim.value))).size < 2) problems.push(`${name} 有定论就不并列，没定论至少并列两种说法`)
    if (!said.every((claim) => isValue(claim.value) && Object.hasOwn(sources, String(claim.source)))) problems.push(`${name} 并列的说法没有来源或值不对`)
  }
  return problems
}

const isDay: Check = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = new Date(`${value}T00:00:00Z`) // 13 月是无效日期，2 月 30 日会滚到 3 月，两种都不收
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
}
/** 每座站恰好一个开通日期 */
function openingProblems(line: string, raw: unknown, order: unknown, sources: Fields): string[] {
  const items = Array.isArray(raw) ? raw.filter(isRecord) : [], names = items.flatMap(({ stations }) => (Array.isArray(stations) ? stations.map(String) : []))
  const wanted = isRecord(order) && Array.isArray(order.value) ? order.value.map(String) : []
  return [
    ...items.flatMap((item, i) => factProblems(`${line} 的第 ${i + 1} 批开通`, item, isDay, sources)),
    ...wanted.filter((name) => !names.includes(name)).map((name) => `${line} 的 ${name} 没有写开通日期`),
    ...names.filter((name, i) => !wanted.includes(name) || names.indexOf(name) !== i).map((name) => `${line} 的开通日期里，${name} 写重了或不在站表上`),
  ]
}

const KANA = /^[ぁ-ゖァ-ヺー]+$/
/** 写明走两次的站，要在站序里隔开出现两次 */
function twiceProblems(line: string, raw: unknown, order: readonly unknown[], sources: Fields): string[] {
  return listOf(raw).flatMap((item) => {
    if (!isRecord(item) || !isText(item.station) || !isText(item.note) || !Object.hasOwn(sources, String(item.source)) || (item.apart !== undefined && !(listOf(item.apart).length > 0 && listOf(item.apart).every(isPositive)))) return [`${line} 走两次的站没有写全`]
    const at = order.flatMap((name, i) => (name === item.station ? [i] : [])), [first = 0, second = 0] = at
    return at.length === 2 && second - first > 1 ? [] : [`${line} 的 ${String(item.station)} 写了走两次，站序里却不是隔开的两次`]
  })
}
/** 站序里去掉写明走两次的站的后一次，剩下的不许重名 */
function onceOnly(fact: unknown, twice: unknown): unknown {
  const names = listOf(twice).filter(isRecord).map(({ station }) => station)
  return isRecord(fact) && Array.isArray(fact.value) ? { ...fact, value: fact.value.filter((name, i, all) => !names.includes(name) || all.indexOf(name) === i) } : fact
}

/** 站表上每座站恰好一条站名，中文名和别的事实一样要有等级和来源 */
function nameProblems(line: string, raw: unknown, order: unknown, sources: Fields): string[] {
  if (raw === undefined) return []
  const items = Array.isArray(raw) ? raw.filter(isRecord) : [], names = items.map(({ local }) => local), wanted: unknown[] = isRecord(order) && Array.isArray(order.value) ? order.value : []
  return [
    ...items.flatMap((item) => [...factProblems(`${line} 的站名 ${String(item.local)}`, { ...item, value: item.zh }, isText, sources), ...(isText(item.en) ? [] : [`${line} 的站名 ${String(item.local)} 没有英文`]), ...(item.kana === undefined || (typeof item.kana === 'string' && KANA.test(item.kana)) ? [] : [`${line} 的站名 ${String(item.local)} 的假名不对`])]),
    ...wanted.filter((name) => names.filter((own) => own === name).length !== 1).map((name) => `${line} 的 ${String(name)} 没有写站名对照，或写重了`),
    ...names.filter((name) => !wanted.includes(name)).map((name) => `${line} 的站名 ${String(name)} 不在站表上`),
  ]
}
const isJoin = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && [item.first, item.then].filter((id) => relations.includes(id)).length === 1 && isText(item.at) && isText(item.note) && Object.hasOwn(sources, String(item.source)) && isRecord(sources[String(item.source)]) && (sources[String(item.source)] as Fields).level === 'public' && /^\d{4}-\d{2}-\d{2}$/.test(String(item.since))
const isCrossing = (own: unknown, isPublic: (id: unknown) => boolean): boolean => isRecord(own) && isText(own.name) && Number.isFinite(own.lat) && Number.isFinite(own.lon) && isPublic(own.source)
/** 两个都有就都列，一种只列一个 */
const isPoints = (own: unknown, isPublic: (id: unknown) => boolean): boolean => Array.isArray(own) && own.length > 0 && new Set(own.map((point) => isRecord(point) ? point.from : null)).size === own.length && own.every((point) => isRecord(point) && oneOf('article', 'map')(point.from) && Number.isFinite(point.lat) && Number.isFinite(point.lon) && isPublic(point.source))
function isNear(near: unknown, isPublic: (id: unknown) => boolean): boolean {
  if (!isRecord(near)) return false
  if (near.kind === 'between') return Array.isArray(near.crossings) && near.crossings.length === 2 && near.crossings.every((own) => isCrossing(own, isPublic)) && isPositive(near.bodyM) && isPublic(near.bodySource)
  return near.kind === 'station' || (near.kind === 'point' && isPoints(near.points, isPublic)) || (near.kind === 'crossing' && isCrossing(near, isPublic) && (near.bodyM === null || isPositive(near.bodyM)))
}
/** 轨道只许更正一样：地上、高架还是地下。地图没有写才认，是推定的 */
const isWayStructure = ({ element, tag, from, value, note }: Fields): boolean => /^way\/\d+$/.test(String(element)) && tag === 'structure' && from === null && ['elevated', 'surface', 'underground'].includes(String(value)) && String(note).includes('推定')

/** 开没开要有两份公开来源，一份是运营方或政府的；只找到一份就在说明里写出来 */
function isStopEdit(item: unknown, sources: Fields, relations: readonly unknown[]): boolean {
  const isPublic = (id: unknown): boolean => { const own = sources[String(id)]; return Object.hasOwn(sources, String(id)) && isRecord(own) && own.level === 'public' }
  if (!isRecord(item) || !isText(item.name) || typeof item.note !== 'string') return false
  const { note } = item, from = [...new Set(listOf(item.sources))]
  if (item.kind === 'list') return from.length > 0 && from.every(isPublic) && relations.includes(item.relation) && isPositive(item.node) && (item.at === 'first' || item.at === 'last' || (isRecord(item.at) && isText(item.at.after))) && (item.instead === undefined || (isPositive(item.instead) && item.instead !== item.node)) && note.includes('推定')
  if (from.length === 0 || !from.every(isPublic) || !from.includes(item.official) || (from.length === 1 && !note.includes('只有一个来源'))) return false
  if (item.kind === 'drop') return isPositive(item.node) && (item.line === undefined || isText(item.line)) && /截至 \d{4}-\d{2}-\d{2}/.test(note)
  return item.kind === 'add' && relations.includes(item.relation) && [item.nameEn, item.after, item.before].every(isText) && isPositive(item.afterM) && isPositive(item.beforeM) && isPublic(item.spacing) && (item.oneEnd !== undefined ? isOneEnd(item, isPublic, note) : item.near === undefined ? note.includes('位置按公开站距推定') : isNear(item.near, isPublic) && note.includes(isRecord(item.near) && item.near.kind === 'between' ? '按两个路口和站长定位' : '按公开站距比例落点') && (!isRecord(item.near) || item.near.kind !== 'point' || ['可能差几十米', ...(listOf(item.near.points).length > 1 ? ['不算两份独立来源'] : [])].every((words) => note.includes(words))))
}
/** 只从一头量的：要拿路口核，说明里写哪一站画偏、偏多少 */
function isOneEnd({ oneEnd, near, after, before }: Fields, isPublic: (id: unknown) => boolean, note: string): boolean {
  if (!isRecord(oneEnd) || (oneEnd.trust !== 'after' && oneEnd.trust !== 'before') || !isPositive(oneEnd.offM) || !isRecord(near) || near.kind !== 'crossing' || !isNear(near, isPublic)) return false
  return ['位置推定（只从一头量公开站距落点）', `${String(oneEnd.trust === 'after' ? before : after)}画偏`, `${oneEnd.offM} 米`].every((words) => note.includes(words))
}
function isSwap(item: unknown, isPublic: (id: unknown) => boolean, relations: readonly unknown[]): boolean {
  if (!isRecord(item) || !String(item.note).includes('推定')) return false
  const pair = listOf(item.relations), groups = listOf(item.ways), from = listOf(item.sources), isGroup = (ways: unknown) => listOf(ways).length > 0 && listOf(ways).every((own) => { const [way, direction] = listOf(own); return isPositive(way) && (direction === 'forward' || direction === 'backward') })
  return pair.length === 2 && pair[0] !== pair[1] && pair.every((id) => relations.includes(id)) && groups.length === 2 && groups.every(isGroup) && from.length > 0 && from.every(isPublic)
}
const isMirror = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && item.relation !== item.of && [item.relation, item.of].every((id) => relations.includes(id)) && (item.stopsFrom === undefined || (listOf(item.stopsFrom).length > 0 && listOf(item.stopsFrom).every(isText))) && isPublicSource(sources, item.source) && ['推定', '断'].every((word) => String(item.note).includes(word))
const isTrim = (item: unknown, sources: Fields, relations: readonly unknown[], lines: Fields): boolean => isRecord(item) && (item.loop !== undefined ? isLoopTrim(item, sources, relations) : item.change !== undefined ? isChangeTrim(item, sources, relations, lines) : item.beyond === undefined ? isKeepTrim(item, sources, relations) : isBeyondTrim(item, sources, relations))
/** 原话短到这样，看不出写了要换车 */
const QUOTE_LEAST = 10
const isChangeTrim = (item: Fields, sources: Fields, relations: readonly unknown[], lines: Fields): boolean => {
  const [own, cars] = [listOf(item.lines), listOf(item.vehicles)]
  return relations.includes(item.relation) && item.keep === undefined && item.beyond === undefined && isText(item.change) && own.length === 2 && own[0] !== own[1] && own.every((line) => Object.hasOwn(lines, String(line))) && cars.length === 2 && (cars[0] === cars[1] ? typeof item.quote === 'string' && item.quote.trim().length >= QUOTE_LEAST : item.quote === undefined) && (item.at === undefined ? item.ring === undefined : isPositive(item.at) && isRecord(item.ring) && isPositive(item.ring.stop) && isText(item.ring.name)) && cars.every((car) => /\S \d+ 节/.test(String(car))) && isPublicSource(sources, item.source) && String(item.note).includes('必须') && String(item.note).includes('换车')
}
const isLoopTrim = (item: Fields, sources: Fields, relations: readonly unknown[]): boolean => relations.includes(item.relation) && [item.keep, item.beyond, item.change].every((other) => other === undefined) && isText(item.loop) && isPositive(item.arrive) && isPositive(item.depart) && listOf(item.stations).length > 1 && new Set(listOf(item.stations)).size === listOf(item.stations).length && listOf(item.stations).every((name) => isText(name) && name !== item.loop) && typeof item.quote === 'string' && item.quote.trim().length >= QUOTE_LEAST && isPublicSource(sources, item.source) && ['单向', '绕'].every((word) => String(item.note).includes(word))
const isBeyondTrim = (item: Fields, sources: Fields, relations: readonly unknown[]): boolean => relations.includes(item.relation) && item.keep === undefined && [item.way, item.beyond, item.cutM].every(isPositive) && isPublicSource(sources, item.source) && ['推定', '折'].every((word) => String(item.note).includes(word))
const isKeepTrim = (item: Fields, sources: Fields, relations: readonly unknown[]): boolean => relations.includes(item.relation) && Array.isArray(item.keep) && item.keep.length === 2 && item.keep.every(isText) && item.keep[0] !== item.keep[1] && isPublicSource(sources, item.source) && /\d{4}-\d{2}-\d{2}/.test(String(item.note)) && ['换头', '时段'].every((word) => String(item.note).includes(word))
const isStray = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && relations.includes(item.relation) && [item.way, item.node, item.platform].every(isPositive) && isText(item.name) && isText(item.note) && Object.hasOwn(sources, String(item.source))
/** 站距只证明差不多是直的，线形和限速仍是推定，说明里要写出来 */
const isStraight = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && (item.viewOnly === undefined ? isKnownStraight(item, sources, relations) : isBlankStraight(item, sources, relations))
/** 只给看的那种：线形没有查到，照实写未知；没有公开站距的也写未知 */
const isBlankStraight = (item: Fields, sources: Fields, relations: readonly unknown[]): boolean => item.viewOnly === true && relations.includes(item.relation) && isText(item.from) && isText(item.to) && isPositive(item.longM) && item.tunnel === undefined && (item.publicM === null || isPositive(item.publicM)) && isPublicSource(sources, item.source) && ['线形没有查到', ...(item.publicM === null ? ['公开站距未知'] : [])].every((words) => String(item.note).includes(words))
const isKnownStraight = (item: Fields, sources: Fields, relations: readonly unknown[]): boolean => relations.includes(item.relation) && isText(item.from) && isText(item.to) && isPositive(item.publicM) && isRecord(sources[String(item.source)]) && (sources[String(item.source)] as Fields).level === 'public' && typeof item.note === 'string' && ['线形是推定', '没有查到平面图和曲线半径', '限速', ...(item.tunnel === undefined ? [] : ['在隧道里', '未知'])].every((words) => String(item.note).includes(words)) && (item.tunnel === undefined || (isRecord(item.tunnel) && isText(item.tunnel.name) && isPositive(item.tunnel.lengthM) && isPublicSource(sources, item.tunnel.source)))
const isPublicSource = (sources: Fields, id: unknown): boolean => { const own = Object.hasOwn(sources, String(id)) ? sources[String(id)] : null; return isRecord(own) && own.level === 'public' }
const isKink = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && relations.includes(item.relation) && isPositive(item.way) && isPositive(item.node) && typeof item.shorterM === 'number' && Number.isFinite(item.shorterM) && item.shorterM >= 0 && (item.splitM === undefined ? item.fixme === undefined : isPositive(item.splitM) && isText(item.fixme)) && isText(item.note) && Object.hasOwn(sources, String(item.source))
const isCorner = (item: unknown, sources: Fields, relations: readonly unknown[]): boolean => isRecord(item) && relations.includes(item.relation) && isPositive(item.node) && typeof item.turnDeg === 'number' && item.turnDeg > 60 && item.turnDeg <= 65 && typeof item.note === 'string' && item.note.includes('地图线形很粗，弯道不是真实样子') && Object.hasOwn(sources, String(item.source))
const isMissing = (item: unknown, sources: Fields): boolean => isRecord(item) && oneOf('through', 'express', 'short', 'branch', 'station', 'one-way')(item.kind) && isText(item.what) && Object.hasOwn(sources, String(item.source)) && (item.say === undefined || isText(item.say))
/** 只有一个方向停的：往哪头、哪几站都要写，站不能又在站序里，那一头要是首站或末站 */
function oneWayProblems(line: string, missing: unknown, order: readonly unknown[], names: unknown): string[] {
  const taken = new Set([...order, ...listOf(names).map((own) => (isRecord(own) ? own.zh : null))])
  return listOf(missing).flatMap((item) => {
    if (!isRecord(item) || (item.kind !== 'one-way' && item.toward === undefined && item.stations === undefined)) return []
    const stops = listOf(item.stations)
    return item.kind === 'one-way' && stops.length > 0 && new Set(stops).size === stops.length && stops.every((name) => isText(name) && !taken.has(name)) && (item.toward === order[0] || item.toward === order.at(-1)) ? [] : [`${line} 只有一个方向停的站没有写对：往首站还是末站、停哪几站，这些站不能又在站序里`]
  })
}

/** 只收了一段的：收了的加没收的正好是全线，恰好有一头是实际的终点，公开里程要有数 */
function partialProblems(line: string, { partial, stationOrder, lengthKm }: Fields, sources: Fields): string[] {
  if (partial === undefined) return []
  if (!isRecord(partial) || !isText(partial.part) || !isText(partial.note) || !isPublicSource(sources, partial.source)) return [`${line} 只收了一段，叫什么、来源、说明都要写`]
  const order = isRecord(stationOrder) ? listOf(stationOrder.value) : [], left = listOf(partial.uncollected), ends = listOf(partial.between), problems: string[] = []
  if (left.length === 0 || new Set(left).size !== left.length || left.some((name) => order.includes(name))) problems.push(`${line} 没收的站没有写，或和收了的重了`)
  if (partial.stations !== order.length + left.length) problems.push(`${line} 收了 ${order.length} 站，没收 ${left.length} 站，加起来不是全线的 ${String(partial.stations)} 站`)
  if (ends.length !== 2 || [ends[0] === order[0] && left.at(-1) === ends[1], ends[1] === order.at(-1) && left[0] === ends[0]].filter(Boolean).length !== 1) problems.push(`${line} 实际的两头，要一头是收了的、一头是没收的`)
  if (!isRecord(lengthKm) || lengthKm.value === null) problems.push(`${line} 只收了一段，公开里程照全线写`)
  return problems
}

/** 小交路要在站表上，贯通要写清经过哪几条线 */
function serviceProblems(line: string, raw: unknown, lines: Fields, sources: Fields): string[] {
  if (raw === undefined) return []
  const orderOf = (id: unknown): string[] => { const own = lines[String(id)], order = isRecord(own) ? own.stationOrder : null; return isRecord(order) && Array.isArray(order.value) ? order.value.map(String) : [] }
  return (Array.isArray(raw) ? raw : [null]).flatMap((item: unknown, i) => {
    const name = `${line} 的第 ${i + 1} 种交路`
    if (!isRecord(item) || (item.kind !== 'through' && item.kind !== 'short')) return [`${name}没有写全`]
    const problems = factProblems(name, item, (value) => Array.isArray(value) && value.length === 2 && value.every(isText) && value[0] !== value[1], sources), ends = Array.isArray(item.value) ? item.value.map(String) : []
    if (item.kind === 'short') return ends.every((end) => orderOf(line).includes(end)) ? problems : [...problems, `${name}的两头不在 ${line} 的站表上`]
    const through = Array.isArray(item.lines) ? item.lines : [], whole = through.flatMap(orderOf)
    if (through.length < 2 || through[0] !== line || !isText(item.ref) || whole[0] !== ends[0] || whole.at(-1) !== ends[1]) problems.push(`${name}没有写清贯通哪几条线，或两头不对`)
    return problems
  })
}

/** 按 WGS 84 椭球算出的一度多少米，用来核对写的数 */
export function metresPerDegreeAt(lat: number): { lat: number; lon: number } {
  const angle = lat * Math.PI / 180
  return { lat: 111132.954 - 559.822 * Math.cos(2 * angle) + 1.175 * Math.cos(4 * angle), lon: 111412.84 * Math.cos(angle) - 93.5 * Math.cos(3 * angle) + 0.118 * Math.cos(5 * angle) }
}
function placeProblems({ lat, lon, metresPerDegree: scale }: Fields): string[] {
  if (typeof lat !== 'number' || typeof lon !== 'number') return ['原点不对']
  if (scale === undefined) return []
  const right = metresPerDegreeAt(lat)
  return isRecord(scale) && Math.abs(Number(scale.lat) / right.lat - 1) < 1e-4 && Math.abs(Number(scale.lon) / right.lon - 1) < 1e-4 ? [] : [`原点处一度应是 ${right.lat.toFixed(0)} m 和 ${right.lon.toFixed(0)} m`]
}
function curveProblems(curve: unknown): string[] {
  if (!isRecord(curve) || !isRecord(curve.sources)) return ['pack 没有写推限速用的超高']
  const own = curve.sources, isAmount: Check = (value) => typeof value === 'number' && value >= 0
  return [...sourceProblems(own), ...factProblems('curve 的 cantMm', curve.cantMm, isPositive, own), ...factProblems('curve 的 deficiencyMm', curve.deficiencyMm, isAmount, own), ...factProblems('curve 的 factor', curve.factor, isPositive, own),
    ...(['cantMm', 'deficiencyMm', 'factor'].some((key) => isRecord(curve[key]) && curve[key].value === null) ? ['curve 的三个数都要有，查不到就推定'] : [])]
}

export function packProblems(raw: unknown): string[] {
  if (!isRecord(raw) || raw.schema !== 'itrain.city-pack/1') return ['pack 格式不对']
  const { id, version, status, name, timeZone, origin, roadSide, sources, extract, lines } = raw, problems: string[] = []
  if (!isRecord(sources) || !isRecord(lines) || !isRecord(extract) || !isRecord(name) || !isRecord(origin)) return ['pack 缺少 name、origin、sources、extract 或 lines']
  if (!/^[a-z]+$/.test(String(id)) || !/^\d+\.\d+\.\d+$/.test(String(version)) || !['draft', 'held', 'open'].includes(String(status))) problems.push('编号、版本或状态不对')
  if (!isText(name.zh) || !isText(name.en) || !isText(timeZone)) problems.push('城市名或时区没有写')
  problems.push(...placeProblems(origin), ...curveProblems(raw.curve))
  if (extract.credit !== undefined && !(isRecord(extract.credit) && ['id', 'attribution', 'license', 'licenseUrl', 'dataUrl'].every((key) => isRecord(extract.credit) && isText(extract.credit[key])))) problems.push('轨道的署名和许可没有写全')
  if (!listOf(raw.credits).every((item) => isRecord(item) && ['scope', 'attribution', 'license', 'licenseUrl', 'dataUrl'].every((key) => isText(item[key])))) problems.push('另外的署名没有写全')
  for (const key of ['title', 'url', 'file', 'dataUntil', 'accessed']) if (!isText(extract[key])) problems.push(`原包缺 ${key}`)
  if (!/^[0-9a-f]{64}$/.test(String(extract.sha256)) || !isPositive(extract.bytes) || !Array.isArray(extract.relations) || extract.relations.length === 0) problems.push('原包的哈希、大小或关系编号不对')
  if (extract.joins !== undefined && !(Array.isArray(extract.joins) && extract.joins.every((item) => isJoin(item, sources, listOf(extract.relations))))) problems.push('接起来的关系没有写全：编号、接在哪站、来源、哪天起直通和说明都要有')
  if (extract.straights !== undefined && !(Array.isArray(extract.straights) && extract.straights.every((item) => isStraight(item, sources, listOf(extract.relations))))) problems.push('没有折点的长直段没有写全：关系、前后两站、公开站距、来源，说明里要写线形是推定、没有查到平面图和曲线半径、限速怎么来；只给看的写没有折点的长度，说明里要写线形没有查到')
  if (extract.trims !== undefined && !(Array.isArray(extract.trims) && extract.trims.every((item) => isTrim(item, sources, listOf(extract.relations), isRecord(raw.lines) ? raw.lines : {})))) problems.push('截到尽头站的没有写全：关系、留下的头末两站、公开来源，说明里要写在哪里换头、哪天的时刻表、哪些时段；剪掉头尾的写轨道、折点、剪掉多少米，说明里要写推定和怎么折的；中途换车的写换车站、两条线、各用几节的什么车，说明里要写必须换车；截掉一头单向环的写环口站、两次停的停靠点、环上各站、原话，说明里要写单向和绕圈')
  if (extract.mirrors !== undefined && !(Array.isArray(extract.mirrors) && extract.mirrors.every((item) => isMirror(item, sources, listOf(extract.relations))))) problems.push('照对向反着走的没有写全：两条关系、公开来源、写着“推定”和断在哪里的说明')
  if (extract.stops !== undefined && !(Array.isArray(extract.stops) && extract.stops.every((item) => isStopEdit(item, sources, listOf(extract.relations))))) problems.push('剔掉或补上的停靠点没有写全：编号、站名、两份公开来源（一份是运营方或政府）、公开站距和说明都要有')
  if (extract.swaps !== undefined && !(Array.isArray(extract.swaps) && extract.swaps.every((item) => isSwap(item, (id) => isRecord(sources[String(id)]) && Object.hasOwn(sources, String(id)) && (sources[String(id)] as Fields).level === 'public', listOf(extract.relations))))) problems.push('互换的轨道没有写全：两条关系、各自的轨道和行车方向标签、公开来源、带“推定”的说明都要有')
  if (extract.corners !== undefined && !(Array.isArray(extract.corners) && extract.corners.every((item) => isCorner(item, sources, listOf(extract.relations))))) problems.push('折角太急的点没有写全：关系、点、折多少度（60 到 65）、来源和说明都要有')
  if (extract.kinks !== undefined && !(Array.isArray(extract.kinks) && extract.kinks.every((item) => isKink(item, sources, listOf(extract.relations))))) problems.push('点歪的折点没有写全：关系、轨道、点、略过以后短多少米、来源和说明都要有')
  if (extract.strays !== undefined && !(Array.isArray(extract.strays) && extract.strays.every((item) => isStray(item, sources, listOf(extract.relations))))) problems.push('误连的停靠点没有写全：关系、轨道、点、站名、站台编号、来源和说明都要有')
  problems.push(...sourceProblems(sources), ...factProblems('roadSide', roadSide, isSide, sources))
  for (const item of listOf(raw.corrections)) if (!isRecord(item) || !(/^(node|relation)\/\d+$/.test(String(item.element)) || isWayStructure(item)) || !isText(item.tag) || !isText(item.value) || !(item.from === null || isText(item.from)) || !Object.hasOwn(sources, String(item.source)) || !isText(item.note)) problems.push(`地图更正 ${isRecord(item) ? String(item.element) : ''} 没有写全`)
  for (const [id, trunk] of Object.entries(isRecord(raw.trunks) ? raw.trunks : {})) {
    problems.push(...factProblems(`干线 ${id}`, trunk, oneOf('A', 'B', 'SIR'), sources))
    if (!isRecord(trunk) || !isRecord(trunk.name) || !isText(trunk.name.zh) || !isText(trunk.name.en)) problems.push(`干线 ${id} 没有写名字`)
  }
  for (const [line, facts] of Object.entries(lines)) {
    if (!isRecord(facts) || !isRecord(facts.name) || !isText(facts.name.zh)) { problems.push(`${line} 没有线名`); continue }
    if (facts.ref !== undefined && !isText(facts.ref)) problems.push(`${line} 的 ref 不对`)
    if (facts.names !== undefined && (!isText(name.local) || !isText(name.lang))) problems.push(`${line} 写了当地站名，城市也要写 local 和 lang`)
    if (facts.missing !== undefined && !(Array.isArray(facts.missing) && facts.missing.every((item) => isMissing(item, sources)))) problems.push(`${line} 没做的有一条没写全`)
    problems.push(...partialProblems(line, facts, sources), ...oneWayProblems(line, facts.missing, isRecord(facts.stationOrder) ? listOf(facts.stationOrder.value) : [], facts.names))
    problems.push(...nameProblems(line, facts.names, facts.stationOrder, sources))
    problems.push(...twiceProblems(line, facts.twice, isRecord(facts.stationOrder) ? listOf(facts.stationOrder.value) : [], sources))
    problems.push(...capProblems(line, facts, sources), ...runProblems(line, facts, raw.trunks, sources))
    if (facts.colour !== undefined) problems.push(...factProblems(`${line} 的 colour`, facts.colour, (value) => /^#[0-9a-f]{6}$/.test(String(value)), sources))
    problems.push(...serviceProblems(line, facts.services, lines, sources))
    if (facts.viewOnly !== undefined && facts.viewOnly !== true) problems.push(`${line} 的 viewOnly 只能写 true，或者不写`)
    if (facts.drawnAsOne !== undefined && !(isRecord(facts.drawnAsOne) && facts.drawnAsOne.level === 'inferred' && Object.hasOwn(sources, String(facts.drawnAsOne.source)) && isText(facts.drawnAsOne.note))) problems.push(`${line} 两个方向画在一起的说明没有写全`)
    problems.push(...oneWayLineProblems(line, facts, isRecord(facts.stationOrder) ? listOf(facts.stationOrder.value) : [], (id) => Object.hasOwn(sources, String(id))))
    if (facts.viewReason !== undefined && !isViewReason(facts.viewReason, sources)) problems.push(`${line} 只能看的原因没有写全`)
    if (facts.lengthBetween !== undefined && !(isRecord(facts.lengthBetween) && isPositive(facts.lengthBetween.tailM) && isText(facts.lengthBetween.note) && isPublicSource(sources, facts.lengthBetween.source) && isRecord(facts.lengthKm) && facts.lengthKm.value !== null)) problems.push(`${line} 的 lengthBetween 没有写全：尾轨多长、来源、说明都要有，公开里程要有数`)
    problems.push(...openingProblems(line, facts.openings, facts.stationOrder, sources))
    for (const [key, isValue] of Object.entries(LINE_FACTS)) problems.push(...factProblems(`${line} 的 ${key}`, key === 'stationOrder' ? onceOnly(facts[key], facts.twice) : facts[key], isValue, sources))
  }
  return problems
}

/** 公开限速：两头要在站表上、不重样；数是 5 的倍数，不高过全线最高速度；位置是推的，都要写理由 */
function capProblems(line: string, { caps, stationOrder, maxSpeedKmh }: Fields, sources: Fields): string[] {
  if (caps === undefined) return []
  if (!Array.isArray(caps) || caps.length === 0) return [`${line} 的公开限速要写成表，没有就不写`]
  const order = isRecord(stationOrder) ? listOf(stationOrder.value) : [], most = isRecord(maxSpeedKmh) && typeof maxSpeedKmh.value === 'number' ? maxSpeedKmh.value : Infinity
  return caps.flatMap((cap: unknown, i) => {
    const name = `${line} 的第 ${i + 1} 条公开限速`
    if (!isRecord(cap)) return [`${name} 不对`]
    const [from, to, ...more] = listOf(cap.between), { raw: _raw, ...bare } = cap, problems = factProblems(name, cap.atM === undefined ? cap : bare, (value) => isPositive(value) && Number.isInteger(Number(value) / 5) && Number(value) <= most, sources)
    if (!['section', 'curve', 'approach', 'track'].includes(String(cap.kind))) problems.push(`${name} 没写是区段、弯道、进站还是轨道`)
    if (more.length > 0 || from === to || !order.includes(from) || !order.includes(to)) problems.push(`${name} 的两头不在站表上`)
    if (cap.only !== undefined && (cap.only !== 'underground' || cap.kind !== 'section')) problems.push(`${name} 的 only 只能给区段写 underground`)
    if (cap.toward !== undefined && cap.toward !== from && cap.toward !== to) problems.push(`${name} 的 toward 不是两头里的一个`)
    if (cap.kind === 'track') {
      const ways = listOf(cap.ways)
      if (ways.length === 0 || new Set(ways).size !== ways.length || !ways.every(Number.isInteger)) problems.push(`${name} 要写轨道编号，不能写重`)
      if (cap.level !== 'inferred') problems.push(`${name} 是地图上写的，只能写推定`)
      if (cap.oneWay !== undefined && cap.oneWay !== true) problems.push(`${name} 的 oneWay 只能写 true，或者不写`)
    } else if (cap.ways !== undefined || cap.oneWay !== undefined) problems.push(`${name}：只有按轨道写的才写 ways 和 oneWay`)
    problems.push(...placedProblems(name, cap))
    if (cap.value === null || !isText(cap.note)) problems.push(`${name} 要有数，还要写明位置怎么定的`)
    return problems
  })
}

const MPH = 1.609344
/** 按位置套的限速：几段里程要从小到大、不重叠；英里每小时的原数留着，换成 km/h 后往下取到 5 的倍数 */
function placedProblems(name: string, { kind, toward, level, atM, raw, value }: Fields): string[] {
  if (atM === undefined) return []
  const spans = listOf(atM).map((span) => listOf(span).map(Number)), flat = spans.flat(), problems: string[] = []
  if (kind !== 'section' || toward === undefined || level !== 'inferred') problems.push(`${name} 按位置套的只能是区段，写推定，还要写 toward`)
  if (spans.length === 0 || !spans.every((span) => span.length === 2) || !flat.every((m, i) => Number.isFinite(m) && (i % 2 === 1 ? m > (flat[i - 1] ?? 0) : m >= (flat[i - 1] ?? 0)))) problems.push(`${name} 的里程不对`)
  if (!isRecord(raw) || raw.unit !== 'mph' || typeof raw.value !== 'number' || value !== Math.floor(raw.value * MPH / 5) * 5) problems.push(`${name} 和原值换算对不上`)
  return problems
}

const isLane = oneOf('outer', 'inner', 'middle', 'only')
/** 车次的走法：顺着站表一段接一段，每座站恰好在一段里；经过的干线都是同一种分部 */
function runProblems(line: string, { runs, stationOrder }: Fields, rawTrunks: unknown, sources: Fields): string[] {
  if (runs === undefined) return []
  const order = isRecord(stationOrder) ? listOf(stationOrder.value) : [], trunks = isRecord(rawTrunks) ? rawTrunks : {}, items = listOf(runs).filter(isRecord)
  const spans = items.map(({ between }) => { const [from, to] = listOf(between); return [order.indexOf(from), order.indexOf(to)] as const }), divisions = new Set<unknown>()
  const problems = items.flatMap((run, i) => {
    const name = `${line} 的第 ${i + 1} 段走法`, trunk = trunks[String(run.trunk)], own = factProblems(name, run, isLane, sources)
    if (isRecord(trunk)) divisions.add(trunk.value); else own.push(`${name} 的干线不在 trunks 里`)
    return run.back === undefined || isLane(run.back) ? own : [...own, `${name} 的 back 不对`]
  })
  if (spans.length === 0 || spans.some(([from, to], i) => from !== (spans[i - 1]?.[1] ?? -1) + 1 || to < from) || spans.at(-1)?.[1] !== order.length - 1) problems.push(`${line} 的走法没有从头到尾接上`)
  return divisions.size > 1 ? [...problems, `${line} 走的干线有两种分部，车宽不同，不能混跑`] : problems
}

const isViewReason = (reason: unknown, sources: Fields): boolean => isRecord(reason) && isText(reason.note) && (reason.kind === 'doors' || (reason.kind === 'vehicle' && isText(reason.vehicle) && Object.hasOwn(sources, String(reason.source))))

function sourceProblems(sources: Fields): string[] {
  return Object.entries(sources).flatMap(([id, source]) => {
    if (!isRecord(source)) return [`来源 ${id} 不对`]
    const missing = ['title', 'publisher', 'url', 'date', 'scope', 'licence'].filter((key) => !isText(source[key])).map((key) => `来源 ${id} 缺 ${key}`)
    if (source.reuse === 'none') return [...missing, `来源 ${id} 禁止再分发，不能入库`]
    return source.reuse === 'open' || source.reuse === 'facts' ? missing : [...missing, `来源 ${id} 没有写能不能再分发`]
  })
}

/** 一份文件里登记的每个来源都要写全网址、取用日期、许可和等级；公开的数不能引用推定的来源。总表还不收的城市靠它把关 */
export function sourceGaps(file: string, data: unknown): string[] {
  const problems: string[] = [], levels = new Map<string, unknown>()
  const check = (name: string, source: unknown): void => {
    if (!isRecord(source)) { problems.push(`${file} 的来源 ${name} 不对`); return }
    for (const [key, words] of [['title', '标题'], ['url', '网址'], ['licence', '许可']] as const) if (!isText(source[key])) problems.push(`${file} 的来源 ${name} 缺${words}`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(source.accessed))) problems.push(`${file} 的来源 ${name} 缺取用日期`)
    if (source.level !== 'public' && source.level !== 'inferred') problems.push(`${file} 的来源 ${name} 缺等级`)
  }
  const walk = (node: unknown, name: string, visit: (own: unknown, name: string) => void): void => {
    visit(node, name)
    if (Array.isArray(node)) node.forEach((item: unknown, i) => { walk(item, `${name}[${i}]`, visit) })
    else if (isRecord(node)) for (const [key, item] of Object.entries(node)) walk(item, key, visit)
  }
  const listed = new Set<unknown>()
  walk(data, '', (own, name) => {
    // sources 表里的逐条查，少写了标题或网址也躲不过。街道的来源散在别的字段里，有网址或登记了原包的都算
    if (isRecord(own) && isRecord(own.sources)) for (const [id, source] of Object.entries(own.sources)) { listed.add(source); check(id, source); if (isRecord(source)) levels.set(id, source.level) }
    if (listed.has(own) || !isRecord(own)) return
    if (name === 'extract' || name === 'snapshot' || 'url' in own || ('file' in own && 'sha256' in own)) check(name, own)
  })
  walk(data, '', (own) => {
    if (isRecord(own) && own.level === 'public' && typeof own.source === 'string' && levels.get(own.source) === 'inferred') problems.push(`${file} 有一个写公开的数，来源 ${own.source} 却是推定`)
  })
  return problems
}

/** 上海的格式名在这里不认：上海不走城市包这条路 */
const isCityFile = (raw: unknown, kind: string): boolean => isRecord(raw) && raw.schema === `itrain.city-${kind}/1`

function networkProblems(raw: unknown, pack: unknown): string[] {
  const credit = isRecord(pack) && isRecord(pack.extract) && isRecord(pack.extract.credit) ? pack.extract.credit : null
  // 轨道不是从 OpenStreetMap 来的，就不能署它的名，要署 pack 里写的
  if (credit !== null && isRecord(raw) && raw.attribution !== credit.attribution) return [`线网的署名应是 ${String(credit.attribution)}`]
  // 条数写在清单里，这时还没有清单；每条线该有几条交路由 serviceGaps 查
  return validateNetwork(raw, { counts: null, ...(credit ? { attribution: String(credit.attribution) } : {}) }).map(({ rule, path, message }) => `[${rule}] ${path}：${message}`)
}

/** call 是这趟车第几次停在这座站，从 1 数 */
type SideOf = (route: string, station: string, call?: number) => Side | 'both' | null
/** 每条交路每座站开哪一侧，没核定的是 null。先过 doorProblems 再用 */
export function readSides(doors: unknown): SideOf {
  const rules = (isRecord(doors) && isRecord(doors.lines) ? Object.values(doors.lines).flat() : []) as { side: ReturnType<SideOf>; routes: string[]; stations: string[]; call?: number }[] // doorProblems 已核对
  return (route, station, call = 1) => rules.find((rule) => (rule.call === undefined || rule.call === call) && rule.routes.includes(route) && rule.stations.includes(station))?.side ?? null
}
/** 一份来源下面有许多页的，逐条写明出自哪一页，要是全网址 */
function pageProblems(doors: unknown): string[] {
  const rules = isRecord(doors) && isRecord(doors.lines) ? Object.values(doors.lines).flat().filter(isRecord) : []
  return rules.filter(({ page }) => page !== undefined && !/^https:\/\/\S+$/.test(String(page))).map(({ stations }) => `${String(stations)} 的开门侧，出处网页不是全网址`)
}

/** 一条线的车站。两座站台各有编号的同一座站（大江户线的都厅前）合在一起，只算一座 */
export function placesOf({ lines, stations }: Pick<CityNetwork, 'lines' | 'stations'>, line: string): string[][] {
  const names = new Map(stations.map(({ id, name }) => [id, name.local ?? name.zh])), found = new Map<string, string[]>()
  for (const id of lines.find((own) => own.id === line)?.stations ?? []) { const name = names.get(id) ?? id; found.set(name, [...found.get(name) ?? [], id]) }
  return [...found.values()]
}

/** 一条线有几站的开门侧是核定的、推定的、未知的。只看停站最多的那种交路，两个方向不同的按差的算 */
export interface SideCounts { readonly verified: number; readonly inferred: number; readonly unknown: number }
export function sideCounts(doors: unknown, network: CityNetwork, line: string): SideCounts {
  const rules = (isRecord(doors) && isRecord(doors.lines) ? Object.values(doors.lines).flat() : []) as { level: string; routes: string[]; stations: string[] }[], count = { public: 0, inferred: 0, unknown: 0 } // doorProblems 已核对
  for (const own of placesOf(network, line)) {
    const calling = network.routes.filter(({ stops }) => stops.some((stop) => own.includes(stop.station))), sizeOf = ({ stops, skips = [] }: MetroRoute): number => stops.length + skips.length, most = Math.max(...calling.map(sizeOf)), full = calling.filter((route) => sizeOf(route) === most).map(({ id }) => id)
    const levels = rules.filter((rule) => rule.stations.some((station) => own.includes(station)) && rule.routes.some((route) => full.includes(route))).map(({ level }) => level)
    count[levels.length === 0 || levels.includes('unknown') ? 'unknown' : levels.includes('inferred') ? 'inferred' : 'public']++
  }
  return { verified: count.public, inferred: count.inferred, unknown: count.unknown }
}
/** 轨道不是从 OpenStreetMap 来的城市，开门侧却在它上面量过，就得另外署它的名 */
function creditProblems({ extract, credits = [] }: CityPack, doors: unknown): string[] {
  const rules = isRecord(doors) && isRecord(doors.lines) ? Object.values(doors.lines).flat().filter(isRecord) : []
  const isOwed = extract.credit !== undefined && rules.some(({ how }) => how === 'map') && !credits.some(({ attribution, license }) => attribution === '© OpenStreetMap contributors' && license === 'ODbL 1.0')
  return isOwed ? ['开门侧有从 OpenStreetMap 量的，pack 的 credits 里没有署名'] : []
}

/** 有一站位置没有定论。工具从线网看出来，pack 里不写，也就不会忘 */
export interface PlacementReason { readonly kind: 'placement'; readonly note: string }
/** 这条线的制式画面还画不出。工具自己看出来，pack 里不写 */
export interface GuidewayReason { readonly kind: 'guideway'; readonly note: string }
/** 地图把两个方向画在同一条轨道上。工具由 drawnAsOne 自己看出来 */
export interface OneTrackReason { readonly kind: 'one-track'; readonly note: string }
/** 有站只在一个方向停，或到市中心绕环折返。工具由 oneWayStops 自己看出来 */
export interface OneWayReason { readonly kind: 'one-way'; readonly note: string }
/** 两站之间的线形没有查到、画成直线，或地图线形太粗。工具由 extract.straights 里只给看的登记和 extract.corners 自己看出来 */
export interface ShapeReason { readonly kind: 'shape'; readonly note: string }
/** 收得不全的线，选线页和资料条要给玩家看的话：只收了一段、有站只在一个方向停、还有哪里没收。全收了的是 null */
export function partialNoteOf({ partial, stationOrder, missing = [], names = [] }: Pick<CityLine, 'partial' | 'stationOrder' | 'missing' | 'names'>): string | null {
  const said = missing.flatMap(({ say }) => say ?? []), oneWay = missing.flatMap(({ toward, stations = [] }) => (toward ? [`往${names.find(({ local }) => local === toward)?.zh ?? toward}的停${stations.join('、')}`] : []))
  if (oneWay.length > 0) said.unshift(`实际还有几站只在一个方向停，这里还没收：${oneWay.join('；')}`)
  if (partial) {
    const order = stationOrder.value ?? [], isTail = partial.between[0] === order[0], [real, here] = isTail ? [partial.between[1], order.at(-1)] : [partial.between[0], order[0]]
    said.unshift(`实际已通到${real}，${partial.part} ${partial.uncollected.length} 站还没收，这里先开到${here ?? ''}`)
  }
  return said.length > 0 ? said.join('。') : null
}
/** 一条线先只能看的全部原因，空的就是能开。能不能开只看这里，不要直接读 viewOnly */
export function viewReasonsOf({ lines, extract }: CityPack, network: CityNetwork, line: string): (CityViewReason | PlacementReason | GuidewayReason | OneTrackReason | OneWayReason | ShapeReason)[] {
  const said = lines[line]?.viewReason, names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), loose = new Set(network.routes.filter((route) => route.line === line).flatMap(({ stops }) => stops.filter(({ placed }) => placed?.unsettled === true).map(({ station }) => names.get(station) ?? station)))
  const undrawn = undrawnGuideway(lines[line]?.guideway), own = new Set(network.routes.filter((route) => route.line === line).map(({ relation }) => relation))
  // 两个方向各登一条，只说一次
  const blank = (extract.straights ?? []).filter((item) => 'viewOnly' in item && own.has(item.relation)), isFirst = ({ from, to }: (typeof blank)[number], i: number) => !blank.slice(0, i).some((other) => [other.from, other.to].sort().join() === [from, to].sort().join())
  return [...(said ? [said] : []), ...(undrawn !== null ? [{ kind: 'guideway' as const, note: undrawn }] : []), ...(lines[line]?.drawnAsOne ? [{ kind: 'one-track' as const, note: '地图把两个方向画在同一条轨道上，两股道分不开' }] : []), ...(lines[line]?.oneWayStops ? [{ kind: 'one-way' as const, note: lines[line]?.loopEnd ? '到市中心绕环一圈再开回来，环上的站只在一个方向停，掉头、会车和选站还没有接好' : '有站只在一个方向停，掉头和选站还没有接好' }] : []), ...(loose.size > 0 ? [{ kind: 'placement' as const, note: `有一站位置没有定论：${[...loose].join('、')}` }] : []), ...blank.filter(isFirst).map(({ from, to }) => ({ kind: 'shape' as const, note: `${from}到${to}之间的线形没有查到，画成直线` })), ...((extract.corners ?? []).some(({ relation }) => own.has(relation)) ? [{ kind: 'shape' as const, note: '地图线形很粗，弯道不是真实样子' }] : [])]
}

/** 核定加推定不到一半的线必须标只能看，够一半的不许标，除非是这种车开不了。位置没有定论的不在这里标，见 viewReasonsOf */
function viewProblems(network: CityNetwork, { lines }: CityPack, doors: unknown): string[] {
  return Object.entries(lines).flatMap(([id, { viewOnly, viewReason }]) => {
    const { verified, inferred, unknown } = sideCounts(doors, network, id), isShort = verified + inferred < unknown, isUnreasoned = viewOnly === true ? viewReason === undefined : viewReason !== undefined
    if (viewOnly === true && !isShort && viewReason?.kind === 'vehicle') return []
    return isShort === (viewOnly === true) ? (isUnreasoned ? [`${id} 只能看和原因要一起写`] : []) : [`${id} 的开门侧核定 ${verified} 站、推定 ${inferred} 站、未知 ${unknown} 站，${isShort ? '要标只能看' : '不用标只能看'}`]
  })
}

/** 线路上标的制式和供电文件里写了尺寸的，要是同一批。漏一边，画面就会当成普通钢轨 */
function guidewayGaps({ lines }: CityPack, power: unknown): string[] {
  const own = isRecord(power) && isRecord(power.lines) ? power.lines : {}
  return Object.entries(lines).flatMap(([id, { guideway }]) => { const fact = own[id], sized = isRecord(fact) && isRecord(fact.guideway) ? fact.guideway.kind : undefined; return sized === guideway ? [] : [`${id} 的制式，pack 写 ${guideway ?? '普通钢轨'}，metro-power 写 ${String(sized ?? '普通钢轨')}`] })
}

/** 画面从供电文件里读轨距，等级和来源在 pack 里：两边要一样。画不了普通钢轨的线两边都不比 */
function gaugeGaps({ lines }: CityPack, power: unknown): string[] {
  const own = isRecord(power) && isRecord(power.lines) ? power.lines : {}, rails = isRecord(power) && isRecord(power.rails) ? power.rails : {}
  return Object.entries(lines).flatMap(([id, { gaugeMm }]) => {
    const fact = own[id], rail = rails[id], drawn = isRecord(rail) ? rail.gaugeMm ?? 1435 : 1435, isRailed = gaugeMm.value !== null && isRecord(fact) && fact.value !== 'guide-rail'
    return isRailed && drawn !== gaugeMm.value ? [`${id} 的轨距，pack 写 ${gaugeMm.value}，metro-power 写 ${String(drawn)}`] : []
  })
}

/** 同名的站中心隔得再远也该在一个街区里 */
const TRANSFER_M = 700
/** 几条线共用的站：站名、英文名一致，挨在一起，各线开始停的日期和另一份资料对得上 */
function transferProblems({ stations, nameGroups }: CityNetwork, { lines, transfers = [], splits = [], renames = [], sources }: CityPack): string[] {
  // 同名拆成几座的，一个站名有几条，照线认哪一条说的是哪一座
  const isSplit = (name: string) => splits.some((item) => item.name === name), isAbout = (item: CityTransfer, name: string, own: readonly string[]) => item.name === name && (!isSplit(name) || Object.keys(item.opened).some((line) => own.includes(line)))
  const problems: string[] = [...splits.map((item) => ({ ...item, what: '拆开的' })), ...renames.map((item) => ({ ...item, what: '改英文名的' }))].flatMap(({ name, source, note, what }) => (Object.hasOwn(sources, source) && isText(note) ? [] : [`${what} ${name} 没有来源或没有说明`])), daysOf = (line: string, name: string) => lines[line]?.openings.find((item) => item.stations.includes(name))
  for (const { name, stations: ids, spreadM } of nameGroups) {
    // 站表写的是原文就按原文找，免得碰巧撞上另一座中文同名的站
    const own = stations.filter(({ id }) => ids.includes(id)), localOf = (line: string): string => own.find((station) => station.line === line)?.name.local ?? name, dayOf = (line: string): string | null => (daysOf(line, localOf(line)) ?? daysOf(line, name))?.value ?? null, entries = transfers.filter((item) => isAbout(item, name, own.map(({ line }) => line))), [entry] = entries
    if (new Set(own.map((station) => station.name.en)).size > 1) problems.push(`换乘站 ${name} 在各线的英文名不同：${own.map((station) => `${station.line} ${station.name.en}`).join('、')}`)
    if (spreadM > TRANSFER_M) problems.push(`换乘站 ${name} 在各线的位置相距 ${spreadM.toFixed(0)} m`)
    if (!entry || entries.length > 1) { problems.push(`换乘站 ${name} 没有另找资料核对开通日期，或写重了`); continue }
    if (own.map(({ line }) => line).sort().join() !== Object.keys(entry.opened).sort().join()) problems.push(`换乘站 ${name} 有 ${own.map(({ line }) => line).join('、')}，核对开通日期的写了 ${Object.keys(entry.opened).join('、')}`)
    for (const [line, day] of Object.entries(entry.opened)) if (day === null ? !isText(entry.note) : day !== dayOf(line)) problems.push(`换乘站 ${name} 的 ${line} 开通日期，站表写 ${dayOf(line) ?? '未知'}，另一份写 ${day ?? '未知却没说原因'}`)
  }
  for (const item of transfers) if (!nameGroups.some((group) => isAbout(item, group.name, group.stations.map(lineAt))) || !Object.hasOwn(sources, item.source)) problems.push(`换乘站 ${item.name} 不是几条线共用的，或没有来源`)
  // 换个中文名、英文名却一样，多半是一座站写成了两个名字；renames 里改过、写明了说明的是查过的同音站
  for (const [i, { name, line }] of stations.entries()) for (const other of stations.slice(i + 1)) if (other.line !== line && other.name.en === name.en && other.name.zh !== name.zh && !renames.some((item) => item.en === name.en && [name.zh, other.name.zh].includes(item.name))) problems.push(`${line} 的 ${name.zh} 和 ${other.line} 的 ${other.name.zh} 英文名都是 ${name.en}`)
  return problems
}

/** 靠右行车时，岛在两条轨道中间，开左；侧式开右。靠左反过来。对不上的要登记，不能悄悄放过 */
function formSideProblems(network: CityNetwork, { lines }: CityPack, doors: unknown, forms: unknown): string[] {
  const sideOf = readSides(doors), { lines: own, notes, rightIsland = [] } = forms as { lines: Record<string, Partial<Record<PlatformForm, string[]>>>; notes: Record<string, string>; rightIsland?: { route: string; station: string }[] } // formProblems 已核对
  return network.routes.flatMap(({ id, stops }) => { const calls = callsOf(stops.map(({ station }) => station)); return stops.flatMap(({ station }, i) => {
    // 贯通的车也停别的线的站，站台归那条线
    const at = lineAt(station), name = station.slice(at.length + 1), isIsland = own[at]?.island?.includes(name) ?? false, isSidePlatform = own[at]?.side?.includes(name) ?? false
    const side = sideOf(id, station, calls[i]), running = lines[at]?.runningSide.value ?? null
    if (side === null || running === null || (!isIsland && !isSidePlatform)) return []
    const other: Side = running === 'right' ? 'left' : 'right', wanted = isIsland ? other : running
    return side === wanted || notes[station] !== undefined || rightIsland.some((item) => item.route === id && item.station === station) ? [] : [`${id} 的 ${station}：站台形式和开门侧说不通`]
  }) })
}

/** 车的上限不许高过线的。直通几条线、上限不同的，车按高的那条配，低的那条自己的区间里每一段都要压到它的上限 */
export function topProblems(id: string, stops: readonly { readonly station: string; readonly m: number }[], topKmh: number, { lines }: Pick<CityPack, 'lines'>, rows: readonly LimitRow[]): string[] {
  const mostOf = (station: string): number => lines[lineAt(station)]?.maxSpeedKmh.value ?? Infinity, most = Math.max(...stops.map(({ station }) => mostOf(station)))
  if (topKmh > most) return [`${id} 的车速上限高过全线最高速度 ${most}`]
  return stops.slice(1).flatMap(({ station, m }, i) => {
    const from = stops[i], own = from && lineAt(from.station) === lineAt(station) ? mostOf(station) : Infinity
    const isOver = from !== undefined && rows.some(([toM, kmh], at) => kmh > own && toM > from.m && (rows[at - 1]?.[0] ?? 0) < m)
    return isOver ? [`${id} 到 ${station} 这一段限速高过这条线的最高速度 ${own}`] : []
  })
}

const lineAt = (station: string): string => station.slice(0, station.indexOf('/'))
/** 一条线该有的几种站序：贯通的和本线全程的，加上小交路 */
function ordersOf({ lines }: CityPack, id: string): { readonly kind: 'full' | CityService['kind']; readonly lines: readonly string[]; readonly names: readonly string[] }[] {
  const orderOf = (line: string): readonly string[] => lines[line]?.stationOrder.value ?? [], own = lines[id]?.services ?? []
  // 只和别的线贯通、自己不单独开全程的线，没有 full
  const isJoined = Object.values(lines).some(({ services = [] }) => services.some((item) => item.kind === 'through' && item.lines?.includes(id)))
  return [
    ...(isJoined ? [] : [{ kind: 'full' as const, lines: [id], names: orderOf(id) }]),
    ...own.map(({ kind, value, lines: through = [id] }) => {
      const whole = through.flatMap(orderOf), [from, to] = [whole.indexOf(value?.[0] ?? ''), whole.indexOf(value?.[1] ?? '')]
      return { kind, lines: through, names: whole.slice(Math.min(from, to), Math.max(from, to) + 1) }
    }),
  ]
}
const isFar = (km: number, saidKm: number, share: number): boolean => Math.abs(km / saidKm - 1) > share

function routeProblems({ stations }: CityNetwork, { id, line, stops, lengthM }: MetroRoute, pack: CityPack): string[] {
  const names = stops.map(({ station }) => { const own = stations.find(({ id: known }) => known === station)?.name; return own?.local ?? own?.zh ?? station }), problems: string[] = []
  const facts = pack.lines[line], called = facts?.oneWayStops ? calledOrders(facts) : null
  const order = ordersOf(pack, line).find((item) => (item.kind === 'full' && called ? [called.down, called.up] : [item.names, [...item.names].reverse()]).some((own) => own.join() === names.join()))
  if (!order) return [`${id} 的站序和 ${facts?.name.zh ?? line}的站表不同`, ...lengthProblems(id, lengthM, facts ? [facts] : [])]
  if (order.kind === 'short') return [] // 里程在全程的那条上核过
  const measured = order.lines.flatMap((own) => pack.lines[own] ?? []), between = measured.length === 1 ? measured[0]?.lengthBetween : undefined, isPartial = measured.some(({ partial }) => partial !== undefined), betweenM = Math.max(...stops.map(({ m }) => m)) - Math.min(...stops.map(({ m }) => m))
  // 公开里程说的是全线，这里只有一段，不拿来比；只看有没有比全线还长
  if (isPartial) problems.push(...measured.filter(({ lengthKm }) => lengthM / 1000 >= (lengthKm.value ?? Infinity)).map(({ lengthKm }) => `${id} 只收了一段，量得 ${(lengthM / 1000).toFixed(2)} km，却不比全线的 ${String(lengthKm.value)} km 短`))
  else problems.push(...lengthProblems(id, between ? betweenM : lengthM, measured), ...(between ? tailProblems(id, lengthM, betweenM, between, measured) : []))
  for (const own of order.lines) {
    const at = stops.filter(({ station }) => lineAt(station) === own).map(({ m }) => m), betweenKm = (Math.max(...at) - Math.min(...at)) / 1000, saidKm = pack.lines[own]?.stationsKm.value ?? null
    if (saidKm !== null && isFar(betweenKm, saidKm, STATIONS_SHARE)) problems.push(`${id} 首末站之间量得 ${betweenKm.toFixed(2)} km，站间距加起来 ${saidKm} km`)
  }
  return problems
}
/** 尾轨登记写的长度差这么多以内算对得上，两个方向的尾轨常差几米 */
const TAIL_SLACK_M = 20
function tailProblems(id: string, lengthM: number, betweenM: number, { tailM }: CityBetween, lines: readonly CityLine[]): string[] {
  if (lengthProblems(id, lengthM, lines).length === 0) return [`${id} 连尾轨一起比也对得上公开里程，应删掉 lengthBetween`]
  return Math.abs(lengthM - betweenM - tailM) > TAIL_SLACK_M ? [`${id} 首末站以外的轨道量得 ${(lengthM - betweenM).toFixed(0)} m，登记的是 ${tailM} m`] : []
}
/** 贯通几条线的，把各线公开里程加起来比；有一条没有就不比 */
function lengthProblems(id: string, lengthM: number, lines: readonly CityLine[]): string[] {
  const each = lines.map(({ lengthKm }) => (lengthKm.value !== null ? [lengthKm.value] : (lengthKm.claims ?? []).map(({ value }) => value)))
  const said = each.reduce<readonly number[]>((sums, own) => sums.flatMap((sum) => own.map((km) => Math.round((sum + km) * 1000) / 1000)), [0])
  return said.length > 0 && said.every((km) => isFar(lengthM / 1000, km, LENGTH_SHARE)) ? [`${id} 量得 ${(lengthM / 1000).toFixed(2)} km，公开里程 ${said.join('、')} km`] : []
}
/** 地图更新后轨道编号会换。对不上就报错，免得限速悄悄不生效 */
function capWayProblems({ routes, tracks }: CityNetwork, { lines }: CityPack): string[] {
  return Object.entries(lines).flatMap(([line, { caps = [] }]) => {
    const own = new Set(routes.filter((route) => route.line === line).flatMap((route) => route.tracks.map((index) => tracks[index]?.way)))
    return caps.flatMap(({ ways = [] }, i) => ways.filter((way) => !own.has(way)).map((way) => `${line} 的第 ${i + 1} 条公开限速：轨道 ${way} 不在 ${line} 的交路里，地图可能改过编号`))
  })
}
/** 按位置套的限速不能伸到交路外面 */
function capPlaceProblems({ routes }: CityNetwork, { lines }: CityPack): string[] {
  return Object.entries(lines).flatMap(([line, { caps = [] }]) => {
    const longest = Math.max(...routes.filter((route) => route.line === line).map(({ lengthM }) => lengthM))
    return caps.flatMap(({ atM = [] }, i) => (atM.some(([, toM]) => toM > longest + 1) ? [`${line} 的第 ${i + 1} 条公开限速写到了交路外面，线网改过就要重新套`] : []))
  })
}
/** 写了的每种交路，两个方向都要有 */
function serviceGaps({ routes }: CityNetwork, pack: CityPack): string[] {
  return Object.keys(pack.lines).flatMap((id) => {
    const wanted = ordersOf(pack, id).length * 2, own = routes.filter(({ line }) => line === id).length
    return own === wanted ? [] : [`${id} 应有 ${wanted} 条交路，线网里有 ${own} 条`]
  })
}

/** 逐份核对一座城的全部文件，返回问题。没有问题是空表 */
export function cityProblems({ pack: rawPack, network: rawNetwork, doors, forms, fleets, power, limits }: CityFiles): string[] {
  const first = [...packProblems(rawPack), ...networkProblems(rawNetwork, rawPack)]
  if (first.length > 0) return first
  const pack = rawPack as CityPack, network = rawNetwork as CityNetwork // 上面已核对结构
  const own = network.lines.map(({ id }) => id), written = Object.keys(pack.lines), problems: string[] = []
  if ([...own].sort().join() !== [...written].sort().join()) return [`线网有 ${own.join('、')}，pack 写了 ${written.join('、')}`]
  if (network.origin.lat !== pack.origin.lat || network.origin.lon !== pack.origin.lon) problems.push('线网的原点和 pack 不同')
  for (const route of network.routes) problems.push(...routeProblems(network, route, pack))
  problems.push(...serviceGaps(network, pack), ...transferProblems(network, pack), ...capWayProblems(network, pack), ...capPlaceProblems(network, pack))
  for (const [name, raw] of Object.entries({ doors, forms, fleets, power })) if (isRecord(raw) && isRecord(raw.sources)) problems.push(...sourceProblems(raw.sources).map((words) => `${name}：${words}`))
  for (const [kind, raw] of Object.entries({ doors, forms, fleets, power })) if (!isCityFile(raw, kind)) problems.push(`${kind}：格式不对`)
  if (problems.length > 0) return problems
  const parts = [
    ['开门侧', doorProblems(doors, network)], ['站台形式', formProblems(forms, network)],
    ['配车', fleetProblems(fleets, network)], ['供电', powerProblems(power, network.lines)], ['制式', guidewayGaps(pack, power)], ['轨距', gaugeGaps(pack, power)],
  ] as const
  for (const [name, list] of parts) problems.push(...list.map((words) => `${name}：${words}`))
  problems.push(...cityFleetProblems(fleets))
  if (problems.length > 0) return problems
  return [...formSideProblems(network, pack, doors, forms), ...pageProblems(doors), ...creditProblems(pack, doors), ...viewProblems(network, pack, doors), ...limitsWith(network, pack, fleets, limits)]
}

function limitsWith(network: CityNetwork, pack: CityPack, fleets: unknown, raw: unknown): string[] {
  if (!isCityFile(raw, 'limits')) return ['限速：格式不对']
  const limits = raw as LimitPack, problems = limitProblems(limits, network.routes.map(({ id, lengthM }) => ({ id, lengthM, topKmh: topKmhOf(fleets, id) }))).map((words) => `限速：${words}`)
  if (limits.network !== network.hash) problems.push('限速：不是照现在的线网推的')
  for (const { id, stops } of network.routes) problems.push(...topProblems(id, stops, topKmhOf(fleets, id), pack, limits.routes[id]?.rows ?? []))
  return problems
}

/** 上海那套核对之外：推定的数要写理由，电机种类只有两种。直线电机车和普通车的数不能互相套，理由里要看得出来 */
function cityFleetProblems(raw: unknown): string[] {
  const fleets = isRecord(raw) && isRecord(raw.fleets) ? raw.fleets : {}
  return Object.entries(fleets).flatMap(([id, fleet]) => (isRecord(fleet) ? Object.entries(fleet) : []).flatMap(([key, fact]) => {
    if (!isRecord(fact)) return []
    const problems = [...rawProblems(`${id} 的 ${key}`, fact), ...(fact.level === 'inferred' && !isText(fact.note) ? [`${id} 的 ${key} 没有写理由`] : [])]
    if (key === 'motor' && fact.value !== 'linear' && fact.value !== 'rotary') problems.push(`${id} 的 motor 值不对`)
    return problems
  }))
}

type RawFleets = { readonly classes: Readonly<Record<string, Fields>>; readonly fleets: Readonly<Record<string, Fields>>; readonly routes: Readonly<Record<string, string>> }
/** 一条交路的代表列车，车型共有的数和自己的数合起来。先过 fleetProblems 再用 */
export function cityFleetOf(raw: unknown, route: string): Readonly<Record<string, { readonly value: unknown; readonly level: string; readonly source: string; readonly note?: string }>> {
  const { classes, fleets, routes } = raw as RawFleets, own = fleets[routes[route] ?? '']
  if (!own || !isRecord(own.type)) throw new Error(`${route} 没有配车`)
  const { line: _line, remark: _remark, ...facts } = { ...classes[String(own.type.value)], ...own }
  return facts as ReturnType<typeof cityFleetOf> // fleetProblems 保证每项都有
}
export const topKmhOf = (raw: unknown, route: string): number => Number(cityFleetOf(raw, route).topKmh?.value)
/** 这条交路的动力和制动，停准、开关门仍是全网同一套 */
export function cityRulesOf(raw: unknown, route: string): MetroRules {
  const numbers = Object.fromEntries(Object.entries(cityFleetOf(raw, route)).map(([key, { value }]) => [key, value]))
  return rulesOf(numbers as unknown as Fleet) // 只用到几个数，fleetProblems 已核对是正数
}
