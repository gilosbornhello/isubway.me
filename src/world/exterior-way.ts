import type { Mesh, Material } from 'three'
import { isShanghai } from '../line/city-facts.ts'
import { BESIDE_LANE, LANE } from '../line/pier-plan.ts'
import { BOARD, boardHeightOf, boardMarksOf, drawnSides, isCarried, isTrough, PLATFORM_TOP, platformSides, pairOffsetM, pastBesides, reachOf, slotFrameOf, slotOf, TROUGH, troughSidesM, troughWallM, type ExteriorPath } from './exterior-path.ts'
import { drawStation, WIDE } from './exterior-station.ts'
import { ticks, without, type Range, type Section } from './frame.ts'
import { DECKS_MEET_M, type Beside, type Besides } from './rail-beside.ts'
import { LINING_M, type Bore } from './rail-bore.ts'
import type { Gate } from './city-heights.ts'
import { ISLAND_M, mateEdgeM, type Mate } from './rail-mate.ts'
import { CENTRE_HEIGHT_M, finish, INNER_RADIUS_M, type Finish } from './materials.ts'
import { overheadOf, platformAt, supplySteps, thirdRailSpans } from './power-draw.ts'
import { SPAN_M } from './rail-wire.ts'
import { railAtOf } from './rail-gauge.ts'
import { drawRailBed } from './rail-bed.ts'
import { drawViaduct, PIER_EVERY_M, type Wall } from './rail-bridge.ts'
import { drawFence, FENCE } from './rail-fence.ts'
import { MAST_BAND, WALL_BAND } from './rail-mouths.ts'
import { between, forkFrame, forksOf, joinOf } from './rail-fork.ts'
import { drawLimitSigns } from './rail-signs.ts'
import { drawTunnelFittings } from './rail-tunnel.ts'
import { banded, railFinish, remembered, type RailView, lay } from './rail-view.ts'
import { railKit } from './rail-kit.ts'
import { bothHollow, boxHollow, drawHead, ringHollow, WIDE_BORE, wideOutline, wideReach, type Hollow } from './rail-wide.ts'
import { clearOf, tubeReach, USUAL, type Clear } from './rail-clear.ts'
import { TUNNEL_LAMPS } from './ride-light.ts'
import { hallOf, SOFFIT } from './station-hall.ts'
import { createRollingMesh } from './rolling-mesh.ts'
import { boundsOf, drawCap, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 列车附近的线路：地下是剖开的土层和半圈隧道，高架是桥面、栏板和桥墩，地面是路基。
// 高度全部是示意；示意站台只标出停在哪里，不代表真实站台在哪一侧、多长。

/** 着色器按它分画法，借用漆面里用不到的金属度那一格：plain 平常的面，lining 管片，room 站厅里的物件，wall 站厅的墙和顶 */
export const WAY_KIND = { plain: 0, lining: 1, room: 2, wall: 3 } as const
const LOOK = {
  tube: finish(0xb9bebc, 0.7, WAY_KIND.lining), lamp: finish(0xfff3d6, 0.5, WAY_KIND.lining, 1),
  wall: finish(0xd3d6d1, 0.6, WAY_KIND.wall), dado: finish(0x56666b, 0.6, WAY_KIND.wall), ceiling: finish(0x8d9594, 0.8, WAY_KIND.wall), pit: finish(0x5b6160, 0.9, WAY_KIND.room), end: finish(0xb4b9b5, 0.7, WAY_KIND.room),
  strip: finish(0xfffaf0, 0.5, WAY_KIND.room, 1), board: finish(0x20292c, 0.6, WAY_KIND.room),
  crust: finish(0x9aa2a3, 0.9), soil: railFinish(0xa8906c, 0.95, 'soil'), clay: railFinish(0x99886e, 0.95, 'soil'), deep: railFinish(0x847b69, 0.95, 'soil'), bench: railFinish(0x8f8371, 0.95, 'soil'),
  coping: railFinish(0xcfd3cf, 0.75, 'cast'), lagging: railFinish(0xa9aba5, 0.95, 'lagging'), ledge: finish(0xa2947a, 0.95), pile: finish(0x5f6f78, 0.6), waler: finish(0x7b8b92, 0.55), grout: finish(0xb7a98d, 0.9), ring: railFinish(0xd2d6d4, 0.7, 'lid'), lining: finish(0xc2c7c6, 0.7),
  deck: finish(0xccd1d0, 0.7), parapet: finish(0xdde1df, 0.7), pier: finish(0xb9bfbe, 0.8), ballast: finish(0x858a88, 0.95), gravel: railFinish(0x8a857c, 0.95, 'ballast'),
  platform: railFinish(0xc6ccca, 0.8, 'tile'), shaded: railFinish(0xa4aaaa, 0.8, 'tile'), tactile: railFinish(0xd9b04a, 0.7, 'tactile'), lip: railFinish(0x868d8c, 0.7, 'lid'), nose: finish(0xdfe3e1, 0.5), lid: railFinish(0xb4b9b5, 0.85, 'lid'), edge: finish(0xe8b83c, 0.6), canopy: finish(0xc3cbcd, 0.7),
  stone: railFinish(0xa69c88, 0.95, 'cast'), capstone: finish(0xc9c2b2, 0.85),
  /** 明挖方箱的墙和顶，按洞里的灯打光；看不进去的洞口 */
  box: railFinish(0xb9bebc, 0.85, 'cast', WAY_KIND.lining), hollow: finish(0x14181a, 0.95, WAY_KIND.room),
  road: railFinish(0x7d7f80, 0.95, 'cast'), pad: finish(0xb4b8b4, 0.85), beam: finish(0x59666c, 0.5),
} as const
/** 整圈的管片画成这么多条边。墙上的洞照同样的边挖：挖成正圆的话，每条边中间都露一道缝，看得见洞外的草和天 */
const TUBE_SIDES = 18, TUBE_STEP = 2 * Math.PI / TUBE_SIDES
/** 一圈管片的轮廓，lidM 以上切开 */
export function tubeOutline(lidM: number, clear: Clear = USUAL): readonly (readonly [number, number])[] {
  if (clear.floorM !== undefined) return filledOutline(lidM, clear, clear.floorM)
  const cut = Math.asin(Math.max(-1, Math.min(1, (lidM - CENTRE_HEIGHT_M) / INNER_RADIUS_M))), count = lidM >= CENTRE_HEIGHT_M + INNER_RADIUS_M ? TUBE_SIDES : 12
  return Array.from({ length: count + 1 }, (_, i) => { const a = Math.PI - cut + (Math.PI + 2 * cut) * i / count; return [INNER_RADIUS_M * Math.cos(a), CENTRE_HEIGHT_M + INNER_RADIUS_M * Math.sin(a)] as const })
}
/** 底下填平的大圆洞：左边一段弧、平地、右边一段弧 */
const SIDE_ARCS = 7
function filledOutline(lidM: number, { radiusM: r, centreM }: Clear, floorM: number): readonly (readonly [number, number])[] {
  const cut = Math.asin(Math.max(-1, Math.min(1, (lidM - centreM) / r))), low = Math.asin((centreM - floorM) / r)
  const side = Array.from({ length: SIDE_ARCS + 1 }, (_, i) => { const a = cut - (cut + low) * i / SIDE_ARCS; return [r * Math.cos(a), centreM + r * Math.sin(a)] as const })
  return [...side.map(([x, h]) => [-x, h] as const), ...[...side].reverse()]
}
const FILLED = [...Array.from({ length: SIDE_ARCS }, () => LOOK.tube), LOOK.ballast, ...Array.from({ length: SIDE_ARCS }, () => LOOK.tube)]
/** 从一圈管片的正中往旁边 x，它的边离圆心多高；到了最外面那条竖边以外是 0 */
export function tubeHalfM(x: number): number {
  const r = INNER_RADIUS_M, away = Math.abs(x)
  if (away > r * Math.sin(4 * TUBE_STEP) + 1e-9) return 0
  const middle = (Math.min(3, Math.floor(Math.asin(away / r) / TUBE_STEP + 1e-9)) + 0.5) * TUBE_STEP
  return (r * Math.cos(TUBE_STEP / 2) - away * Math.sin(middle)) / Math.cos(middle)
}
/** 管片外面注浆填的一圈 */
const GROUT_M = 0.18
/** 剖口：压顶多宽，支护做到多深，平台半宽，桩距，细节画多远 */
const CUT = { copingM: 0.4, stageM: 3.4, ledgeM: 0.45, pileM: 4.8, fine: { behindM: 110, aheadM: 80 } } as const
/** 管片内沿稍稍探进去，盖住折线和圆弧之间的缝 */
const LIP_IN_M = 0.1
/** 剖口的底，在隧道底和站台下轨道以下 */
const FLOOR_M = -2.4
const STEP_M = 6
/** 离车头这么远以外，弯道上 12 m 一段也看不出折角 */
const COARSE = { stepM: 12, behindM: 30, aheadM: 90 } as const
/** 示意站台：两侧都画，长度取列车长。站棚两头让开这么多，长车照原样，短车按比例 */
const PLATFORM = { ...PLATFORM_TOP, farM: 5.6, openAheadM: 48, openBehindM: 20 } as const
/** 胶轮车的走行带和导向梁，尺寸是示意 */
const GUIDEWAY = { padFromM: 0.82, padToM: 1.42, beamHalfM: 0.14, beamTopM: 0.1 } as const
/** 地下的示意站厅：一个方盒子，两头接隧道 */
const ROOM = { halfM: 5.75, topM: 4.6, floorM: -0.5, dadoM: 2.35, bandM: 0.35 } as const
/** 洞口往里装得下两股的方箱：墙内侧离各自的中线、顶多高、墙多厚。净空照引道和圆洞取齐，推定 */
const BOX = { wallM: TROUGH.wallM, thickM: TROUGH.thickM } as const
/** 没有站台的一侧，墙立在隧道口的边上 */
const BLIND_M = INNER_RADIUS_M + 0.05
/** 隧道灯带：两侧各一条，沿线每隔这么远亮一段 */
const LAMPS = TUNNEL_LAMPS
export { BOARD, boardMarksOf } from './exterior-path.ts'
/** 引道的挡墙高出路面多少 */
const KERB_M = 0.9
/** 槽口那道横梁的顶，和道砟面齐 */
const SILL_M = -0.19
/** 贴着地的轨道，中线两边这么宽都铺碎石，不露出底下的铺装；比地面高一点，免得抢着画。示意 */
const VERGE = { halfM: 6, proudM: 0.06 } as const
/** 路堑上面的平桥：桥板多厚，护栏多高、多宽。推定 */
const LID = { thickM: 0.9, highM: 1.05, railM: 0.3 } as const
/** 路堑的挡土墙隔这么远一根扶壁，凸出多少、多宽。示意 */
const BUTTRESS = { everyM: 6, proudM: 0.22, halfM: 0.35 } as const
/** 平交道口：铺面在轨顶下 lowM，出了轨道 flatM 以后用 rampM 长的缓坡落到路面。停止线在坡脚往里。旁边 reachM 以内的停车线一起铺过去。推定 */
const GATE = { lowM: 0.03, flatM: 2.2, rampM: 9, walkUpM: 0.13, reachM: 22 } as const
/** 下一格每帧先填这么久。一格全填好要 20 毫秒上下，车开到那里还有一秒多 */
const AHEAD_MS = 1.2
export const WAY_QUADS = 12_000
/** 画对向轨道时另外备这么多块 */
export const MATE_QUADS = 3000
/** 站里其余的股道，最多四股露在画面里 */
export const BESIDE_QUADS = 6000
/** 对向轨道离得比这远，只画它的大样子 */
const MATE_FINE_M = 14
/** 坐在车里，洞口往里这么长一段看得见对面的洞 */
const MOUTH_M = 48
/** 什么都不画细的看法 */
const FAR_VIEW: RailView = { atM: -1e8, isCab: false }
const inRoom = (face: Finish): Finish => ({ ...face, metalness: WAY_KIND.room + face.metalness })
/** 每帧都要用，先算好 */
const ROOM_LOOK = { platform: inRoom(LOOK.platform), edge: inRoom(LOOK.edge), tactile: inRoom(LOOK.tactile), lip: inRoom(LOOK.lip), nose: inRoom(LOOK.nose) } as const

/** 同一条线的另外几股：供电、轨距、走行道都跟本线一样 */
const looksOf = ({ supply, isTopContact, gaugeM, clear }: ExteriorPath): Partial<ExteriorPath> => ({ ...(clear && { clear }), ...(supply && { supply }), ...(isTopContact && { isTopContact }), ...(gaugeM !== undefined && { gaugeM }) })
/** 对向轨道自己的线：里程和朝向跟本线一样，支柱立在外侧，站台在本线站台的对面 */
function matePathOf(path: ExteriorPath, mate: Mate): ExteriorPath {
  const { stopsM, lapM } = path, { frame } = mate, swap = { left: 'right', right: 'left', both: 'both' } as const
  const isFree = (m: number): boolean => {
    if (mate.offsetAt(m) === null || path.carries?.(frame.at(m))) return false
    const index = platformAt(path, m, 1)
    if (index === null) return true
    const own = stopsM[index] ?? 0, stopM = lapM === undefined ? own : own + Math.round((m - own) / lapM) * lapM
    return mate.stopAt(index, stopM)?.kind !== 'across' && !isTrough(path, m)
  }, offAt = (m: number) => mate.offsetAt(m) ?? 0, sideAt = (m: number): -1 | 1 => ((mate.offsetAt(m) ?? -1) < 0 ? -1 : 1), { besides, mouths } = path, isOpen = (m: number) => !mouths?.hits(m, offAt(m), sideAt(m), MAST_BAND) && isFree(m)
  return {
    frame, groundY: path.groundY, halls: [], stopsM, drawn: null, ...(lapM !== undefined && { lapM }), ...(path.berth && { berth: path.berth }), ...looksOf(path), ...(path.bends && { bends: path.bends.flatMap(({ isMate, ...own }) => (isMate ? [own] : [])) }), ...(path.carries && { carries: path.carries }), ...(path.lows && { lows: path.lows }),
    ...(mouths && { mouths, offAt }),
    ...(path.looks && { looks: path.looks.map(({ side, longest }) => ({ side: side && swap[side], ...(longest && { longest }) })) }), masts: { sideAt, isFree: besides ? (m) => isOpen(m) && besides.isFree(m, offAt(m), sideAt(m)) : isOpen },
  }
}
/** 站里没有车走的一股：支柱立在离本线远的一侧；第三轨立在站台对面，道岔里挨着别的钢轨的一截不立 */
function besidePathOf(path: ExteriorPath, besides: Besides, { frame, offsetAt, fromM, toM, stopM }: Beside): { readonly path: ExteriorPath; readonly supplied: ExteriorPath } {
  const at = (m: number) => offsetAt(m) ?? 0, middleM = (fromM + toM) / 2, outer = at(middleM) < 0 ? -1 : 1, gapTo = (side: -1 | 1) => besides.gapM(middleM, at(middleM), side, true)
  // 夹在两股中间的，离得宽的那边是站台；都不宽，站台就在外侧
  const inner = outer === 1 ? -1 : 1, platform = gapTo(inner) > 8 && gapTo(inner) < ISLAND_M ? inner : outer
  const isClear = (m: number) => Math.min(besides.gapM(m, at(m), -1, true), besides.gapM(m, at(m), 1, true)) > 3.6
  let clearFromM = fromM, clearToM = toM
  while (clearFromM < clearToM && !isClear(clearFromM)) clearFromM += 3
  while (clearToM > clearFromM && !isClear(clearToM)) clearToM -= 3
  const longest = path.looks?.[path.stopsM.indexOf(stopM)]?.longest, own: ExteriorPath = {
    frame, groundY: path.groundY, halls: [], stopsM: [stopM], looks: [{ side: platform < 0 ? 'left' : 'right', ...(longest && { longest }) }], drawn: null, ...(path.berth && { berth: path.berth }), ...looksOf(path), ...(path.carries && { carries: path.carries }), ...(path.lows && { lows: path.lows }), ...(path.piers && { piers: path.piers }),
    masts: { sideAt: () => outer, isFree: (m) => m > fromM && m < toM && besides.hasPier(m, at(m)) && besides.isFree(m, at(m), outer) && !(platform === outer && platformAt(path, m, 1) !== null) },
  }
  return { path: own, supplied: { ...own, frame: { ...frame, fromM: clearFromM, toM: clearToM } } }
}

type Zone = 'cut' | 'trough' | 'bridge' | 'level'
type Bond = 'none' | 'apart' | 'shared'
const zoneOf = (depthM: number): Zone => (depthM > 1.2 ? 'cut' : depthM < -2.2 ? 'bridge' : 'level')

export interface ExteriorWay {
  readonly mesh: Mesh
  /**
   * lidM 是隧道从轨面以上多高切开。view 说车头在哪，近处画细、远处化简；不给就处处画细。
   * next 是接着要去的那一格，趁这一格还画着，每帧先填一点
   */
  update(range: Range, origin: Section, lidM: number, isAlone?: boolean, view?: RailView, next?: { readonly range: Range; readonly view: RailView }): void
  dispose(): void
}

export function createExteriorWay(given: ExteriorPath, material: Material): ExteriorWay {
  const frame = remembered(given.frame), path: ExteriorPath = { ...given, frame }, cutFrame = slotFrameOf(given), { groundY, drawn, halls, stopsM } = path
  const clear = clearOf(path), { roofM, radiusM: tubeM, centreM } = clear, OUTER_M = tubeM + LINING_M, LIP_M = tubeM - LIP_IN_M, isFilled = clear.floorM !== undefined, ROOM_END = { leftM: -ROOM.halfM, rightM: ROOM.halfM, topM: roofM, holes: [0] }
  let view: RailView | undefined
  /** 一律化简着画，线的粗细仍照离车头多远。只有上海这样，别的城市的画面先不动 */
  const farView = (): RailView => (isShanghai() ? { ...FAR_VIEW, isCab: view?.isCab ?? false, eyeM: view?.atM ?? null } : FAR_VIEW)
  const surface = createRollingMesh(WAY_QUADS + (given.mate ? MATE_QUADS : 0) + (given.besides ? BESIDE_QUADS : 0), material)
  const depthAt = (m: number) => groundY - frame.at(m).y
  const { mate, besides } = path, forks = mate && besides && isShanghai() ? forksOf(frame, mate, besides, SPAN_M) : [], mated: ExteriorPath | null = mate ? { ...matePathOf(path, mate), ...(given.piers && { piers: given.piers }), ...(mate && forks.length > 0 && { wireOn: joinOf(forks, frame, mate, (m) => overheadOf(path).wireAt(m)) }) } : null, idle = besides?.list.map((beside) => ({ beside, ...besidePathOf(path, besides, beside) })) ?? [], marksM = boardMarksOf(path), lengthM = path.berth?.lengthM ?? Infinity
  const openAheadM = Math.min(PLATFORM.openAheadM, lengthM * 0.26), openBehindM = Math.min(PLATFORM.openBehindM, lengthM * 0.11)
  /** 有自己桥资料的城：这一次画过的几排柱子 */
  const bents = new Set<object>()
  let isAll = false
  const isBeam = path.berth?.isBeam === true
  const forkPaths = mated ? forks.map((fork): ExteriorPath => ({ ...mated, frame: forkFrame(mated.frame, fork) })) : []
  const isDrawn = (m: number) => !isAll && drawn !== null && m >= drawn.fromM && m <= drawn.toM
  const zoneAt = (m: number): Zone => (isTrough(path, m) ? 'trough' : zoneOf(depthAt(m)))
  const inHall = (m: number) => !isAll && halls.some(({ fromM, toM }) => m >= fromM && m <= toM)

  /** 这一段里各站的站台，环线上每圈各算一次 */
  const platformsIn = (range: Range): (Range & { readonly stopM: number; readonly index: number })[] => stopsM.flatMap((own, index) => lapsOf(own, range).map((stopM) => ({ stopM, index }))).map(({ stopM, index }) => { const { behindM, aheadM } = reachOf(path, index); return { stopM, index, fromM: stopM - behindM, toM: stopM + aheadM } }).filter((p) => p.toM > range.fromM + 1 && p.fromM < range.toM - 1)

  /** 有造型的站：墙、顶、柱、站棚由 exterior-halls.ts 画，这里只留站台板、黄线和站牌。坡道上的窄站照原来的画 */
  const dressed = (index: number, stopM: number) => { const hall = path.looks?.[index]?.design ? hallOf(path, index, stopM) : null; return hall?.isNarrow ? null : hall }
  const dressedIn = (range: Range) => platformsIn(range).flatMap(({ index, stopM }) => dressed(index, stopM) ?? [])

  const boreAt = (m: number): Bore => given.mate?.boreAt(m) ?? 'alone', isNeighbour = (bore: Bore): boolean => bore === 'pair' || bore === 'mouth'
  /** 场线从两股中间沉下去的，各走各的桥，中间不铺满 */
  const isSplit = (m: number, by: number): boolean => (path.mouths?.deckM(m, 0, by < 0 ? -1 : 1, Math.abs(by)) ?? Infinity) < Math.abs(by)
  /** 对向轨道在 m 处怎么画：共用一座桥、一对挡墙；各走各的；没有、太远 */
  const bondAt = (m: number): Bond => (!given.mate || given.mate.offsetAt(m) === null ? 'none' : zoneAt(m) === 'cut' ? (boreAt(m) === 'box' || boreAt(m) === 'wide' ? 'shared' : isNeighbour(boreAt(m)) && pairOffsetM(path, m) !== null ? 'apart' : 'none') : given.mate.isShared(m) && !isSplit(m, offsetAt(m)) ? 'shared' : 'apart')
  /** 对向的管子在洞里忽然没了：土壁到那一格已经收窄，再给它开口就会斜到管子外面，露出天色。所以早一格收住。驾驶室里看不到土壁，管子照样画到头 */
  const isLast = (m: number, by: number): boolean => zoneAt(m + by) === 'cut' && bondAt(m + by) === 'none'
  const drawnBondAt = (m: number): Bond => { const bond = bondAt(m); return !view?.isCab && bond === 'apart' && zoneAt(m) === 'cut' && (isLast(m, -STEP_M) || isLast(m, STEP_M)) ? 'none' : bond }
  const offsetAt = (m: number): number => given.mate?.offsetAt(m) ?? 0
  /** 两股同在一个方箱时，左右两面墙内侧各离本线多远；站里那几股不进来 */
  const boxSidesAt = (m: number, isWide = isWideAt(m)): readonly [leftM: number, rightM: number] => { const by = offsetAt(m), wallM = isWide ? wideReach(boreM, WIDE_BORE.centreM) : BOX.wallM; return [wallM + Math.max(0, -by), wallM + Math.max(0, by)] }
  const boreM = given.bore?.radiusM ?? 0, isWideAt = (m: number): boolean => boreAt(m) === 'wide' && zoneAt(m) === 'cut' && offsetAt(m) !== 0
  const isBoxAt = (m: number): boolean => zoneAt(m) === 'cut' && bondAt(m) === 'shared'
  /** 按结构分段，每段里画法不变 */
  function split({ fromM, toM }: Range, rooms: readonly Range[]): { readonly part: Range; readonly zone: Zone; readonly isOwn: boolean; readonly isHall: boolean; readonly isRoom: boolean; readonly wallM: number; readonly bond: Bond; readonly isWide: boolean }[] {
    const marks = [fromM, ...ticks({ fromM, toM }, STEP_M), toM, ...rooms.flatMap((r) => [r.fromM, r.toM]), ...halls.flatMap((h) => [h.fromM, h.toM]), ...(drawn ? [drawn.fromM, drawn.toM] : [])].filter((m) => m >= fromM && m <= toM).sort((a, b) => a - b)
    const out: { part: Range; zone: Zone; isOwn: boolean; isHall: boolean; isRoom: boolean; wallM: number; bond: Bond; isWide: boolean }[] = []
    marks.forEach((to, i) => {
      const from = marks[i - 1]
      if (from === undefined || to - from < 1e-6) return
      const middle = (from + to) / 2, zone = zoneAt(middle), isRoom = zone === 'cut' && rooms.some((r) => middle > r.fromM && middle < r.toM)
      const next = { zone, isOwn: !isDrawn(middle), isHall: inHall(middle), isRoom, wallM: zone === 'trough' ? troughWallM(path, middle) : 0, bond: isRoom ? 'none' as const : drawnBondAt(middle), isWide: !isRoom && isWideAt(middle) }, last = out.at(-1)
      if (last && last.zone === next.zone && last.bond === next.bond && last.isWide === next.isWide && last.wallM === next.wallM && last.isOwn === next.isOwn && last.isHall === next.isHall && last.isRoom === isRoom) last.part = { fromM: last.part.fromM, toM: to }
      else out.push({ part: { fromM: from, toM: to }, ...next })
    })
    return out
  }

  /**
   * 剖开的土：坑沿一圈压顶，上半截是喷浆的支护，隔一段一根桩、两道横梁；中间一级平台，下面是一层层的土，再往下是管片外面的注浆层。
   * 支护的做法和土层都是示意，逐处的地质没有资料。shut 是两头封口
   */
  function drawCut(pen: Pen, part: Range, isHall: boolean, isRoom: boolean, lidM: number, whole: Range, bond: Bond): void {
    const isPaired = bond === 'apart', isBox = bond === 'shared', isWide = isWideAt((part.fromM + part.toM) / 2)
    // 站厅和区间的坡面在同一条斜线上，区间只是早一点截断，两段接头才不漏缝；上沿压在路面底下一点
    const slot = (m: number) => {
      const { leftM, rightM, footLeftM, footRightM } = slotOf(path, m), depthM = depthAt(m) - 0.04, bottomM = isHall ? FLOOR_M : Math.min(lidM, depthM - 0.02)
      const topLeft = leftM - 0.6, topRight = rightM + 0.6, along = (depthM - bottomM) / (depthM - FLOOR_M)
      return { topLeft, topRight, left: topLeft + (footLeftM - topLeft) * along, right: topRight + (footRightM - topRight) * along, depthM, benchM: bottomM }
    }
    // 从坑沿往下走：横着的一段是压顶和平台。inM 是往坑里挪多少，画贴在坡面上的东西用
    const { copingM, stageM, ledgeM } = CUT
    const downAt = (m: number, inM = 0) => {
      const { topLeft, topRight, left, right, depthM, benchM } = slot(m), deepM = Math.max(0.01, depthM - benchM), isTiered = !path.drawn && deepM > stageM + 1.5
      const wall = (side: -1 | 1, d: number, shift: number): readonly [number, number, number] => { const [top, foot] = side < 0 ? [topLeft, left] : [topRight, right]; return [top + (foot - top) * Math.min(1, d / deepM) - side * (shift + inM), depthM - Math.min(d, deepM), d] }
      const steps = (side: -1 | 1) => (isTiered
        ? [wall(side, 0, 0), wall(side, 0, copingM), wall(side, copingM, copingM), wall(side, stageM, -ledgeM), wall(side, stageM, ledgeM), wall(side, stageM + 1.7, ledgeM * 0.6), wall(side, stageM + 3.6, 0.1), wall(side, deepM, 0)]
        : [wall(side, 0, 0), wall(side, deepM * 0.07, 0), wall(side, deepM * 0.2, 0), wall(side, deepM * 0.4, 0), wall(side, deepM * 0.5, 0), wall(side, deepM * 0.65, 0), wall(side, deepM * 0.8, 0), wall(side, deepM, 0)])
      return { steps, isTiered }
    }
    const { isTiered } = downAt((part.fromM + part.toM) / 2), bands = isTiered ? [LOOK.coping, LOOK.coping, LOOK.lagging, LOOK.ledge, LOOK.soil, LOOK.clay, LOOK.deep] : [LOOK.crust, LOOK.soil, LOOK.soil, LOOK.clay, LOOK.clay, LOOK.deep, LOOK.deep]
    lay(pen, cutFrame, part, [], { outline: (m) => downAt(m).steps(-1), finishes: bands, stepM: STEP_M, tileM: 1 })
    lay(pen, cutFrame, part, [], { outline: (m) => [...downAt(m).steps(1)].reverse(), finishes: [...bands].reverse(), stepM: STEP_M, tileM: 1 })
    const near = isTiered && !isHall ? banded(part, view, { behindM: 0, aheadM: 0 }, CUT.fine).near : null
    if (near && !view?.isCab) {
      for (const side of [-1, 1] as const) {
        const face = (m: number, inM: number): Shape => { const [, , top, foot] = downAt(m, inM).steps(side); return top && foot ? (side < 0 ? [top, foot] : [foot, top]) : [] }
        for (const m of ticks(near, CUT.pileM)) {
          if (m + 0.4 > near.toM) continue
          lay(pen, cutFrame, { fromM: m, toM: m + 0.36 }, [], { stepM: STEP_M, outline: (at) => face(at, 0.24), finishes: [LOOK.pile] })
          for (const at of [m, m + 0.36]) { const back = face(at, 0), front = face(at, 0.24), [a, b] = back, [c, d] = front; if (a && b && c && d) drawCap(pen, cutFrame, at, [[a[0], a[1]], [b[0], b[1]]], [[c[0], c[1]], [d[0], d[1]]], LOOK.pile, { isAway: at !== m }) }
        }
        // 横梁：贴着桩，上下两道
        for (const share of [0.28, 0.76]) lay(pen, cutFrame, near, [], { stepM: STEP_M, finishes: [LOOK.waler], outline: (m) => {
          const [a, b] = face(m, 0.24), [top, foot] = side < 0 ? [a, b] : [b, a]
          if (!top || !foot) return []
          const x = top[0] + (foot[0] - top[0]) * share, h = top[1] + (foot[1] - top[1]) * share, into = -side * 0.26
          return side < 0 ? [[x, h + 0.16], [x + into, h + 0.16], [x + into, h - 0.16]] : [[x + into, h - 0.16], [x + into, h + 0.16], [x, h + 0.16]]
        } })
      }
    }
    for (const m of [whole.fromM, whole.toM]) if (m === part.fromM || m === part.toM) {
      const { topLeft, topRight, depthM } = slot(m)
      drawCap(pen, cutFrame, m, [[topLeft, FLOOR_M], [topRight, FLOOR_M]],[[topLeft, depthM], [topRight, depthM]], LOOK.clay, { isAway: m === whole.fromM })
    }
    // 垫一层底，从侧面往下看不会看穿
    lay(pen, cutFrame, part, [], { stepM: STEP_M, finishes: [LOOK.deep], outline: (m) => { const { footLeftM, footRightM } = slotOf(path, m); return [[footLeftM, FLOOR_M], [footRightM, FLOOR_M]] } })
    if (isHall) return
    // 站厅盖着顶时平台整片盖过去；切到顶以下，平台让到墙外
    const reach = (h: number, r: number) => (isRoom ? (h < roofM ? ROOM.halfM + r - tubeM : 0) : Math.sqrt(Math.max(0, r * r - (h - centreM) ** 2)))
    /** 隧道中线在剖口里偏到哪 */
    const offAt = (m: number) => { const a = frame.at(m), b = cutFrame.at(m); return (a.x - b.x) * Math.cos(b.heading) + (a.z - b.z) * Math.sin(b.heading) }
    const rings = [LOOK.bench, LOOK.grout, LOOK.ring]
    if (isBox) {
      const edge = (m: number, side: 0 | 1): number => offAt(m) + (side ? 1 : -1) * boxSidesAt(m, isWide)[side], isShut = lidM >= roofM
      lay(pen, cutFrame, part, [], { stepM: STEP_M, tileM: 1, finishes: isShut ? [LOOK.bench] : [LOOK.bench, LOOK.ring], outline: (m) => { const { left, right, benchM } = slot(m), x = edge(m, 0); return isShut ? [[left, benchM, 0], [right, benchM, 0]] : [[left, benchM, 0], [x - BOX.thickM, benchM, 0], [x, benchM, LINING_M]] } })
      if (!isShut) lay(pen, cutFrame, part, [], { stepM: STEP_M, tileM: 1, finishes: [LOOK.ring, LOOK.bench], outline: (m) => { const { right, benchM } = slot(m), x = edge(m, 1); return [[x, benchM, LINING_M], [x + BOX.thickM, benchM, 0], [right, benchM, 0]] } })
      return
    }
    // 左右两根管子：旁边那根只画外形。离得太近时从正中间分开，两圈不互相穿过去
    const holesAt = (m: number): readonly [number, number] => { const x = offAt(m), by = isPaired ? offsetAt(m) : 0; return [x + Math.min(0, by), x + Math.max(0, by)] }
    lay(pen, cutFrame, part, [], { stepM: STEP_M, tileM: 1, finishes: rings, outline: (m) => { const { left, benchM } = slot(m), [x] = holesAt(m), at = (r: number) => (isPaired ? Math.max(left, x - reach(benchM, r)) : x - reach(benchM, r)); return [[left, benchM, 0], [at(OUTER_M + GROUT_M), benchM, 3], [at(OUTER_M), benchM, 0], [at(LIP_M), benchM, LINING_M]] } })
    lay(pen, cutFrame, part, [], { stepM: STEP_M, tileM: 1, finishes: [...rings].reverse(), outline: (m) => { const { right, benchM } = slot(m), [, x] = holesAt(m), at = (r: number) => (isPaired ? Math.min(right, x + reach(benchM, r)) : x + reach(benchM, r)); return [[at(LIP_M), benchM, LINING_M], [at(OUTER_M), benchM, 0], [at(OUTER_M + GROUT_M), benchM, 3], [right, benchM, 0]] } })
    if (isPaired) lay(pen, cutFrame, part, [], { stepM: STEP_M, tileM: 1, finishes: [LOOK.ring, LOOK.grout, LOOK.bench, LOOK.grout, LOOK.ring], outline: (m) => {
      const { left, right, benchM } = slot(m), [a, b] = holesAt(m), c = (a + b) / 2, clip = (v: number) => Math.max(left, Math.min(right, v)), low = (r: number) => clip(Math.min(c, a + reach(benchM, r))), high = (r: number) => clip(Math.max(c, b - reach(benchM, r)))
      return [[low(LIP_M), benchM, LINING_M], [low(OUTER_M), benchM, 0], [low(OUTER_M + GROUT_M), benchM, 3], [high(OUTER_M + GROUT_M), benchM, 0], [high(OUTER_M), benchM, 0], [high(LIP_M), benchM, LINING_M]]
    } })
  }

  /** 灯离中线多远：小洞照原来的，大洞挪到洞壁上 */
  const lampM = isFilled ? tubeReach(clear, LAMPS.heightM) - (tubeReach(USUAL, LAMPS.heightM) - LAMPS.lateral) : LAMPS.lateral
  /** 隧道下半圈的内壁，两边切在 lidM */
  function drawTube(pen: Pen, part: Range, lidM: number): void {
    const outline = tubeOutline(lidM, clear), isShut = lidM >= centreM + tubeM
    const { near, far } = banded(part, view, COARSE)
    for (const [range, stepM] of [...(near ? [[near, STEP_M] as const] : []), ...far.map((range) => [range, COARSE.stepM] as const)]) lay(pen, frame, range, [], { outline, finishes: isFilled ? FILLED : [LOOK.tube], stepM, isRound: isShut && !isFilled, tileM: 1 })
    const middleM = (part.fromM + part.toM) / 2, isRailRight = path.supply === 'third-rail' && thirdRailSpans(path).some(({ side, fromM, toM }) => side === 1 && middleM > fromM && middleM < toM)
    drawTunnelFittings(pen, path, { part, lidM, view, walkSide: isRailRight ? -1 : 1, wallAt: (h) => tubeReach(clear, h) })
    for (const side of [-1, 1] as const) drawLamps(pen, frame, part, side, lampM, lidM)
  }
  /** 一侧的灯带。洞口那一盏只画洞里的半截 */
  function drawLamps(pen: Pen, own: ExteriorPath['frame'], part: Range, side: -1 | 1, lateral: number, lidM: number): void {
    const { everyM, lengthM, heightM } = LAMPS
    if (lidM > heightM + 0.1) for (const m of ticks(part, everyM)) lay(pen, own, { fromM: Math.max(part.fromM, m - lengthM / 2), toM: Math.min(part.toM, m + lengthM / 2) }, [], { outline: side < 0 ? [[-lateral + 0.05, heightM + 0.07], [-lateral + 0.05, heightM - 0.07], [-lateral - 0.05, heightM - 0.07]] : [[lateral + 0.05, heightM - 0.07], [lateral - 0.05, heightM - 0.07], [lateral - 0.05, heightM + 0.07]], finishes: [LOOK.lamp], stepM: STEP_M })
  }
  /** 本线靠墙的一侧：对向轨道的另一边。灯、平台、电缆都装在这面墙上 */
  const outerSideAt = (m: number): -1 | 1 => (offsetAt(m) < 0 ? 1 : -1)
  /** 装得下两股的方箱：底、两面墙和顶，跟着对向那股变宽。箱底那头封一面墙，留出各自的圆洞 */
  function drawBox(pen: Pen, part: Range, lidM: number, whole: Range): void {
    const topM = Math.min(roofM, lidM), isShut = lidM >= roofM, { floorM } = ROOM, middleM = (part.fromM + part.toM) / 2, side = outerSideAt(middleM)
    lay(pen, frame, part, [], { stepM: STEP_M, tileM: 1, finishes: [LOOK.box, LOOK.ballast, LOOK.box, ...(isShut ? [LOOK.box] : [])], outline: (m) => { const [l, r] = boxSidesAt(m, false); return [[-l, topM], [-l, floorM], [r, floorM], [r, topM], ...(isShut ? [[-l, topM] as const] : [])] } })
    const isRailOuter = path.supply === 'third-rail' && thirdRailSpans(path).some((span) => span.side === side && middleM > span.fromM && middleM < span.toM)
    drawTunnelFittings(pen, path, { part, lidM, view, walkSide: isRailOuter ? (side > 0 ? -1 : 1) : side, only: isRailOuter ? 'cables' : 'walk', wallAt: () => BOX.wallM })
    drawLamps(pen, frame, part, side, BOX.wallM - 0.05, lidM)
    if (mated) drawLamps(pen, mated.frame, part, side > 0 ? -1 : 1, BOX.wallM - 0.05, lidM)
    for (const m of [part.fromM, part.toM]) {
      const isAway = m === part.fromM, beyondM = isAway ? m - 0.1 : m + 0.1
      if (m === whole.fromM || m === whole.toM || zoneAt(beyondM) !== 'cut' || isBoxAt(beyondM)) continue
      // 上海的端墙和管片从同一处起，中间不留一条透光的缝
      const insetM = isShanghai() ? 0 : 0.05, insideM = isAway ? m + insetM : m - insetM, [leftM, rightM] = boxSidesAt(insideM)
      drawEndWall(pen, insideM, beyondM, isAway, { leftM: -leftM, rightM, topM })
    }
  }
  /** 一个大洞走两股：本线这半边，车外看的时候连对面那半边。中间隔墙一侧是疏散平台，外侧洞壁上是电缆 */
  function drawWide(pen: Pen, part: Range, cutM: number, whole: Range, rooms: readonly Range[]): void {
    // 坐在车里不切开。洞顶比别的洞高，照原来那个高度切会露出天
    const lidM = view?.isCab ? Infinity : cutM
    const side = -outerSideAt((part.fromM + part.toM) / 2) as -1 | 1, { near, far } = banded(part, view, COARSE), wallM = WIDE_BORE.halfM - WIDE_BORE.wallM, arcs = Array.from({ length: WIDE_BORE.arcs }, () => LOOK.tube)
    const half = (own: ExteriorPath['frame'], by: number, mouth?: Range): void => {
      const outline = wideOutline(by, boreM, lidM), finishes = by > 0 ? [...arcs, LOOK.ballast, LOOK.box] : [LOOK.box, LOOK.ballast, ...arcs]
      for (const [range, stepM] of mouth ? [[mouth, STEP_M] as const] : [...(near ? [[near, STEP_M] as const] : []), ...far.map((range) => [range, COARSE.stepM] as const)]) lay(pen, own, range, [], { outline, finishes, stepM, tileM: 1 })
    }
    half(frame, side)
    if (mated && !view?.isCab) {
      half(mated.frame, -side)
      lay(pen, frame, part, [], { stepM: STEP_M, tileM: 1, finishes: [LOOK.ring], outline: (m) => { const at = [side * wallM, offsetAt(m) - side * wallM].sort((a, b) => a - b); return at.map((x) => [x, lidM] as const) } })
    }
    drawTunnelFittings(pen, path, { part, lidM, view, walkSide: side, only: 'walk', wallAt: () => wallM })
    drawTunnelFittings(pen, path, { part, lidM, view, walkSide: side, only: 'cables', wallAt: (h) => wideReach(boreM, h) })
    drawLamps(pen, frame, part, side, wallM - 0.05, lidM)
    drawLamps(pen, frame, part, -side as -1 | 1, wideReach(boreM, LAMPS.heightM) - 0.05, lidM)
    for (const [m, by] of [[part.fromM, -0.1], [part.toM, 0.1]] as const) {
      if (m <= whole.fromM || m >= whole.toM || zoneAt(m + by) !== 'cut') continue
      const offM = offsetAt(m - by), isAway = by < 0, sign = offM < 0 ? -1 : 1, mine = ringHollow(wideOutline(sign, boreM, lidM)), theirs = ringHollow(wideOutline(-sign, boreM, lidM), offM), own = bothHollow([mine, theirs]), [l, r] = boxSidesAt(m + by), tube = tubeOutline(lidM, clear)
      const there = rooms.some(({ fromM, toM }) => m + by > fromM && m + by < toM) ? roomHollow(m + by) : isBoxAt(m + by) ? boxHollow(-l, r, ROOM.floorM, roofM) : bothHollow([ringHollow(tube), ...(isNeighbour(boreAt(m + by)) ? [ringHollow(tube, offM)] : [])])
      drawHead(pen, frame, m, own, there, lidM, LOOK.box, isAway)
      drawHead(pen, frame, m, there, own, lidM, LOOK.box, !isAway)
      if (!view?.isCab || !mated || !isBoxAt(m + by)) continue
      // 坐在车里，对面那半边只在方箱望得见的洞口画一截洞壁、道床和灯，再往里封黑。车站里有侧墙挡着，看不见
      const inner = between(m, isAway ? Math.min(part.toM, m + MOUTH_M) : Math.max(part.fromM, m - MOUTH_M)), endM = isAway ? inner.toM : inner.fromM
      half(mated.frame, -side, inner)
      for (const _ of drawRailBed(pen, mated, { part: inner, zone: 'cut', isRoom: false, view: FAR_VIEW }));
      drawLamps(pen, mated.frame, inner, -side as -1 | 1, wallM - 0.05, lidM)
      drawLamps(pen, mated.frame, inner, side, wideReach(boreM, LAMPS.heightM) - 0.05, lidM)
      drawHead(pen, mated.frame, endM, ringHollow(wideOutline(-sign, boreM, lidM)), ringHollow([]), lidM, LOOK.hollow, !isAway)
    }
  }
  /** 从敞着的引道或方箱看过去，圆洞开始的那面墙。对面的洞离得太近、里面不画的，只见黑黑一个洞口，让开自己这一圈管片 */
  function drawEndWall(pen: Pen, m: number, beyondM: number, isAway: boolean, size: { readonly leftM: number; readonly rightM: number; readonly topM: number }): void {
    const by = given.mate?.offsetAt(m) ?? null, isNear = bondAt(beyondM) === 'apart', isOpen = by !== null && (isNear || (isShanghai() && view?.isCab === true && Math.abs(by) > 2 * OUTER_M && by > size.leftM && by < size.rightM))
    // 离得远的那根管子平时不画，从引道里看得见它的洞口
    if (isOpen && !isNear && mated) drawMouth(pen, mated, m, isAway ? m - MOUTH_M : m + MOUTH_M, Infinity, isAway, true)
    drawRoomEnd(pen, m, Infinity, isAway, { ...size, holes: isOpen ? [0, by] : [0] })
    if (by === null || isOpen || by < size.leftM || by > size.rightM) return
    const side = by < 0 ? -1 : 1, awayM = Math.abs(by), r = tubeM, count = 14, nearM = isAway ? m + 0.03 : m - 0.03, { floorM } = ROOM
    // 自己的管片占着的地方让出来：两个圆相交时只剩一弯，从交点画起
    const firstM = Math.max(awayM - r, (awayM * awayM + OUTER_M * OUTER_M - r * r) / (2 * awayM)), at = Array.from({ length: count + 1 }, (_, i) => firstM + (awayM + r - firstM) * i / count)
    const half = (x: number, radius: number, centre: number) => Math.sqrt(Math.max(0, radius * radius - (x - centre) ** 2)), band = (x: number, isUpper: boolean): readonly [number, number] => {
      const own = half(x, OUTER_M, 0), wide = half(x, r, awayM), way = isUpper ? 1 : -1, clip = (h: number) => Math.max(floorM, Math.min(size.topM, h))
      return [clip(centreM + way * Math.min(own, wide)), clip(centreM + way * wide)]
    }
    for (const isUpper of [true, false]) drawCap(pen, frame, nearM, at.map((x) => [side * x, band(x, isUpper)[isUpper ? 0 : 1]]), at.map((x) => [side * x, band(x, isUpper)[isUpper ? 1 : 0]]), LOOK.hollow, { isAway })
  }

  /** 旁边那根管子的外形：下半圈内壁和粗略的道床。位置照对向中线，管径、埋深跟本线一样，是推定 */
  function drawNeighbour(pen: Pen, part: Range, lidM: number, own: ExteriorPath): void {
    if (isFilled) lay(pen, own.frame, part, [], { stepM: COARSE.stepM, tileM: 1, finishes: FILLED, outline: tubeOutline(lidM, clear) })
    const cut = Math.asin(Math.max(-1, Math.min(1, (lidM - CENTRE_HEIGHT_M) / INNER_RADIUS_M))), count = isShanghai() && lidM >= CENTRE_HEIGHT_M + INNER_RADIUS_M ? TUBE_SIDES : 10
    if (!isFilled) lay(pen, own.frame, part, [], { stepM: COARSE.stepM, tileM: 1, finishes: [LOOK.tube], outline: Array.from({ length: count + 1 }, (_, i) => { const a = Math.PI - cut + (Math.PI + 2 * cut) * i / count; return [INNER_RADIUS_M * Math.cos(a), CENTRE_HEIGHT_M + INNER_RADIUS_M * Math.sin(a)] as const }) })
    if (!own.berth?.isGuideway) for (const _ of drawRailBed(pen, own, { part, zone: 'cut', isRoom: false, view: FAR_VIEW }));
  }
  /** 旁边那根管子只画洞口一截，后面还有隧道：截断的地方用黑面封住，不然望进去透出天 */
  function drawDark(pen: Pen, own: ExteriorPath, m: number, lidM: number, isAway: boolean): void {
    const r = tubeM, across = Array.from({ length: 15 }, (_, i) => r * (i / 7 - 1)), at = (way: 1 | -1) => across.map((x) => [x, Math.min(lidM, centreM + way * Math.sqrt(Math.max(0, r * r - x * x)))] as const)
    drawCap(pen, own.frame, m, at(-1), at(1), LOOK.hollow, { isAway })
  }
  /** 对向洞口往里的一截 */
  function drawMouth(pen: Pen, own: ExteriorPath, lipM: number, endM: number, lidM: number, isAway: boolean, isShut: boolean): void {
    const part = between(lipM, endM)
    drawNeighbour(pen, part, lidM, own)
    if (isShanghai()) for (const side of [-1, 1] as const) drawLamps(pen, own.frame, part, side, lampM, lidM)
    if (isShut) drawDark(pen, own, endM, lidM, isAway)
  }
  /** 对向轨道自己的一份：道床、钢轨、供电，离得远时连它自己的桥、路基 */
  function* drawMate(pen: Pen, own: ExteriorPath, part: Range, zone: Zone, bond: Bond, lidM: number, whole: Range): Generator<void> {
    // 磁浮两根梁各是各的，离得近时支柱由本线那一份立
    if (isBeam) { railKit().drawBeam(pen, own, { part, view, footAt: (m) => groundY - own.frame.at(m).y, hasPier: () => bond !== 'shared' }); return }
    if (zone === 'cut') {
      if (bond === 'shared') { yield* drawTrackOf(pen, own, own, part, zone, lidM, view, true); return }
      if (!view?.isCab) {
        drawNeighbour(pen, part, lidM, own)
        // 收住的那一头封上，不然从车外斜着看进去透出天
        for (const [m, by] of [[part.fromM, -1], [part.toM, 1]] as const) if (m > whole.fromM && m < whole.toM && zoneAt(m + by * STEP_M / 2) === 'cut' && drawnBondAt(m + by * STEP_M / 2) === 'none') drawDark(pen, own, m, lidM, by < 0)
        return
      }
      const { fromM, toM } = part, isLit = (m: number) => zoneAt(m) === 'trough' || isBoxAt(m)
      for (const isAway of [false, true]) {
        const lipM = isAway ? toM : fromM, endM = isAway ? Math.max(fromM, toM - MOUTH_M) : Math.min(toM, fromM + MOUTH_M)
        if (!isLit(lipM + (isAway ? 1 : -1))) continue
        drawMouth(pen, own, lipM, endM, lidM, isAway, !isLit(endM + (isAway ? -1 : 1)))
      }
      return
    }
    const middleM = (part.fromM + part.toM) / 2, near = Math.abs(offsetAt(middleM)) > MATE_FINE_M ? farView() : view, footAt = (m: number) => groundY - own.frame.at(m).y
    const isEnd = (m: number) => m > whole.fromM && m < whole.toM && bondAt(m + (m === part.fromM ? -1 : 1)) === 'none'
    // 各走各的那一段标高也是自己的，桥、路基另外看；引道和洞在自己的路面底下，看不见
    for (const { part: piece, kind } of bond === 'shared' ? [{ part, kind: zone }] : zonesOf(part, footAt)) {
      if (bond === 'apart' && !drawBase(pen, own, { part: piece, kind, near, footAt, lane: LANE.mate, isEnd, wallsOf: (span, side) => nosed(unblocked([span], side, offsetAt), side === -Math.sign(offsetAt(middleM))) })) continue
      yield* drawTrackOf(pen, own, own, piece, kind, lidM, near)
    }
  }
  interface Base { readonly part: Range; readonly kind: Zone; readonly near: RailView | undefined; footAt(m: number): number; readonly lane: number; hasPier?(m: number): boolean; isEnd(m: number): boolean; wallsOf(span: Range, side: -1 | 1): readonly Wall[] }
  /** 别的股道自己的桥或路基。埋在路面底下的不画，返回 false */
  function drawBase(pen: Pen, own: ExteriorPath, { part, kind, near, footAt, lane, hasPier, isEnd, wallsOf }: Base): boolean {
    if (isBeam) { railKit().drawBeam(pen, own, { part, view: near, footAt, ...(hasPier && { hasPier }) }); return false }
    if (kind === 'cut' || kind === 'trough') return false
    if (kind === 'level') {
      drawVerge(pen, own.frame, part, footAt, () => 0)
      for (const side of [-1, 1] as const) for (const range of fenced(wallsOf(part, side), side, own, own === mated && side === -Math.sign(offsetAt((part.fromM + part.toM) / 2)))) drawFence(pen, own, range, side, footAt, near)
      return true
    }
    for (const span of offBridge(part, own)) {
      drawViaduct(pen, own, { lane, drawn: bents, ...(hasPier && { hasPier }), part: span, view: near, footAt, isByPlatform: (m) => platformAt(path, m, 6) !== null, wallsOf: (side) => wallsOf(span, side) })
      for (const m of [span.fromM, span.toM]) if (isEnd(m)) drawCap(pen, own.frame, m, [[-1.8, -2.1], [1.8, -2.1]], [[-4.7, -0.42], [4.7, -0.42]], LOOK.parapet, { isAway: m === span.toM })
    }
    return true
  }
  function* drawTrackOf(pen: Pen, own: ExteriorPath, supplied: ExteriorPath, part: Range, zone: Zone, lidM: number, near: RailView | undefined, isBox = false): Generator<void> {
    if (isBeam) return
    if (own.berth?.isGuideway) drawGuideway(pen, part, own.frame)
    else yield* drawRailBed(pen, own, { part, zone: isBox ? 'trough' : zone, isRoom: false, view: near })
    const powered = { fromM: Math.max(part.fromM, supplied.frame.fromM), toM: Math.min(part.toM, supplied.frame.toM) }
    if (powered.toM - powered.fromM > 1) yield* supplySteps(pen, supplied, { part: powered, zone, lidM, ...(near && { view: near }) })
  }
  /** 从离本线 atM 的那一股往 side 看，这几段里哪些地方该立栏板：站里另一股的桥面接过来的，中间是站台的，场线并进来的，都不立。isAll 时本线、对向也算 */
  function unblocked(spans: readonly Range[], side: -1 | 1, atM: (m: number) => number, isAll = false): Wall[] {
    const { mouths } = path
    if (!besides && !mouths) return [...spans]
    return spans.flatMap((span) => {
      const out: { fromM: number; toM: number; noses: [boolean, boolean] }[] = [], marks = [span.fromM, ...ticks(span, STEP_M).filter((m) => m > span.fromM && m < span.toM), span.toM]
      /** 刚才那一格让开的是并过来的桥面，不是站台 */
      let isMet = false
      marks.slice(1).forEach((toM, i) => {
        const fromM = marks[i] ?? toM, m = (fromM + toM) / 2, last = out.at(-1)
        // 股道到头的那一格，两端也要看，栏板才不会早立一格
        if ([fromM, m, toM].some((at) => { if (mouths?.hits(at, atM(at), side, WALL_BAND)) return true; const awayM = besides?.gapM(at, atM(at), side, isAll) ?? Infinity; return awayM < DECKS_MEET_M || (awayM < ISLAND_M && platformAt(path, at) !== null) })) {
          isMet = platformAt(path, m, STEP_M) === null
          if (last?.toM === fromM) last.noses[1] = isMet
          return
        }
        if (last?.toM === fromM) last.toM = toM
        else out.push({ fromM, toM, noses: [isMet, false] })
        isMet = false
      })
      return out
    })
  }
  /** 挨着另一个方向的那一侧：和它并成一座桥的地方，栏板慢慢长起来 */
  const nosed = (walls: readonly Wall[], isInner: boolean): readonly Wall[] => {
    const isPair = (m: number) => zoneAt(m) === 'bridge' && bondAt(m) === 'shared'
    return isInner ? walls.map(({ fromM, toM, noses: [from, to] = [false, false] }) => ({ fromM, toM, noses: [from || isPair(fromM - 1), to || isPair(toM + 1)] as const })) : walls
  }
  /** 地面段的围栏立在哪里：站台那一侧不立，挨着另一个方向的中间也不立。有轨电车没有查到围栏，都不立 */
  function fenced(walls: readonly Range[], side: -1 | 1, own: ExteriorPath, isInner: boolean): Range[] {
    return path.berth?.isTram ? [] : walls.flatMap((wall) => without(wall, [
      ...platformsIn(wall).filter(({ index }) => platformSides(own, index).includes(side)),
      ...(isInner ? ticks({ fromM: wall.fromM - STEP_M, toM: wall.toM }, STEP_M).filter((m) => Math.abs(offsetAt(m + STEP_M / 2)) < FENCE.apartM).map((m) => ({ fromM: m, toM: m + STEP_M })) : []),
    ]))
  }
  /** 站里没有车走的几股，连同它们中间的岛式站台 */
  function* drawIdle(pen: Pen, range: Range, lidM: number): Generator<void> {
    if (!besides) return
    for (const [i, { beside, path: own, supplied }] of idle.entries()) {
      const part = { fromM: Math.max(range.fromM, beside.fromM), toM: Math.min(range.toM, beside.toM) }, at = (m: number) => beside.offsetAt(m) ?? 0, footAt = (m: number) => groundY - own.frame.at(m).y
      if (part.toM - part.fromM < 1) continue
      // 站台在它外侧的，那一边也不立栏板
      const halls = dressedIn(part)
      const isEnd = (m: number) => (m === beside.fromM || m === beside.toM) && Math.abs(at(m)) > 1
      /** 和本线同在一条引道里的，坑底已经铺好了 */
      const isInTrough = (m: number) => { const off = at(m), [leftM, rightM] = troughSidesM(path, m); return isTrough(path, m) && off > -leftM && off < rightM }
      for (const { part: piece, kind } of zonesOf(part, footAt, isInTrough)) if (kind === 'trough' || drawBase(pen, own, { part: piece, kind, near: FAR_VIEW, footAt, lane: BESIDE_LANE + i, hasPier: (m) => besides.hasPier(m, at(m)), isEnd, wallsOf: (span, side) => unblocked(without(span, halls.filter((hall) => hall.mate === beside && hall.across?.side === side)), side, at, true) })) yield* drawTrackOf(pen, own, supplied, piece, kind, lidM, farView())
    }
    for (const { fromM, toM, index } of platformsIn(range)) for (const { left, right } of besides.islandsIn({ fromM, toM }, platformSides(path, index))) drawIsland(pen, { fromM: Math.max(range.fromM, fromM), toM: Math.min(range.toM, toM) }, left, right)
  }
  /** 折返站前的岔口：对向从收住的地方接着画，钢轨画到和本线合上，接触网画到并进本线的那个支点 */
  function* drawForks(pen: Pen, { fromM, toM }: Range, lidM: number): Generator<void> {
    const inside = (part: Range): Range => ({ fromM: Math.max(fromM, part.fromM), toM: Math.min(toM, part.toM) })
    for (const [i, fork] of forks.entries()) {
      const own = forkPaths[i], bed = inside(between(fork.edgeM, fork.meetM)), wire = inside(between(fork.edgeM, fork.wireM)), zone = zoneAt(fork.edgeM)
      if (!mated || !own || zone === 'cut') continue
      if (bed.toM - bed.fromM > 1) yield* drawRailBed(pen, own, { part: bed, zone, isRoom: false, view })
      if (wire.toM - wire.fromM > 1) yield* supplySteps(pen, mated, { part: wire, zone, lidM, ...(view && { view }) })
    }
  }
  /** 本线不挨着的岛式站台：只有台面、两条黄线和站棚，两边跟着各自的股道弯。推定 */
  function drawIsland(pen: Pen, part: Range, left: (m: number) => number, right: (m: number) => number): void {
    const edgeM = mateEdgeM(path.berth?.nearM ?? PLATFORM.nearM), { topM } = PLATFORM, roof = { fromM: part.fromM + openBehindM, toM: part.toM - openBehindM }, roofs = without(roof, path.lids ?? []), middle = (m: number) => (left(m) + right(m)) / 2
    lay(pen, frame, part, [], { stepM: STEP_M, tileM: 1, finishes: [LOOK.platform], outline: (m) => rectangle(left(m) + edgeM, right(m) - edgeM, topM - 0.5, topM) })
    for (const isAway of [false, true]) { const m = isAway ? part.toM : part.fromM, l = left(m) + edgeM, r = right(m) - edgeM; drawCap(pen, frame, m, [[l, topM - 0.5], [r, topM - 0.5]], [[l, topM], [r, topM]], LOOK.platform, { isAway }) }
    for (const [at, side] of [[left, 1], [right, -1]] as const) lay(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.edge], outline: (m) => { const a = at(m) + side * (edgeM + 0.35), b = at(m) + side * (edgeM + 0.5); return [[Math.min(a, b), topM + 0.012], [Math.max(a, b), topM + 0.012]] } })
    if (roof.toM - roof.fromM < 12) return
    for (const own of roofs) lay(pen, frame, own, [], { stepM: STEP_M, finishes: [LOOK.canopy], outline: (m) => rectangle(left(m) + edgeM + 0.3, right(m) - edgeM - 0.3, 4.9, 5.05) })
    for (const own of roofs) for (const m of ticks(own, 12)) if (m + 0.3 < own.toM) lay(pen, frame, { fromM: m, toM: m + 0.3 }, [], { stepM: STEP_M, finishes: [LOOK.canopy], outline: rectangle(middle(m) - 0.15, middle(m) + 0.15, topM, 4.9) })
  }
  const zonesOf = (part: Range, footAt: (m: number) => number, isInTrough?: (m: number) => boolean): { readonly part: Range; readonly kind: Zone }[] => {
    const out: { part: Range; kind: Zone }[] = [], marks = [part.fromM, ...ticks(part, STEP_M).filter((m) => m > part.fromM), part.toM]
    marks.slice(1).forEach((toM, i) => {
      const fromM = marks[i] ?? toM, middleM = (fromM + toM) / 2, depthM = footAt(middleM), kind = isInTrough?.(middleM) ? 'trough' : depthM > 0 ? 'cut' : zoneOf(depthM), last = out.at(-1)
      if (last?.kind === kind) last.part = { fromM: last.part.fromM, toM }
      else out.push({ part: { fromM, toM }, kind })
    })
    return out
  }
  /** 地面上的路基：两边放坡，坡脚外面再铺到 6 m，中间铺平，和轨枕下面是同一种道砟，两股道隔得再开也接得上。横坐标记进贴图，石子才对得齐。byAt 是对向轨道离多远，0 是只有一股 */
  function drawVerge(pen: Pen, own: ExteriorPath['frame'], whole: Range, footAt: (m: number) => number, byAt: (m: number) => number): void {
    // 跨水面的一小段换成平板小桥。轨面太低、板底要泡水的照旧铺过去
    const wet = own === frame ? (path.waters ?? []).flatMap((w): Range[] => { const fromM = Math.max(whole.fromM, w.fromM - 1), toM = Math.min(whole.toM, w.toM + 1); return toM > fromM && footAt((fromM + toM) / 2) < -0.6 ? [{ fromM, toM }] : [] }) : []
    for (const span of wet) drawCulvert(pen, own, span, byAt)
    for (const part of without(whole, wet)) drawBank(pen, own, part, footAt, byAt)
    // 道口的铺面比道砟高，直接盖在上面
    if (own === frame) for (const gate of path.gates ?? []) drawGate(pen, gate, whole, footAt, byAt)
  }
  /** 水上的平板小桥：一块板、两道边坎。尺寸是示意，桥台就是路基的端头 */
  function drawCulvert(pen: Pen, own: ExteriorPath['frame'], part: Range, byAt: (m: number) => number): void {
    const sides = (m: number) => { const by = byAt(m); return [Math.min(0, by) - 2.9, Math.max(0, by) + 2.9] as const }
    lay(pen, own, part, [], { stepM: STEP_M, finishes: [LOOK.parapet, LOOK.parapet, LOOK.parapet, LOOK.gravel, LOOK.parapet, LOOK.parapet, LOOK.parapet, LOOK.pier], outline: (m) => { const [l, r] = sides(m); return [[l - 0.3, -0.7], [l - 0.3, -0.1], [l, -0.1], [l, -0.4], [r, -0.4], [r, -0.1], [r + 0.3, -0.1], [r + 0.3, -0.7], [l - 0.3, -0.7]] } })
    for (const m of [part.fromM, part.toM]) { const [l, r] = sides(m), foot = -0.7; for (const isAway of [false, true]) drawCap(pen, own, m, [[l - 0.3, foot - 0.2], [r + 0.3, foot - 0.2]], [[l - 0.3, -0.1], [r + 0.3, -0.1]].map(([x = 0]) => [x, -0.42] as const), LOOK.pier, { isAway }) }
  }
  /** 路从轨道上平着过去：中间和轨面齐，两边缓坡接到街上，车道的中线和停止线接着画 */
  function drawGate(pen: Pen, { m: atM, skew, ...gate }: Gate, whole: Range, footAt: (m: number) => number, byAt: (m: number) => number): void {
    // 旁边的停车线也一起盖过去。路斜着过，铺面就在斜过来的坐标里画
    const offs = [0, byAt(atM), ...(besides?.list ?? []).flatMap((own) => own.offsetAt(atM) ?? []).filter((off) => Math.abs(off) < GATE.reachM)], wider = Math.hypot(1, skew), halfM = gate.halfM * wider, walkM = gate.walkM * wider
    const l = Math.min(...offs) - GATE.flatM, r = Math.max(...offs) + GATE.flatM, foot = footAt(atM) + 0.03, isCar = walkM > 0
    if (atM + halfM + walkM <= whole.fromM || atM - halfM - walkM >= whole.toM) return
    const slant: ExteriorPath['frame'] = { ...frame, at: (m) => ({ ...frame.at(m), place: (x, y) => frame.at(m + skew * x).place(x, y) }) }
    /** 离中线 x 处的铺面高 */
    const heightAt = (x: number, upM = 0): number => { const outM = Math.max(l - x, x - r, 0), t = Math.min(1, outM / GATE.rampM); return -GATE.lowM + (foot + upM + GATE.lowM) * t }
    const strip = (fromM: number, toM: number, xs: readonly number[], look: Finish, upM = 0, liftM = 0): void => { const range = { fromM: Math.max(whole.fromM, atM + fromM), toM: Math.min(whole.toM, atM + toM) }; if (range.toM > range.fromM) lay(pen, slant, range, [], { stepM: STEP_M, finishes: [look], outline: xs.map((x) => [x, heightAt(x, upM) + liftM, x] as const) }) }
    const across = [l - GATE.rampM, l, r, r + GATE.rampM]
    strip(-halfM, halfM, across, LOOK.road)
    if (isCar) for (const side of [-1, 1]) strip(side < 0 ? -halfM - walkM : halfM, side < 0 ? -halfM : halfM + walkM, across, LOOK.lid, GATE.walkUpM)
    for (const [m, isAway] of [[atM - halfM - walkM, false], [atM + halfM + walkM, true]] as const) if (m > whole.fromM && m < whole.toM) drawCap(pen, slant, m, across.map((x) => [x, foot - 0.4] as const), across.map((x) => [x, heightAt(x, isCar ? GATE.walkUpM : 0)] as const), LOOK.pier, { isAway })
    if (!isCar) return
    for (const [from, to] of [[l - GATE.rampM, l], [r, r + GATE.rampM]] as const) strip(-0.07, 0.07, [from, to], LOOK.edge, 0, 0.015)
    // 停止线各画在来车的半边，靠右走：从左边来的车走在列车的后一半
    strip(-halfM, 0, [l - GATE.rampM + 0.3, l - GATE.rampM + 0.7], LOOK.nose, 0, 0.015)
    strip(0, halfM, [r + GATE.rampM - 0.7, r + GATE.rampM - 0.3], LOOK.nose, 0, 0.015)
  }
  function drawBank(pen: Pen, own: ExteriorPath['frame'], part: Range, footAt: (m: number) => number, byAt: (m: number) => number): void {
    lay(pen, own, part, [], {
      stepM: STEP_M, finishes: [LOOK.gravel],
      outline: (m) => { const foot = footAt(m) + VERGE.proudM, spread = 2.9 + Math.abs(-0.4 - foot) * 1.3, wide = Math.max(spread, VERGE.halfM), by = byAt(m), l = Math.min(0, by), r = Math.max(0, by); return [[l - wide, foot, l - wide], [l - spread, foot, l - spread], [l - 2.7, -0.4, l - 2.7], [r + 2.7, -0.4, r + 2.7], [r + spread, foot, r + spread], [r + wide, foot, r + wide]] },
    })
  }

  /** 示意站厅：地、两面墙、顶，两条灯带，两头端墙中间留出隧道口。只有个大概，不是任何一座真站的样子 */
  function drawRoom(pen: Pen, part: Range, lidM: number): void {
    const { halfM: w, floorM, dadoM, bandM } = ROOM, topM = Math.min(roofM, lidM), isShut = lidM >= roofM
    const wall = [topM, dadoM + bandM, dadoM, floorM].filter((h) => h <= topM), left = wall.map((h) => [-w, h] as const), right = [...wall].reverse().map((h) => [w, h] as const)
    const faces = wall.slice(1).map((h) => (h === dadoM ? LOOK.dado : LOOK.wall)), shell = [...faces, LOOK.pit, ...[...faces].reverse()]
    lay(pen, frame, part, [], { stepM: STEP_M, tileM: 1, outline: isShut ? [[0, topM], ...left, ...right, [0, topM]] : [...left, ...right], finishes: isShut ? [LOOK.ceiling, ...shell, LOOK.ceiling] : shell })
    if (isShut) for (const side of [-1, 1]) lay(pen, frame, part, [], { stepM: STEP_M, outline: [[side * 3.3 - 0.09, topM - 0.03], [side * 3.3 + 0.09, topM - 0.03]], finishes: [LOOK.strip] })
  }
  /** 有造型的站厅只画坑底，加上站台面以下的两道边 */
  function drawPit(pen: Pen, part: Range, lidM: number): void {
    const { halfM: w, floorM } = ROOM, topM = Math.min(lidM, PLATFORM.topM)
    lay(pen, frame, part, [], { stepM: STEP_M, outline: [[-w, topM], [-w, floorM], [w, floorM], [w, topM]], finishes: [LOOK.pit] })
  }
  /** 引道：两面挡墙夹着轨道，墙头高出路面一点。刚下坡时墙头从地面慢慢长起来 */
  function drawTrough(pen: Pen, part: Range, whole: Range, rooms: readonly Range[]): void {
    const { thickM } = TROUGH, { floorM } = ROOM, middleM = (part.fromM + part.toM) / 2, isPair = bondAt(middleM) === 'shared'
    /** 挡墙内侧。对向轨道画不画按整段算，段头上的一点不会忽宽忽窄 */
    const sidesAt = (m: number): readonly [number, number] => { const w = troughWallM(path, middleM), by = isPair ? offsetAt(m) : 0; return pastBesides(path, m, [by < 0 ? Math.max(w, TROUGH.wallM - by) : w, by > 0 ? Math.max(w, TROUGH.wallM + by) : w]) }
    const within = (list: readonly Range[] = []): Range[] => list.flatMap((c): Range[] => { const fromM = Math.max(part.fromM, c.fromM), toM = Math.min(part.toM, c.toM); return toM - fromM > 0.01 ? [{ fromM, toM }] : [] })
    const cuttings = within(path.cuttings), lids = within(path.lids), topAt = (m: number) => { const depthM = depthAt(m); return depthM + Math.max(0.05, Math.min(KERB_M, depthM)) }
    for (const [ranges, wall, cap, isLid] of [[without(part, [...cuttings, ...lids]), LOOK.pier, LOOK.parapet, false], [cuttings.flatMap((own) => without(own, lids)), LOOK.stone, LOOK.capstone, false], [lids, LOOK.stone, LOOK.stone, true]] as const) for (const range of ranges) lay(pen, frame, range, [], {
      stepM: STEP_M, finishes: [LOOK.lining, cap, wall, LOOK.ballast, wall, cap, LOOK.lining],
      outline: (m) => { const roadM = depthAt(m) - 0.1, topM = isLid ? roadM : topAt(m), [l, r] = sidesAt(m); return [[-l - thickM, roadM], [-l - thickM, topM], [-l, topM], [-l, floorM], [r, floorM], [r, topM], [r + thickM, topM], [r + thickM, roadM]] },
    })
    // 平桥：路面照街道的画，这里只补板底和两边的护栏，两头搭在挡墙上
    for (const lid of lids) {
      const span = (m: number, low: number, high: number): Shape => { const [l, r] = sidesAt(m); return rectangle(-l - thickM, r + thickM, depthAt(m) + low, depthAt(m) + high) }
      lay(pen, frame, lid, [], { stepM: STEP_M, finishes: [LOOK.capstone], outline: (m) => { const [l, r] = sidesAt(m), y = depthAt(m) - LID.thickM; return [[r, y], [-l, y]] } })
      // 埋得深浅一变就换一段画，栏板只在桥的两头
      const isEnd = (m: number) => path.lids?.some((own) => Math.abs(own.fromM - m) < 0.01 || Math.abs(own.toM - m) < 0.01) ?? false
      for (const fromM of [...(isEnd(lid.fromM) ? [lid.fromM] : []), ...(isEnd(lid.toM) ? [lid.toM - LID.railM] : [])]) {
        const rail = { fromM, toM: fromM + LID.railM }
        lay(pen, frame, rail, [], { stepM: STEP_M, finishes: [LOOK.capstone], outline: (m) => span(m, -LID.thickM, LID.highM) })
        for (const m of [rail.fromM, rail.toM]) { const [l, r] = sidesAt(m), y = depthAt(m); drawCap(pen, frame, m, [[-l - thickM, y - LID.thickM], [r + thickM, y - LID.thickM]], [[-l - thickM, y + LID.highM], [r + thickM, y + LID.highM]], LOOK.capstone, { isAway: m === rail.toM }) }
      }
    }
    for (const range of cuttings) for (const m of ticks(range, BUTTRESS.everyM)) for (const side of [-1, 1] as const) {
      const wallM = side * (sidesAt(m)[side < 0 ? 0 : 1] ?? 0), faceM = wallM - side * BUTTRESS.proudM, topM = depthAt(m) - 0.15
      lay(pen, frame, { fromM: Math.max(range.fromM, m - BUTTRESS.halfM), toM: Math.min(range.toM, m + BUTTRESS.halfM) }, [], { stepM: STEP_M, finishes: [LOOK.stone], outline: rectangle(Math.min(wallM, faceM), Math.max(wallM, faceM), floorM, topM) })
    }
    // 两头接什么就封什么，窗口边上的断面不算
    for (const m of [part.fromM, part.toM]) {
      if (m === whole.fromM || m === whole.toM) continue
      const wall = cuttings.some(({ fromM, toM }) => m >= fromM && m <= toM) ? LOOK.stone : LOOK.pier, isAway = m === part.fromM, beyondM = isAway ? m - 0.1 : m + 0.1, zone = zoneAt(beyondM), topM = lids.some(({ fromM, toM }) => m >= fromM && m <= toM) ? depthAt(m) - LID.thickM : topAt(m), [l, r] = sidesAt(m), leftM = -l - thickM, rightM = r + thickM
      if (zone === 'trough') { // 站台边的挡墙收窄到区间的宽度
        const [nextL, nextR] = troughSidesM(path, beyondM)
        for (const [from, to, isWider] of [[leftM, -nextL, nextL < l], [nextR, rightM, nextR < r]] as const) if (isWider) drawCap(pen, frame, m, [[from, floorM], [to, floorM]], [[from, topM], [to, topM]], wall, { isAway })
      } else if (zone === 'cut' && rooms.some((r) => beyondM > r.fromM && beyondM < r.toM)) drawCap(pen, frame, m, [[leftM, roofM], [rightM, roofM]], [[leftM, topM], [rightM, topM]], LOOK.pier, { isAway })
      else if (zone === 'cut' && isBoxAt(beyondM)) { // 箱子和引道一样宽，墙头上面封住；引道更宽的，两边也封上
        const [boxL, boxR] = boxSidesAt(m)
        for (const [from, to, lowM] of [[leftM, -boxL, floorM], [-boxL, boxR, roofM], [boxR, rightM, floorM]] as const) if (to - from > 0.01) drawCap(pen, frame, m, [[from, lowM], [to, lowM]], [[from, topM], [to, topM]], wall, { isAway })
      } else if (zone === 'cut') drawEndWall(pen, m, beyondM, isAway, { leftM, rightM, topM })
      else if (isShanghai()) { // 路基到槽口为止：一道横梁挡住道砟，不露出高低不齐的断面
        const sill = between(m, isAway ? m - 0.35 : m + 0.35), box = rectangle(leftM, rightM, floorM, SILL_M)
        lay(pen, frame, sill, [], { stepM: STEP_M, finishes: [wall], outline: box })
        for (const at of [sill.fromM, sill.toM]) drawCap(pen, frame, at, [[leftM, floorM], [rightM, floorM]], [[leftM, SILL_M], [rightM, SILL_M]], at === m ? wall : LOOK.ballast, { isAway: at === sill.toM })
      }
    }
  }
  /** 站里的断面。大洞比站里没有站台的那面墙、比站台上方的吊顶都宽都高，两边都要封，所以照真画的分：轨道上方一格高顶，站台上方照旧 */
  function roomHollow(m: number): Hollow {
    const { floorM, halfM } = ROOM, own = platformsIn({ fromM: m - 0.01, toM: m + 0.01 })[0] ?? stationAt(m)
    if (!isFilled || !own) return boxHollow(-halfM, halfM, floorM, roofM)
    const sides = drawnSides(path, own.index), hall = dressed(own.index, own.stopM), edgeOf = (side: -1 | 1): number => (!sides.includes(side) ? BLIND_M : hall ? (path.berth?.nearM ?? PLATFORM.nearM) + SOFFIT.aheadM : halfM)
    return bothHollow([boxHollow(-edgeOf(-1), edgeOf(1), floorM, roofM), ...(hall ? sides.map((side) => (side < 0 ? boxHollow(-halfM, -edgeOf(-1), floorM, SOFFIT.lowM) : boxHollow(edgeOf(1), halfM, floorM, SOFFIT.lowM))) : [])])
  }
  const stationAt = (m: number) => platformsIn({ fromM: m - 2, toM: m + 2 }).find(({ fromM, toM }) => m >= fromM && m <= toM)
  function drawRoomEnd(pen: Pen, m: number, lidM: number, isAway: boolean, size: { readonly leftM: number; readonly rightM: number; readonly topM: number; readonly holes: readonly number[] } = ROOM_END): void {
    if (isFilled) {
      const tubes = bothHollow(size.holes.map((by) => ringHollow(tubeOutline(lidM, clear), by))), box = size === ROOM_END ? roomHollow(isAway ? m + 0.1 : m - 0.1) : boxHollow(size.leftM, size.rightM, ROOM.floorM, Math.min(size.topM, lidM))
      drawHead(pen, frame, m, box, tubes, lidM, size === ROOM_END ? LOOK.end : LOOK.box, isAway)
      drawHead(pen, frame, m, tubes, box, lidM, LOOK.box, !isAway)
      return
    }
    // 区间里没有站厅的灯，洞口的端墙照洞里的灯打光，不然是一块死黑；正好落在施工缝上的，着色往里错开一点，不然整面墙都是缝的颜色
    const { leftM, rightM, holes } = size, { floorM } = ROOM, topM = Math.min(size.topM, lidM), isFit = isShanghai(), isMouth = isFit && size !== ROOM_END, face = isMouth ? LOOK.box : LOOK.end, cap = { isAway, skinM: isMouth ? m + (isAway ? 0.06 : -0.06) : m }, r = isFit ? INNER_RADIUS_M * Math.sin(4 * TUBE_STEP) : INNER_RADIUS_M, clip = (h: number) => Math.max(floorM, Math.min(topM, h))
    // 两个洞口挨着时连成一片，端墙只画洞外面的
    const lowX = Math.max(leftM, Math.min(...holes) - r), highX = Math.min(rightM, Math.max(...holes) + r)
    // 照管片的每个角取一点；最外面是一条竖边，紧挨着它外头再取一点，两个洞中间才封得住。别的城市先照第一批的正圆，每个洞各取十二段
    const marks = isFit ? [-r - 0.001, ...Array.from({ length: 9 }, (_, i) => INNER_RADIUS_M * Math.sin((i - 4) * TUBE_STEP)), r + 0.001] : Array.from({ length: 13 }, (_, i) => r * (i / 6 - 1)), halfAt = (x: number) => (isFit ? tubeHalfM(x) : Math.sqrt(Math.max(0, r * r - x ** 2)))
    const across = [...new Set(holes.flatMap((at) => marks.map((x) => at + x)))].filter((x) => x >= lowX && x <= highX).sort((a, b) => a - b), arc = (x: number) => Math.max(...holes.map((at) => halfAt(x - at)))
    for (const [from, to] of [[leftM, lowX], [highX, rightM]] as const) drawCap(pen, frame, m, [[from, floorM], [to, floorM]], [[from, topM], [to, topM]], face, cap)
    drawCap(pen, frame, m, across.map((x) => [x, clip(CENTRE_HEIGHT_M + arc(x))]), across.map((x) => [x, topM]), face, cap)
    drawCap(pen, frame, m, across.map((x) => [x, floorM]), across.map((x) => [x, clip(CENTRE_HEIGHT_M - arc(x))]), face, cap)
  }

  function* drawTrackBed(pen: Pen, part: Range, zone: Zone, isRoom: boolean): Generator<void> {
    if (path.berth?.isGuideway) drawGuideway(pen, part)
    else yield* drawRailBed(pen, path, { part, zone, isRoom, view })
  }

  /** 胶轮车走的：左右各一条平的混凝土带，中间一根导向梁，每隔一段一个支座 */
  function drawGuideway(pen: Pen, part: Range, frame: ExteriorPath['frame'] = path.frame): void {
    const { padFromM, padToM, beamHalfM, beamTopM } = GUIDEWAY
    for (const side of [-1, 1]) lay(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.pad], outline: rectangle(side < 0 ? -padToM : padFromM, side < 0 ? -padFromM : padToM, -0.42, 0) })
    lay(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.beam], outline: rectangle(-beamHalfM, beamHalfM, -0.12, beamTopM) })
    for (const m of ticks(part, 3)) lay(pen, frame, { fromM: m, toM: Math.min(part.toM, m + 0.4) }, [], { stepM: STEP_M, finishes: [LOOK.pier], outline: rectangle(-0.3, 0.3, -0.42, -0.12) })
  }

  /** 大桥自己带桥面，普通高架只画到它两头 */
  function offBridge({ fromM, toM }: Range, own: ExteriorPath = path): Range[] {
    if (!own.carries) return [{ fromM, toM }]
    const out: { fromM: number; toM: number }[] = [], marks = [fromM, ...ticks({ fromM, toM }, 2).filter((m) => m > fromM), toM]
    marks.forEach((to, i) => {
      const from = marks[i - 1], last = out.at(-1)
      if (from === undefined || isCarried(own, (from + to) / 2)) return
      if (last?.toM === from) last.toM = to
      else out.push({ fromM: from, toM: to })
    })
    return out
  }
  /** 本线这一段哪一侧立栏板、立围栏 */
  function wallsAt(part: Range, bond: Bond, k: -1 | 1): readonly Wall[] {
    const wide = dressedIn(part)
    /** 站台、另一条轨道接出去的一侧不立栏板。对向轨道外侧没有站台的，栏板照样立在它外面 */
    const isOpen = ({ mate, across, trackM, bypassM, sides }: (typeof wide)[number], k: number) => {
      const isTracked = Math.sign(trackM ?? 0) === k
      return Math.sign(bypassM ?? 0) === k || (mate && mate === path.mate && !across && isTracked ? false : isTracked || sides.some((s) => s.side === k))
    }
    return nosed(unblocked(without(part, wide.filter((hall) => isOpen(hall, k))), k, (m) => (bond === 'shared' && offsetAt(m) * k > 0 ? offsetAt(m) : 0)), bond === 'apart' && k === Math.sign(offsetAt((part.fromM + part.toM) / 2)))
  }
  function drawBridge(pen: Pen, part: Range, bond: Bond): void {
    drawViaduct(pen, path, {
      part, view, drawn: bents, footAt: depthAt, isByPlatform: (m) => platformAt(path, m, 6) !== null,
      ...(bond === 'shared' && mated && { mate: { path: mated, offsetAt } }), wallsOf: (k) => wallsAt(part, bond, k),
    })
  }

  /** 地下没有站台的一侧：贴着隧道边一面墙。揭开顶看时，墙后面盖平 */
  function drawBlindWall(pen: Pen, part: Range, side: -1 | 1, lidM: number): void {
    const { halfM, floorM, dadoM, bandM } = ROOM, topM = Math.min(roofM, lidM), at = side * BLIND_M, heights = [topM, dadoM + bandM, dadoM, floorM].filter((h) => h <= topM)
    lay(pen, frame, part, [], { stepM: STEP_M, tileM: 1, outline: heights.map((h) => [at, h] as const), finishes: heights.slice(1).map((h) => (h === dadoM ? LOOK.dado : LOOK.wall)) })
    if (lidM < roofM) lay(pen, frame, part, [], { stepM: STEP_M, outline: side < 0 ? [[-halfM, topM], [at, topM]] : [[at, topM], [halfM, topM]], finishes: [LOOK.bench] })
  }

  function drawPlatforms(pen: Pen, range: Range, lidM: number): void {
    for (const { stopM, index, fromM, toM } of platformsIn(range)) {
      const whole = { fromM: Math.max(range.fromM, fromM), toM: Math.min(range.toM, toM) }, pieces = underAndOpen(whole), isDeep = pieces.some(({ isUnder }) => isUnder), sides = drawnSides(path, index)
      for (const side of [-1, 1] as const) if (!sides.includes(side)) for (const { part, isUnder } of pieces) if (isUnder) drawBlindWall(pen, part, side, lidM)
      for (const { part, isUnder } of pieces) for (const side of sides) {
        const isRaised = !isUnder, look = isRaised ? LOOK : ROOM_LOOK, own = path.looks?.[index], hall = dressed(index, stopM), isWide = isRaised && !hall && own?.form === 'same-level'
        // 对向轨道从外侧不远处过的，站台收到它里面
        const farM = isWide ? WIDE.farM : Math.min(PLATFORM.farM, own?.design ? hallOf(path, index, stopM).sides.find((s) => s.side === side)?.farM ?? Infinity : Infinity), nearM = path.berth?.nearM ?? PLATFORM.nearM, topM = PLATFORM.topM + (isDeep ? PLATFORM.deepM : 0), left = side < 0 ? -farM : nearM, right = side < 0 ? -nearM : farM, line = side < 0 ? [right - 0.5, right - 0.35] as const : [left + 0.35, left + 0.5] as const
        // 站棚盖着的一段照不到太阳
        const roofs = hall && isRaised ? hall.sides.flatMap((s) => (s.side === side && s.roof.toM > part.fromM && s.roof.fromM < part.toM ? [{ fromM: Math.max(part.fromM, s.roof.fromM), toM: Math.min(part.toM, s.roof.toM) }] : [])) : []
        for (const [spans, face] of [[without(part, roofs), look.platform], [roofs, LOOK.shaded]] as const) for (const span of spans) lay(pen, frame, span, [], { outline: rectangle(left, right, topM - 0.5, topM), finishes: [face], stepM: STEP_M, tileM: 1 })
        lay(pen, frame, part, [], { outline: [[line[0], topM + 0.012], [line[1], topM + 0.012]], finishes: [look.edge], stepM: STEP_M })
        // 站台边一条深色的石材，一块一块接起来，外沿一道浅色护角
        const lip = side < 0 ? [right - 0.32, right] as const : [left, left + 0.32] as const, nose = side < 0 ? [right - 0.05, right + 0.004] as const : [left - 0.004, left + 0.05] as const
        lay(pen, frame, part, [], { outline: [[lip[0], topM + 0.01, 0], [lip[1], topM + 0.01, 0.3]], finishes: [look.lip], stepM: STEP_M, tileM: 1 })
        lay(pen, frame, part, [], { outline: [[nose[0], topM + 0.013], [nose[1], topM + 0.013]], finishes: [look.nose], stepM: STEP_M })
        // 盲道：黄线里面一条，直行的长条纹
        const tactile = side < 0 ? [right - 1.42, right - 1.12] as const : [left + 1.12, left + 1.42] as const
        lay(pen, frame, part, [], { outline: [[tactile[0], topM + 0.014, 0], [tactile[1], topM + 0.014, 0.3]], finishes: [look.tactile], stepM: STEP_M, tileM: 1 })
        for (const isAway of [false, true]) drawCap(pen, frame, isAway ? part.toM : part.fromM, [[left, topM - 0.5], [right, topM - 0.5]], [[left, topM], [right, topM]], look.platform, { isAway })
        drawBoards(pen, part.toM < toM ? part : { ...part, toM: range.toM }, stopM, side, (m) => (m < toM ? topM : -0.42), boardHeightOf(path, index))
        // 磁浮没有桥面托着站台，站台自己立一排柱子。示意
        if (isBeam && isRaised) for (const m of ticks(part, PIER_EVERY_M)) if (m + 1 < part.toM && depthAt(m) < topM - 1.5) lay(pen, frame, { fromM: m, toM: m + 1 }, [], { outline: rectangle((left + right) / 2 - 0.5, (left + right) / 2 + 0.5, depthAt(m), topM - 0.5), finishes: [LOOK.parapet], stepM: STEP_M })
        if (hall) continue
        // 车头两节露在外面，进站停稳后车头一带没有遮挡。折扇屋顶在左边时跟车镜头隔着车看，不挡，盖满才认得出
        // 跟车镜头在右后方，右边只有一侧站台时短车的站棚也多让一些
        const isFan = own?.form === 'fan-roof', clearM = own?.colour !== undefined && side > 0 ? Math.min(PLATFORM.openAheadM, lengthM * 0.42) : openAheadM
        const roof = { fromM: part.fromM + (part === pieces[0]?.part ? openBehindM : 0), toM: isFan && side < 0 ? part.toM : Math.min(part.toM, stopM - clearM) }
        // 站棚比平桥高，不断开就会横在桥面的街上
        const covers = isRaised && roof.toM > roof.fromM ? without(roof, path.lids ?? []) : []
        if (own?.colour !== undefined) {
          drawStation(pen, {
            frame, part, side, nearM, farM, topM, look: { ...own, colour: own.colour }, roofs: covers, boardsM: marksM.map((markM) => stopM + markM), railAtM: railAtOf(path), kind: isRaised ? WAY_KIND.plain : WAY_KIND.room,
            room: isRaised ? null : { wallM: ROOM.halfM, topM: roofM, bandM: { fromM: ROOM.dadoM, toM: ROOM.dadoM + ROOM.bandM }, lidM },
            hasBenches: own.design === undefined, bridge: zoneAt((part.fromM + part.toM) / 2) === 'bridge' ? { everyM: PIER_EVERY_M, footAt: depthAt } : null,
          })
          continue
        }
        if (!isRaised) continue
        // 站棚靠轨道一侧缩到 3.6 m 以外：跟车时视线从棚上看得到车顶，从棚下看得到车身
        const eaves = side < 0 ? [left + 0.2, right - 1.95] as const : [left + 1.95, right - 0.2] as const
        for (const cover of covers) lay(pen, frame, cover, [], { outline: [[eaves[0], 5.05], [eaves[1], 5.05], [eaves[1], 4.9], [eaves[0], 4.9], [eaves[0], 5.05]], finishes: [LOOK.canopy], stepM: STEP_M })
        for (const cover of covers) for (const m of ticks(cover, 12)) lay(pen, frame, { fromM: m, toM: m + 0.3 }, [], { outline: rectangle(side * 4.1 - 0.15, side * 4.1 + 0.15, topM, 4.95), finishes: [LOOK.canopy], stepM: STEP_M })
      }
    }
  }
  /** 站牌的底板和立柱。空白一面朝前方，字贴在朝来车的一面 */
  function drawBoards(pen: Pen, range: Range, stopM: number, side: number, floorAt: (m: number) => number, { bottomM, topM }: ReturnType<typeof boardHeightOf>): void {
    const { lateral, halfM } = BOARD, at = side * lateral
    for (const markM of marksM) {
      const m = stopM + markM, floorM = floorAt(m)
      if (m < range.fromM || m + 0.1 > range.toM) continue
      lay(pen, frame, { fromM: m, toM: m + 0.1 }, [], { outline: rectangle(at - halfM - 0.05, at + halfM + 0.05, bottomM - 0.05, topM + 0.05), finishes: [LOOK.board], stepM: STEP_M })
      for (const isAway of [false, true]) drawCap(pen, frame, isAway ? m + 0.1 : m, [[at - halfM - 0.05, bottomM - 0.05], [at + halfM + 0.05, bottomM - 0.05]], [[at - halfM - 0.05, topM + 0.05], [at + halfM + 0.05, topM + 0.05]], LOOK.board, { isAway })
      lay(pen, frame, { fromM: m + 0.02, toM: m + 0.1 }, [], { outline: rectangle(at - 0.05, at + 0.05, floorM, bottomM), finishes: [LOOK.board], stepM: STEP_M })
      // 立柱朝来车的一面
      if (path.looks) drawCap(pen, frame, m + 0.02, [[at - 0.05, floorM], [at + 0.05, floorM]], [[at - 0.05, bottomM], [at + 0.05, bottomM]], LOOK.board)
    }
  }
  /** 一座站台可能一头在洞里、一头敞着，分开画 */
  function underAndOpen(whole: Range): { readonly part: Range; readonly isUnder: boolean }[] {
    const out: { part: Range; isUnder: boolean }[] = [], marks = [whole.fromM, ...ticks(whole, STEP_M).filter((m) => m > whole.fromM && m < whole.toM), whole.toM]
    marks.forEach((toM, i) => {
      const fromM = marks[i - 1]
      if (fromM === undefined) return
      const isUnder = zoneAt((fromM + toM) / 2) === 'cut', last = out.at(-1)
      if (last?.isUnder === isUnder) last.part = { fromM: last.part.fromM, toM }
      else out.push({ part: { fromM, toM }, isUnder })
    })
    return out
  }
  /** 环线上同一座站每圈各有一个里程 */
  const lapsOf = (stopM: number, { fromM, toM }: Range): number[] => {
    if (Number.isFinite(frame.toM)) return [stopM]
    const lapM = path.lapM ?? Infinity
    return Array.from({ length: 3 }, (_, i) => stopM + (Math.floor((fromM + toM) / 2 / lapM) + i - 1) * lapM)
  }

  /** 一样一停，次序不能动：后画的盖在先画的上面 */
  function* draw(pen: Pen, range: Range, lidM: number): Generator<void> {
    bents.clear()
    const rooms = platformsIn(range)
    for (const { part, zone, isOwn, isHall, isRoom, bond, isWide } of split(range, rooms)) {
      // 坐在车里、顶又盖着，土层全在管片和墙后面
      if (zone === 'cut' && !(view?.isCab && lidM >= 6 && !isHall)) drawCut(pen, part, isHall, isRoom, lidM, range, bond)
      if (zone === 'trough') drawTrough(pen, part, range, rooms)
      yield
      if (isBeam) railKit().drawBeam(pen, path, { part, view, footAt: depthAt, ...(bond === 'shared' && { mateAt: offsetAt }) })
      else if (zone === 'bridge') for (const own of offBridge(part)) { yield; drawBridge(pen, own, bond) }
      if (zone === 'level' && !isBeam) {
        drawVerge(pen, frame, part, depthAt, bond === 'shared' ? offsetAt : () => 0)
        yield
        for (const side of [-1, 1] as const) for (const range of fenced(wallsAt(part, bond, side), side, path, bond === 'apart' && side === Math.sign(offsetAt((part.fromM + part.toM) / 2)))) drawFence(pen, bond === 'shared' && mated && offsetAt((part.fromM + part.toM) / 2) * side > 0 ? mated : path, range, side, depthAt, view)
      }
      yield
      if (mated && bond !== 'none' && !(isWide && view?.isCab)) yield* drawMate(pen, mated, part, zone, bond, lidM, range)
      if (!isOwn || isBeam) continue
      const isBox = zone === 'cut' && bond === 'shared', signSide = isBox ? outerSideAt((part.fromM + part.toM) / 2) : zone === 'cut' && path.supply === 'third-rail' ? -1 : 1
      if (isRoom && dressedIn(part).length > 0) drawPit(pen, part, lidM)
      else if (isRoom) drawRoom(pen, part, lidM)
      else if (isWide) drawWide(pen, part, lidM, range, rooms)
      else if (isBox) drawBox(pen, part, lidM, range)
      else if (zone === 'cut') drawTube(pen, part, lidM)
      yield
      yield* drawTrackBed(pen, part, isBox ? 'trough' : zone, isRoom)
      yield* supplySteps(pen, path, { part, zone, lidM, ...(view && { view }) })
      if (!isRoom) drawLimitSigns(pen, path, part, { view, isSunk: zone === 'cut', lidM, side: signSide, ...(isBox ? { wallM: isWide ? wideReach(boreM, 2.6) : BOX.wallM } : isFilled && zone === 'cut' && { wallM: tubeReach(clear, 2.6) }), isByPlatform: (m) => platformAt(path, m, 2) !== null })
      yield
    }
    for (const { fromM, toM } of rooms) for (const m of [fromM, toM]) if (m > range.fromM && m < range.toM && zoneAt(m) === 'cut' && !isWideAt(m === fromM ? m - 0.1 : m + 0.1)) drawRoomEnd(pen, m, lidM, m === fromM)
    drawPlatforms(pen, range, lidM)
    yield
    yield* drawIdle(pen, range, lidM)
    yield* drawForks(pen, range, lidM)
  }

  let shown = '', placed = '', work: { readonly key: string; readonly steps: Generator<void> } | null = null
  const keyOf = (range: Range, lidM: number, isAlone: boolean, from?: RailView): string => [range.fromM, range.toM, lidM.toFixed(2), isAlone, from?.atM, from?.isCab].join()
  /** 正在填的不是要的这一格，就从头填要的 */
  function begin(range: Range, lidM: number, isAlone: boolean, from?: RailView): Generator<void> {
    const key = keyOf(range, lidM, isAlone, from)
    if (work?.key === key) return work.steps
    isAll = isAlone
    view = from
    frame.forget()
    const steps = draw(surface.begin(), range, lidM)
    work = { key, steps }
    return steps
  }
  return {
    mesh: surface.mesh,
    update(range, origin, lidM, isAlone = false, from, next) {
      const key = keyOf(range, lidM, isAlone, from), at = `${origin.x},${origin.y},${origin.z}`
      if (key !== shown) {
        for (const _ of begin(range, lidM, isAlone, from));
        work = null
        surface.swap(origin, boundsOf(given.frame, range, origin, 60))
      } else if (at !== placed) surface.move(origin, boundsOf(given.frame, range, origin, 60))
      else if (next) {
        const steps = begin(next.range, lidM, isAlone, next.view), untilMs = performance.now() + AHEAD_MS
        while (performance.now() < untilMs) if (steps.next().done) break
      }
      shown = key
      placed = at
    },
    dispose: () => surface.dispose(),
  }
}
export type { Finish }
