import type { Mesh, Material } from 'three'
import { BOARD, boardHeightOf, boardMarksOf, isTrough, PLATFORM_TOP, platformSides, reachOf, slotOf, TROUGH, troughWallM, type ExteriorPath } from './exterior-path.ts'
import { drawStation, WIDE } from './exterior-station.ts'
import { ticks, without, type Range, type Section } from './frame.ts'
import { CENTRE_HEIGHT_M, finish, INNER_RADIUS_M, type Finish } from './materials.ts'
import { drawSupply } from './power-draw.ts'
import { TUNNEL_LAMPS } from './ride-light.ts'
import { hallOf } from './station-hall.ts'
import { boundsOf, createSurfaceMesh, drawCap, loft, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 列车附近的线路：地下是剖开的土层和半圈隧道，高架是桥面、栏板和桥墩，地面是路基。
// 高度全部是示意；示意站台只标出停在哪里，不代表真实站台在哪一侧、多长。

/** 着色器按它分画法，借用漆面里用不到的金属度那一格：plain 平常的面，lining 管片，room 站厅里的物件，wall 站厅的墙和顶 */
export const WAY_KIND = { plain: 0, lining: 1, room: 2, wall: 3 } as const
const LOOK = {
  tube: finish(0xb9bebc, 0.7, WAY_KIND.lining), lamp: finish(0xfff3d6, 0.5, WAY_KIND.lining, 1), tray: finish(0x3b4346, 0.7),
  wall: finish(0xd3d6d1, 0.6, WAY_KIND.wall), dado: finish(0x56666b, 0.6, WAY_KIND.wall), ceiling: finish(0x8d9594, 0.8, WAY_KIND.wall), pit: finish(0x5b6160, 0.9, WAY_KIND.room), end: finish(0xb4b9b5, 0.7, WAY_KIND.room),
  strip: finish(0xfffaf0, 0.5, WAY_KIND.room, 1), board: finish(0x20292c, 0.6, WAY_KIND.room),
  crust: finish(0x9aa2a3, 0.9), soil: finish(0x9c8f7e, 0.95), clay: finish(0x857868, 0.95), deep: finish(0x6e6459, 0.95), bench: finish(0x7d7266, 0.95), lining: finish(0xc2c7c6, 0.7),
  deck: finish(0xccd1d0, 0.7), parapet: finish(0xdde1df, 0.7), pier: finish(0xb9bfbe, 0.8), ballast: finish(0x858a88, 0.95), sleeper: finish(0xb5b9b6, 0.9), rail: finish(0xe9eef0, 0.3), web: finish(0x5c5650, 0.8),
  platform: finish(0xc6ccca, 0.8), shaded: finish(0xa4aaaa, 0.8), edge: finish(0xe8b83c, 0.6), canopy: finish(0xc3cbcd, 0.7),
  pad: finish(0xb4b8b4, 0.85), beam: finish(0x59666c, 0.5),
} as const
const LINING_M = 0.32
const OUTER_M = INNER_RADIUS_M + LINING_M
/** 管片内沿稍稍探进去，盖住折线和圆弧之间的缝 */
const LIP_M = INNER_RADIUS_M - 0.1
/** 剖口的底，在隧道底和站台下轨道以下 */
const FLOOR_M = -2.4
const STEP_M = 6
const PIER_EVERY_M = 30
/** 示意站台：两侧都画，长度取列车长。站棚两头让开这么多，长车照原样，短车按比例 */
const PLATFORM = { ...PLATFORM_TOP, farM: 5.6, openAheadM: 48, openBehindM: 20 } as const
/** 胶轮车的走行带和导向梁，尺寸是示意 */
const GUIDEWAY = { padFromM: 0.82, padToM: 1.42, beamHalfM: 0.14, beamTopM: 0.1 } as const
/** 地下的示意站厅：一个方盒子，两头接隧道 */
const ROOM = { halfM: 5.75, topM: 4.6, floorM: -0.5, dadoM: 2.35, bandM: 0.35 } as const
/** 没有站台的一侧，墙立在隧道口的边上 */
const BLIND_M = INNER_RADIUS_M + 0.05
/** 隧道灯带：两侧各一条，沿线每隔这么远亮一段 */
const LAMPS = TUNNEL_LAMPS
export { BOARD, boardMarksOf } from './exterior-path.ts'
/** 引道的挡墙高出路面多少 */
const KERB_M = 0.9
export const WAY_QUADS = 12_000
const inRoom = (face: Finish): Finish => ({ ...face, metalness: WAY_KIND.room })
/** 每帧都要用，先算好 */
const ROOM_LOOK = { ballast: inRoom(LOOK.ballast), sleeper: inRoom(LOOK.sleeper), rail: inRoom(LOOK.rail), web: inRoom(LOOK.web), platform: inRoom(LOOK.platform), edge: inRoom(LOOK.edge) } as const

type Zone = 'cut' | 'trough' | 'bridge' | 'level'
const zoneOf = (depthM: number): Zone => (depthM > 1.2 ? 'cut' : depthM < -2.2 ? 'bridge' : 'level')

export interface ExteriorWay {
  readonly mesh: Mesh
  /** lidM 是隧道从轨面以上多高切开 */
  update(range: Range, origin: Section, lidM: number, isAlone?: boolean): void
  dispose(): void
}

export function createExteriorWay(path: ExteriorPath, material: Material): ExteriorWay {
  const { frame, groundY, drawn, halls, stopsM } = path
  const surface = createSurfaceMesh(WAY_QUADS, material)
  const depthAt = (m: number) => groundY - frame.at(m).y
  const reach = reachOf(path), marksM = boardMarksOf(path), lengthM = path.berth?.lengthM ?? Infinity
  const openAheadM = Math.min(PLATFORM.openAheadM, lengthM * 0.26), openBehindM = Math.min(PLATFORM.openBehindM, lengthM * 0.11)
  let isAll = false
  const isDrawn = (m: number) => !isAll && drawn !== null && m >= drawn.fromM && m <= drawn.toM
  const zoneAt = (m: number): Zone => (isTrough(path, m) ? 'trough' : zoneOf(depthAt(m)))
  const inHall = (m: number) => !isAll && halls.some(({ fromM, toM }) => m >= fromM && m <= toM)

  /** 这一段里各站的站台，环线上每圈各算一次 */
  const platformsIn = (range: Range): (Range & { readonly stopM: number; readonly index: number })[] => stopsM.flatMap((own, index) => lapsOf(own, range).map((stopM) => ({ stopM, index }))).map(({ stopM, index }) => ({ stopM, index, fromM: stopM - reach.behindM, toM: stopM + reach.aheadM })).filter((p) => p.toM > range.fromM + 1 && p.fromM < range.toM - 1)

  /** 有造型的站：墙、顶、柱、站棚由 exterior-halls.ts 画，这里只留站台板、黄线和站牌。坡道上的窄站照原来的画 */
  const dressed = (index: number, stopM: number) => { const hall = path.looks?.[index]?.design ? hallOf(path, index, stopM) : null; return hall?.isNarrow ? null : hall }
  const dressedIn = (range: Range) => platformsIn(range).flatMap(({ index, stopM }) => dressed(index, stopM) ?? [])

  /** 按结构分段，每段里画法不变 */
  function split({ fromM, toM }: Range, rooms: readonly Range[]): { readonly part: Range; readonly zone: Zone; readonly isOwn: boolean; readonly isHall: boolean; readonly isRoom: boolean; readonly wallM: number }[] {
    const marks = [fromM, ...ticks({ fromM, toM }, STEP_M), toM, ...rooms.flatMap((r) => [r.fromM, r.toM]), ...halls.flatMap((h) => [h.fromM, h.toM]), ...(drawn ? [drawn.fromM, drawn.toM] : [])].filter((m) => m >= fromM && m <= toM).sort((a, b) => a - b)
    const out: { part: Range; zone: Zone; isOwn: boolean; isHall: boolean; isRoom: boolean; wallM: number }[] = []
    marks.forEach((to, i) => {
      const from = marks[i - 1]
      if (from === undefined || to - from < 1e-6) return
      const middle = (from + to) / 2, zone = zoneAt(middle), isRoom = zone === 'cut' && rooms.some((r) => middle > r.fromM && middle < r.toM)
      const next = { zone, isOwn: !isDrawn(middle), isHall: inHall(middle), isRoom, wallM: zone === 'trough' ? troughWallM(path, middle) : 0 }, last = out.at(-1)
      if (last && last.zone === next.zone && last.wallM === next.wallM && last.isOwn === next.isOwn && last.isHall === next.isHall && last.isRoom === isRoom) last.part = { fromM: last.part.fromM, toM: to }
      else out.push({ part: { fromM: from, toM: to }, ...next })
    })
    return out
  }

  /** 剖开的土：两面侧壁分层，隧道外面是一级平台。shut 是两头封口 */
  function drawCut(pen: Pen, part: Range, isHall: boolean, isRoom: boolean, lidM: number, whole: Range): void {
    // 站厅和区间的坡面在同一条斜线上，区间只是早一点截断，两段接头才不漏缝；上沿压在路面底下一点
    const slot = (m: number) => {
      const { leftM, rightM, footLeftM, footRightM } = slotOf(path, m), depthM = depthAt(m) - 0.04, bottomM = isHall ? FLOOR_M : Math.min(lidM, depthM - 0.02)
      const topLeft = leftM - 0.6, topRight = rightM + 0.6, along = (depthM - bottomM) / (depthM - FLOOR_M)
      return { topLeft, topRight, left: topLeft + (footLeftM - topLeft) * along, right: topRight + (footRightM - topRight) * along, depthM, benchM: bottomM }
    }
    const layers = (m: number, side: 'left' | 'right'): Shape => {
      const { topLeft, topRight, left, right, depthM, benchM } = slot(m), [top, foot] = side === 'left' ? [topLeft, left] : [topRight, right]
      const down = [0, 0.07, 0.4, 0.75, 1].map((t) => [top + (foot - top) * t, depthM + (benchM - depthM) * t] as const)
      return side === 'left' ? down : down.reverse()
    }
    const bands = [LOOK.crust, LOOK.soil, LOOK.clay, LOOK.deep]
    loft(pen, frame, part, [], { outline: (m) => layers(m, 'left'), finishes: bands, stepM: STEP_M })
    loft(pen, frame, part, [], { outline: (m) => layers(m, 'right'), finishes: [...bands].reverse(), stepM: STEP_M })
    for (const m of [whole.fromM, whole.toM]) if (m === part.fromM || m === part.toM) {
      const { topLeft, topRight, depthM } = slot(m)
      drawCap(pen, frame, m, [[topLeft, FLOOR_M], [topRight, FLOOR_M]],[[topLeft, depthM], [topRight, depthM]], LOOK.clay, { isAway: m === whole.fromM })
    }
    // 垫一层底，从侧面往下看不会看穿
    loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.deep], outline: (m) => { const { footLeftM, footRightM } = slotOf(path, m); return [[footLeftM, FLOOR_M], [footRightM, FLOOR_M]] } })
    if (isHall) return
    // 站厅盖着顶时平台整片盖过去；切到顶以下，平台让到墙外
    const reach = (h: number, r: number) => (isRoom ? (h < ROOM.topM ? ROOM.halfM + r - INNER_RADIUS_M : 0) : Math.sqrt(Math.max(0, r * r - (h - CENTRE_HEIGHT_M) ** 2)))
    loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.bench, LOOK.lining], outline: (m) => { const { left, benchM } = slot(m); return [[left, benchM], [-reach(benchM, OUTER_M), benchM], [-reach(benchM, LIP_M), benchM]] } })
    loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.lining, LOOK.bench], outline: (m) => { const { right, benchM } = slot(m); return [[reach(benchM, LIP_M), benchM], [reach(benchM, OUTER_M), benchM], [right, benchM]] } })
  }

  /** 隧道下半圈的内壁，两边切在 lidM */
  function drawTube(pen: Pen, part: Range, lidM: number): void {
    const cut = Math.asin(Math.max(-1, Math.min(1, (lidM - CENTRE_HEIGHT_M) / INNER_RADIUS_M))), isShut = lidM >= CENTRE_HEIGHT_M + INNER_RADIUS_M, count = isShut ? 18 : 12
    const outline = Array.from({ length: count + 1 }, (_, i) => { const a = Math.PI - cut + (Math.PI + 2 * cut) * i / count; return [INNER_RADIUS_M * Math.cos(a), CENTRE_HEIGHT_M + INNER_RADIUS_M * Math.sin(a)] as const })
    loft(pen, frame, part, [], { outline, finishes: [LOOK.tube], stepM: STEP_M, isRound: isShut, tileM: 1 })
    const { everyM, lengthM, lateral, heightM } = LAMPS
    for (const side of [-1, 1]) {
      if (lidM > 1.75) loft(pen, frame, part, [], { outline: rectangle(side * 2.5 - 0.12, side * 2.5 + 0.12, 1.55, 1.68), finishes: [LOOK.tray], stepM: STEP_M })
      if (lidM > heightM + 0.1) for (const m of ticks(part, everyM)) loft(pen, frame, { fromM: m - lengthM / 2, toM: Math.min(part.toM, m + lengthM / 2) }, [], { outline: rectangle(side * lateral - 0.05, side * lateral + 0.05, heightM - 0.07, heightM + 0.07), finishes: [LOOK.lamp], stepM: STEP_M })
    }
  }

  /** 示意站厅：地、两面墙、顶，两条灯带，两头端墙中间留出隧道口。只有个大概，不是任何一座真站的样子 */
  function drawRoom(pen: Pen, part: Range, lidM: number): void {
    const { halfM: w, floorM, dadoM, bandM } = ROOM, topM = Math.min(ROOM.topM, lidM), isShut = lidM >= ROOM.topM
    const wall = [topM, dadoM + bandM, dadoM, floorM].filter((h) => h <= topM), left = wall.map((h) => [-w, h] as const), right = [...wall].reverse().map((h) => [w, h] as const)
    const faces = wall.slice(1).map((h) => (h === dadoM ? LOOK.dado : LOOK.wall)), shell = [...faces, LOOK.pit, ...[...faces].reverse()]
    loft(pen, frame, part, [], { stepM: STEP_M, tileM: 1, outline: isShut ? [[0, topM], ...left, ...right, [0, topM]] : [...left, ...right], finishes: isShut ? [LOOK.ceiling, ...shell, LOOK.ceiling] : shell })
    if (isShut) for (const side of [-1, 1]) loft(pen, frame, part, [], { stepM: STEP_M, outline: [[side * 3.3 - 0.09, topM - 0.03], [side * 3.3 + 0.09, topM - 0.03]], finishes: [LOOK.strip] })
  }
  /** 有造型的站厅只画坑底，加上站台面以下的两道边 */
  function drawPit(pen: Pen, part: Range, lidM: number): void {
    const { halfM: w, floorM } = ROOM, topM = Math.min(lidM, PLATFORM.topM)
    loft(pen, frame, part, [], { stepM: STEP_M, outline: [[-w, topM], [-w, floorM], [w, floorM], [w, topM]], finishes: [LOOK.pit] })
  }
  /** 引道：两面挡墙夹着轨道，墙头高出路面一点。刚下坡时墙头从地面慢慢长起来 */
  function drawTrough(pen: Pen, part: Range, whole: Range, w: number, rooms: readonly Range[]): void {
    const outerM = w + TROUGH.thickM, { floorM } = ROOM
    const topAt = (m: number) => { const depthM = depthAt(m); return depthM + Math.max(0.05, Math.min(KERB_M, depthM)) }
    loft(pen, frame, part, [], {
      stepM: STEP_M, finishes: [LOOK.lining, LOOK.parapet, LOOK.pier, LOOK.ballast, LOOK.pier, LOOK.parapet, LOOK.lining],
      outline: (m) => { const topM = topAt(m), roadM = depthAt(m) - 0.1; return [[-outerM, roadM], [-outerM, topM], [-w, topM], [-w, floorM], [w, floorM], [w, topM], [outerM, topM], [outerM, roadM]] },
    })
    // 两头接什么就封什么，窗口边上的断面不算
    for (const m of [part.fromM, part.toM]) {
      if (m === whole.fromM || m === whole.toM) continue
      const isAway = m === part.fromM, beyondM = isAway ? m - 0.1 : m + 0.1, zone = zoneAt(beyondM), topM = topAt(m)
      if (zone === 'trough') { // 站台边的挡墙收窄到区间的宽度
        const narrowM = troughWallM(path, beyondM)
        if (narrowM < w) for (const [from, to] of [[-outerM, -narrowM], [narrowM, outerM]] as const) drawCap(pen, frame, m, [[from, floorM], [to, floorM]], [[from, topM], [to, topM]], LOOK.pier, { isAway })
      } else if (zone === 'cut' && rooms.some((r) => beyondM > r.fromM && beyondM < r.toM)) drawCap(pen, frame, m, [[-outerM, ROOM.topM], [outerM, ROOM.topM]], [[-outerM, topM], [outerM, topM]], LOOK.pier, { isAway })
      else if (zone === 'cut') drawRoomEnd(pen, m, Infinity, isAway, { halfM: outerM, topM })
    }
  }
  function drawRoomEnd(pen: Pen, m: number, lidM: number, isAway: boolean, size: { readonly halfM: number; readonly topM: number } = ROOM): void {
    const { halfM: w } = size, { floorM } = ROOM, topM = Math.min(size.topM, lidM), r = INNER_RADIUS_M, clip = (h: number) => Math.max(floorM, Math.min(topM, h))
    const across = Array.from({ length: 13 }, (_, i) => -r + 2 * r * i / 12), arc = (x: number) => Math.sqrt(Math.max(0, r * r - x * x))
    for (const [from, to] of [[-w, -r], [r, w]] as const) drawCap(pen, frame, m, [[from, floorM], [to, floorM]], [[from, topM], [to, topM]], LOOK.end, { isAway })
    drawCap(pen, frame, m, across.map((x) => [x, clip(CENTRE_HEIGHT_M + arc(x))]), across.map((x) => [x, topM]), LOOK.end, { isAway })
    drawCap(pen, frame, m, across.map((x) => [x, floorM]), across.map((x) => [x, clip(CENTRE_HEIGHT_M - arc(x))]), LOOK.end, { isAway })
  }

  function drawTrackBed(pen: Pen, part: Range, zone: Zone, look: Pick<typeof LOOK, 'ballast' | 'sleeper' | 'rail' | 'web'>): void {
    if (path.berth?.isGuideway) { drawGuideway(pen, part); return }
    const half = zone === 'level' ? 1.9 : 1.3
    loft(pen, frame, part, [], { outline: [[-half - 0.3, -0.42], [-half, -0.18], [half, -0.18], [half + 0.3, -0.42]], finishes: [look.ballast], stepM: STEP_M })
    for (const m of ticks(part, 1.2)) loft(pen, frame, { fromM: m, toM: Math.min(part.toM, m + 0.28) }, [], { outline: [[-1.2, -0.165], [1.2, -0.165]], finishes: [look.sleeper], stepM: STEP_M })
    for (const side of [-1, 1]) loft(pen, frame, part, [], { outline: rectangle(side * 0.7525 - 0.035, side * 0.7525 + 0.035, -0.17, 0).slice(0, 5), finishes: [look.rail, look.web, look.web, look.web], stepM: STEP_M })
  }

  /** 胶轮车走的：左右各一条平的混凝土带，中间一根导向梁，每隔一段一个支座 */
  function drawGuideway(pen: Pen, part: Range): void {
    const { padFromM, padToM, beamHalfM, beamTopM } = GUIDEWAY
    for (const side of [-1, 1]) loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.pad], outline: rectangle(side < 0 ? -padToM : padFromM, side < 0 ? -padFromM : padToM, -0.42, 0) })
    loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.beam], outline: rectangle(-beamHalfM, beamHalfM, -0.12, beamTopM) })
    for (const m of ticks(part, 3)) loft(pen, frame, { fromM: m, toM: Math.min(part.toM, m + 0.4) }, [], { stepM: STEP_M, finishes: [LOOK.pier], outline: rectangle(-0.3, 0.3, -0.42, -0.12) })
  }

  /** 大桥自己带桥面，普通高架只画到它两头 */
  function offBridge({ fromM, toM }: Range): Range[] {
    const { carries } = path
    if (!carries) return [{ fromM, toM }]
    const out: { fromM: number; toM: number }[] = [], marks = [fromM, ...ticks({ fromM, toM }, 2).filter((m) => m > fromM), toM]
    marks.forEach((to, i) => {
      const from = marks[i - 1], last = out.at(-1)
      if (from === undefined || carries(frame.at((from + to) / 2))) return
      if (last?.toM === from) last.toM = to
      else out.push({ fromM: from, toM: to })
    })
    return out
  }
  function drawBridge(pen: Pen, part: Range): void {
    const side = (k: number): Shape => rectangle(k * 4.55 - 0.13, k * 4.55 + 0.13, -0.5, 0.75), wide = dressedIn(part)
    loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.deck, LOOK.parapet, LOOK.pier, LOOK.pier, LOOK.pier, LOOK.parapet], outline: [[-4.7, -0.42], [4.7, -0.42], [4.7, -0.95], [2.3, -2.1], [-2.3, -2.1], [-4.7, -0.95], [-4.7, -0.42]] })
    // 站台、另一条轨道接出去的一侧不立栏板
    for (const k of [-1, 1]) for (const own of without(part, wide.filter(({ sides, trackM, bypassM }) => sides.some((s) => s.side === k) || Math.sign(trackM ?? 0) === k || Math.sign(bypassM ?? 0) === k))) loft(pen, frame, own, [], { stepM: STEP_M, outline: side(k), finishes: [LOOK.parapet] })
    for (const m of ticks(part, PIER_EVERY_M)) {
      const pier = { fromM: m - 0.9, toM: m + 0.9 }, footM = depthAt(m), outline = rectangle(-1.1, 1.1, footM, -2.05)
      loft(pen, frame, pier, [], { outline, finishes: [LOOK.pier], stepM: STEP_M })
      for (const isAway of [false, true]) drawCap(pen, frame, isAway ? pier.toM : pier.fromM, [[-1.1, footM], [1.1, footM]], [[-1.1, -2.05], [1.1, -2.05]], LOOK.pier, { isAway })
    }
  }

  /** 地下没有站台的一侧：贴着隧道边一面墙。揭开顶看时，墙后面盖平 */
  function drawBlindWall(pen: Pen, part: Range, side: -1 | 1, lidM: number): void {
    const { halfM, floorM, dadoM, bandM } = ROOM, topM = Math.min(ROOM.topM, lidM), at = side * BLIND_M, heights = [topM, dadoM + bandM, dadoM, floorM].filter((h) => h <= topM)
    loft(pen, frame, part, [], { stepM: STEP_M, tileM: 1, outline: heights.map((h) => [at, h] as const), finishes: heights.slice(1).map((h) => (h === dadoM ? LOOK.dado : LOOK.wall)) })
    if (lidM < ROOM.topM) loft(pen, frame, part, [], { stepM: STEP_M, outline: side < 0 ? [[-halfM, topM], [at, topM]] : [[at, topM], [halfM, topM]], finishes: [LOOK.bench] })
  }

  function drawPlatforms(pen: Pen, range: Range, lidM: number): void {
    for (const { stopM, index, fromM, toM } of platformsIn(range)) {
      const whole = { fromM: Math.max(range.fromM, fromM), toM: Math.min(range.toM, toM) }, pieces = underAndOpen(whole), isDeep = pieces.some(({ isUnder }) => isUnder), sides = platformSides(path, index)
      for (const side of [-1, 1] as const) if (!sides.includes(side)) for (const { part, isUnder } of pieces) if (isUnder) drawBlindWall(pen, part, side, lidM)
      for (const { part, isUnder } of pieces) for (const side of sides) {
        const isRaised = !isUnder, look = isRaised ? LOOK : ROOM_LOOK, own = path.looks?.[index], hall = dressed(index, stopM), isWide = isRaised && !hall && own?.form === 'same-level'
        const farM = isWide ? WIDE.farM : PLATFORM.farM, nearM = path.berth?.nearM ?? PLATFORM.nearM, topM = PLATFORM.topM + (isDeep ? PLATFORM.deepM : 0), left = side < 0 ? -farM : nearM, right = side < 0 ? -nearM : farM, line = side < 0 ? [right - 0.5, right - 0.35] as const : [left + 0.35, left + 0.5] as const
        // 站棚盖着的一段照不到太阳
        const roofs = hall && isRaised ? hall.sides.flatMap((s) => (s.side === side && s.roof.toM > part.fromM && s.roof.fromM < part.toM ? [{ fromM: Math.max(part.fromM, s.roof.fromM), toM: Math.min(part.toM, s.roof.toM) }] : [])) : []
        for (const [spans, face] of [[without(part, roofs), look.platform], [roofs, LOOK.shaded]] as const) for (const span of spans) loft(pen, frame, span, [], { outline: rectangle(left, right, topM - 0.5, topM), finishes: [face], stepM: STEP_M })
        loft(pen, frame, part, [], { outline: [[line[0], topM + 0.012], [line[1], topM + 0.012]], finishes: [look.edge], stepM: STEP_M })
        for (const isAway of [false, true]) drawCap(pen, frame, isAway ? part.toM : part.fromM, [[left, topM - 0.5], [right, topM - 0.5]], [[left, topM], [right, topM]], look.platform, { isAway })
        drawBoards(pen, part, stopM, side, topM, boardHeightOf(path, index))
        if (hall) continue
        // 车头两节露在外面，进站停稳后车头一带没有遮挡。折扇屋顶在左边时跟车镜头隔着车看，不挡，盖满才认得出
        // 跟车镜头在右后方，右边只有一侧站台时短车的站棚也多让一些
        const isFan = own?.form === 'fan-roof', clearM = own?.colour !== undefined && side > 0 ? Math.min(PLATFORM.openAheadM, lengthM * 0.42) : openAheadM
        const roof = { fromM: part.fromM + (part === pieces[0]?.part ? openBehindM : 0), toM: isFan && side < 0 ? part.toM : Math.min(part.toM, stopM - clearM) }
        if (own?.colour !== undefined) {
          drawStation(pen, {
            frame, part, side, nearM, farM, topM, look: { ...own, colour: own.colour }, roof: isRaised && roof.toM > roof.fromM ? roof : null, boardsM: marksM.map((markM) => stopM + markM), kind: isRaised ? WAY_KIND.plain : WAY_KIND.room,
            room: isRaised ? null : { wallM: ROOM.halfM, topM: ROOM.topM, bandM: { fromM: ROOM.dadoM, toM: ROOM.dadoM + ROOM.bandM }, lidM },
            hasBenches: own.design === undefined, bridge: zoneAt((part.fromM + part.toM) / 2) === 'bridge' ? { everyM: PIER_EVERY_M, footAt: depthAt } : null,
          })
          continue
        }
        if (!isRaised) continue
        // 站棚靠轨道一侧缩到 3.6 m 以外：跟车时视线从棚上看得到车顶，从棚下看得到车身
        const eaves = side < 0 ? [left + 0.2, right - 1.95] as const : [left + 1.95, right - 0.2] as const
        if (roof.toM > roof.fromM) loft(pen, frame, roof, [], { outline: [[eaves[0], 5.05], [eaves[1], 5.05], [eaves[1], 4.9], [eaves[0], 4.9], [eaves[0], 5.05]], finishes: [LOOK.canopy], stepM: STEP_M })
        if (roof.toM > roof.fromM) for (const m of ticks(roof, 12)) loft(pen, frame, { fromM: m, toM: m + 0.3 }, [], { outline: rectangle(side * 4.1 - 0.15, side * 4.1 + 0.15, topM, 4.95), finishes: [LOOK.canopy], stepM: STEP_M })
      }
    }
  }
  /** 站牌的底板和立柱。空白一面朝前方，字贴在朝来车的一面 */
  function drawBoards(pen: Pen, range: Range, stopM: number, side: number, floorM: number, { bottomM, topM }: ReturnType<typeof boardHeightOf>): void {
    const { lateral, halfM } = BOARD, at = side * lateral
    for (const markM of marksM) {
      const m = stopM + markM
      if (m < range.fromM || m + 0.1 > range.toM) continue
      loft(pen, frame, { fromM: m, toM: m + 0.1 }, [], { outline: rectangle(at - halfM - 0.05, at + halfM + 0.05, bottomM - 0.05, topM + 0.05), finishes: [LOOK.board], stepM: STEP_M })
      for (const isAway of [false, true]) drawCap(pen, frame, isAway ? m + 0.1 : m, [[at - halfM - 0.05, bottomM - 0.05], [at + halfM + 0.05, bottomM - 0.05]], [[at - halfM - 0.05, topM + 0.05], [at + halfM + 0.05, topM + 0.05]], LOOK.board, { isAway })
      loft(pen, frame, { fromM: m + 0.02, toM: m + 0.1 }, [], { outline: rectangle(at - 0.05, at + 0.05, floorM, bottomM), finishes: [LOOK.board], stepM: STEP_M })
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

  let last = ''
  return {
    mesh: surface.mesh,
    update(range, origin, lidM, isAlone = false) {
      const key = [range.fromM, range.toM, origin.x, origin.z, lidM.toFixed(2), isAlone].join()
      if (key === last) return
      last = key
      isAll = isAlone
      surface.refill(origin, boundsOf(frame, range, origin, 60), (pen) => {
        const rooms = platformsIn(range)
        for (const { part, zone, isOwn, isHall, isRoom, wallM } of split(range, rooms)) {
          if (zone === 'cut') drawCut(pen, part, isHall, isRoom, lidM, range)
          if (zone === 'trough') drawTrough(pen, part, range, wallM, rooms)
          if (zone === 'bridge') for (const own of offBridge(part)) drawBridge(pen, own)
          if (zone === 'level') loft(pen, frame, part, [], { stepM: STEP_M, finishes: [LOOK.ballast, LOOK.deck, LOOK.ballast], outline: (m) => { const foot = Math.min(-0.45, depthAt(m)), spread = 2.9 + (-0.4 - foot) * 1.3; return [[-spread, foot], [-2.7, -0.4], [2.7, -0.4], [spread, foot]] } })
          if (!isOwn) continue
          if (isRoom && dressedIn(part).length > 0) drawPit(pen, part, lidM)
          else if (isRoom) drawRoom(pen, part, lidM)
          else if (zone === 'cut') drawTube(pen, part, lidM)
          drawTrackBed(pen, part, zone, isRoom ? ROOM_LOOK : LOOK)
          drawSupply(pen, path, { part, zone, lidM })
        }
        for (const { fromM, toM } of rooms) for (const m of [fromM, toM]) if (m > range.fromM && m < range.toM && zoneAt(m) === 'cut') drawRoomEnd(pen, m, lidM, m === fromM)
        drawPlatforms(pen, range, lidM)
      })
    },
    dispose: () => surface.dispose(),
  }
}
export type { Finish }
