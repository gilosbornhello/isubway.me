import { isShanghai } from '../line/city-facts.ts'
import type { Cut } from '../core/metro-traffic.ts'
import type { DoorSide } from '../line/metro-doors.ts'
import type { GateRowId } from '../line/gate-gaps.ts'
import type { PlatformGate } from '../line/metro-gates.ts'
import type { LimitMark } from './rail-signs.ts'
import type { PowerKind } from '../line/metro-power.ts'
import type { PierMoves } from '../line/pier-plan.ts'
import { createSampleLink } from '../line/shanghai-sample.ts'
import type { RouteGeometry, ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Line } from '../line/schema.ts'
import { HEIGHT_M, type Gate } from './city-heights.ts'
import { hillAt } from '../line/span-bridges.ts'
import { createTrackFrame, type Range, type Section, type TrackFrame, type Vec3, smooth } from './frame.ts'
import type { Besides } from './rail-beside.ts'
import { createMate, type Mate } from './rail-mate.ts'
import { clearAt, EDGE_BAND, type Mouths } from './rail-mouths.ts'
import { hallsOf, ISLAND, type VehicleShape } from './station.ts'
import type { StopDesign } from './station-hall.ts'
import type { WideRange } from './rail-wide.ts'
import { hoodOf, wideBoreOf } from '../line/added-lines.ts'
import { clearOf, tallClear, type Clear } from './rail-clear.ts'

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
  /** 走在路堑里的几段：两边是挡土墙，不是进洞的引道 */
  readonly cuttings?: readonly Range[]
  /** 两股同走一个大洞的一段 */
  readonly bore?: WideRange
  /** 旁边有国铁雨棚挡着侧后方的一段，见 added-lines.ts 的 hoods */
  readonly hood?: Range
  /** 路堑上面有平桥的几段：街道从上面过，路面不让开 */
  readonly lids?: readonly Range[]
  /** 有轨电车和路平交的地方：路面抬到和轨面平 */
  readonly gates?: readonly Gate[]
  /** 环线一圈多长 */
  readonly lapM?: number
  /** 站台、走行面跟着哪列车。不给就是原来那列 8 节示意车 */
  readonly berth?: Berth
  /** 与 stopsM 一一对应。不给就两侧都画一样的示意站台 */
  readonly looks?: readonly StopLook[]
  /** 怎么供电。不给就不画接触网、第三轨，车上也没有受电弓、集电靴 */
  readonly supply?: PowerKind
  /** 第三轨从上面取电：靴子压在轨顶，防护板架在上方。不给就是从下面 */
  readonly isTopContact?: boolean
  /** 两根钢轨内侧面之间，米。不给就是 1.435 */
  readonly gaugeM?: number
  /** 接触线多高、洞和站厅的顶多高。不给就是地铁的一套 */
  readonly clear?: Clear
  /** 磁浮的弯曲式道岔在哪几截，本线里程 */
  readonly bends?: readonly BeamSwitch[]
  /** 对向轨道。不给就只画自己这一股 */
  readonly mate?: Mate
  /** 站里没有车走的其余几股。没有这样的站就不给 */
  readonly besides?: Besides
  /** 共用对向轨道的另一条线：它自己的中线，和换到反方向交路上的里程。3、4 号线才有 */
  readonly beside?: { readonly frame: TrackFrame; thereOf(m: number): number }
  /** 对向的车停不进站台的几站，给本线的停车点。见 strayStops */
  readonly strays?: readonly number[]
  /** 对向的车在各站停在它自己交路的哪里，按本线的停车点查。停不进站台的站没有。只给站台门用 */
  readonly facing?: ReadonlyMap<number, number>
  /** 并进来的场线从哪里过，栏板、围栏、支柱给它让开。没有就不给 */
  readonly mouths?: Mouths
  /** 对向轨道自己的线：离本线多远。mouths 里的远近都从本线量 */
  readonly offAt?: (m: number) => number
  /** 各座站台往前到哪里：前头有场线岔出去的，短一截。不给就照列车 */
  readonly aheadsM?: readonly number[]
  /** 露天支柱立在这条中线的哪一侧、哪里立不下。不给就立在右边，站台边不立 */
  readonly masts?: { sideAt(m: number): -1 | 1; isFree?(m: number): boolean }
  /** 桥底很矮的几座街道桥，桥下不立柱子，接触网压低着过。见 low-bridges.ts */
  readonly lows?: readonly LowBridge[]
  /** 接触网的这个支点并在别的线上：给出那根线的位置。不并是 null */
  wireOn?(m: number): Vec3 | null
  /** 限速从哪里变成多少，立限速牌用。不给就不立 */
  readonly limits?: readonly LimitMark[]
  /** 列车从不开门：右侧车门和车身画在一起，少一次绘制 */
  readonly isShut?: boolean
}
/** 弯曲式道岔：会动的那一头横着移到离中线 reachM 的地方，右为正。平时在 toM 那一头，isBack 是在 fromM 那一头。isMate 是装在对向那一股上 */
export interface BeamSwitch extends Range { readonly reachM: number; readonly isBack?: true; readonly isMate?: true }
/** undersideAt 是桥底的高度，不在桥下是 null */
export interface LowBridge extends Range { undersideAt(at: { readonly x: number; readonly z: number }): number | null }
/** 一座站画成什么样 */
export interface StopLook {
  /** 站台在行车方向的哪一侧。null 是没有资料，两侧都画 */
  readonly side: DoorSide | null
  /** 本线的颜色，如 0xd98a1f。给了才有色带、柱子、长椅和灯 */
  readonly colour?: number
  /** same-level 是同层对面还有一条线的轨道；fan-roof 是折扇屋顶。只用在露天的站 */
  readonly form?: 'same-level' | 'fan-roof'
  /** 一岛两侧：每条轨道两边都有站台，side、berth 说的是开门的那座 */
  readonly isTwin?: true
  /** 停的是岛式还是侧式站台，照站台形式资料。没有就按开门侧画示意：开左画岛，开右画侧 */
  readonly berth?: 'island' | 'side'
  /** 对面那条线的颜色 */
  readonly mateColour?: number
  /** 站台门。没有装、没有查到就不给 */
  readonly gate?: PlatformGate
  /** 这座站台停的最长的车，和正开着的不一样长时站台、站台门都照它。只有一种车停的不给 */
  readonly longest?: VehicleShape & { readonly isTyred: boolean }
  /** 会伸进车体、先不画的几排站台门 */
  readonly bareGates?: readonly GateRowId[]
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
/** 哪几侧要画站台：一岛两侧的，不开门的一侧也画 */
export const drawnSides = (path: Pick<ExteriorPath, 'looks'>, index: number): readonly (-1 | 1)[] => (path.looks?.[index]?.isTwin ? [-1, 1] : platformSides(path, index))
/** 一列车停靠要的地方 */
export interface Berth {
  readonly lengthM: number
  /** 示意站台从停车点往后、往前多长 */
  readonly behindM: number; readonly aheadM: number
  /** 站台边离轨道中线 */
  readonly nearM: number
  /** 胶轮车：两条混凝土带加中间的导向梁，没有钢轨 */
  readonly isGuideway: boolean
  /** 有轨电车：地面段是敞开的，两边不立围栏 */
  readonly isTram: boolean
  /** 磁浮：T 形导轨梁，没有钢轨、桥面和栏板，画法见 rail-kit.ts */
  readonly isBeam?: true
}
/** 车身到站台边的空，与原来的示意站台相同 */
const PLATFORM_GAP_M = 0.15
/** 前面至少留这么长。站牌立在站台前头，车再短也不能贴到眼前，不然字出了车窗，或被左边的窗柱挡住 */
const LEAST_AHEAD_M = 10
export const berthOf = ({ lengthM, widthM, isTyred, formation = [], isBeam, standM }: { readonly lengthM: number; readonly widthM: number; readonly isTyred: boolean; readonly formation?: readonly string[]; readonly isBeam?: true; readonly standM?: readonly [behindM: number, aheadM: number] | undefined }): Berth =>
  ({ lengthM, behindM: standM?.[0] ?? Math.ceil(lengthM) + 4, aheadM: standM?.[1] ?? Math.max(LEAST_AHEAD_M, Math.min(18, Math.round(lengthM / 10))), nearM: widthM / 2 + PLATFORM_GAP_M, isGuideway: isTyred, isTram: formation.includes('LRV'), ...(isBeam && { isBeam }) })

const SLOPE_REACH_M = 10
const wrap = (rad: number) => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI))

function sectionAt(x: number, y: number, z: number, heading: number, slope: number): Section {
  const east = Math.cos(heading), south = Math.sin(heading)
  const place = (lateral: number, height: number): Vec3 => [x + east * lateral, y + height, z + south * lateral]
  return { x, y, z, heading, slope, cant: 0, place, placeOnTrack: place }
}

/** 全网的一条交路。超出起终点时照端点的方向直着延伸，折返时整列车才摆得开 */
export function createRoutePath(route: RouteGeometry, heightAt: (m: number) => number, berth?: Berth, looks?: readonly StopLook[]): ExteriorPath {
  const { lengthM, endM, loop, info } = route, bore = wideBoreOf(info.id), hood = hoodOf(info.id), clear = bore?.wireM !== undefined && bore.singleM !== undefined ? tallClear(bore.wireM, bore.singleM) : undefined
  const yAt = (m: number) => heightAt(loop ? m - Math.floor(m / lengthM) * lengthM : Math.max(0, Math.min(lengthM, m)))
  return {
    groundY: 0, halls: [], stopsM: info.stops.map(({ m }) => m), drawn: null, ...(loop && { lapM: lengthM }), ...(berth && { berth }), ...(looks && { looks }), ...(bore && { bore }), ...(hood && { hood }), ...(clear && { clear }),
    frame: {
      fromM: loop ? -Infinity : -400, toM: loop ? Infinity : lengthM + 400,
      at(m) {
        const inside = loop ? m : Math.max(0, Math.min(endM, m)), { x, z, headingRad } = route.poseAt(inside), pastM = m - inside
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
    lengthM: route.lengthM, oppositeM: opposite.lengthM, reach: reachOf(path), reachAt: (index) => reachOf(path, index), nearM: path.berth?.nearM ?? PLATFORM_TOP.nearM,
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
export function mateBreaks({ mate, stopsM, frame, groundY, lapM }: ExteriorPath, route: RouteGeometry, opposite: RouteGeometry, trainM: number, haltsM: readonly number[] = opposite.info.stops.map(({ m }) => m)): ReadonlyMap<number, Cut> {
  const out = new Map<number, Cut>(), stops = haltsM.map((m) => ({ m })), holes: Range[] = []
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
  /** 断口外面第一处有对向轨道的地方。断口常接着洞里的一截同一股，那里量不出里程；不能因此当成断到了线路尽头 */
  const firstOf = (fromM: number, stepM: number): number | null => { for (let m = fromM; m >= 0 && m <= route.lengthM; m += stepM) { const there = mate.thereOf(m); if (there !== null) return there } return null }
  for (const { fromM, toM } of wide) {
    const inM = firstOf(toM + BREAK_ROOM_M, ONE_STEP_M) ?? 0, outM = (firstOf(fromM - BREAK_ROOM_M, -ONE_STEP_M) ?? opposite.lengthM) + trainM, inside = stops.flatMap(({ m }, i) => (m > inM && m < outM ? [i] : []))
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
/** 对向的车最多挪多远。有轨电车短，两倍车长不够：北京西郊线国家植物园两个方向的停车点错开 100 m，画出来的站台却面对面 */
const MOST_SHIFT_M = 150
/**
 * 反方向交路的各站，对向的车头该停在它自己的哪一处。两个方向的停车点在地图上常是同一个点，画面却把它当作本线车头停的地方，
 * 站台从那里往后铺；对向的车照自己那个点停，就整列停到站台外面去了。这里换成画出来的站台上，前后和本线的车对称。
 * 对向轨道不在旁边、和本线是同一股的站照旧。只给画面用，不进仿真。
 */
export function mateHalts(path: ExteriorPath, route: RouteGeometry, opposite: RouteGeometry): readonly number[] {
  const own = new Map(route.info.stops.map(({ station, m }, index) => [nameOf(station), { here: m, ...reachOf(path, index) }])), { lengthM: lapM } = opposite
  return opposite.info.stops.map(({ station, m }) => {
    const stand = own.get(nameOf(station)), there = stand === undefined ? null : path.mate?.thereOf(stand.here - stand.behindM + stand.aheadM) ?? null
    if (stand === undefined || there === null) return m
    const { here, behindM } = stand
    const near = opposite.loop ? there + Math.round((m - there) / lapM) * lapM : there
    // 终点站前面两股并成一股的，挪过去就画不出来了，也照旧
    return Math.abs(near - m) <= Math.max(MOST_SHIFT_M, 2 * behindM) && path.mate?.ownOf(near, here) != null ? near : m
  })
}
/** 停着的车至少这么多在站台里才算停进去了 */
export const LEAST_IN = 0.9
/** 车头停在 frontM、长 trainM 的对向列车，有几分在停车点是 stopM 的那座站台里 */
export function shareInside(path: ExteriorPath, stopM: number, frontM: number, trainM: number): number {
  const { behindM, aheadM } = reachOf(path, path.stopsM.indexOf(stopM))
  return Math.max(0, Math.min(frontM + trainM, stopM + aheadM) - Math.max(frontM, stopM - behindM)) / trainM
}
/** 对向的车停不进站台的几站，给出本线的停车点。haltsM 是对向的车头在它自己各站停在哪 */
export function strayStops(path: ExteriorPath, route: RouteGeometry, opposite: RouteGeometry, haltsM: readonly number[], trainM: number): number[] {
  const own = new Map(route.info.stops.map(({ station, m }) => [nameOf(station), m]))
  return opposite.info.stops.flatMap(({ station }, i) => {
    const here = own.get(nameOf(station)), front = here === undefined ? null : path.mate?.ownOf(haltsM[i] ?? 0, here) ?? null
    return here !== undefined && (front === null || shareInside(path, here, front, trainM) < LEAST_IN) ? [here] : []
  })
}
/** 停得进站台的各站，对向的车头停在哪里。strays 是 strayStops 给出的几站 */
export function facingHalts(route: RouteGeometry, opposite: RouteGeometry, haltsM: readonly number[], strays: readonly number[]): ReadonlyMap<number, number> {
  const there = new Map(opposite.info.stops.map(({ station, m }, i) => [nameOf(station), haltsM[i] ?? m]))
  return new Map(route.info.stops.flatMap(({ station, m }) => { const own = there.get(nameOf(station)); return own === undefined || strays.includes(m) ? [] : [[m, own] as const] }))
}
/**
 * 从 fromM 到 toM，对向的车能不能一路都好好地画着。露天而没有画对向轨道、两股并成一股、停不进站台的地方都不行：
 * 车到了那里只能凭空不见，或者停在站台外面。洞里看不到对向的车，不用管
 */
export function isMateClear({ mate, frame, groundY, lapM, stopsM, strays = [] }: ExteriorPath, fromM: number, toM: number): boolean {
  if (!mate) return false
  const [firstM = 0] = stopsM, lastM = stopsM.at(-1) ?? 0, low = lapM ? fromM : Math.max(fromM, firstM), high = lapM ? toM : Math.min(toM, lastM), isSeen = (m: number): boolean => groundY - frame.at(m).y <= SIGHT_M
  if (strays.some((own) => { const m = lapM ? own + Math.ceil((low - own) / lapM) * lapM : own; return m >= low && m <= high && isSeen(m) })) return false
  for (let m = low; m <= high; m += ONE_STEP_M) {
    if (!isSeen(m)) continue
    const there = mate.thereOf(m)
    if (there === null || !mate.trainAt(there, m)) return false
  }
  return true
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
/** index 是第几座站：长短车都停的站台照长的铺。不给就是正开着的这列车 */
export const reachOf = ({ berth, looks, aheadsM }: ExteriorPath, index = -1): Pick<Berth, 'behindM' | 'aheadM'> => { const longest = looks?.[index]?.longest, own = longest ? berthOf(longest) : berth ?? PLATFORM_REACH; return { ...own, aheadM: aheadsM?.[index] ?? own.aheadM } }
/** 车头前面的站台只是示意，场线从那里岔出去的就收到道岔这一头，最少留 LEAST_STAND_M */
const LEAST_STAND_M = 3
export const aheadsOf = (path: ExteriorPath, mouths: Mouths): number[] => path.stopsM.map((stopM, i) => Math.max(LEAST_STAND_M, platformSides(path, i).reduce((m, side) => clearAt(mouths, m, -1, side, EDGE_BAND), stopM + reachOf(path, i).aheadM) - stopM))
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
/** 头上画着洞顶、平桥或山坡：和画面同一处分界。资料写地下、头上却敞着的一截，界面不能照写“地下” */
export function isRoofed(path: ExteriorPath, m: number): boolean {
  const { x, y, z } = path.frame.at(m)
  return (!isTrough(path, m) && path.groundY - y > TROUGH.deepM / 2) || (path.lids?.some((lid) => m > lid.fromM && m < lid.toM) ?? false) || hillAt({ x, z }) > y - path.groundY + TROUGH.deepM
}
/** 找洞口往前、往后最远看多远、隔几米看一眼 */
const MOUTH = { reachM: 1500, stepM: 6 } as const
/** 资料写地下、头上敞着的一截，车是正要进洞还是刚出来：洞在前面近还是在后面近。平桥不是洞。两头都没有洞的看坡，往下是进 */
export function mouthAt(path: ExteriorPath, m: number): 'mouth' | 'exit' {
  const bare: ExteriorPath = { ...path, lids: [] }
  for (let by = 0; by <= MOUTH.reachM; by += MOUTH.stepM) {
    if (isRoofed(bare, m + by)) return 'mouth'
    if (isRoofed(bare, m - by)) return 'exit'
  }
  return path.frame.at(m + MOUTH.stepM).y > path.frame.at(m - MOUTH.stepM).y ? 'exit' : 'mouth'
}
/** 地图写高架、画面却为了让开路面把坡挪进了槽里：字跟着画出来的走，槽里写路堑，已经埋进洞的写地下。轨面高低是推定 */
export function elevatedAs(path: ExteriorPath, m: number): 'elevated' | 'cutting' | 'underground' {
  if (!isShanghai()) return 'elevated' // 别的城市先照地图写，和第一批一样
  if (isTrough(path, m)) return 'cutting'
  return path.groundY - path.frame.at(m).y > TROUGH.deepM / 2 ? 'underground' : 'elevated'
}
/** 按 6 m 一格判断，画线路和揭路面用的是同一处分界 */
export function isTrough({ frame, groundY, drawn }: ExteriorPath, m: number): boolean {
  if (drawn) return false
  const depthM = groundY - frame.at((Math.floor(m / TROUGH.cellM) + 0.5) * TROUGH.cellM).y
  return depthM > 0 && depthM < TROUGH.deepM
}
/** 这一格挨着站台没有。有站正好在坡道上，挡墙要让到站台外面 */
export function isByPlatform(path: ExteriorPath, m: number): boolean {
  const fromM = Math.floor(m / TROUGH.cellM) * TROUGH.cellM, { stopsM, lapM } = path
  return stopsM.some((stopM, index) => {
    const { behindM, aheadM } = reachOf(path, index), nearM = lapM === undefined ? stopM : stopM + Math.round((m - stopM) / lapM) * lapM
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
export const troughSidesM = (path: ExteriorPath, m: number): readonly [leftM: number, rightM: number] => sidesFrom(path, m, troughWallM(path, m))
function sidesFrom(path: ExteriorPath, m: number, wallM: number): readonly [leftM: number, rightM: number] {
  const offM = path.mate?.isShared(m) ? path.mate.offsetAt(m) ?? 0 : 0
  return pastBesides(path, m, [offM < 0 ? Math.max(wallM, TROUGH.wallM - offM) : wallM, offM > 0 ? Math.max(wallM, TROUGH.wallM + offM) : wallM])
}
/** 洞里并排的那根管子让剖口往它那边多开多少。站厅的外墙照原来的位置，离站台近了就收回来 */
export const PAIR = { mostM: 14, outM: 0.65, blendM: 60 } as const
export function pairOffsetM(path: ExteriorPath, m: number): number | null {
  const offM = path.mate?.offsetAt(m) ?? null
  return offM === null || Math.abs(offM) > PAIR.mostM ? null : offM
}
const awayFromStopsM = (path: ExteriorPath, m: number): number =>
  Math.min(...path.stopsM.map((stopM, index) => { const { lapM } = path, { behindM, aheadM } = reachOf(path, index), by = m - stopM - (lapM === undefined ? 0 : Math.round((m - stopM) / lapM) * lapM); return Math.max(-behindM - by, by - aheadM, 0) }))

/** 道床底比轨面低，轨面离路面还剩这么高时路面就得让开，不然草地从道砟里冒出来 */
const OPEN_ABOVE_M = 0.75
/** 引道前面那一小段路基只让出道砟的宽度，挨着站台也一样：两边没有挡墙，多让开就看穿了 */
const slotWallM = (path: ExteriorPath, m: number): number => (path.drawn || isTrough(path, m) || path.groundY - path.frame.at(m).y > TROUGH.deepM / 2 ? troughWallM(path, m) : TROUGH.wallM)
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
  const wide = smooth(TROUGH.deepM, TROUGH.deepM + SPREAD_M, depthM), wallM = wide < 1 ? slotWallM(path, m) : 0, narrowM = wallM + TROUGH.thickM / 2, outerM = wallM + TROUGH.thickM
  const topM = narrowM + (SLOT.topM - narrowM) * wide, footM = outerM + (SLOT.footM - outerM) * wide
  // 对向那一侧多开出去的：引道里照挡墙，洞里照旁边那根管子
  const isOpen = depthM > (path.drawn ? 0 : -OPEN_ABOVE_M), pairM = path.mate && isOpen ? pairOffsetM(path, m) : null, apart = Math.abs(pairM ?? 0), sides = wide < 1 ? sidesFrom(path, m, wallM) : null
  const tubeM = pairM === null ? 0 : Math.max(0, apart + clearOf(path).radiusM + PAIR.outM - SLOT.footM) * wide * smooth(0, PAIR.blendM, awayFromStopsM(path, m)), isLeft = (pairM ?? -1) < 0
  const wallsM = sides && isOpen && !path.drawn ? sides.map((own) => (own - wallM) * (1 - wide)) : [0, 0], moreLeftM = (wallsM[0] ?? 0) + (isLeft ? tubeM : 0), moreRightM = (wallsM[1] ?? 0) + (isLeft ? 0 : tubeM)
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
  const { frame, groundY } = path, known = new Map<number, Section>()
  const roundAt = (m: number): Section => {
    const at = frame.at(m), share = path.drawn || isTrough(path, m) ? 0 : smooth(TROUGH.deepM + SPREAD_M, TROUGH.deepM + SPREAD_M + 3, groundY - at.y) * smooth(0, ROUND.blendM, awayFromStopsM(path, m))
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

/** 剖口的一道横线：中点、半宽、朝向。相邻两道围成一块。tracks 是旁边几股离本线多远，最多三股，没有的是 0。isCut 是资料里写明的路堑，本来就敞着 */
export interface SlotSpot { readonly x: number; readonly z: number; readonly halfM: number; /** 轨面比地面高多少 */ readonly railM?: number; readonly heading: number; readonly tracks: readonly number[]; readonly isCut: boolean; /** 不管盖没盖住，槽有多宽的一半。盖着的地方全城那一份照它让开 */ readonly wideM: number }
/** 剖口在这一处开多宽。引道和它前面那一小段路基本来就敞着，不受 opened 管 */
function openAt(path: ExteriorPath, m: number, opened: number): { readonly middleM: number; readonly halfM: number; readonly wideM: number } {
  const { leftM, rightM, open } = slotOf(path, m), isLidded = path.lids?.some((lid) => m > lid.fromM && m < lid.toM) ?? false, isBare = isTrough(path, m) || path.groundY - path.frame.at(m).y < (path.drawn ? 0 : TROUGH.deepM / 2)
  return { middleM: (leftM + rightM) / 2, wideM: (rightM - leftM) / 2, halfM: (rightM - leftM) / 2 * open * (isLidded ? 0 : isBare ? 1 : opened) }
}
/** 宽度突然变的地方，两边各取紧挨着的一点。只取一边的话，那一点会和十几米外的下一点连成斜角，把钢轨盖住 */
function slotEdges(path: ExteriorPath, fromM: number, toM: number, opened: number): { readonly must: readonly number[]; /** 土壁格子的两头，拐得多的在前 */ readonly soil: readonly number[] } {
  const { cellM } = TROUGH, out: number[] = [], leaps: { readonly m: number; readonly byM: number }[] = []
  if (path.drawn) return { must: out, soil: out }
  const depthAt = (m: number) => path.groundY - path.frame.at(m).y
  const steps = [...Array.from({ length: Math.ceil((toM - fromM) / cellM) + 1 }, (_, i) => (Math.floor(fromM / cellM) + i) * cellM), ...[...path.besides?.list ?? [], ...path.lids ?? []].flatMap((own) => [own.fromM, own.toM])]
  // 开始让开的那一点、对向轨道画到头的那一点都不在格子边上，对半找出来
  const isUp = (m: number) => path.frame.at(m).y - path.groundY > OPEN_ABOVE_M, isAlone = (m: number) => (path.mate?.offsetAt(m) ?? null) === null
  for (const is of [isUp, isAlone]) for (let m = Math.floor(fromM / cellM) * cellM; m < toM; m += cellM) if (is(m) !== is(m + cellM)) {
    let low = m, high = m + cellM
    const before = is(low)
    while (high - low > EDGE_M / 4) { const middle = (low + high) / 2; if (is(middle) === before) low = middle; else high = middle }
    steps.push((low + high) / 2)
  }
  // 画土壁的格子：土壁从格子这头斜到那头，路面也只在两头取点。在当中开宽了，土壁外面就多出一块，露出天色
  const cellOf = (m: number) => Math.floor(m / cellM) * cellM, isSoil = (m: number): boolean => { const middleM = cellOf(m) + cellM / 2; return !isTrough(path, middleM) && depthAt(middleM) > TROUGH.deepM / 2 }
  const leapOf = (a: ReturnType<typeof openAt>, b: ReturnType<typeof openAt>) => (a.halfM + b.halfM > 0 ? Math.abs(a.halfM - b.halfM) + Math.abs(a.middleM - b.middleM) : 0)
  for (const m of steps) {
    if (m < fromM || m > toM || leapOf(openAt(path, m - EDGE_M, opened), openAt(path, m + EDGE_M, opened)) <= 0.05) continue
    if (!isSoil(m - EDGE_M)) out.push(m - EDGE_M)
    if (!isSoil(m + EDGE_M)) out.push(m + EDGE_M)
  }
  // 匀着变宽的一段，两头有点就够；只有边线忽然拐一下的格子才要占点
  const sidesAt = (m: number) => { const { middleM, halfM } = openAt(path, m, opened); return [middleM - halfM, middleM + halfM] as const }
  const first = cellOf(fromM), sides = Array.from({ length: Math.ceil((toM - first) / cellM) + 3 }, (_, i) => sidesAt(first + (i - 1) * cellM))
  const bendOf = (i: number) => { const a = sides[i - 1], b = sides[i], c = sides[i + 1]; return a && b && c ? Math.max(Math.abs(a[0] - 2 * b[0] + c[0]), Math.abs(a[1] - 2 * b[1] + c[1])) : 0 }
  for (let i = 1; i < sides.length - 1; i++) {
    const m = first + i * cellM, byM = Math.max(bendOf(i), bendOf(i + 1)), a = sides[i], b = sides[i + 1]
    if (a && b && byM > BEND_M && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > BEND_M && isSoil(m - cellM / 2)) leaps.push({ m, byM })
  }
  return { must: out, soil: leaps.sort((a, b) => b.byM - a.byM).flatMap(({ m }) => [m - cellM, m]) }
}
const EDGE_M = 0.01
/** 相邻两格的边线拐这么多，就算忽然变宽变窄。土壁上沿压进路面底下 0.6 m，比这小的盖得住 */
const BEND_M = 0.5
/** 站厅两头宽度变得快，这一截按土壁的 6 m 一格取点，不然两边的折线对不上 */
function slotMarks(path: ExteriorPath, fromM: number, toM: number, count: number, opened: number): number[] {
  const blends = path.halls.flatMap((hall) => [hall.fromM - 1 - HALL.blendM, hall.toM + 1]).flatMap((m) => Array.from({ length: HALL.blendM / 6 + 2 }, (_, i) => (Math.floor(m / 6) + i) * 6))
  const isIn = (m: number) => m > fromM && m < toM, { must, soil } = slotEdges(path, fromM, toM, opened), first = [...blends, ...must].filter(isIn).sort((a, b) => a - b).slice(0, count - 2)
  // 洞口必须有的点先占，剩下的才给土壁
  const marks = [fromM, ...[...new Set([...first, ...soil.filter(isIn)])].slice(0, Math.max(first.length, count - 2)).sort((a, b) => a - b), toM]
  // 剩下的点补在离得最偏的地方：弯道、两股道忽然分开的一截。合着的一截不必再分
  const edgeAt = (m: number) => { const { middleM, halfM } = openAt(path, m, opened), own = slotFrameOf(path).at(m); return { halfM, ends: [own.place(middleM - halfM, 0), own.place(middleM + halfM, 0)] as const } }
  const gapOf = (fromM: number, toM: number, a: ReturnType<typeof edgeAt>, b: ReturnType<typeof edgeAt>) => {
    // 画土壁的地方只在格子边上补点：对向轨道会在一格当中冒一下，土壁不理它，路面也不能照它开宽
    const middleM = (fromM + toM) / 2, isSoil = !isTrough(path, middleM) && path.groundY - path.frame.at(middleM).y > TROUGH.deepM, snapM = Math.round(middleM / TROUGH.cellM) * TROUGH.cellM
    const isFree = !isSoil || (snapM > fromM + EDGE_M && snapM < toM - EDGE_M), m = isSoil && isFree ? snapM : middleM, at = edgeAt(m), t = (m - fromM) / (toM - fromM)
    if (!isFree || toM - fromM < 3 || a.halfM + b.halfM + at.halfM <= 0) return { m, at, awayM: (toM - fromM) * 1e-6 }
    const awayM = Math.max(...[0, 1].map((i) => { const p = a.ends[i] ?? [0, 0, 0], q = b.ends[i] ?? p, own = at.ends[i] ?? p; return Math.hypot(p[0] + (q[0] - p[0]) * t - own[0], p[2] + (q[2] - p[2]) * t - own[2]) }))
    // 直的地方仍照长短均分
    return { m, at, awayM: (Math.max(awayM - 0.05, 0) + (toM - fromM) * 0.004) * (path.groundY - path.frame.at(m).y > TROUGH.deepM + 1 ? 0.2 : 1) }
  }
  const edges = marks.map(edgeAt), gaps = marks.slice(1).flatMap((m, i) => { const fromM = marks[i], a = edges[i], b = edges[i + 1]; return fromM !== undefined && a && b ? [gapOf(fromM, m, a, b)] : [] })
  while (marks.length < count) {
    const widest = gaps.reduce((best, own, i) => (own.awayM > (gaps[best]?.awayM ?? -1) ? i : best), 0), own = gaps[widest], fromM = marks[widest], toM = marks[widest + 1], a = edges[widest], b = edges[widest + 1]
    if (!own || fromM === undefined || toM === undefined || !a || !b) break
    marks.splice(widest + 1, 0, own.m)
    edges.splice(widest + 1, 0, own.at)
    gaps.splice(widest, 1, gapOf(fromM, own.m, a, own.at), gapOf(own.m, toM, own.at, b))
  }
  return marks
}
/** 窗口 30 m 才挪一次，每一帧都问同一段，取点的位置记着 */
const slotKept = new WeakMap<ExteriorPath, { readonly key: string; readonly marks: readonly number[] }>()
/** 给地面着色器用的一串横线，盖住 fromM 至 toM。opened 是剖面揭开多少；引道本来就敞着，不受它管 */
export function slotAlong(path: ExteriorPath, fromM: number, toM: number, opened = 1, count = 32): SlotSpot[] {
  const key = `${fromM} ${toM} ${opened > 0} ${count}`, last = slotKept.get(path), marks = last?.key === key ? last.marks : slotMarks(path, fromM, toM, count, opened > 0 ? 1 : 0)
  if (last?.key !== key) slotKept.set(path, { key, marks })
  return marks.map((m) => {
    const { middleM, halfM, wideM } = openAt(path, m, opened), at = slotFrameOf(path).at(m), [x, , z] = at.place(middleM, 0)
    return { x, z, halfM, wideM, railM: at.y - path.groundY, heading: at.heading, isCut: path.cuttings?.some((own) => m >= own.fromM && m <= own.toM) ?? false, tracks: [path.mate?.offsetAt(m) ?? 0, ...(path.besides?.list ?? []).flatMap((own) => own.offsetAt(m) ?? [])] }
  })
}

const asked = new WeakMap<TrackFrame, Map<number, boolean>>()
/** 这一处是不是由大桥托着。问一次要沿整条线找最近点，而画面的窗口每次只挪 30 m，问的大多是上回问过的，所以记下来 */
export function isCarried({ frame, carries }: ExteriorPath, m: number): boolean {
  if (!carries) return false
  const known = asked.get(frame) ?? new Map<number, boolean>()
  asked.set(frame, known)
  if (known.size > 20_000) known.clear()
  const own = known.get(m) ?? carries(frame.at(m))
  known.set(m, own)
  return own
}
